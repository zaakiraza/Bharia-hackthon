// Recipient choices, feedback and courier scorecards. Handbook sections 29 and 30.
import { conflict, badRequest, HttpError } from '../../lib/errors.js';
import { pktDate, addDays, daysBetween } from '../../lib/time.js';
import { pktRangeUtc } from '../billing/range.js';
import { move, addEvent } from '../shipments/state.js';
import { onTime } from '../payouts/service.js';

export const RESCHEDULE_DAYS = 5;
export const FEEDBACK_DAYS = 7;

/** Working days the recipient may choose: after the promised day (or today), within 5 working days. */
export function rescheduleOptions(ctx, s) {
  const cal = ctx.calendar();
  const today = pktDate(ctx.now());
  const due = s.next_attempt_date ?? s.promised_date;
  let d = today > due ? today : due;
  const out = [];
  while (out.length < RESCHEDULE_DAYS) {
    d = cal.nextWorkingDay(d);
    out.push(d);
  }
  return out;
}

export function reschedule(ctx, s, date) {
  if (!['booked', 'assigned', 'attempted'].includes(s.status))
    throw conflict('This parcel can no longer be moved');
  if (
    ctx.db
      .prepare('SELECT 1 FROM recipient_changes WHERE shipment_id = ? AND new_date IS NOT NULL')
      .get(s.id)
  ) {
    throw conflict('The delivery day can be changed only once');
  }
  const options = rescheduleOptions(ctx, s);
  if (!options.includes(date))
    throw new HttpError(422, 'bad_date', `Choose one of: ${options.join(', ')}`);
  ctx.db.transaction(() => {
    if (s.status === 'assigned') {
      move(ctx, s, 'booked', {
        note: `Recipient moved delivery to ${date}`,
        set: { courier_id: null, route_id: null, next_attempt_date: date },
      });
      ctx.db.prepare('DELETE FROM route_stops WHERE shipment_id = ?').run(s.id);
    } else {
      ctx.db
        .prepare('UPDATE shipments SET next_attempt_date = ?, updated_at = ? WHERE id = ?')
        .run(date, ctx.nowIso(), s.id);
      addEvent(ctx, s.id, s.status, null, `Recipient moved delivery to ${date}`);
    }
    ctx.db
      .prepare(
        `INSERT INTO recipient_changes (shipment_id, new_date, at) VALUES (?, ?, ?) ON CONFLICT(shipment_id) DO UPDATE SET new_date = excluded.new_date, at = excluded.at`,
      )
      .run(s.id, date, ctx.nowIso());
  })();
}

export function instructions(ctx, s, text) {
  if (
    ['out_for_delivery', 'delivered', 'returned', 'return_to_origin', 'cancelled'].includes(
      s.status,
    )
  )
    throw conflict('Instructions can be left until the parcel is out for delivery');
  const t = String(text ?? '').trim();
  if (!t || t.length > 200) throw badRequest('Instructions must be 1 to 200 characters');
  ctx.db
    .prepare('UPDATE shipments SET delivery_instructions = ?, updated_at = ? WHERE id = ?')
    .run(t, ctx.nowIso(), s.id);
  ctx.db
    .prepare(
      `INSERT INTO recipient_changes (shipment_id, instructions, at) VALUES (?, ?, ?) ON CONFLICT(shipment_id) DO UPDATE SET instructions = excluded.instructions, at = excluded.at`,
    )
    .run(s.id, t, ctx.nowIso());
}

/** Recompute a courier's rating from their last 100 ratings (handbook 30). */
export function refreshRating(ctx, courierId) {
  const rows = ctx.db
    .prepare('SELECT stars FROM feedback WHERE courier_id = ? ORDER BY at DESC, id DESC LIMIT 100')
    .all(courierId);
  const c = ctx.db.prepare('SELECT rating, base_rating FROM couriers WHERE id = ?').get(courierId);
  const rating =
    rows.length < 10
      ? (c.base_rating ?? c.rating)
      : Math.round((rows.reduce((t, r) => t + r.stars, 0) / rows.length) * 10) / 10;
  ctx.db.prepare('UPDATE couriers SET rating = ? WHERE id = ?').run(rating, courierId);
  return rating;
}

export function rate(ctx, s, stars, comment) {
  if (s.status !== 'delivered') throw conflict('You can rate a delivery once it is delivered');
  if (daysBetween(pktDate(s.delivered_at), pktDate(ctx.now())) > FEEDBACK_DAYS)
    throw conflict(`Ratings can be given within ${FEEDBACK_DAYS} days of delivery`);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw badRequest('stars must be 1 to 5');
  if (ctx.db.prepare('SELECT 1 FROM feedback WHERE shipment_id = ?').get(s.id))
    throw conflict('This delivery is already rated');
  const courierId =
    ctx.db
      .prepare(`SELECT courier_id FROM pod WHERE shipment_id = ? ORDER BY id DESC LIMIT 1`)
      .get(s.id)?.courier_id ?? s.courier_id;
  ctx.db
    .prepare(
      'INSERT INTO feedback (shipment_id, courier_id, stars, comment, at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(s.id, courierId, stars, comment ? String(comment).slice(0, 500) : null, ctx.nowIso());
  if (courierId) refreshRating(ctx, courierId);
}

export function scorecards(ctx, weekStart, zone) {
  const [from, to] = pktRangeUtc(weekStart, addDays(weekStart, 6));
  const couriers = ctx.db
    .prepare(
      `SELECT * FROM couriers WHERE status = 'active'${zone ? ' AND zone = ?' : ''} ORDER BY name`,
    )
    .all(...(zone ? [zone] : []));
  return couriers.map((c) => {
    const delivered = ctx.db
      .prepare(
        `SELECT * FROM shipments WHERE courier_id = ? AND status = 'delivered' AND delivered_at >= ? AND delivered_at < ?`,
      )
      .all(c.id, from, to);
    const failed = ctx.db
      .prepare(
        'SELECT COUNT(*) n FROM delivery_attempts WHERE courier_id = ? AND at >= ? AND at < ?',
      )
      .get(c.id, from, to).n;
    const fb = ctx.db
      .prepare(
        'SELECT COUNT(*) n, AVG(stars) avg FROM feedback WHERE courier_id = ? AND at >= ? AND at < ?',
      )
      .get(c.id, from, to);
    const complaints = ctx.db
      .prepare(
        `SELECT COUNT(*) n FROM tickets t JOIN shipments s ON s.id = t.shipment_id WHERE s.courier_id = ? AND t.created_at >= ? AND t.created_at < ?`,
      )
      .get(c.id, from, to).n;
    const ontime = delivered.filter(onTime).length;
    return {
      courier_id: c.id,
      name: c.name,
      zone: c.zone,
      rating: c.rating,
      deliveries: delivered.length,
      failed_attempts: failed,
      on_time_pct: delivered.length ? Math.round((ontime * 1000) / delivered.length) / 10 : null,
      ratings: fb.n,
      average_stars: fb.avg ? Math.round(fb.avg * 10) / 10 : null,
      complaints,
    };
  });
}
