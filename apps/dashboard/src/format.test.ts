import { describe, expect, it } from 'vitest';
import { chance, interval, num, pct, shortId, signedPct } from './format';

describe('format', () => {
  it('pct', () => {
    expect(pct(0.734)).toBe('73.4%');
    expect(pct(1)).toBe('100.0%');
    expect(pct(null)).toBe('—');
    expect(pct(-0)).toBe('0.0%');
  });

  it('signedPct uses a real minus sign and no sign at zero', () => {
    expect(signedPct(0.25)).toBe('+25.0%');
    expect(signedPct(-0.031)).toBe('−3.1%');
    expect(signedPct(0)).toBe('0.0%');
    expect(signedPct(-0.0001)).toBe('0.0%');
    expect(signedPct(null)).toBe('—');
  });

  it('interval', () => {
    expect(interval(-0.031, 0.124)).toBe('−3.1% to +12.4%');
    expect(interval(null, 0.1)).toBe('—');
  });

  it('chance', () => {
    expect(chance(0.971)).toBe('97.1%');
    expect(chance(0.99996)).toBe('>99.9%');
    expect(chance(0.00004)).toBe('<0.1%');
    expect(chance(null)).toBe('—');
  });

  it('num groups thousands and trims small values', () => {
    expect(num(1234.5)).toBe('1,235');
    expect(num(2.345)).toBe('2.35');
    expect(num(0)).toBe('0');
    expect(num(null)).toBe('—');
  });

  it('shortId keeps runs readable', () => {
    expect(shortId('run-3f2a9c1e-77aa-4a3b-9d3e-1b2c3d4e5f60')).toBe('run-3f2a9c');
    expect(shortId('a60b02ad-1475-43f0-a521-0f497b64d167')).toBe('a60b02');
  });
});
