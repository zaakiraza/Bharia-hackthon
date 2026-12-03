// Money helpers. Every amount is an integer number of paisa (1 PKR = 100 paisa).
// Handbook section 1 and 6.2: calculate in whole paisa, round half-up at each percentage step.

export const PAISA_PER_RUPEE = 100;

export function assertPaisa(v, name = 'amount') {
  if (!Number.isInteger(v))
    throw new TypeError(`${name} must be a whole number of paisa, got ${v}`);
  return v;
}

/** Percentage of an amount. `bp` is basis points (1600 = 16%). Half-up to the nearest paisa. */
export function pct(paisa, bp) {
  assertPaisa(paisa);
  if (!Number.isInteger(bp)) throw new TypeError(`basis points must be an integer, got ${bp}`);
  // Integer math only: half-up (away from zero) to the nearest paisa. No float error.
  const prod = paisa * bp;
  const q = Math.floor((Math.abs(prod) + 5000) / 10000);
  return prod < 0 ? -q : q;
}

/** Sum a list of paisa amounts. */
export function sum(list) {
  let t = 0;
  for (const v of list) t += assertPaisa(v);
  return t;
}

/** "1234.5" / "1,234.50" / 1234.5 -> 123450 paisa, parsed as text so no float error creeps in. */
export function parseRupees(input) {
  if (input === null || input === undefined || input === '') return null;
  const s = String(input).replace(/,/g, '').trim();
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new RangeError(`not a rupee amount: ${input}`);
  const paisa = Number(m[2]) * 100 + Number((m[3] || '0').padEnd(2, '0'));
  return m[1] ? -paisa : paisa;
}

/** 123450 -> "1,234.50" */
export function formatRupees(paisa) {
  assertPaisa(paisa);
  const neg = paisa < 0;
  const a = Math.abs(paisa);
  const rupees = Math.floor(a / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const p = String(a % 100).padStart(2, '0');
  return `${neg ? '-' : ''}${rupees}.${p}`;
}

/** Split an amount into n parts that add back up exactly (first parts get the extra paisa). */
export function allocate(paisa, n) {
  assertPaisa(paisa);
  const base = Math.trunc(paisa / n);
  let rest = paisa - base * n;
  return Array.from({ length: n }, () => {
    if (rest > 0) {
      rest--;
      return base + 1;
    }
    return base;
  });
}
