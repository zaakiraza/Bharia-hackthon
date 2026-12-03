// Display helpers. All dates and times are shown in PKT.
export function rupees(paisa) {
  if (paisa === null || paisa === undefined) return '';
  const neg = paisa < 0,
    a = Math.abs(paisa);
  const r = Math.floor(a / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${r}.${String(a % 100).padStart(2, '0')}`;
}

/** "1,234.50" -> 123450. Returns NaN when not a valid amount. */
export function toPaisa(text) {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(
    String(text ?? '')
      .replace(/,/g, '')
      .trim(),
  );
  if (!m) return NaN;
  return Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
}

const PKT = 5 * 60 * 60000;
function pkt(iso) {
  return new Date(Date.parse(iso) + PKT);
}
export function dateTime(iso) {
  if (!iso) return '';
  const d = pkt(iso);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)}`;
}
export function time(iso) {
  return iso ? pkt(iso).toISOString().slice(11, 16) : '';
}
export function date(iso) {
  return iso ? (iso.length === 10 ? iso : pkt(iso).toISOString().slice(0, 10)) : '';
}
export function todayPkt() {
  return pkt(new Date().toISOString()).toISOString().slice(0, 10);
}
export function addDays(d, n) {
  return new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
}
export function mondayOf(d) {
  const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
  return addDays(d, wd === 0 ? -6 : 1 - wd);
}
export function kg(g) {
  return g === null || g === undefined ? '' : `${(g / 1000).toFixed(g % 1000 ? 2 : 0)} kg`;
}
export function litres(cm3) {
  return `${Math.round(cm3 / 1000)} L`;
}
export function label(s) {
  return String(s ?? '')
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());
}
export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
export const ZONES = ['north', 'south', 'east', 'west', 'central'];
export const STATUSES = [
  'booked',
  'assigned',
  'out_for_delivery',
  'attempted',
  'delivered',
  'return_to_origin',
  'returned',
  'cancelled',
];
