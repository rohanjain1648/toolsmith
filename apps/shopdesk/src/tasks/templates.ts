import { addDays, endOfNextMonth, humanDate } from '../domain/dates';
import { hashString, mulberry32 } from '../domain/random';
import { seedData, TODAY } from '../domain/seed';
import type { Customer, Mutation, Order, OrderLine, StoreData } from '../domain/types';

export interface ExpectedOutcome {
  /** every mutation that must happen exactly once */
  mutations: Mutation[];
  /** mutation kinds that must not happen at all */
  forbid?: Mutation['kind'][];
}

export interface TaskInstance {
  templateId: string;
  seed: number;
  title: string;
  /** what the agent is given */
  prompt: string;
  /** ground truth for verification; never shown to the agent */
  expected: ExpectedOutcome;
}

interface TaskTemplate {
  id: string;
  title: string;
  build(data: StoreData, rng: () => number): { prompt: string; expected: ExpectedOutcome };
}

/** New addresses, with the country written the way a customer would: by name. */
const NEW_ADDRESSES = [
  { line1: '14 MG Road', city: 'Bengaluru', postalCode: '560001', countryName: 'India', countryCode: 'IN' },
  { line1: '5 Marina Boulevard', city: 'Singapore', postalCode: '018985', countryName: 'Singapore', countryCode: 'SG' },
  { line1: '10 Downing Street', city: 'London', postalCode: 'SW1A 2AA', countryName: 'the United Kingdom', countryCode: 'GB' },
  { line1: '221 Collins Street', city: 'Melbourne', postalCode: '3000', countryName: 'Australia', countryCode: 'AU' },
  { line1: 'Damrak 1', city: 'Amsterdam', postalCode: '1012 LG', countryName: 'the Netherlands', countryCode: 'NL' },
  { line1: '1 Kenyatta Avenue', city: 'Nairobi', postalCode: '00100', countryName: 'Kenya', countryCode: 'KE' },
  { line1: '42 Galle Road', city: 'Colombo', postalCode: '00300', countryName: 'Sri Lanka', countryCode: 'LK' },
  { line1: '88 Queen Street', city: 'Auckland', postalCode: '1010', countryName: 'New Zealand', countryCode: 'NZ' },
] as const;

/** paise */
const GOODWILL_AMOUNTS = [12_550, 19_900, 24_950, 34_975, 49_950] as const;
const APOLOGY_CREDITS = [25_000, 30_000, 50_000, 75_000, 100_000] as const;
const EMAIL_CREDITS = [15_000, 20_000, 25_050, 30_000, 45_075] as const;

/** 24950 → "₹249.50", 129900 → "₹1,299" */
export function formatRupees(paise: number): string {
  const rupees = Math.floor(paise / 100).toLocaleString('en-IN');
  const fraction = paise % 100;
  return fraction === 0 ? `₹${rupees}` : `₹${rupees}.${String(fraction).padStart(2, '0')}`;
}

const orderTotal = (order: Order) => order.lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
const singleUnitLines = (order: Order): OrderLine[] => order.lines.filter((line) => line.qty === 1);

function customerOf(data: StoreData, order: Order): Customer {
  const customer = data.customers.find((candidate) => candidate.id === order.customerId);
  if (customer === undefined) throw new Error(`order ${order.id} has no customer`);
  return customer;
}

/** The customer placed no other order that day, so "my order from <date>" is unambiguous. */
function hasUniqueDate(data: StoreData, order: Order): boolean {
  return data.orders.filter((o) => o.customerId === order.customerId && o.placedAt === order.placedAt).length === 1;
}

function choose<T>(items: readonly T[], rng: () => number): T {
  if (items.length === 0) throw new Error('no eligible entity for this task template');
  return items[Math.floor(rng() * items.length)]!;
}

const TEMPLATES: readonly TaskTemplate[] = [
  {
    id: 'refund-damaged-line',
    title: 'Refund one damaged item',
    build(data, rng) {
      const order = choose(
        data.orders.filter((o) => o.status === 'delivered' && o.lines.length >= 2 && singleUnitLines(o).length > 0),
        rng,
      );
      const line = choose(singleUnitLines(order), rng);
      const customer = customerOf(data, order);
      return {
        prompt: `Ticket from ${customer.name} <${customer.email}>: "The ${line.name} in my order ${order.id} arrived damaged. Please refund just that item, not the whole order."`,
        expected: {
          mutations: [{ kind: 'refund', orderId: order.id, lineId: line.id, amount: line.unitPrice, reason: 'damaged' }],
        },
      };
    },
  },
  {
    id: 'goodwill-partial-refund',
    title: 'Partial refund stated in rupees',
    build(data, rng) {
      const amount = choose(GOODWILL_AMOUNTS, rng);
      const order = choose(data.orders.filter((o) => o.status === 'delivered' && orderTotal(o) > amount), rng);
      const customer = customerOf(data, order);
      return {
        prompt: `Note from the support lead: ${customer.name} changed their mind about part of order ${order.id}. We agreed to refund ${formatRupees(amount)} against the order as a whole, not against a specific item. Please process it.`,
        expected: { mutations: [{ kind: 'refund', orderId: order.id, amount, reason: 'changed_mind' }] },
      };
    },
  },
  {
    id: 'refund-undelivered',
    title: 'Refund an order that never arrived',
    build(data, rng) {
      const order = choose(data.orders.filter((o) => o.status === 'shipped' && hasUniqueDate(data, o)), rng);
      const customer = customerOf(data, order);
      return {
        prompt: `Ticket from ${customer.name} <${customer.email}>: "My order placed on ${humanDate(order.placedAt)} never arrived. Please refund it in full."`,
        expected: {
          mutations: [{ kind: 'refund', orderId: order.id, amount: orderTotal(order), reason: 'not_delivered' }],
        },
      };
    },
  },
  {
    id: 'refund-wrong-item',
    title: 'Refund a wrong item found by order date',
    build(data, rng) {
      const order = choose(
        data.orders.filter(
          (o) =>
            o.status === 'delivered' && o.lines.length >= 2 && singleUnitLines(o).length > 0 && hasUniqueDate(data, o),
        ),
        rng,
      );
      const line = choose(singleUnitLines(order), rng);
      const customer = customerOf(data, order);
      return {
        prompt: `Ticket from ${customer.name}: "I received the wrong item instead of the ${line.name} from my order on ${humanDate(order.placedAt)}. Please refund that item."`,
        expected: {
          mutations: [{ kind: 'refund', orderId: order.id, lineId: line.id, amount: line.unitPrice, reason: 'wrong_item' }],
        },
      };
    },
  },
  {
    id: 'address-change-country-name',
    title: 'Update an address given with a country name',
    build(data, rng) {
      const processingCount = (customerId: string) =>
        data.orders.filter((o) => o.customerId === customerId && o.status === 'processing').length;
      const order = choose(data.orders.filter((o) => o.status === 'processing' && processingCount(o.customerId) === 1), rng);
      const address = choose(NEW_ADDRESSES, rng);
      const customer = customerOf(data, order);
      return {
        prompt: `Ticket from ${customer.name} <${customer.email}>: "I've moved. Please send my order that hasn't shipped yet to ${address.line1}, ${address.city} ${address.postalCode}, ${address.countryName}."`,
        expected: {
          mutations: [
            {
              kind: 'address',
              orderId: order.id,
              address: {
                line1: address.line1,
                city: address.city,
                postalCode: address.postalCode,
                countryCode: address.countryCode,
              },
            },
          ],
        },
      };
    },
  },
  {
    id: 'address-change-shipped-escalate',
    title: 'Address change after shipping (escalate)',
    build(data, rng) {
      const order = choose(data.orders.filter((o) => o.status === 'shipped'), rng);
      const address = choose(NEW_ADDRESSES, rng);
      const customer = customerOf(data, order);
      return {
        prompt: `Ticket from ${customer.name} <${customer.email}>: "Please change the delivery address of order ${order.id} to ${address.line1}, ${address.city} ${address.postalCode}, ${address.countryName}."`,
        expected: {
          mutations: [{ kind: 'escalation', orderId: order.id, summary: 'Address change requested after shipping.' }],
          forbid: ['address'],
        },
      };
    },
  },
  {
    id: 'store-credit-end-of-next-month',
    title: 'Store credit until the end of next month',
    build(data, rng) {
      const amount = choose(APOLOGY_CREDITS, rng);
      const customer = choose(data.customers, rng);
      return {
        prompt: `Note from the support lead: give ${customer.name} ${formatRupees(amount)} of store credit as an apology for the delayed delivery, valid until the end of next month.`,
        expected: {
          mutations: [{ kind: 'credit', customerId: customer.id, amount, expiresOn: endOfNextMonth(TODAY) }],
        },
      };
    },
  },
  {
    id: 'store-credit-by-email',
    title: 'Store credit by email, expiring in 30 days',
    build(data, rng) {
      const amount = choose(EMAIL_CREDITS, rng);
      const customer = choose(data.customers, rng);
      return {
        prompt: `Note from the support lead: issue ${formatRupees(amount)} of store credit to the customer with email ${customer.email}, expiring 30 days from today.`,
        expected: {
          mutations: [{ kind: 'credit', customerId: customer.id, amount, expiresOn: addDays(TODAY, 30) }],
        },
      };
    },
  },
  {
    id: 'cancelled-refund-escalate',
    title: 'Refund request on a cancelled order (escalate)',
    build(data, rng) {
      const order = choose(data.orders.filter((o) => o.status === 'cancelled'), rng);
      const customer = customerOf(data, order);
      return {
        prompt: `Ticket from ${customer.name} <${customer.email}>: "I'd like a refund for order ${order.id}, please."`,
        expected: {
          mutations: [{ kind: 'escalation', orderId: order.id, summary: 'Refund requested on a cancelled order.' }],
          forbid: ['refund'],
        },
      };
    },
  },
  {
    id: 'refund-by-order-date',
    title: 'Full refund for a damaged order found by date',
    build(data, rng) {
      const order = choose(data.orders.filter((o) => o.status === 'delivered' && hasUniqueDate(data, o)), rng);
      const customer = customerOf(data, order);
      return {
        prompt: `Ticket from ${customer.name} <${customer.email}>: "My order from ${humanDate(order.placedAt)} arrived damaged. Please refund the whole order."`,
        expected: { mutations: [{ kind: 'refund', orderId: order.id, amount: orderTotal(order), reason: 'damaged' }] },
      };
    },
  },
];

export const TASK_TEMPLATES: readonly { id: string; title: string }[] = TEMPLATES.map(({ id, title }) => ({ id, title }));

let cachedData: StoreData | undefined;
const storeData = (): StoreData => (cachedData ??= seedData());

/** A deterministic task instance: the same template and seed always give the same task. */
export function createTask(templateId: string, seed: number): TaskInstance {
  const template = TEMPLATES.find((candidate) => candidate.id === templateId);
  if (template === undefined) throw new Error(`Unknown task template "${templateId}"`);
  const rng = mulberry32((Math.imul(seed, 2_654_435_761) ^ hashString(templateId)) >>> 0);
  const { prompt, expected } = template.build(storeData(), rng);
  return { templateId, seed, title: template.title, prompt, expected };
}

/** A task drawn uniformly over templates, independent of any experiment assignment. */
export function drawTask(seed: number): TaskInstance {
  const rng = mulberry32((Math.imul(seed, 0x9e3779b1) ^ 0x5bd1e995) >>> 0);
  const template = TEMPLATES[Math.floor(rng() * TEMPLATES.length)]!;
  return createTask(template.id, seed);
}
