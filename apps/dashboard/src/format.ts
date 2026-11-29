const MINUS = '−';
const DASH = '—';

const fixed1 = (value: number) => Math.abs(value * 100).toFixed(1);

export function pct(value: number | null | undefined): string {
  if (value === null || value === undefined) return DASH;
  return `${fixed1(value) === '0.0' ? '0.0' : (value < 0 ? MINUS : '') + fixed1(value)}%`;
}

export function signedPct(value: number | null | undefined): string {
  if (value === null || value === undefined) return DASH;
  const digits = fixed1(value);
  if (digits === '0.0') return '0.0%';
  return `${value > 0 ? '+' : MINUS}${digits}%`;
}

export function interval(low: number | null | undefined, high: number | null | undefined): string {
  if (low === null || low === undefined || high === null || high === undefined) return DASH;
  return `${signedPct(low)} to ${signedPct(high)}`;
}

export function chance(value: number | null | undefined): string {
  if (value === null || value === undefined) return DASH;
  if (value > 0.999) return '>99.9%';
  if (value < 0.001) return '<0.1%';
  return `${(value * 100).toFixed(1)}%`;
}

export function num(value: number | null | undefined): string {
  if (value === null || value === undefined) return DASH;
  if (Math.abs(value) >= 100) return Math.round(value).toLocaleString('en-US');
  return String(Number(value.toFixed(2)));
}

/** "run-3f2a9c1e-…" → "run-3f2a9c"; a bare UUID → its first 6 characters. */
export function shortId(identity: string): string {
  const match = /^([a-z]+-)?([0-9a-f]{6})/i.exec(identity);
  return match ? `${match[1] ?? ''}${match[2]}` : identity.slice(0, 10);
}
