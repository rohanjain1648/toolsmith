import { describe, expect, it } from 'vitest';
import { resolveToday, todayIn } from './dates';

describe('today', () => {
  it('is the calendar date in the given time zone', () => {
    // 20:00 UTC is already 01:30 the next day in India
    expect(todayIn('Asia/Kolkata', new Date('2026-11-26T20:00:00Z'))).toBe('2026-11-27');
    expect(todayIn('UTC', new Date('2026-11-26T20:00:00Z'))).toBe('2026-11-26');
  });

  it('uses an explicit override when given, and rejects a malformed one', () => {
    expect(resolveToday('2026-12-01', 'Asia/Kolkata')).toBe('2026-12-01');
    expect(resolveToday(undefined, 'UTC', new Date('2027-01-05T10:00:00Z'))).toBe('2027-01-05');
    expect(() => resolveToday('01/12/2026', 'UTC')).toThrow(/TOOLSMITH_TODAY/);
  });
});
