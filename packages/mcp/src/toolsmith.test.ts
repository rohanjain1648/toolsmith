import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  defineTool,
  getSessionCopy,
  Toolsmith,
  type ExperimentFlag,
  type FlagsmithLike,
  type SessionOptions,
  type ToolsmithEvent,
} from './index';

interface Ctx {
  tag: string;
}

const tools = [
  defineTool<Ctx, z.ZodObject<{ order_id: z.ZodString; amount: z.ZodNumber }>>({
    name: 'refund_order',
    description: 'Refund an order.',
    input: z.strictObject({
      order_id: z.string().describe('The order ID'),
      amount: z.number().int().describe('Refund amount'),
    }),
    handler: (args, ctx) =>
      args.order_id === 'ORD-00000'
        ? { ok: false, message: 'Order ORD-00000 is cancelled; use escalate_to_human.' }
        : { ok: true, data: { refunded: args.amount, variant: ctx.variant, tag: ctx.context.tag } },
  }),
  defineTool<Ctx, z.ZodObject<Record<string, never>>>({
    name: 'explode',
    description: 'Always throws.',
    input: z.strictObject({}),
    handler: () => {
      throw new Error('boom');
    },
  }),
];

const guidedBundle = JSON.stringify({
  version: 1,
  tools: {
    refund_order: {
      description: 'Refund a delivered order. Amount is integer paise.',
      params: { amount: 'Integer paise, e.g. ₹12.50 → 1250' },
    },
  },
});

const guidedFlag: ExperimentFlag = {
  value: guidedBundle,
  enabled: true,
  variant: 'guided',
  experiment: { inExperiment: true },
};

class FakeFlagsmith implements FlagsmithLike {
  flagCalls: { feature: string; identifier: string; traits?: Record<string, string | number | boolean> }[] = [];
  events: { event: string; opts: { identifier: string; value?: number; metadata?: Record<string, unknown> } }[] = [];
  constructor(private readonly respond: () => Promise<ExperimentFlag>) {}
  getExperimentFlag(feature: string, identifier: string, traits?: Record<string, string | number | boolean>) {
    this.flagCalls.push({ feature, identifier, traits });
    return this.respond();
  }
  trackEvent(event: string, opts: { identifier: string; value?: number; metadata?: Record<string, unknown> }) {
    this.events.push({ event, opts });
  }
}

function setup(flagsmith: FlagsmithLike | null, extra: { flagTimeoutMs?: number } = {}) {
  const observed: ToolsmithEvent[] = [];
  const warnings: string[] = [];
  const toolsmith = new Toolsmith<Ctx>({
    flagsmith,
    flag: 'shopdesk_tool_copy',
    tools,
    observer: (event) => observed.push(event),
    logger: { warn: (message: string) => warnings.push(String(message)) },
    ...extra,
  });
  async function connect(session: Partial<SessionOptions<Ctx>> = {}) {
    const server = toolsmith.createServer(
      { name: 'test-server', version: '1.0.0' },
      { identity: 'agent-1', context: { tag: 'ctx-1' }, ...session },
    );
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test-client', version: '2.0.0' });
    await client.connect(clientTransport);
    return { client, server };
  }
  return { toolsmith, observed, warnings, connect };
}

function textOf(result: unknown): string {
  const content = (result as { content: { type: string; text: string }[] }).content;
  return content.map((part) => part.text).join('\n');
}

describe('Toolsmith tools/list', () => {
  it('lists tools with the variant copy from the flag', async () => {
    const fake = new FakeFlagsmith(async () => guidedFlag);
    const { connect, observed } = setup(fake);
    const { client } = await connect();
    const { tools: listed } = await client.listTools();

    const refund = listed.find((tool) => tool.name === 'refund_order')!;
    expect(refund.description).toBe('Refund a delivered order. Amount is integer paise.');
    expect((refund.inputSchema.properties as Record<string, { description: string }>).amount!.description).toBe(
      'Integer paise, e.g. ₹12.50 → 1250',
    );
    expect(listed.find((tool) => tool.name === 'explode')!.description).toBe('Always throws.');
    expect(observed[0]).toMatchObject({ type: 'session.copy', identity: 'agent-1', variant: 'guided', inExperiment: true });
  });

  it('evaluates the flag once per session', async () => {
    const fake = new FakeFlagsmith(async () => guidedFlag);
    const { connect } = setup(fake);
    const { client } = await connect();
    await client.listTools();
    await client.listTools();
    await client.callTool({ name: 'refund_order', arguments: { order_id: 'ORD-10001', amount: 1250 } });
    expect(fake.flagCalls).toHaveLength(1);
    expect(fake.flagCalls[0]).toMatchObject({ feature: 'shopdesk_tool_copy', identifier: 'agent-1' });
  });

  it('passes client info as traits', async () => {
    const fake = new FakeFlagsmith(async () => guidedFlag);
    const { connect } = setup(fake);
    const { client } = await connect({ traits: { agent_model: 'claude-haiku-5-5' } });
    await client.listTools();
    expect(fake.flagCalls[0]!.traits).toEqual({
      agent_model: 'claude-haiku-5-5',
      client_name: 'test-client',
      client_version: '2.0.0',
    });
  });

  it('falls back when flagsmith rejects', async () => {
    const fake = new FakeFlagsmith(async () => {
      throw new Error('ECONNREFUSED');
    });
    const { connect, observed } = setup(fake);
    const { client } = await connect();
    const { tools: listed } = await client.listTools();
    expect(listed.find((tool) => tool.name === 'refund_order')!.description).toBe('Refund an order.');
    const copyEvent = observed[0] as Extract<ToolsmithEvent, { type: 'session.copy' }>;
    expect(copyEvent.variant).toBe('fallback');
    expect(copyEvent.inExperiment).toBe(false);
    expect(copyEvent.warnings.join(' ')).toContain('ECONNREFUSED');
  });

  it('falls back on timeout', async () => {
    const fake = new FakeFlagsmith(() => new Promise<ExperimentFlag>(() => {}));
    const { connect, observed } = setup(fake, { flagTimeoutMs: 50 });
    const { client } = await connect();
    const started = Date.now();
    const { tools: listed } = await client.listTools();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(listed.find((tool) => tool.name === 'refund_order')!.description).toBe('Refund an order.');
    expect(observed[0]).toMatchObject({ type: 'session.copy', variant: 'fallback' });
  });

  it('serves base copy when the flag is disabled (kill switch)', async () => {
    const fake = new FakeFlagsmith(async () => ({ ...guidedFlag, enabled: false }));
    const { connect, observed } = setup(fake);
    const { client } = await connect();
    const { tools: listed } = await client.listTools();
    expect(listed.find((tool) => tool.name === 'refund_order')!.description).toBe('Refund an order.');
    expect(observed[0]).toMatchObject({ variant: 'fallback' });
  });

  it('serves base copy with a warning when the flag value is not a copy bundle', async () => {
    const fake = new FakeFlagsmith(async () => ({ ...guidedFlag, value: '{oops' }));
    const { connect, observed } = setup(fake);
    const { client } = await connect();
    const { tools: listed } = await client.listTools();
    expect(listed.find((tool) => tool.name === 'refund_order')!.description).toBe('Refund an order.');
    const copyEvent = observed[0] as Extract<ToolsmithEvent, { type: 'session.copy' }>;
    expect(copyEvent.variant).toBe('guided');
    expect(copyEvent.warnings.join(' ')).toMatch(/not valid JSON/);
  });

  it('uses provided resolved copy without calling flagsmith', async () => {
    const fake = new FakeFlagsmith(async () => guidedFlag);
    const { connect, toolsmith } = setup(fake);
    const resolved = await toolsmith.resolveCopy('agent-7', {});
    expect(fake.flagCalls).toHaveLength(1);
    const { client, server } = await connect({ identity: 'agent-7', resolved });
    const { tools: listed } = await client.listTools();
    expect(fake.flagCalls).toHaveLength(1);
    expect(listed.find((tool) => tool.name === 'refund_order')!.description).toBe(
      'Refund a delivered order. Amount is integer paise.',
    );
    expect(getSessionCopy(server)).toBe(resolved);
  });

  it('works with flagsmith null', async () => {
    const { connect, observed } = setup(null);
    const { client } = await connect();
    await client.listTools();
    const result = await client.callTool({ name: 'refund_order', arguments: { order_id: 'ORD-10001', amount: 1250 } });
    expect(result.isError).toBeFalsy();
    expect(observed[0]).toMatchObject({ type: 'session.copy', variant: 'fallback' });
  });
});

describe('Toolsmith tools/call', () => {
  it('returns ok results as JSON text with the session context', async () => {
    const fake = new FakeFlagsmith(async () => guidedFlag);
    const { connect } = setup(fake);
    const { client } = await connect();
    await client.listTools();
    const result = await client.callTool({ name: 'refund_order', arguments: { order_id: 'ORD-10001', amount: 1250 } });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result))).toEqual({ refunded: 1250, variant: 'guided', tag: 'ctx-1' });
  });

  it('records tool_call and tool_error events with metadata', async () => {
    const fake = new FakeFlagsmith(async () => guidedFlag);
    const { connect } = setup(fake);
    const { client } = await connect();
    await client.listTools();
    await client.callTool({ name: 'refund_order', arguments: { order_id: 'ORD-10001', amount: 1250 } });
    await client.callTool({ name: 'refund_order', arguments: { order_id: 'ORD-10001', amount: 12.5 } });
    expect(fake.events).toEqual([
      { event: 'tool_call', opts: { identifier: 'agent-1', metadata: { tool: 'refund_order', outcome: 'ok', variant: 'guided' } } },
      {
        event: 'tool_call',
        opts: { identifier: 'agent-1', metadata: { tool: 'refund_order', outcome: 'invalid_arguments', variant: 'guided' } },
      },
      {
        event: 'tool_error',
        opts: { identifier: 'agent-1', metadata: { tool: 'refund_order', outcome: 'invalid_arguments', variant: 'guided' } },
      },
    ]);
  });

  it('classifies invalid, rejected, unknown and exception outcomes', async () => {
    const fake = new FakeFlagsmith(async () => guidedFlag);
    const { connect, observed } = setup(fake);
    const { client } = await connect();
    await client.listTools();
    const invalid = await client.callTool({ name: 'refund_order', arguments: { order_id: 'ORD-10001' } });
    const rejected = await client.callTool({ name: 'refund_order', arguments: { order_id: 'ORD-00000', amount: 100 } });
    const unknown = await client.callTool({ name: 'nope', arguments: {} });
    const exception = await client.callTool({ name: 'explode', arguments: {} });

    for (const result of [invalid, rejected, unknown, exception]) expect(result.isError).toBe(true);
    expect(textOf(invalid)).toContain('amount');
    expect(textOf(rejected)).toBe('Order ORD-00000 is cancelled; use escalate_to_human.');
    expect(textOf(unknown)).toBe('Unknown tool: nope');
    expect(textOf(exception)).toBe('Internal error');
    const outcomes = observed
      .filter((event): event is Extract<ToolsmithEvent, { type: 'tool.call' }> => event.type === 'tool.call')
      .map((event) => event.outcome);
    expect(outcomes).toEqual(['invalid_arguments', 'rejected', 'unknown_tool', 'exception']);
  });

  it('wrong-typed and extra args are invalid_arguments naming the field', async () => {
    const fake = new FakeFlagsmith(async () => guidedFlag);
    const { connect, observed } = setup(fake);
    const { client } = await connect();
    const result = await client.callTool({
      name: 'refund_order',
      arguments: { order_id: 'ORD-10001', amount: '12.50', extra: 1 },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('amount');
    expect(textOf(result)).toContain('extra');
    const call = observed.find((event) => event.type === 'tool.call') as Extract<ToolsmithEvent, { type: 'tool.call' }>;
    expect(call.outcome).toBe('invalid_arguments');
    // a call before any tools/list still resolves (and records) the session's copy
    expect(call.variant).toBe('guided');
    expect(fake.flagCalls).toHaveLength(1);
  });
});
