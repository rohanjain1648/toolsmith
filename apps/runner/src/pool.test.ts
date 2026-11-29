import { describe, expect, it } from 'vitest';
import { runPool } from './pool';

describe('runPool', () => {
  it('respects concurrency and processes every item once', async () => {
    let inFlight = 0;
    let peak = 0;
    const done: number[] = [];
    await runPool(Array.from({ length: 10 }, (_, i) => i), 3, async (item) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      done.push(item);
      inFlight -= 1;
    });
    expect(peak).toBe(3);
    expect(done.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('keeps going when a worker throws', async () => {
    const done: number[] = [];
    await runPool([1, 2, 3], 2, async (item) => {
      if (item === 2) throw new Error('boom');
      done.push(item);
    });
    expect(done.sort()).toEqual([1, 3]);
  });
});
