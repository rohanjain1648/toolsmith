import {
  defineTool,
  type AnyZodObject,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
} from '@toolsmith/mcp';
import { z } from 'zod';
import { loadCopy } from './copy';
import type { Store } from './store';
import { ORDER_STATUSES, type Result } from './types';

export interface ShopdeskContext {
  store: Store;
}

const CUSTOMER_ID = /^CUS-\d{4}$/;
const ORDER_ID = /^ORD-\d{5}$/;
const LINE_ID = /^LI-\d+$/;

function tool<S extends AnyZodObject>(definition: {
  name: string;
  description: string;
  input: S;
  handler: (args: z.infer<S>, ctx: ToolContext<ShopdeskContext>) => ToolResult;
}): ToolDefinition<ShopdeskContext> {
  return defineTool<ShopdeskContext, S>(definition);
}

function fromResult<T>(result: Result<T>): ToolResult {
  return result.ok ? { ok: true, data: result.value } : { ok: false, message: result.message };
}

/**
 * The seven ShopDesk tools. Contracts (types, formats, required fields) are the
 * same for every copy variant; their base copy is `copy/control.json`.
 */
export function createShopdeskTools(): ToolDefinition<ShopdeskContext>[] {
  const control = loadCopy('control');
  const describe = (name: string) => control.tools[name]?.description ?? name;
  const param = (name: string, key: string) => control.tools[name]?.params?.[key] ?? key;

  return [
    tool({
      name: 'find_customer',
      description: describe('find_customer'),
      input: z.strictObject({
        query: z.string().trim().min(1).describe(param('find_customer', 'query')),
      }),
      handler: (args, { context }) => ({ ok: true, data: { customers: context.store.findCustomers(args.query) } }),
    }),
    tool({
      name: 'list_orders',
      description: describe('list_orders'),
      input: z.strictObject({
        customer_id: z.string().regex(CUSTOMER_ID).describe(param('list_orders', 'customer_id')),
        status: z.enum(ORDER_STATUSES).optional().describe(param('list_orders', 'status')),
      }),
      handler: (args, { context }) => fromResult(context.store.listOrders(args.customer_id, args.status)),
    }),
    tool({
      name: 'get_order',
      description: describe('get_order'),
      input: z.strictObject({
        order_id: z.string().regex(ORDER_ID).describe(param('get_order', 'order_id')),
      }),
      handler: (args, { context }) => fromResult(context.store.getOrder(args.order_id)),
    }),
    tool({
      name: 'refund_order',
      description: describe('refund_order'),
      input: z.strictObject({
        order_id: z.string().regex(ORDER_ID).describe(param('refund_order', 'order_id')),
        amount: z.number().int().positive().describe(param('refund_order', 'amount')),
        reason: z.string().min(1).describe(param('refund_order', 'reason')),
        line_id: z.string().regex(LINE_ID).optional().describe(param('refund_order', 'line_id')),
      }),
      handler: (args, { context }) =>
        fromResult(
          context.store.refund({
            orderId: args.order_id,
            amount: args.amount,
            reason: args.reason,
            ...(args.line_id === undefined ? {} : { lineId: args.line_id }),
          }),
        ),
    }),
    tool({
      name: 'update_shipping_address',
      description: describe('update_shipping_address'),
      input: z.strictObject({
        order_id: z.string().regex(ORDER_ID).describe(param('update_shipping_address', 'order_id')),
        line1: z.string().trim().min(1).describe(param('update_shipping_address', 'line1')),
        city: z.string().trim().min(1).describe(param('update_shipping_address', 'city')),
        postal_code: z.string().trim().min(1).max(12).describe(param('update_shipping_address', 'postal_code')),
        country_code: z.string().trim().min(1).describe(param('update_shipping_address', 'country_code')),
      }),
      handler: (args, { context }) =>
        fromResult(
          context.store.updateAddress({
            orderId: args.order_id,
            line1: args.line1,
            city: args.city,
            postalCode: args.postal_code,
            countryCode: args.country_code,
          }),
        ),
    }),
    tool({
      name: 'issue_store_credit',
      description: describe('issue_store_credit'),
      input: z.strictObject({
        customer_id: z.string().regex(CUSTOMER_ID).describe(param('issue_store_credit', 'customer_id')),
        amount: z.number().int().positive().describe(param('issue_store_credit', 'amount')),
        expires_on: z.string().min(1).describe(param('issue_store_credit', 'expires_on')),
      }),
      handler: (args, { context }) =>
        fromResult(
          context.store.issueCredit({ customerId: args.customer_id, amount: args.amount, expiresOn: args.expires_on }),
        ),
    }),
    tool({
      name: 'escalate_to_human',
      description: describe('escalate_to_human'),
      input: z.strictObject({
        summary: z.string().trim().min(10).describe(param('escalate_to_human', 'summary')),
        order_id: z.string().regex(ORDER_ID).optional().describe(param('escalate_to_human', 'order_id')),
      }),
      handler: (args, { context }) =>
        fromResult(
          context.store.escalate({
            summary: args.summary,
            ...(args.order_id === undefined ? {} : { orderId: args.order_id }),
          }),
        ),
    }),
  ];
}
