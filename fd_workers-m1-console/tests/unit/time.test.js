import { describe, it, expect } from 'vitest';
import {
  pktParts,
  pktInstant,
  Calendar,
  addDays,
  weekStart,
  isValidTime,
} from '../../server/lib/time.js';

describe('time', () => {
  it('converts to PKT', () => {
    expect(pktParts('2026-12-09T06:59:00Z')).toMatchObject({
      date: '2026-12-09',
      hour: 11,
      minute: 59,
      weekday: 3,
    });
    expect(pktParts('2026-12-08T19:30:00Z')).toMatchObject({
      date: '2026-12-09',
      hour: 0,
      minute: 30,
    });
    expect(pktInstant('2026-12-09', '12:00').toISOString()).toBe('2026-12-09T07:00:00.000Z');
  });
  it('helpers', () => {
    expect(weekStart('2026-12-13')).toBe('2026-12-07');
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(isValidTime('24:00')).toBe(false);
    expect(isValidTime('00:00')).toBe(true);
  });
});
