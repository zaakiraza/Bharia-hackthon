import { pktInstant, addDays } from '../../lib/time.js';
/** UTC instants [start, end) covering PKT dates from..to inclusive. */
export function pktRangeUtc(from, to) {
  return [
    pktInstant(from, '00:00').toISOString(),
    pktInstant(addDays(to, 1), '00:00').toISOString(),
  ];
}
