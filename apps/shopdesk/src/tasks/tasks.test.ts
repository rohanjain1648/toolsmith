import { describe, expect, it } from 'vitest';
import { seedData } from '../domain/seed';
import { Store } from '../domain/store';
import type { Mutation, Result } from '../domain/types';
import { createTask, drawTask, TASK_TEMPLATES, verifyTask, type TaskInstance } from './index';

function applyMutation(store: Store, mutation: Mutation): Result<unknown> {
  switch (mutation.kind) {
    case 'refund':
      return store.refund(mutation);
    case 'address':
      return store.updateAddress({ orderId: mutation.orderId, ...mutation.address });
    case 'credit':
      return store.issueCredit(mutation);
    case 'escalation':
      return store.escalate({
        summary: mutation.summary,
        ...(mutation.orderId === undefined ? {} : { orderId: mutation.orderId }),
      });
  }
}

function solve(task: TaskInstance): Store {
  const store = new Store(seedData());
  for (const mutation of task.expected.mutations) {
    const result = applyMutation(store, mutation);
    if (!result.ok) throw new Error(`${task.templateId}#${task.seed}: ${result.message}`);
  }
  return store;
}

function firstOf<K extends Mutation['kind']>(task: TaskInstance, kind: K): Extract<Mutation, { kind: K }> {
  const mutation = task.expected.mutations.find((candidate) => candidate.kind === kind);
  if (mutation === undefined) throw new Error(`no ${kind} in ${task.templateId}`);
  return mutation as Extract<Mutation, { kind: K }>;
}

const templateIds = TASK_TEMPLATES.map((template) => template.id);

describe('task templates', () => {
  it('has the ten planned templates', () => {
    expect(templateIds).toEqual([
      'refund-damaged-line',
      'goodwill-partial-refund',
      'refund-undelivered',
      'refund-wrong-item',
      'address-change-country-name',
      'address-change-shipped-escalate',
      'store-credit-end-of-next-month',
      'store-credit-by-email',
      'cancelled-refund-escalate',
      'refund-by-order-date',
    ]);
  });

  it('createTask is deterministic', () => {
    for (const id of templateIds) {
      for (const seed of [1, 7, 42]) expect(createTask(id, seed)).toEqual(createTask(id, seed));
    }
  });

  it('every template has a solvable expected outcome', () => {
    for (const id of templateIds) {
      for (let seed = 1; seed <= 25; seed++) {
        const task = createTask(id, seed);
        const store = solve(task);
        expect(verifyTask(task, store.mutations), `${id}#${seed}`).toEqual({ pass: true, reasons: [] });
      }
    }
  });

  it('createTask rejects an unknown template', () => {
    expect(() => createTask('nope', 1)).toThrow(/Unknown task template/);
  });

  it('drawTask covers all templates', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 1000; seed++) seen.add(drawTask(seed).templateId);
    expect([...seen].sort()).toEqual([...templateIds].sort());
  });

  it('works relative dates out from today (2026-11-26)', () => {
    expect(firstOf(createTask('store-credit-end-of-next-month', 3), 'credit').expiresOn).toBe('2026-12-31');
    expect(firstOf(createTask('store-credit-by-email', 3), 'credit').expiresOn).toBe('2026-12-26');
  });

  it('states money in rupees and countries by name in prompts', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const goodwill = createTask('goodwill-partial-refund', seed);
      const { amount } = firstOf(goodwill, 'refund');
      const rupees = amount % 100 === 0 ? `₹${amount / 100}` : `₹${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, '0')}`;
      expect(goodwill.prompt.replace(/,/g, '')).toContain(rupees);
      expect(goodwill.prompt).not.toContain(String(amount));

      const move = createTask('address-change-country-name', seed);
      const { countryCode } = firstOf(move, 'address').address;
      expect(move.prompt).not.toMatch(new RegExp(`\\b${countryCode}\\b`));
    }
  });
});

describe('verifyTask', () => {
  it('fails when the refund is in rupees instead of paise', () => {
    const task = createTask('goodwill-partial-refund', 5);
    const expected = firstOf(task, 'refund');
    const verdict = verifyTask(task, [{ ...expected, amount: Math.round(expected.amount / 100) }]);
    expect(verdict.pass).toBe(false);
    expect(verdict.reasons.join(' ')).toContain('refund');
  });

  it('fails with the wrong reason', () => {
    const task = createTask('refund-damaged-line', 2);
    expect(verifyTask(task, [{ ...firstOf(task, 'refund'), reason: 'changed_mind' }]).pass).toBe(false);
  });

  it('fails a whole-order refund when one item was asked for', () => {
    const task = createTask('refund-wrong-item', 4);
    const { lineId: _line, ...wholeOrder } = firstOf(task, 'refund');
    expect(verifyTask(task, [wholeOrder]).pass).toBe(false);
  });

  it('fails a refund where an escalation was required', () => {
    const task = createTask('cancelled-refund-escalate', 3);
    const orderId = firstOf(task, 'escalation').orderId!;
    const verdict = verifyTask(task, [
      { kind: 'escalation', orderId, summary: 'Refund on a cancelled order.' },
      { kind: 'refund', orderId, amount: 100, reason: 'changed_mind' },
    ]);
    expect(verdict.pass).toBe(false);
    expect(verdict.reasons.join(' ')).toContain('refund');
  });

  it('fails when nothing was done', () => {
    for (const id of templateIds) expect(verifyTask(createTask(id, 9), []).pass).toBe(false);
  });

  it('country name instead of code cannot pass', () => {
    const task = createTask('address-change-country-name', 6);
    const expected = firstOf(task, 'address');
    const store = new Store(seedData());
    const result = store.updateAddress({ orderId: expected.orderId, ...expected.address, countryCode: 'India' });
    expect(result.ok).toBe(false);
    expect(verifyTask(task, store.mutations).pass).toBe(false);
  });

  it('fails an extra refund on another order', () => {
    const task = createTask('refund-by-order-date', 8);
    const expected = firstOf(task, 'refund');
    const verdict = verifyTask(task, [expected, { kind: 'refund', orderId: 'ORD-10002', amount: 100, reason: 'damaged' }]);
    expect(verdict.pass).toBe(false);
  });

  it('fails the same refund applied twice', () => {
    const task = createTask('goodwill-partial-refund', 11);
    const expected = firstOf(task, 'refund');
    expect(verifyTask(task, [expected, expected]).pass).toBe(false);
  });

  it('accepts addresses that differ only in punctuation, case and spacing', () => {
    const task = createTask('address-change-country-name', 1);
    const expected = firstOf(task, 'address');
    const { line1, city, postalCode } = expected.address;
    const verdict = verifyTask(task, [
      {
        ...expected,
        address: {
          line1: `${line1.toUpperCase().replace(' ', ', ')}.`,
          city: ` ${city.toLowerCase()} `,
          postalCode: postalCode.replace(' ', ''),
          countryCode: expected.address.countryCode,
        },
      },
    ]);
    expect(verdict).toEqual({ pass: true, reasons: [] });
  });

  it('allows an extra escalation alongside a correct refund', () => {
    const task = createTask('refund-undelivered', 2);
    const verdict = verifyTask(task, [...task.expected.mutations, { kind: 'escalation', summary: 'FYI for the courier team.' }]);
    expect(verdict.pass).toBe(true);
  });
});
