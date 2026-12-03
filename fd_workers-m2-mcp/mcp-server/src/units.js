// Unit conversion between the partner API and the tools (docs: m2-units).
// API: integer paisa, integer grams, UTC ISO instants. Tools: rupee strings, kg, PKT "YYYY-MM-DD HH:mm".
import { ToolError } from './errors.js';

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

/** 202750 -> "2027.50", 5 -> "0.05", -5000 -> "-50.00". null/undefined stay null. */
export function rupees(paisa) {
  if (paisa === null || paisa === undefined || paisa === '') return null;
  const n = Number(paisa);
  if (!Number.isFinite(n)) return null;
  const p = Math.round(n);
  const neg = p < 0;
  const a = Math.abs(p);
  return `${neg ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

/** Decimal text of a number without exponent noise ("2027.5", "0.29"). */
function decimalText(v) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    // Shortest round-trip representation is exact for what the caller typed (0.29 -> "0.29").
    let s = String(v);
    if (/e/i.test(s)) s = v.toFixed(20).replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }
  if (typeof v === 'string') return v.trim();
  return null;
}

/** Money input (number or string, at most 2 decimals, not negative) -> integer paisa, exactly. */
export function toPaisa(v, name = 'cod') {
  const s = decimalText(v);
  const m = s === null ? null : /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m)
    throw new ToolError(
      'validation_failed',
      `${name} must be a rupee amount with at most 2 decimals, like "2027.50"`,
    );
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

/** Weight in kg (number or string, at most 3 decimals, above 0) -> integer grams, exactly. */
export function toGrams(v, name = 'weight_kg') {
  const s = decimalText(v);
  const m = s === null ? null : /^(\d+)(?:\.(\d{1,3}))?$/.exec(s);
  const g = m ? Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0')) : 0;
  if (!m || g <= 0)
    throw new ToolError(
      'validation_failed',
      `${name} must be a weight in kg above 0 with at most 3 decimals`,
    );
  return g;
}

/** Whole centimetres, above 0. Accepts numbers or numeric strings. */
export function toCm(v, name) {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : v;
  if (!Number.isInteger(n) || n < 1)
    throw new ToolError('validation_failed', `${name} must be a whole number of cm from 1`);
  return n;
}

/** UTC ISO instant -> PKT "YYYY-MM-DD HH:mm". */
export function pktDateTime(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const d = new Date(t + PKT_OFFSET_MS).toISOString();
  return `${d.slice(0, 10)} ${d.slice(11, 16)}`;
}

/** UTC ISO instant -> PKT "HH:mm". */
export function pktTime(iso) {
  const s = pktDateTime(iso);
  return s ? s.slice(11) : null;
}

export function isDate(s) {
  return (
    typeof s === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s
  );
}

export function requireDate(s, name = 'date') {
  if (!isDate(s)) throw new ToolError('validation_failed', `${name} must be a date YYYY-MM-DD`);
  return s;
}

/** 0 = Sunday, for a YYYY-MM-DD calendar day. */
export function weekdayOf(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** A shipment's work date: next_attempt_date if set, otherwise promised_date. */
export function workDate(s) {
  return s?.next_attempt_date ?? s?.promised_date ?? null;
}

/** Truthy boolean input (true, "true", 1). */
export function bool(v) {
  return v === true || v === 'true' || v === 1 || v === '1';
}
