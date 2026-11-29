const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written as YYYY-MM-DD. */
export function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (match === null) return false;
  const [, year, month, day] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** YYYY-MM-DD plus a number of days (UTC calendar arithmetic). */
export function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** The last day of the month after the given date's month. */
export function endOfNextMonth(isoDate: string): string {
  const [year, month] = isoDate.split('-').map(Number) as [number, number];
  // day 0 of the month after next is the last day of next month
  return new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
}

/** "2026-10-14" → "14 October 2026" */
export function humanDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number) as [number, number, number];
  const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
  return `${day} ${monthName} ${year}`;
}

/** Today's calendar date (YYYY-MM-DD) in a time zone. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** An explicit YYYY-MM-DD override (TOOLSMITH_TODAY), else the real date in `timeZone`. */
export function resolveToday(override: string | undefined, timeZone: string, now: Date = new Date()): string {
  if (override === undefined || override === '') return todayIn(timeZone, now);
  if (!isValidIsoDate(override)) throw new Error(`TOOLSMITH_TODAY must be YYYY-MM-DD (got "${override}")`);
  return override;
}
