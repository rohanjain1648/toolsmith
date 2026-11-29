import type { Mutation } from '../domain/types';
import type { TaskInstance } from './templates';

export interface Verdict {
  pass: boolean;
  reasons: string[];
}

/** Lower-case words and digits only, so "14, MG Road." equals "14 mg road". */
const normaliseText = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const normalisePostal = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');

function matches(expected: Mutation, actual: Mutation): boolean {
  switch (expected.kind) {
    case 'refund':
      return (
        actual.kind === 'refund' &&
        actual.orderId === expected.orderId &&
        actual.amount === expected.amount &&
        actual.reason === expected.reason &&
        (actual.lineId ?? null) === (expected.lineId ?? null)
      );
    case 'address':
      return (
        actual.kind === 'address' &&
        actual.orderId === expected.orderId &&
        normaliseText(actual.address.line1) === normaliseText(expected.address.line1) &&
        normaliseText(actual.address.city) === normaliseText(expected.address.city) &&
        normalisePostal(actual.address.postalCode) === normalisePostal(expected.address.postalCode) &&
        actual.address.countryCode === expected.address.countryCode
      );
    case 'credit':
      return (
        actual.kind === 'credit' &&
        actual.customerId === expected.customerId &&
        actual.amount === expected.amount &&
        actual.expiresOn === expected.expiresOn
      );
    case 'escalation':
      return actual.kind === 'escalation' && (expected.orderId === undefined || actual.orderId === expected.orderId);
  }
}

function describe(mutation: Mutation): string {
  switch (mutation.kind) {
    case 'refund':
      return `refund of ${mutation.amount} on ${mutation.orderId}${mutation.lineId ? ` line ${mutation.lineId}` : ''} (${mutation.reason})`;
    case 'address':
      return `address change on ${mutation.orderId} to ${mutation.address.line1}, ${mutation.address.city} ${mutation.address.postalCode} ${mutation.address.countryCode}`;
    case 'credit':
      return `store credit of ${mutation.amount} for ${mutation.customerId} until ${mutation.expiresOn}`;
    case 'escalation':
      return `escalation${mutation.orderId ? ` for ${mutation.orderId}` : ''}`;
  }
}

/**
 * A task passes when every expected mutation happened exactly once, no
 * forbidden kind happened, and no other refund, address change or store credit
 * was made. Extra escalations are allowed: they cost a human's time, not money.
 */
export function verifyTask(task: TaskInstance, mutations: readonly Mutation[]): Verdict {
  const reasons: string[] = [];
  const accounted = new Set<number>();

  for (const expected of task.expected.mutations) {
    const hits = mutations.flatMap((mutation, index) => (matches(expected, mutation) ? [index] : []));
    if (hits.length === 0) reasons.push(`missing ${describe(expected)}`);
    if (hits.length > 1) reasons.push(`${describe(expected)} was applied ${hits.length} times`);
    for (const index of hits) accounted.add(index);
  }

  const forbidden = new Set(task.expected.forbid ?? []);
  for (const kind of forbidden) {
    if (mutations.some((mutation) => mutation.kind === kind)) reasons.push(`no ${kind} should be made for this request`);
  }

  mutations.forEach((mutation, index) => {
    if (accounted.has(index) || mutation.kind === 'escalation' || forbidden.has(mutation.kind)) return;
    reasons.push(`unexpected ${describe(mutation)}`);
  });

  return { pass: reasons.length === 0, reasons };
}
