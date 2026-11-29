import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { describeZodError } from './outcome';
import { defineTool, toListing } from './tool';

const getOrder = defineTool({
  name: 'get_order',
  description: 'Get an order.',
  input: z.strictObject({
    order_id: z.string().describe('The order ID'),
    line_id: z.string().optional().describe('A line item ID'),
  }),
  handler: (args) => ({ ok: true, data: args.order_id }),
});

describe('toListing', () => {
  it('emits object schema with required fields and additionalProperties false', () => {
    expect(toListing(getOrder)).toEqual({
      name: 'get_order',
      description: 'Get an order.',
      inputSchema: {
        type: 'object',
        properties: {
          order_id: { type: 'string', description: 'The order ID' },
          line_id: { type: 'string', description: 'A line item ID' },
        },
        required: ['order_id'],
        additionalProperties: false,
      },
    });
  });
});

describe('describeZodError', () => {
  const refundInput = z.strictObject({ amount: z.number().int(), reason: z.string() });

  it('names the field with the wrong type', () => {
    const result = refundInput.safeParse({ amount: '12.50', reason: 'damaged' });
    expect(result.success).toBe(false);
    const message = describeZodError(result.error!);
    expect(message.startsWith('Invalid arguments: ')).toBe(true);
    expect(message).toContain('amount');
  });

  it('names unknown keys and missing fields', () => {
    const result = refundInput.safeParse({ amount: 1250, extra: 1 });
    const message = describeZodError(result.error!);
    expect(message).toContain('extra');
    expect(message).toContain('reason');
  });
});
