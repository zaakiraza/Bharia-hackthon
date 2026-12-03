// Shifts, leave and availability. Handbook section 10.
import { pktParts, addDays, timeToMinutes, weekday, daysBetween } from '../../lib/time.js';

/** Minutes of a shift's end, where an end at or before the start means the next day (crosses midnight). */
export function shiftSpan(sh) {
  const start = timeToMinutes(sh.start_time);
  let end = timeToMinutes(sh.end_time);
  if (end <= start) end += 1440;
  return { start, end };
}

export function onLeave(ctx, courierId, date) {
  return !!ctx.db
    .prepare(
      `SELECT 1 FROM leave_requests WHERE courier_id = ? AND status = 'approved' AND from_date <= ? AND to_date >= ?`,
    )
    .get(courierId, date, date);
}

/** Is the courier working at this instant? */
export function isOnShift(ctx, courierId, instant) {
  const p = pktParts(instant);
  const shifts = ctx.db.prepare('SELECT * FROM shifts WHERE courier_id = ?').all(courierId);
  const prevDate = addDays(p.date, -1);
  for (const sh of shifts) {
    const { start, end } = shiftSpan(sh);
    if (
      sh.weekday === p.weekday &&
      p.minutes >= start &&
      p.minutes < end &&
      !onLeave(ctx, courierId, p.date)
    )
      return true;
    if (
      sh.weekday === (p.weekday + 6) % 7 &&
      end > 1440 &&
      p.minutes < end - 1440 &&
      !onLeave(ctx, courierId, prevDate)
    )
      return true;
  }
  return false;
}

/** Does the courier work at all on this date (has a shift that starts that weekday and is not on leave)? */
export function worksOn(ctx, courierId, date) {
  if (onLeave(ctx, courierId, date)) return false;
  if (!ctx.calendar().isWorkingDay(date)) return false;
  return !!ctx.db
    .prepare('SELECT 1 FROM shifts WHERE courier_id = ? AND weekday = ?')
    .get(courierId, weekday(date));
}

export function shiftOn(ctx, courierId, date) {
  return (
    ctx.db
      .prepare(
        'SELECT * FROM shifts WHERE courier_id = ? AND weekday = ? ORDER BY start_time LIMIT 1',
      )
      .get(courierId, weekday(date)) ?? null
  );
}

/** Working days a leave request uses (Sundays and holidays excluded). */
export function leaveDays(ctx, from, to) {
  return ctx.calendar().workingDaysInRange(from, to);
}
