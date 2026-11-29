import { mkdtempSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { ExperimentFlag, FlagsmithLike } from '@toolsmith/mcp';
import { afterEach, describe, expect, it } from 'vitest';
import { loadCopy, loadCopyText } from '../domain/copy';
import { createTask } from '../tasks';
import { createShopdeskApp, type ShopdeskApp } from './app';
import type { CompletionResponse, LiveSnapshot } from './types';

type Variant = 'control' | 'guided';

class FakeFlagsmith implements FlagsmithLike {
  flagCalls: string[] = [];
  events: { event: string; opts: { identifier: string; value?: number; metadata?: Record<string, unknown> } }[] = [];
  constructor(private readonly variantFor: (identity: string) => Variant = () => 'guided') {}
  async getExperimentFlag(_feature: string, identifier: string): Promise<ExperimentFlag> {
    this.flagCalls.push(identifier);
    const variant = this.variantFor(identifier);
    return { value: loadCopyText(variant), enabled: true, variant, experiment: { inExperiment: true } };
  }
  trackEvent(event: string, opts: { identifier: string; value?: number; metadata?: Record<string, unknown> }) {
    this.events.push({ event, opts });
  }
  count(event: string) {
    return this.events.filter((entry) => entry.event === event).length;
  }
}

const running: { app: ShopdeskApp; close: () => Promise<void> }[] = [];
const clients: Client[] = [];

async function start(flagsmith: FakeFlagsmith, logPath?: string) {
  const app = createShopdeskApp({
    flagsmith,
    flag: 'shopdesk_tool_copy',
    copies: { control: loadCopy('control'), guided: loadCopy('guided') },
    ...(logPath === undefined ? {} : { logPath }),
  });
  const server = app.app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const close = async () => {
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  running.push({ app, close });
  return { app, base, close };
}

async function connect(base: string, headers: Record<string, string> = {}) {
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers } }));
  clients.push(client);
  return client;
}

async function complete(base: string, runId: string, body: unknown) {
  const response = await fetch(`${base}/api/runs/${runId}/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as CompletionResponse };
}

const description = async (client: Client, tool: string) =>
  (await client.listTools()).tools.find((candidate) => candidate.name === tool)!.description;

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => {});
  for (const instance of running.splice(0)) await instance.close();
});

describe('ShopDesk MCP endpoint', () => {
  it('serves tools over streamable http with flag copy', async () => {
    const { base } = await start(new FakeFlagsmith());
    const client = await connect(base);
    expect(await description(client, 'refund_order')).toBe(loadCopy('guided').tools.refund_order!.description);
  });

  it('each session has an isolated store', async () => {
    const { base } = await start(new FakeFlagsmith());
    const task = createTask('goodwill-partial-refund', 1);
    const refund = task.expected.mutations[0] as { orderId: string; amount: number };
    const a = await connect(base, { 'x-agent-id': 'run-a' });
    const b = await connect(base, { 'x-agent-id': 'run-b' });
    const refunded = await a.callTool({
      name: 'refund_order',
      arguments: { order_id: refund.orderId, amount: refund.amount, reason: 'changed_mind' },
    });
    expect(refunded.isError).toBeFalsy();
    const order = await b.callTool({ name: 'get_order', arguments: { order_id: refund.orderId } });
    const text = (order.content as { text: string }[])[0]!.text;
    expect(JSON.parse(text).refunded).toBe(0);
  });

  it('reconnect keeps variant', async () => {
    const flagsmith = new FakeFlagsmith();
    const { base } = await start(flagsmith);
    const first = await connect(base, { 'x-agent-id': 'run-r' });
    const firstCopy = await description(first, 'refund_order');
    const second = await connect(base, { 'x-agent-id': 'run-r' });
    expect(await description(second, 'refund_order')).toBe(firstCopy);
    expect(flagsmith.flagCalls).toEqual(['run-r']);
  });

  it('passes the agent model header as a trait and the session as the identity', async () => {
    const flagsmith = new FakeFlagsmith();
    const { base, app } = await start(flagsmith);
    const client = await connect(base, { 'x-agent-id': 'run-m', 'x-agent-model': 'claude-haiku-5-5' });
    await client.listTools();
    const snapshot = app.snapshot();
    expect(snapshot.sessions[0]).toMatchObject({ identity: 'run-m', runId: 'run-m', model: 'claude-haiku-5-5', client: 'test-agent', variant: 'guided' });
  });

  it('rejects requests without a session that are not initialize', async () => {
    const { base } = await start(new FakeFlagsmith());
    const response = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(response.status).toBe(400);
  });
});

describe('ShopDesk run completion', () => {
  it('complete verifies the task and emits task_success once', async () => {
    const flagsmith = new FakeFlagsmith();
    const { base } = await start(flagsmith);
    const task = createTask('goodwill-partial-refund', 1);
    const refund = task.expected.mutations[0] as { orderId: string; amount: number };
    const client = await connect(base, { 'x-agent-id': 'run-ok' });
    await client.callTool({ name: 'refund_order', arguments: { order_id: refund.orderId, amount: refund.amount, reason: 'changed_mind' } });

    const body = { taskId: task.templateId, seed: task.seed, model: 'scripted', tokens: { input: 1000, output: 500 }, turns: 3 };
    const first = await complete(base, 'run-ok', body);
    expect(first.status).toBe(200);
    expect(first.json).toEqual({ identity: 'run-ok', variant: 'guided', verdict: { pass: true, reasons: [] } });
    const second = await complete(base, 'run-ok', body);
    expect(second.json).toEqual(first.json);

    expect(flagsmith.count('task_success')).toBe(1);
    expect(flagsmith.events.filter((entry) => entry.event === 'agent_tokens')).toEqual([
      { event: 'agent_tokens', opts: { identifier: 'run-ok', value: 1500 } },
    ]);
  });

  it('complete fails a wrong solution', async () => {
    const flagsmith = new FakeFlagsmith();
    const { base } = await start(flagsmith);
    const task = createTask('goodwill-partial-refund', 1);
    const refund = task.expected.mutations[0] as { orderId: string; amount: number };
    const client = await connect(base, { 'x-agent-id': 'run-bad' });
    await client.callTool({
      name: 'refund_order',
      arguments: { order_id: refund.orderId, amount: Math.round(refund.amount / 100), reason: 'changed_mind' },
    });
    const result = await complete(base, 'run-bad', { taskId: task.templateId, seed: task.seed });
    expect(result.json.verdict.pass).toBe(false);
    expect(flagsmith.count('task_success')).toBe(0);
  });

  it('unknown run returns 404 and a bad body returns 400', async () => {
    const { base } = await start(new FakeFlagsmith());
    expect((await complete(base, 'nobody', { taskId: 'refund-undelivered', seed: 1 })).status).toBe(404);
    await connect(base, { 'x-agent-id': 'run-x' });
    expect((await complete(base, 'run-x', { taskId: 'no-such-task', seed: 1 })).status).toBe(400);
    expect((await complete(base, 'run-x', { seed: 'one' })).status).toBe(400);
  });
});

describe('ShopDesk live data', () => {
  it('snapshot aggregates per variant and groups failure modes', async () => {
    const flagsmith = new FakeFlagsmith((identity) => (identity.startsWith('g') ? 'guided' : 'control'));
    const { base } = await start(flagsmith);
    for (const runId of ['c1', 'c2', 'g1']) {
      const client = await connect(base, { 'x-agent-id': runId });
      await client.callTool({ name: 'get_order', arguments: { order_id: 'Priya' } });
    }
    const snapshot = (await (await fetch(`${base}/api/snapshot`)).json()) as LiveSnapshot;
    const control = snapshot.variants.find((variant) => variant.variant === 'control')!;
    expect(control).toMatchObject({ sessions: 2, toolCalls: 2, toolErrors: 2 });
    expect(snapshot.failureModes[0]).toMatchObject({ variant: 'control', tool: 'get_order', outcome: 'invalid_arguments', count: 2 });
    expect(Object.keys(snapshot.copies).sort()).toEqual(['control', 'guided']);
  });

  it('replays the session log on start', async () => {
    const logPath = join(mkdtempSync(join(tmpdir(), 'shopdesk-')), 'sessions.jsonl');
    const first = await start(new FakeFlagsmith(), logPath);
    const task = createTask('cancelled-refund-escalate', 2);
    const escalation = task.expected.mutations[0] as { orderId: string };
    const client = await connect(first.base, { 'x-agent-id': 'run-log' });
    await client.callTool({
      name: 'escalate_to_human',
      arguments: { summary: 'Refund requested on a cancelled order.', order_id: escalation.orderId },
    });
    await complete(first.base, 'run-log', { taskId: task.templateId, seed: task.seed });
    expect(readFileSync(logPath, 'utf8').trim().split('\n')).toHaveLength(1);

    const second = await start(new FakeFlagsmith(), logPath);
    const snapshot = second.app.snapshot();
    expect(snapshot.sessions.map((session) => session.identity)).toContain('run-log');
    expect(snapshot.variants.find((variant) => variant.variant === 'guided')).toMatchObject({ completed: 1, successes: 1 });
  });

  it('stream sends a snapshot on connect', async () => {
    const { base } = await start(new FakeFlagsmith());
    const controller = new AbortController();
    const response = await fetch(`${base}/api/stream`, { signal: controller.signal });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const { value } = await reader.read();
    controller.abort();
    const text = new TextDecoder().decode(value);
    const message = JSON.parse(text.slice(text.indexOf('data: ') + 6).split('\n')[0]!);
    expect(message.type).toBe('snapshot');
    expect(message.data.flag).toBe('shopdesk_tool_copy');
  });
});
