import type { AddressInfo } from 'node:net';
import { loadCopy } from '@toolsmith/shopdesk/domain';
import { createShopdeskApp } from '@toolsmith/shopdesk/server';
import { createTask } from '@toolsmith/shopdesk/tasks';
import { afterEach, describe, expect, it } from 'vitest';
import { createOracleProvider, createScriptedProvider } from './providers/scripted';
import { runSession } from './session';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

async function shopdesk() {
  const app = createShopdeskApp({ flagsmith: null, flag: 'shopdesk_tool_copy', copies: { control: loadCopy('control') } });
  const server = app.app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  stops.push(async () => {
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, app };
}

const task = createTask('goodwill-partial-refund', 1);
const refund = task.expected.mutations[0] as { orderId: string; amount: number };
const correctCall = { id: 'c1', name: 'refund_order', args: { order_id: refund.orderId, amount: refund.amount, reason: 'changed_mind' } };

describe('runSession', () => {
  it('runs a scripted agent to a passing verdict reported by the server', async () => {
    const { url, app } = await shopdesk();
    const report = await runSession({ serverUrl: url, provider: createScriptedProvider([[correctCall]]), task, maxTurns: 12 });
    expect(report).toMatchObject({
      model: 'scripted',
      provider: 'scripted',
      taskId: 'goodwill-partial-refund',
      seed: 1,
      variant: 'fallback',
      turns: 2,
      verdict: { pass: true, reasons: [] },
    });
    expect(app.snapshot().sessions[0]).toMatchObject({ identity: report.runId, model: 'scripted:scripted' });
  });

  it('stops at maxTurns and reports failure', async () => {
    const { url } = await shopdesk();
    const looping = createScriptedProvider([[{ id: 'x', name: 'get_order', args: { order_id: refund.orderId } }]], { loop: true });
    const report = await runSession({ serverUrl: url, provider: looping, task, maxTurns: 3 });
    expect(report.turns).toBe(3);
    expect(report.error).toBe('max_turns');
    expect(report.verdict.pass).toBe(false);
  });

  it('the oracle smoke agent solves every task template', async () => {
    const { url } = await shopdesk();
    const { TASK_TEMPLATES } = await import('@toolsmith/shopdesk/tasks');
    for (const template of TASK_TEMPLATES) {
      const instance = createTask(template.id, 3);
      const report = await runSession({ serverUrl: url, provider: createOracleProvider(instance), task: instance });
      expect(report.verdict, template.id).toEqual({ pass: true, reasons: [] });
    }
  });

  it('returns tool errors to the model, which can recover', async () => {
    const { url } = await shopdesk();
    const seen: { content: string; isError: boolean }[][] = [];
    const provider = createScriptedProvider(
      [[{ ...correctCall, id: 'bad', args: { ...correctCall.args, amount: refund.amount / 100 } }], [correctCall]],
      { onResults: (results) => seen.push(results) },
    );
    const report = await runSession({ serverUrl: url, provider, task, maxTurns: 12 });
    expect(seen[0]![0]!.isError).toBe(true);
    expect(seen[1]![0]!.isError).toBe(false);
    expect(report.verdict.pass).toBe(true);
  });
});
