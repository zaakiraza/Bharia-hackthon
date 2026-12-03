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
  it('calendar', () => {
    const c = new Calendar(['2026-12-25']);
    expect(c.isWorkingDay('2026-12-13')).toBe(false); // Sunday
    expect(c.nextWorkingDay('2026-12-12')).toBe('2026-12-14');
    expect(c.nextWorkingDay('2026-12-24')).toBe('2026-12-26');
    expect(c.workingDaysInRange('2026-12-21', '2026-12-27')).toBe(5);
  });
  it('business minutes skip nights, Sundays and holidays', () => {
    const c = new Calendar(['2026-12-25']);
    expect(c.addBusinessMinutes(pktInstant('2026-12-12', '16:00'), 240).toISOString()).toBe(
      pktInstant('2026-12-14', '11:00').toISOString(),
    );
    expect(c.addBusinessMinutes(pktInstant('2026-12-24', '20:00'), 60).toISOString()).toBe(
      pktInstant('2026-12-26', '10:00').toISOString(),
    );
    expect(
      c.businessMinutesBetween(
        pktInstant('2026-12-12', '17:00'),
        pktInstant('2026-12-14', '10:00'),
      ),
    ).toBe(120);
  });
  it('helpers', () => {
    expect(weekStart('2026-12-13')).toBe('2026-12-07');
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(isValidTime('24:00')).toBe(false);
    expect(isValidTime('00:00')).toBe(true);
  });
});
