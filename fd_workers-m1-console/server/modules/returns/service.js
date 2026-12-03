// Failed deliveries, re-attempts and returns. Handbook section 8.
import { conflict } from '../../lib/errors.js';
import { pktDate } from '../../lib/time.js';
import { nextId } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { move } from '../shipments/state.js';
import { getShipment } from '../shipments/service.js';
import { worksOn } from '../shifts/service.js';
import { enqueue } from '../notifications/service.js';
import { emit } from '../webhooks/service.js';

export const REASONS = [
  'recipient_absent',
  'wrong_address',
  'refused',
  'no_cash',
  'premises_closed',
  'unsafe',
  'other',
];

/** Record a failed attempt. After the last allowed attempt the shipment goes back to the sender. */
export function attempt(ctx, req, shipmentId, reason, note) {
  return ctx.db.transaction(() => {
    const s = getShipment(ctx, shipmentId);
    if (s.status !== 'out_for_delivery')
      throw conflict('Only shipments out for delivery can have a failed attempt');
    if (req.user.role === 'courier' && s.courier_id !== req.user.courier_id)
      throw conflict('This is not your shipment');
    const st = ctx.settings();
    const now = ctx.now();
    const attempts = s.attempts + 1;
    const nextDate =
      attempts >= st.max_attempts ? null : ctx.calendar().nextWorkingDay(pktDate(now));
    ctx.db
      .prepare(
        'INSERT INTO delivery_attempts (shipment_id, courier_id, at, reason, next_attempt_date) VALUES (?, ?, ?, ?, ?)',
      )
      .run(s.id, s.courier_id, now.toISOString(), reason, nextDate);
    move(ctx, s, 'attempted', {
      actorId: req.user.id,
      note: note ?? reason,
      set: { attempts, next_attempt_date: nextDate, route_id: null },
    });
    audit(ctx, req, { action: 'shipment.attempt', entity: 'shipment', entityId: s.id, before: { status: 'out_for_delivery' }, after: { status: 'attempted', attempts, reason } });
    ctx.db
      .prepare('UPDATE route_stops SET done_at = ? WHERE shipment_id = ? AND done_at IS NULL')
      .run(now.toISOString(), s.id);
    emit(ctx, s.merchant_id, 'shipment.attempted', {
      id: s.id,
      status: 'attempted',
      attempts,
      reason,
    });
    if (attempts >= st.max_attempts)
      return startReturn(ctx, req, s, `No delivery after ${attempts} attempts`);
    enqueue(ctx, {
      channel: 'sms',
      to: s.recipient_phone,
      template: 'attempted',
      payload: { id: s.id, reason: reason.replace(/_/g, ' '), next_date: nextDate },
      lang: s.recipient_name_ur ? 'ur' : 'en',
    });
    return getShipment(ctx, s.id);
  })();
}

export function startReturn(ctx, req, s, reason) {
  const fresh = getShipment(ctx, s.id);
  move(ctx, fresh, 'return_to_origin', {
    actorId: req.user.id,
    note: reason,
    set: { next_attempt_date: null, courier_id: null, route_id: null },
  });
  ctx.db
    .prepare(
      `INSERT INTO returns (id, shipment_id, reason, status, created_at) VALUES (?, ?, ?, 'open', ?)`,
    )
    .run(nextId(ctx.db, 'returns'), s.id, reason, ctx.nowIso());
  emit(ctx, s.merchant_id, 'shipment.return_to_origin', {
    id: s.id,
    status: 'return_to_origin',
    reason,
  });
  return getShipment(ctx, s.id);
}

export function receiveReturn(ctx, req, returnId) {
  return ctx.db.transaction(() => {
    const r = ctx.db.prepare('SELECT * FROM returns WHERE id = ?').get(returnId);
    if (!r) throw conflict('Unknown return');
    if (r.status !== 'open') throw conflict('This return is already received');
    const s = getShipment(ctx, r.shipment_id);
    move(ctx, s, 'returned', {
      actorId: req.user.id,
      note: 'Received back at the merchant',
      set: { delivered_at: ctx.nowIso() },
    });
    ctx.db
      .prepare(`UPDATE returns SET status = 'received', closed_at = ? WHERE id = ?`)
      .run(ctx.nowIso(), r.id);
    emit(ctx, s.merchant_id, 'shipment.returned', { id: s.id, status: 'returned' });
    audit(ctx, req, { action: 'return.receive', entity: 'shipment', entityId: s.id });
    return ctx.db.prepare('SELECT * FROM returns WHERE id = ?').get(r.id);
  })();
}

/**
 * Daily re-attempt job: shipments whose re-attempt day has come keep their courier if that courier works
 * that day (they go back to `assigned`), otherwise they go back to `booked` for dispatch.
 */
export function runReattempts(ctx, req, date = pktDate(ctx.now())) {
  const due = ctx.db
    .prepare(
      `SELECT * FROM shipments WHERE status = 'attempted' AND next_attempt_date IS NOT NULL AND next_attempt_date <= ? ORDER BY id`,
    )
    .all(date);
  const out = { reassigned: [], rebooked: [] };
  ctx.db.transaction(() => {
    for (const s of due) {
      const day = s.next_attempt_date < date ? date : s.next_attempt_date;
      if (s.courier_id && worksOn(ctx, s.courier_id, day)) {
        move(ctx, s, 'assigned', {
          note: `Re-attempt ${s.attempts + 1}`,
          set: { next_attempt_date: day },
        });
        out.reassigned.push(s.id);
      } else {
        move(ctx, s, 'booked', {
          note: `Re-attempt ${s.attempts + 1}: back to dispatch`,
          set: { next_attempt_date: day, courier_id: null },
        });
        out.rebooked.push(s.id);
      }
    }
  })();
  return out;
}
