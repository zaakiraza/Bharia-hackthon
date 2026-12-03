// Weekly courier payouts. Handbook section 15.
import { pct } from '../../lib/money.js';
import { addDays, weekday, pktDate, pktInstant, timeToMinutes } from '../../lib/time.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { pktRangeUtc } from '../billing/range.js';
import { nextId } from '../../lib/ids.js';

/** Was a delivery on time? On or before the promised day, and inside the window when one was booked. */
export function onTime(s) {
  const d = pktDate(s.delivered_at);
  const due = s.next_attempt_date ?? s.promised_date;
  if (d > due) return false;
  if (s.window_end && d === due)
    return Date.parse(s.delivered_at) <= pktInstant(due, s.window_end).getTime();
  return true;
}

/** Minutes after the promised window end (end of the promised day when no window was booked). */
export function minutesLate(s) {
  const due = s.promised_date;
  const end =
    pktInstant(due, s.window_end ?? '00:00').getTime() + (s.window_end ? 0 : 1440 * 60000);
  return Math.max(0, Math.round((Date.parse(s.delivered_at) - end) / 60000));
}

export function payoutFor(ctx, courierId, weekStart) {
  const st = ctx.settings();
  const [from, to] = pktRangeUtc(weekStart, addDays(weekStart, 6));
  const delivered = ctx.db
    .prepare(
      `SELECT * FROM shipments WHERE courier_id = ? AND status = 'delivered' AND delivered_at >= ? AND delivered_at < ?`,
    )
    .all(courierId, from, to);
  const failed = ctx.db
    .prepare(
      `SELECT COUNT(*) AS n FROM delivery_attempts WHERE courier_id = ? AND at >= ? AND at < ?`,
    )
    .get(courierId, from, to).n;
  const onTimeCount = delivered.filter(onTime).length;
  const lateCount = delivered.filter((s) => minutesLate(s) > st.payout_late_minutes).length;
  const stopPay = delivered.length * st.payout_stop_paisa + failed * st.payout_failed_paisa;
  // Exact comparison: 18 of 19 (94.7%) is below 95% and earns no bonus (handbook 15).
  const onTimeBp = delivered.length ? Math.floor((onTimeCount * 10000) / delivered.length) : 0;
  const bonus =
    delivered.length && onTimeCount * 10000 >= st.payout_bonus_threshold_bp * delivered.length
      ? pct(stopPay, st.payout_bonus_bp)
      : 0;
  const penalty = lateCount * st.payout_late_penalty_paisa;
  return {
    courier_id: courierId,
    delivered: delivered.length,
    failed,
    on_time_bp: onTimeBp,
    late_count: lateCount,
    stop_pay_paisa: stopPay,
    bonus_paisa: bonus,
    penalty_paisa: penalty,
    total_paisa: stopPay + bonus - penalty,
  };
}

export function createRun(ctx, req, weekStart) {
  if (weekday(weekStart) !== 1) throw badRequest('week_start must be a Monday');
  if (addDays(weekStart, 6) >= pktDate(ctx.now()))
    throw conflict('A week can be paid only after it has ended');
  if (ctx.db.prepare('SELECT 1 FROM payout_runs WHERE week_start = ?').get(weekStart))
    throw conflict('A payout run for this week already exists');
  const id = nextId(ctx.db, 'payout_runs');
  ctx.db.transaction(() => {
    ctx.db
      .prepare(
        `INSERT INTO payout_runs (id, week_start, status, created_by, created_at) VALUES (?, ?, 'draft', ?, ?)`,
      )
      .run(id, weekStart, req.user.id, ctx.nowIso());
    const ins = ctx.db
      .prepare(`INSERT INTO payout_lines (run_id, courier_id, delivered, failed, on_time_bp, late_count, stop_pay_paisa, bonus_paisa, penalty_paisa, total_paisa)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const c of ctx.db.prepare('SELECT id FROM couriers ORDER BY id').all()) {
      const p = payoutFor(ctx, c.id, weekStart);
      if (!p.delivered && !p.failed) continue;
      ins.run(
        id,
        c.id,
        p.delivered,
        p.failed,
        p.on_time_bp,
        p.late_count,
        p.stop_pay_paisa,
        p.bonus_paisa,
        p.penalty_paisa,
        p.total_paisa,
      );
    }
  })();
  return id;
}
