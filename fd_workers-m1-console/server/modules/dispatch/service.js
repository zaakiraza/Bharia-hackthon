// Assigning shipments to couriers. Handbook sections 9 and 10.
import { conflict, notFound, HttpError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { move } from '../shipments/state.js';
import { getShipment, isHeld } from '../shipments/service.js';
import { fits, load, WORK_DATE_SQL } from '../couriers/service.js';
import { worksOn } from '../shifts/service.js';
import { emit } from '../webhooks/service.js';
import { hasOpenException } from '../exceptions/service.js';
import { isGrounded } from '../fleet/service.js';

const LOCK_MS = 120000;
const refuse = (message) => new HttpError(422, 'cannot_assign', message);

export function workDate(s) {
  return s.next_attempt_date ?? s.promised_date;
}

export function lock(ctx, shipmentId, userId) {
  const now = ctx.now();
  return ctx.db.transaction(() => {
    const l = ctx.db.prepare('SELECT * FROM dispatch_locks WHERE shipment_id = ?').get(shipmentId);
    if (l && l.user_id !== userId && l.expires_at > now.toISOString())
      throw conflict('Another dispatcher is working on this shipment', {
        locked_by: l.user_id,
        expires_at: l.expires_at,
      });
    const expires = new Date(now.getTime() + LOCK_MS).toISOString();
    ctx.db
      .prepare(
        'INSERT INTO dispatch_locks (shipment_id, user_id, expires_at) VALUES (?, ?, ?) ON CONFLICT(shipment_id) DO UPDATE SET user_id = excluded.user_id, expires_at = excluded.expires_at',
      )
      .run(shipmentId, userId, expires);
    return { shipment_id: shipmentId, expires_at: expires };
  })();
}

export function unlock(ctx, shipmentId, userId) {
  ctx.db
    .prepare('DELETE FROM dispatch_locks WHERE shipment_id = ? AND user_id = ?')
    .run(shipmentId, userId);
}

/** Why the courier cannot take the shipment, or null if they can. */
export function whyNot(ctx, courier, s) {
  const st = ctx.settings();
  const date = workDate(s);
  if (courier.status !== 'active') return 'Courier is not active';
  if (courier.zone !== s.zone) return 'Courier works in another zone';
  if (!worksOn(ctx, courier.id, date)) return 'Courier is not on shift that day';
  if (courier.vehicle_id && isGrounded(ctx, courier.vehicle_id))
    return "Courier's vehicle is grounded (service overdue or unsafe defect)";
  if (s.priority && courier.rating < st.priority_min_rating)
    return `Priority shipments need a courier rated ${st.priority_min_rating} or higher`;
  const f = fits(ctx, courier, s, date);
  if (!f.ok) return f.reason;
  return null;
}

export function assign(ctx, req, shipmentId, courierId, { auto = false } = {}) {
  return ctx.db.transaction(() => {
    const s = getShipment(ctx, shipmentId);
    if (!['booked', 'attempted'].includes(s.status))
      throw conflict(`A ${s.status.replace(/_/g, ' ')} shipment cannot be assigned`);
    if (isHeld(s)) throw refuse('This shipment is held for COD verification');
    if (hasOpenException(ctx, s.id)) throw refuse('This shipment has an open exception');
    const l = ctx.db.prepare('SELECT * FROM dispatch_locks WHERE shipment_id = ?').get(s.id);
    if (!auto && l && l.user_id !== req.user.id && l.expires_at > ctx.nowIso())
      throw conflict('Another dispatcher is working on this shipment');
    const courier = ctx.db.prepare('SELECT * FROM couriers WHERE id = ?').get(courierId);
    if (!courier) throw notFound('Courier');
    const why = whyNot(ctx, courier, s);
    if (why) throw refuse(why);
    move(ctx, s, 'assigned', {
      actorId: req.user.id,
      note: `Assigned to ${courier.name}${auto ? ' (auto)' : ''}`,
      set: { courier_id: courier.id },
    });
    ctx.db.prepare('DELETE FROM dispatch_locks WHERE shipment_id = ?').run(s.id);
    // Add to the courier's route for that day if one is already planned.
    const route = ctx.db
      .prepare(`SELECT * FROM routes WHERE courier_id = ? AND date = ? AND status = 'planned'`)
      .get(courier.id, workDate(s));
    if (route) {
      const seq = ctx.db
        .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM route_stops WHERE route_id = ?')
        .get(route.id).n;
      ctx.db
        .prepare('INSERT INTO route_stops (route_id, shipment_id, seq) VALUES (?, ?, ?)')
        .run(route.id, s.id, seq);
      ctx.db.prepare('UPDATE shipments SET route_id = ? WHERE id = ?').run(route.id, s.id);
    }
    // Every shipment state change is audited, automatic ones too (handbook 22).
    audit(ctx, req, {
      action: 'shipment.assign',
      entity: 'shipment',
      entityId: s.id,
      before: { status: s.status === 'assigned' ? 'booked' : s.status, courier_id: null },
      after: { courier_id: courier.id, auto },
    });
    emit(ctx, s.merchant_id, 'shipment.assigned', { id: s.id, status: 'assigned' });
    return getShipment(ctx, s.id);
  })();
}

export function unassign(ctx, req, shipmentId) {
  const s = getShipment(ctx, shipmentId);
  if (s.status !== 'assigned') throw conflict('Only assigned shipments can be unassigned');
  ctx.db.transaction(() => {
    move(ctx, s, 'booked', {
      actorId: req.user.id,
      note: 'Unassigned',
      set: { courier_id: null, route_id: null },
    });
    ctx.db.prepare('DELETE FROM route_stops WHERE shipment_id = ?').run(s.id);
  })();
  audit(ctx, req, { action: 'shipment.unassign', entity: 'shipment', entityId: s.id });
  return getShipment(ctx, s.id);
}

/** Auto-dispatch every open shipment of a zone for a day. Priority first, then oldest booking. */
export function autoDispatch(ctx, req, zone, date) {
  const rule = ctx.db
    .prepare(
      'SELECT * FROM dispatch_rules WHERE enabled = 1 AND (zone = ? OR zone IS NULL) ORDER BY zone IS NULL LIMIT 1',
    )
    .get(zone) ?? { priority_first: 1, max_per_courier: 40 };
  const open = ctx.db
    .prepare(
      `SELECT * FROM shipments WHERE zone = ? AND status IN ('booked','attempted') AND courier_id IS NULL
    AND (hold_reason IS NULL OR hold_reason != 'cod_verification')
    AND NOT EXISTS (SELECT 1 FROM exceptions e WHERE e.shipment_id = shipments.id AND e.status = 'open') AND ${WORK_DATE_SQL} = ?
    ORDER BY ${rule.priority_first ? 'priority DESC,' : ''} booked_at ASC, id ASC`,
    )
    .all(zone, date);
  const couriers = ctx.db
    .prepare(`SELECT * FROM couriers WHERE zone = ? AND status = 'active' ORDER BY rating DESC, id`)
    .all(zone)
    .filter((c) => worksOn(ctx, c.id, date));
  const result = { assigned: [], skipped: [] };
  for (const s of open) {
    const ranked = couriers
      .map((c) => ({ c, stops: load(ctx, c.id, date).stops }))
      .filter((x) => x.stops < rule.max_per_courier)
      .sort((a, b) => a.stops - b.stops || b.c.rating - a.c.rating);
    const pick = ranked.find((x) => !whyNot(ctx, x.c, s));
    if (!pick) {
      result.skipped.push({ id: s.id, reason: 'No courier can take it' });
      continue;
    }
    assign(ctx, req, s.id, pick.c.id, { auto: true });
    result.assigned.push({ id: s.id, courier_id: pick.c.id });
  }
  audit(ctx, req, {
    action: 'dispatch.auto',
    entity: 'zone',
    entityId: zone,
    after: { date, assigned: result.assigned.length, skipped: result.skipped.length },
  });
  return result;
}
