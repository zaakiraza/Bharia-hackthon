// Merchant pickups. Handbook section 23.
import { conflict, notFound, badRequest, HttpError } from '../../lib/errors.js';
import { pktParts, timeToMinutes, isValidDate, pktDate, weekday } from '../../lib/time.js';
import { nextId } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { worksOn } from '../shifts/service.js';
import { emailMerchant } from '../prefs/service.js';

function tellMerchant(ctx, merchantId, template, payload) {
  emailMerchant(ctx, merchantId, 'pickups', template, payload);
}

export const SLOTS = {
  morning: { start: '09:00', end: '13:00', cutoff: '11:00' },
  afternoon: { start: '13:00', end: '18:00', cutoff: '15:00' },
};

/** The first day a pickup in this slot can happen when requested at `instant`. */
export function earliestPickupDate(ctx, instant, slot) {
  const cal = ctx.calendar();
  const p = pktParts(instant);
  if (cal.isWorkingDay(p.date) && p.minutes < timeToMinutes(SLOTS[slot].cutoff)) return p.date;
  return cal.nextWorkingDay(p.date);
}

export function getPickup(ctx, id) {
  const p = ctx.db
    .prepare(
      `SELECT p.*, m.name AS merchant_name, c.name AS courier_name FROM pickups p
       JOIN merchants m ON m.id = p.merchant_id LEFT JOIN couriers c ON c.id = p.courier_id WHERE p.id = ?`,
    )
    .get(id);
  if (!p) throw notFound('Pickup');
  return p;
}

/**
 * Request a pickup. A second request for the same day and slot updates the open one (handbook 23).
 * Returns { pickup, created }.
 */
export function request(ctx, req, merchantId, { date, slot, expected_parcels, notes }) {
  const merchant = ctx.db.prepare('SELECT * FROM merchants WHERE id = ?').get(merchantId);
  if (!merchant) throw badRequest('Unknown merchant');
  if (merchant.status !== 'active') throw conflict('This merchant account is not active');
  if (!merchant.address || !merchant.zone)
    throw badRequest('The merchant has no pickup address on file');
  const earliest = earliestPickupDate(ctx, ctx.now(), slot);
  const day = date ?? earliest;
  if (!isValidDate(day)) throw badRequest('date must be YYYY-MM-DD');
  if (day < earliest) {
    throw new HttpError(
      422,
      'pickup_too_late',
      `The earliest ${slot} pickup you can book now is on ${earliest}`,
    );
  }
  if (!ctx.calendar().isWorkingDay(day)) {
    throw new HttpError(422, 'not_working_day', 'Pickups happen on working days only');
  }
  return ctx.db.transaction(() => {
    const open = ctx.db
      .prepare(
        `SELECT * FROM pickups WHERE merchant_id = ? AND date = ? AND slot = ? AND status IN ('requested', 'assigned')`,
      )
      .get(merchantId, day, slot);
    const now = ctx.nowIso();
    if (open) {
      ctx.db
        .prepare(
          'UPDATE pickups SET expected_parcels = ?, notes = COALESCE(?, notes), updated_at = ? WHERE id = ?',
        )
        .run(expected_parcels, notes ?? null, now, open.id);
      return { pickup: getPickup(ctx, open.id), created: false };
    }
    const id = nextId(ctx.db, 'pickups');
    ctx.db
      .prepare(
        `INSERT INTO pickups (id, merchant_id, date, slot, address, zone, expected_parcels, status, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?)`,
      )
      .run(
        id,
        merchantId,
        day,
        slot,
        merchant.address,
        merchant.zone,
        expected_parcels,
        notes ?? null,
        req.user.id,
        now,
        now,
      );
    return { pickup: getPickup(ctx, id), created: true };
  })();
}

export function assign(ctx, req, id, courierId) {
  const p = getPickup(ctx, id);
  if (!['requested', 'assigned'].includes(p.status))
    throw conflict(`A ${p.status} pickup cannot be assigned`);
  const c = ctx.db.prepare('SELECT * FROM couriers WHERE id = ?').get(courierId);
  if (!c) throw notFound('Courier');
  if (c.status !== 'active') throw new HttpError(422, 'cannot_assign', 'Courier is not active');
  if (c.zone !== p.zone) throw new HttpError(422, 'cannot_assign', 'Courier works in another zone');
  if (!worksOn(ctx, c.id, p.date))
    throw new HttpError(422, 'cannot_assign', 'Courier is not on shift that day');
  ctx.db
    .prepare(`UPDATE pickups SET courier_id = ?, status = 'assigned', updated_at = ? WHERE id = ?`)
    .run(c.id, ctx.nowIso(), id);
  tellMerchant(ctx, p.merchant_id, 'pickup_assigned', {
    id,
    slot: p.slot,
    date: p.date,
    courier: c.name,
  });
  audit(ctx, req, {
    action: 'pickup.assign',
    entity: 'pickup',
    entityId: id,
    before: { courier_id: p.courier_id },
    after: { courier_id: c.id },
  });
  return getPickup(ctx, id);
}

/** Courier collected the parcels: links the merchant's waiting shipments to this pickup. */
export function complete(ctx, req, id, collected) {
  const p = getPickup(ctx, id);
  if (p.status !== 'assigned') throw conflict('Only assigned pickups can be completed');
  if (req.user.role === 'courier' && req.user.courier_id !== p.courier_id)
    throw conflict('This is not your pickup');
  return ctx.db.transaction(() => {
    ctx.db
      .prepare(
        `UPDATE pickups SET status = 'picked_up', collected_parcels = ?, updated_at = ? WHERE id = ?`,
      )
      .run(collected, ctx.nowIso(), id);
    const linked = ctx.db
      .prepare(
        `UPDATE shipments SET pickup_id = ? WHERE merchant_id = ? AND pickup_id IS NULL AND status = 'booked'
         AND id IN (SELECT id FROM shipments WHERE merchant_id = ? AND pickup_id IS NULL AND status = 'booked' ORDER BY booked_at, id LIMIT ?)`,
      )
      .run(id, p.merchant_id, p.merchant_id, collected).changes;
    audit(ctx, req, {
      action: 'pickup.complete',
      entity: 'pickup',
      entityId: id,
      after: { collected, linked },
    });
    return { ...getPickup(ctx, id), linked_shipments: linked };
  })();
}

export function miss(ctx, req, id, reason) {
  const p = getPickup(ctx, id);
  if (p.status !== 'assigned') throw conflict('Only assigned pickups can be marked missed');
  ctx.db
    .prepare(`UPDATE pickups SET status = 'missed', notes = ?, updated_at = ? WHERE id = ?`)
    .run(reason ?? p.notes, ctx.nowIso(), id);
  tellMerchant(ctx, p.merchant_id, 'pickup_missed', {
    id,
    date: p.date,
    reason: reason ?? 'merchant not ready',
  });
  audit(ctx, req, { action: 'pickup.missed', entity: 'pickup', entityId: id, after: { reason } });
  return getPickup(ctx, id);
}

/** A missed pickup can be rescheduled once, to a later working day. */
export function reschedule(ctx, req, id, date) {
  const p = getPickup(ctx, id);
  if (p.status !== 'missed') throw conflict('Only missed pickups can be rescheduled');
  const already = ctx.db.prepare('SELECT id FROM pickups WHERE rescheduled_from = ?').get(p.id);
  if (p.rescheduled_from || already) throw conflict('A pickup can be rescheduled only once');
  if (!isValidDate(date) || date <= p.date)
    throw badRequest('Choose a day after the missed pickup');
  if (!ctx.calendar().isWorkingDay(date))
    throw new HttpError(422, 'not_working_day', 'Pickups happen on working days only');
  const id2 = nextId(ctx.db, 'pickups');
  const now = ctx.nowIso();
  ctx.db
    .prepare(
      `INSERT INTO pickups (id, merchant_id, date, slot, address, zone, expected_parcels, status, rescheduled_from, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?, ?)`,
    )
    .run(
      id2,
      p.merchant_id,
      date,
      p.slot,
      p.address,
      p.zone,
      p.expected_parcels,
      p.id,
      p.notes,
      req.user.id,
      now,
      now,
    );
  audit(ctx, req, {
    action: 'pickup.reschedule',
    entity: 'pickup',
    entityId: id,
    after: { new_pickup: id2, date },
  });
  return getPickup(ctx, id2);
}

export function cancel(ctx, req, id) {
  const p = getPickup(ctx, id);
  if (!['requested', 'assigned'].includes(p.status))
    throw conflict(`A ${p.status} pickup cannot be cancelled`);
  ctx.db
    .prepare(`UPDATE pickups SET status = 'cancelled', updated_at = ? WHERE id = ?`)
    .run(ctx.nowIso(), id);
  audit(ctx, req, { action: 'pickup.cancel', entity: 'pickup', entityId: id });
  return getPickup(ctx, id);
}

/** Create today's pickups from weekly plans (handbook 46). Skips holidays and slots already open. */
export function runPlans(ctx) {
  const today = pktDate(ctx.now());
  if (!ctx.calendar().isWorkingDay(today)) return { created: 0, skipped_holiday: true };
  const wd = weekday(today);
  let created = 0;
  const sys = { user: { id: 'system', role: 'admin' } };
  for (const plan of ctx.db
    .prepare('SELECT * FROM pickup_plans WHERE weekday = ? ORDER BY merchant_id, slot')
    .all(wd)) {
    const open = ctx.db
      .prepare(
        `SELECT 1 FROM pickups WHERE merchant_id = ? AND date = ? AND slot = ? AND status IN ('requested', 'assigned', 'picked_up')`,
      )
      .get(plan.merchant_id, today, plan.slot);
    if (open) continue;
    const m = ctx.db
      .prepare(`SELECT status, address, zone FROM merchants WHERE id = ?`)
      .get(plan.merchant_id);
    if (!m || m.status !== 'active' || !m.address) continue;
    const id = nextId(ctx.db, 'pickups');
    const now = ctx.nowIso();
    ctx.db
      .prepare(
        `INSERT INTO pickups (id, merchant_id, date, slot, address, zone, expected_parcels, status, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', 'From weekly plan', ?, ?, ?)`,
      )
      .run(
        id,
        plan.merchant_id,
        today,
        plan.slot,
        m.address,
        m.zone,
        plan.expected_parcels,
        sys.user.id,
        now,
        now,
      );
    created++;
  }
  return { created };
}
