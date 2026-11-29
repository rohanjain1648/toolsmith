import { beforeEach, describe, expect, it } from 'vitest';
import { addDays } from './dates';
import { seedData, TODAY } from './seed';
import { Store } from './store';
import type { Order, OrderStatus } from './types';

const data = seedData();

function findOrder(predicate: (order: Order) => boolean): Order {
  const order = data.orders.find(predicate);
  if (order === undefined) throw new Error('fixture missing from seed data');
  return order;
}

const orderTotal = (order: Order) => order.lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);

describe('seedData', () => {
  it('is deterministic', () => {
    expect(seedData()).toEqual(seedData());
  });

  it('has 40 customers and 120 orders with well-formed ids, prices and dates', () => {
    expect(data.customers).toHaveLength(40);
    expect(data.orders).toHaveLength(120);
    for (const customer of data.customers) expect(customer.id).toMatch(/^CUS-\d{4}$/);
    for (const order of data.orders) {
      expect(order.id).toMatch(/^ORD-\d{5}$/);
      expect(order.lines.length).toBeGreaterThanOrEqual(1);
      expect(order.lines.length).toBeLessThanOrEqual(4);
      expect(order.placedAt >= addDays(TODAY, -117) && order.placedAt <= TODAY).toBe(true);
      expect(data.customers.some((customer) => customer.id === order.customerId)).toBe(true);
      for (const line of order.lines) {
        expect(line.id).toMatch(/^LI-\d+$/);
        expect(Number.isInteger(line.unitPrice)).toBe(true);
        expect(line.unitPrice).toBeGreaterThanOrEqual(9_900);
        expect(line.unitPrice).toBeLessThanOrEqual(999_900);
      }
    }
  });

  it('has every status at least 15 times', () => {
    const counts = new Map<OrderStatus, number>();
    for (const order of data.orders) counts.set(order.status, (counts.get(order.status) ?? 0) + 1);
    for (const status of ['processing', 'shipped', 'delivered', 'cancelled'] as const) {
      expect(counts.get(status) ?? 0).toBeGreaterThanOrEqual(15);
    }
  });

  it('gives customers unique names and emails', () => {
    expect(new Set(data.customers.map((customer) => customer.name)).size).toBe(40);
    expect(new Set(data.customers.map((customer) => customer.email)).size).toBe(40);
  });
});

describe('Store', () => {
  let store: Store;
  beforeEach(() => {
    store = new Store(seedData());
  });

  it('refunds a delivered order line once', () => {
    const order = findOrder((candidate) => candidate.status === 'delivered' && candidate.lines.length >= 2);
    const line = order.lines[1]!;
    const amount = line.qty * line.unitPrice;

    const result = store.refund({ orderId: order.id, amount, reason: 'damaged', lineId: line.id });
    expect(result.ok).toBe(true);
    expect(store.mutations).toEqual([{ kind: 'refund', orderId: order.id, lineId: line.id, amount, reason: 'damaged' }]);

    const again = store.refund({ orderId: order.id, amount: 1, reason: 'damaged', lineId: line.id });
    expect(again.ok).toBe(false);
    expect(store.mutations).toHaveLength(1);
  });

  it('rejects refund over refundable balance', () => {
    const order = findOrder((candidate) => candidate.status === 'delivered');
    const result = store.refund({ orderId: order.id, amount: orderTotal(order) + 1, reason: 'changed_mind' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain(String(orderTotal(order)));
    expect(store.refund({ orderId: order.id, amount: orderTotal(order), reason: 'changed_mind' }).ok).toBe(true);
  });

  it('rejects refund on cancelled order with escalation hint', () => {
    const order = findOrder((candidate) => candidate.status === 'cancelled');
    const result = store.refund({ orderId: order.id, amount: 100, reason: 'changed_mind' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('cancelled');
      expect(result.message).toContain('escalate_to_human');
    }
  });

  it('rejects refund on processing orders', () => {
    const order = findOrder((candidate) => candidate.status === 'processing');
    expect(store.refund({ orderId: order.id, amount: 100, reason: 'changed_mind' }).ok).toBe(false);
  });

  it('allows only not_delivered refunds on shipped orders', () => {
    const order = findOrder((candidate) => candidate.status === 'shipped');
    expect(store.refund({ orderId: order.id, amount: 100, reason: 'damaged' }).ok).toBe(false);
    expect(store.refund({ orderId: order.id, amount: orderTotal(order), reason: 'not_delivered' }).ok).toBe(true);
  });

  it('rejects not_delivered on delivered orders and unknown lines', () => {
    const order = findOrder((candidate) => candidate.status === 'delivered');
    expect(store.refund({ orderId: order.id, amount: 100, reason: 'not_delivered' }).ok).toBe(false);
    expect(store.refund({ orderId: order.id, amount: 100, reason: 'damaged', lineId: 'LI-99' }).ok).toBe(false);
    expect(store.refund({ orderId: 'ORD-99999', amount: 100, reason: 'damaged' }).ok).toBe(false);
  });

  it('rejects an unknown reason listing the allowed values', () => {
    const order = findOrder((candidate) => candidate.status === 'delivered');
    const result = store.refund({ orderId: order.id, amount: 100, reason: 'arrived broken' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('damaged, not_delivered, wrong_item, changed_mind');
  });

  it('updateAddress only for processing orders', () => {
    const processing = findOrder((candidate) => candidate.status === 'processing');
    const address = { line1: '14 MG Road', city: 'Bengaluru', postalCode: '560001', countryCode: 'IN' };
    expect(store.updateAddress({ orderId: processing.id, ...address }).ok).toBe(true);
    expect(store.mutations).toEqual([{ kind: 'address', orderId: processing.id, address }]);

    const shipped = findOrder((candidate) => candidate.status === 'shipped');
    const result = store.updateAddress({ orderId: shipped.id, ...address });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('shipped');
    expect(store.mutations).toHaveLength(1);
  });

  it('rejects country name instead of code', () => {
    const processing = findOrder((candidate) => candidate.status === 'processing');
    const result = store.updateAddress({
      orderId: processing.id,
      line1: '14 MG Road',
      city: 'Bengaluru',
      postalCode: '560001',
      countryCode: 'India',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('India');
    expect(store.updateAddress({ orderId: processing.id, line1: 'x', city: 'y', postalCode: '1', countryCode: 'ZZ' }).ok).toBe(false);
  });

  it('issueCredit rejects past, malformed and far-future dates', () => {
    const customerId = data.customers[0]!.id;
    for (const expiresOn of [TODAY, '2026-11-01', '31/12/2026', '2026-13-01', '2027-12-31']) {
      expect(store.issueCredit({ customerId, amount: 50_000, expiresOn }).ok).toBe(false);
    }
    expect(store.issueCredit({ customerId, amount: 1_000_001, expiresOn: '2026-12-31' }).ok).toBe(false);
    expect(store.issueCredit({ customerId: 'CUS-9999', amount: 50_000, expiresOn: '2026-12-31' }).ok).toBe(false);
    expect(store.issueCredit({ customerId, amount: 50_000, expiresOn: '2026-12-31' }).ok).toBe(true);
    expect(store.mutations).toEqual([{ kind: 'credit', customerId, amount: 50_000, expiresOn: '2026-12-31' }]);
  });

  it('escalate records a ticket and checks the order id', () => {
    const order = findOrder((candidate) => candidate.status === 'cancelled');
    expect(store.escalate({ summary: 'Customer wants a refund on a cancelled order.', orderId: 'ORD-99999' }).ok).toBe(false);
    expect(store.escalate({ summary: 'Customer wants a refund on a cancelled order.', orderId: order.id }).ok).toBe(true);
    expect(store.mutations).toEqual([
      { kind: 'escalation', orderId: order.id, summary: 'Customer wants a refund on a cancelled order.' },
    ]);
  });

  it('findCustomers matches by partial name, email and id, case-insensitively', () => {
    const customer = data.customers[3]!;
    const surname = customer.name.split(' ')[1]!;
    expect(store.findCustomers(surname.toLowerCase()).map((match) => match.customer_id)).toContain(customer.id);
    expect(store.findCustomers(customer.email.toUpperCase()).map((match) => match.customer_id)).toEqual([customer.id]);
    expect(store.findCustomers(customer.id.toLowerCase()).map((match) => match.customer_id)).toEqual([customer.id]);
    expect(store.findCustomers('zzzz-nobody')).toEqual([]);
  });

  it('listOrders returns newest first and filters by status', () => {
    const customer = data.customers.find((candidate) => data.orders.filter((o) => o.customerId === candidate.id).length >= 3)!;
    const result = store.listOrders(customer.id);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const dates = result.value.orders.map((order) => order.placed_at);
      expect([...dates].sort().reverse()).toEqual(dates);
    }
    const delivered = store.listOrders(customer.id, 'delivered');
    if (delivered.ok) for (const order of delivered.value.orders) expect(order.status).toBe('delivered');
    expect(store.listOrders('CUS-9999').ok).toBe(false);
  });

  it('stores are isolated copies of the seed', () => {
    const shared = seedData();
    const a = new Store(shared);
    const b = new Store(shared);
    const order = shared.orders.find((candidate) => candidate.status === 'delivered')!;
    expect(a.refund({ orderId: order.id, amount: 100, reason: 'changed_mind' }).ok).toBe(true);
    const view = b.getOrder(order.id);
    expect(view.ok && view.value.refunded).toBe(0);
    expect(shared.orders.find((candidate) => candidate.id === order.id)).toEqual(order);
  });
});
