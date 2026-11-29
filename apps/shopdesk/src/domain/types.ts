export const ORDER_STATUSES = ['processing', 'shipped', 'delivered', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const REFUND_REASONS = ['damaged', 'not_delivered', 'wrong_item', 'changed_mind'] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

export interface Customer {
  id: string;
  name: string;
  email: string;
  city: string;
}

export interface OrderLine {
  id: string;
  sku: string;
  name: string;
  qty: number;
  /** price of one unit in paise */
  unitPrice: number;
}

export interface Address {
  line1: string;
  city: string;
  postalCode: string;
  countryCode: string;
}

export interface RefundRecord {
  lineId?: string;
  /** paise */
  amount: number;
  reason: RefundReason;
}

export interface Order {
  id: string;
  customerId: string;
  /** YYYY-MM-DD */
  placedAt: string;
  status: OrderStatus;
  lines: OrderLine[];
  shipping: Address;
  refunds: RefundRecord[];
}

export interface StoreData {
  customers: Customer[];
  orders: Order[];
}

/** A change an agent made to the store; what task verification inspects. */
export type Mutation =
  | { kind: 'refund'; orderId: string; lineId?: string; amount: number; reason: RefundReason }
  | { kind: 'address'; orderId: string; address: Address }
  | { kind: 'credit'; customerId: string; amount: number; expiresOn: string }
  | { kind: 'escalation'; orderId?: string; summary: string };

export type Result<T> = { ok: true; value: T } | { ok: false; message: string };
