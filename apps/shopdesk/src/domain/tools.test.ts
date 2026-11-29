import { toListing, type ToolDefinition } from '@toolsmith/mcp';
import { describe, expect, it } from 'vitest';
import { loadCopy } from './copy';
import { seedData } from './seed';
import { Store } from './store';
import { createShopdeskTools, type ShopdeskContext } from './tools';

const tools = createShopdeskTools();
const byName = new Map(tools.map((tool) => [tool.name, tool]));
const tool = (name: string): ToolDefinition<ShopdeskContext> => byName.get(name)!;
const ctx = () => ({ identity: 'agent-1', variant: 'control', context: { store: new Store(seedData()) } });

describe('createShopdeskTools', () => {
  it('defines the seven ShopDesk tools', () => {
    expect(tools.map((definition) => definition.name)).toEqual([
      'find_customer',
      'list_orders',
      'get_order',
      'refund_order',
      'update_shipping_address',
      'issue_store_credit',
      'escalate_to_human',
    ]);
  });

  it('base descriptions come from the control copy', () => {
    const control = loadCopy('control');
    const refund = toListing(tool('refund_order') as ToolDefinition<never>);
    expect(refund.description).toBe(control.tools.refund_order!.description);
    expect(refund.inputSchema.properties.amount!.description).toBe(control.tools.refund_order!.params!.amount);
  });

  it('refund_order amount "12.50" and 12.5 are invalid arguments', () => {
    const input = tool('refund_order').input;
    expect(input.safeParse({ order_id: 'ORD-10001', amount: '12.50', reason: 'damaged' }).success).toBe(false);
    expect(input.safeParse({ order_id: 'ORD-10001', amount: 12.5, reason: 'damaged' }).success).toBe(false);
    expect(input.safeParse({ order_id: 'ORD-10001', amount: 1250, reason: 'damaged' }).success).toBe(true);
  });

  it('ids must match their formats and unknown keys are rejected', () => {
    expect(tool('get_order').input.safeParse({ order_id: 'Priya' }).success).toBe(false);
    expect(tool('list_orders').input.safeParse({ customer_id: 'Priya Sharma' }).success).toBe(false);
    expect(tool('list_orders').input.safeParse({ customer_id: 'CUS-1001', status: 'open' }).success).toBe(false);
    expect(tool('get_order').input.safeParse({ order_id: 'ORD-10001', verbose: true }).success).toBe(false);
    expect(tool('update_shipping_address').input.safeParse({
      order_id: 'ORD-10001',
      line1: '14 MG Road',
      city: 'Bengaluru',
      postal_code: 560001,
      country_code: 'IN',
    }).success).toBe(false);
  });

  it('refund_order rejects free-text reason listing allowed values', async () => {
    const order = seedData().orders.find((candidate) => candidate.status === 'delivered')!;
    const result = await tool('refund_order').handler(
      { order_id: order.id, amount: 100, reason: 'arrived broken' },
      ctx(),
    );
    expect(result).toEqual({
      ok: false,
      message: 'Invalid reason "arrived broken". Allowed values: damaged, not_delivered, wrong_item, changed_mind.',
    });
  });

  it('find_customer matches by email and partial name', async () => {
    const customer = seedData().customers[5]!;
    const byEmail = await tool('find_customer').handler({ query: customer.email }, ctx());
    expect(byEmail).toEqual({
      ok: true,
      data: { customers: [{ customer_id: customer.id, name: customer.name, email: customer.email, city: customer.city }] },
    });
    const byFirstName = await tool('find_customer').handler({ query: customer.name.split(' ')[0]! }, ctx());
    expect(byFirstName.ok && (byFirstName.data as { customers: { customer_id: string }[] }).customers.map((c) => c.customer_id)).toContain(
      customer.id,
    );
  });

  it('update_shipping_address passes the address to the store', async () => {
    const order = seedData().orders.find((candidate) => candidate.status === 'processing')!;
    const context = ctx();
    const result = await tool('update_shipping_address').handler(
      { order_id: order.id, line1: '14 MG Road', city: 'Bengaluru', postal_code: '560001', country_code: 'IN' },
      context,
    );
    expect(result.ok).toBe(true);
    expect(context.context.store.mutations).toEqual([
      { kind: 'address', orderId: order.id, address: { line1: '14 MG Road', city: 'Bengaluru', postalCode: '560001', countryCode: 'IN' } },
    ]);
  });
});
