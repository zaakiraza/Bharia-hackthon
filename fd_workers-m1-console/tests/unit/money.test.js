import { describe, it, expect } from 'vitest';
import { pct, parseRupees, formatRupees, allocate, sum } from '../../server/lib/money.js';

describe('money', () => {
  it('pct rounds half up to the paisa', () => {
    expect(pct(25000, 1200)).toBe(3000);
    expect(pct(25200, 1600)).toBe(4032);
    expect(pct(1005, 5000)).toBe(503);
    expect(pct(333, 1600)).toBe(53);
    expect(pct(-1005, 5000)).toBe(-503);
  });
  it('rejects non-integer paisa', () => {
    expect(() => pct(10.5, 100)).toThrow();
    expect(() => sum([1, 2.5])).toThrow();
  });
  it('parses rupees as text', () => {
    expect(parseRupees('1,234.5')).toBe(123450);
    expect(parseRupees('0.1')).toBe(10);
    expect(parseRupees('19.99')).toBe(1999);
    expect(parseRupees('')).toBe(null);
    expect(() => parseRupees('12.345')).toThrow();
  });
  it('formats', () => {
    expect(formatRupees(123450)).toBe('1,234.50');
    expect(formatRupees(-5)).toBe('-0.05');
  });
  it('allocates exactly', () => {
    expect(allocate(100, 3)).toEqual([34, 33, 33]);
    expect(sum(allocate(1001, 7))).toBe(1001);
  });
  it('handbook worked example', () => {
    const base = 25000,
      fuel = pct(base, 1200),
      disc = pct(base + fuel, 1000),
      taxable = base + fuel - disc,
      tax = pct(taxable, 1600);
    expect(taxable + tax).toBe(29232);
  });
});
