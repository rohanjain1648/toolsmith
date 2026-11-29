import { describe, expect, it } from 'vitest';
import { applyCopy, MAX_COPY_CHARS, parseCopyBundle } from './copy';
import type { ToolListing } from './tool';

const base: ToolListing[] = [
  {
    name: 'refund_order',
    description: 'Refund an order.',
    inputSchema: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'The order ID' },
        amount: { type: 'integer', description: 'Refund amount' },
      },
      required: ['order_id', 'amount'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_order',
    description: 'Get an order.',
    inputSchema: {
      type: 'object',
      properties: { order_id: { type: 'string', description: 'The order ID' } },
      required: ['order_id'],
      additionalProperties: false,
    },
  },
];

const guided = {
  version: 1,
  tools: {
    refund_order: {
      description: 'Refund a delivered order. Amount is in paise.',
      params: { amount: 'Integer paise, e.g. ₹125.50 → 12550' },
    },
  },
};

describe('parseCopyBundle', () => {
  it('parses a valid bundle from a JSON string', () => {
    const { bundle, warnings } = parseCopyBundle(JSON.stringify(guided));
    expect(warnings).toEqual([]);
    expect(bundle).toEqual(guided);
  });

  it('accepts an already-parsed object', () => {
    expect(parseCopyBundle(guided).bundle).toEqual(guided);
  });

  it('invalid JSON yields empty bundle and a warning', () => {
    const { bundle, warnings } = parseCopyBundle('{"version":1, tools:');
    expect(bundle).toEqual({ version: 1, tools: {} });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/not valid JSON/i);
  });

  it('wrong version yields empty bundle and a warning', () => {
    const { bundle, warnings } = parseCopyBundle({ version: 2, tools: guided.tools });
    expect(bundle).toEqual({ version: 1, tools: {} });
    expect(warnings[0]).toMatch(/version/i);
  });

  it('a non-object value yields empty bundle and a warning', () => {
    for (const raw of [null, 42, 'plain text', ['a']]) {
      const { bundle, warnings } = parseCopyBundle(raw);
      expect(bundle).toEqual({ version: 1, tools: {} });
      expect(warnings).toHaveLength(1);
    }
  });

  it('non-string description and params are dropped with a warning', () => {
    const { bundle, warnings } = parseCopyBundle({
      version: 1,
      tools: {
        refund_order: { description: 7, params: { amount: 'Paise', order_id: false } },
        get_order: 'not an object',
      },
    });
    expect(bundle).toEqual({ version: 1, tools: { refund_order: { params: { amount: 'Paise' } } } });
    expect(warnings).toHaveLength(3);
  });

  it('bundle over 20000 chars is rejected with a warning', () => {
    const huge = JSON.stringify({ version: 1, tools: { get_order: { description: 'x'.repeat(MAX_COPY_CHARS) } } });
    expect(huge.length).toBeGreaterThan(20_000);
    const { bundle, warnings } = parseCopyBundle(huge);
    expect(bundle).toEqual({ version: 1, tools: {} });
    expect(warnings[0]).toMatch(/20000/);
  });
});

describe('applyCopy', () => {
  it('overrides tool and param descriptions', () => {
    const { tools, warnings } = applyCopy(base, guided as never);
    expect(warnings).toEqual([]);
    const refund = tools.find((t) => t.name === 'refund_order')!;
    expect(refund.description).toBe('Refund a delivered order. Amount is in paise.');
    expect(refund.inputSchema.properties.amount).toEqual({
      type: 'integer',
      description: 'Integer paise, e.g. ₹125.50 → 12550',
    });
    // untouched param and tool keep base copy
    expect(refund.inputSchema.properties.order_id).toEqual({ type: 'string', description: 'The order ID' });
    expect(tools.find((t) => t.name === 'get_order')!.description).toBe('Get an order.');
  });

  it('leaves base untouched', () => {
    const before = JSON.stringify(base);
    applyCopy(base, guided as never);
    expect(JSON.stringify(base)).toBe(before);
  });

  it('unknown tool and unknown param produce warnings', () => {
    const { tools, warnings } = applyCopy(base, {
      version: 1,
      tools: { cancel_order: { description: 'Cancel.' }, get_order: { params: { customer_id: 'Customer' } } },
    });
    expect(warnings).toEqual([
      'Copy names unknown tool "cancel_order"; ignored.',
      'Copy names unknown parameter "customer_id" on tool "get_order"; ignored.',
    ]);
    expect(tools.map((t) => t.name)).toEqual(['refund_order', 'get_order']);
  });
});
