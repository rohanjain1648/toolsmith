import { addDays, isValidIsoDate } from './dates';
import { CURRENCY, TODAY } from './seed';
import {
  REFUND_REASONS,
  type Address,
  type Customer,
  type Mutation,
  type Order,
  type OrderStatus,
  type RefundReason,
  type Result,
  type StoreData,
} from './types';

/** Largest store credit in paise (₹10,000). */
export const STORE_CREDIT_LIMIT = 1_000_000;
export const MAX_CREDIT_DAYS = 365;
const MAX_MATCHES = 5;

/** ISO 3166-1 alpha-2 codes ShopDesk ships to. */
export const COUNTRY_CODES: ReadonlySet<string> = new Set([
  'AE', 'AU', 'BD', 'BR', 'CA', 'CH', 'DE', 'ES', 'FR', 'GB', 'GH', 'ID', 'IE', 'IN', 'IT', 'JP', 'KE', 'LK',
  'MX', 'MY', 'NG', 'NL', 'NP', 'NZ', 'PH', 'SE', 'SG', 'TH', 'US', 'ZA',
]);

export interface CustomerView {
  customer_id: string;
  name: string;
  email: string;
  city: string;
}

export interface OrderSummaryView {
  order_id: string;
  placed_at: string;
  status: OrderStatus;
  total: number;
  currency: string;
  items: string[];
}

export interface OrderView {
  order_id: string;
  customer_id: string;
  placed_at: string;
  status: OrderStatus;
  currency: string;
  lines: { line_id: string; sku: string; name: string; qty: number; unit_price: number; line_total: number; refunded: number }[];
  total: number;
  refunded: number;
  refundable: number;
  shipping_address: { line1: string; city: string; postal_code: string; country_code: string };
}

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = <T>(message: string): Result<T> => ({ ok: false, message });

const lineTotal = (line: { qty: number; unitPrice: number }) => line.qty * line.unitPrice;
const orderTotal = (order: Order) => order.lines.reduce((sum, line) => sum + lineTotal(line), 0);
const refundedOn = (order: Order, lineId?: string) =>
  order.refunds.filter((refund) => lineId === undefined || refund.lineId === lineId).reduce((sum, r) => sum + r.amount, 0);

/**
 * One session's private copy of the ShopDesk store. Every successful change is
 * appended to `mutations`, which is what task verification inspects.
 */
export class Store {
  readonly mutations: Mutation[] = [];
  private readonly customers: Map<string, Customer>;
  private readonly orders: Map<string, Order>;
  private sequence = 1000;

  constructor(data: StoreData) {
    const copy = structuredClone(data);
    this.customers = new Map(copy.customers.map((customer) => [customer.id, customer]));
    this.orders = new Map(copy.orders.map((order) => [order.id, order]));
  }

  findCustomers(query: string): CustomerView[] {
    const needle = query.trim().toLowerCase();
    if (needle === '') return [];
    const matches = /^cus-\d{4}$/.test(needle)
      ? [...this.customers.values()].filter((customer) => customer.id.toLowerCase() === needle)
      : [...this.customers.values()].filter((customer) => {
          const haystack = `${customer.name} ${customer.email}`.toLowerCase();
          return needle.split(/\s+/).every((token) => haystack.includes(token));
        });
    return matches
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MAX_MATCHES)
      .map((customer) => ({ customer_id: customer.id, name: customer.name, email: customer.email, city: customer.city }));
  }

  listOrders(customerId: string, status?: OrderStatus): Result<{ customer_id: string; orders: OrderSummaryView[] }> {
    if (!this.customers.has(customerId)) return fail(`No customer with customer_id ${customerId}.`);
    const orders = [...this.orders.values()]
      .filter((order) => order.customerId === customerId && (status === undefined || order.status === status))
      .sort((a, b) => (a.placedAt === b.placedAt ? b.id.localeCompare(a.id) : b.placedAt.localeCompare(a.placedAt)))
      .map((order) => ({
        order_id: order.id,
        placed_at: order.placedAt,
        status: order.status,
        total: orderTotal(order),
        currency: CURRENCY,
        items: order.lines.map((line) => (line.qty > 1 ? `${line.name} ×${line.qty}` : line.name)),
      }));
    return ok({ customer_id: customerId, orders });
  }

  getOrder(orderId: string): Result<OrderView> {
    const order = this.orders.get(orderId);
    return order === undefined ? fail(`Order ${orderId} not found.`) : ok(this.view(order));
  }

  refund(input: { orderId: string; amount: number; reason: string; lineId?: string }): Result<{
    refund_id: string;
    order_id: string;
    line_id?: string;
    amount: number;
    currency: string;
    reason: RefundReason;
    refundable_remaining: number;
  }> {
    const order = this.orders.get(input.orderId);
    if (order === undefined) return fail(`Order ${input.orderId} not found.`);
    if (!(REFUND_REASONS as readonly string[]).includes(input.reason)) {
      return fail(`Invalid reason "${input.reason}". Allowed values: ${REFUND_REASONS.join(', ')}.`);
    }
    const reason = input.reason as RefundReason;

    if (order.status === 'cancelled') {
      return fail(`Order ${order.id} is cancelled and cannot be refunded. Use escalate_to_human for exceptions.`);
    }
    if (order.status === 'processing') {
      return fail(`Order ${order.id} has not shipped yet and cannot be refunded. Use escalate_to_human for exceptions.`);
    }
    if (order.status === 'shipped' && reason !== 'not_delivered') {
      return fail(`Order ${order.id} is still in transit; only reason not_delivered is allowed for shipped orders.`);
    }
    if (order.status === 'delivered' && reason === 'not_delivered') {
      return fail(`Order ${order.id} is marked delivered; reason not_delivered is not allowed.`);
    }

    const orderBalance = orderTotal(order) - refundedOn(order);
    let balance = orderBalance;
    let target = order.id;
    if (input.lineId !== undefined) {
      const line = order.lines.find((candidate) => candidate.id === input.lineId);
      if (line === undefined) return fail(`Line ${input.lineId} not found on order ${order.id}.`);
      balance = Math.min(orderBalance, lineTotal(line) - refundedOn(order, line.id));
      target = `line ${line.id} of ${order.id}`;
    }
    if (input.amount > balance) {
      return fail(`Amount ${input.amount} exceeds the refundable balance of ${balance} on ${target}.`);
    }

    order.refunds.push({ ...(input.lineId === undefined ? {} : { lineId: input.lineId }), amount: input.amount, reason });
    this.mutations.push({
      kind: 'refund',
      orderId: order.id,
      ...(input.lineId === undefined ? {} : { lineId: input.lineId }),
      amount: input.amount,
      reason,
    });
    return ok({
      refund_id: this.nextId('RF'),
      order_id: order.id,
      ...(input.lineId === undefined ? {} : { line_id: input.lineId }),
      amount: input.amount,
      currency: CURRENCY,
      reason,
      refundable_remaining: orderTotal(order) - refundedOn(order),
    });
  }

  updateAddress(input: { orderId: string } & Address): Result<OrderView> {
    const order = this.orders.get(input.orderId);
    if (order === undefined) return fail(`Order ${input.orderId} not found.`);
    if (order.status === 'cancelled') return fail(`Order ${order.id} is cancelled.`);
    if (order.status !== 'processing') {
      return fail(`Order ${order.id} has already shipped; its address can no longer be changed.`);
    }
    const countryCode = input.countryCode.trim().toUpperCase();
    if (!COUNTRY_CODES.has(countryCode)) return fail(`Invalid country_code "${input.countryCode}".`);

    const address: Address = {
      line1: input.line1.trim(),
      city: input.city.trim(),
      postalCode: input.postalCode.trim(),
      countryCode,
    };
    order.shipping = address;
    this.mutations.push({ kind: 'address', orderId: order.id, address: { ...address } });
    return ok(this.view(order));
  }

  issueCredit(input: { customerId: string; amount: number; expiresOn: string }): Result<{
    credit_id: string;
    customer_id: string;
    amount: number;
    currency: string;
    expires_on: string;
  }> {
    if (!this.customers.has(input.customerId)) return fail(`No customer with customer_id ${input.customerId}.`);
    if (input.amount > STORE_CREDIT_LIMIT) {
      return fail(`Amount ${input.amount} exceeds the store credit limit of ${STORE_CREDIT_LIMIT}.`);
    }
    if (!isValidIsoDate(input.expiresOn)) return fail(`Invalid expires_on "${input.expiresOn}".`);
    if (input.expiresOn <= TODAY) return fail(`expires_on must be after ${TODAY}.`);
    if (input.expiresOn > addDays(TODAY, MAX_CREDIT_DAYS)) {
      return fail(`expires_on must be within ${MAX_CREDIT_DAYS} days of ${TODAY}.`);
    }
    this.mutations.push({ kind: 'credit', customerId: input.customerId, amount: input.amount, expiresOn: input.expiresOn });
    return ok({
      credit_id: this.nextId('SC'),
      customer_id: input.customerId,
      amount: input.amount,
      currency: CURRENCY,
      expires_on: input.expiresOn,
    });
  }

  escalate(input: { summary: string; orderId?: string }): Result<{ ticket_id: string; status: 'queued'; order_id?: string }> {
    if (input.orderId !== undefined && !this.orders.has(input.orderId)) return fail(`Order ${input.orderId} not found.`);
    const summary = input.summary.trim();
    this.mutations.push({ kind: 'escalation', ...(input.orderId === undefined ? {} : { orderId: input.orderId }), summary });
    return ok({
      ticket_id: this.nextId('ESC'),
      status: 'queued',
      ...(input.orderId === undefined ? {} : { order_id: input.orderId }),
    });
  }

  private view(order: Order): OrderView {
    const total = orderTotal(order);
    const refunded = refundedOn(order);
    return {
      order_id: order.id,
      customer_id: order.customerId,
      placed_at: order.placedAt,
      status: order.status,
      currency: CURRENCY,
      lines: order.lines.map((line) => ({
        line_id: line.id,
        sku: line.sku,
        name: line.name,
        qty: line.qty,
        unit_price: line.unitPrice,
        line_total: lineTotal(line),
        refunded: refundedOn(order, line.id),
      })),
      total,
      refunded,
      refundable: total - refunded,
      shipping_address: {
        line1: order.shipping.line1,
        city: order.shipping.city,
        postal_code: order.shipping.postalCode,
        country_code: order.shipping.countryCode,
      },
    };
  }

  private nextId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}-${this.sequence}`;
  }
}
