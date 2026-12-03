// Parcel exceptions. Handbook section 28.
import { conflict, notFound, badRequest } from '../../lib/errors.js';
import { nextId } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { timeToMinutes } from '../../lib/time.js';
import { addEvent } from '../shipments/state.js';
import { enqueue } from '../notifications/service.js';

export const KINDS = [
  'address_problem',
  'damaged_in_depot',
  'misroute',
  'missing',
  'customs_hold',
  'other',
];
const SLA_MIN = { high: 240, normal: 540 };

export function dueAt(ctx, openedAt, priority) {
  const st = ctx.settings();
  return ctx
    .calendar()
    .addBusinessMinutes(
      openedAt,
      SLA_MIN[priority],
      timeToMinutes(st.business_open),
      timeToMinutes(st.business_close),
    )
    .toISOString();
}

export function hasOpenException(ctx, shipmentId) {
  return !!ctx.db
    .prepare(`SELECT 1 FROM exceptions WHERE shipment_id = ? AND status = 'open'`)
    .get(shipmentId);
}

export function getException(ctx, id) {
  const e = ctx.db
    .prepare(
      `SELECT e.*, s.zone, s.merchant_id, s.status AS shipment_status FROM exceptions e JOIN shipments s ON s.id = e.shipment_id WHERE e.id = ?`,
    )
    .get(id);
  if (!e) throw notFound('Exception');
  e.overdue = e.status === 'open' && e.due_at < ctx.nowIso();
  return e;
}

export function open(ctx, req, { shipment_id, kind, priority = 'normal', description }) {
  const s = ctx.db.prepare('SELECT * FROM shipments WHERE id = ?').get(shipment_id);
  if (!s) throw badRequest('Unknown shipment');
  if (['delivered', 'returned', 'cancelled'].includes(s.status))
    throw conflict('This shipment is already closed');
  const existing = ctx.db
    .prepare(`SELECT id FROM exceptions WHERE shipment_id = ? AND kind = ? AND status = 'open'`)
    .get(s.id, kind);
  if (existing) return getException(ctx, existing.id);
  const now = ctx.now();
  const id = nextId(ctx.db, 'exceptions');
  ctx.db
    .prepare(
      `INSERT INTO exceptions (id, shipment_id, kind, priority, status, description, due_at, opened_by, opened_at) VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
    )
    .run(
      id,
      s.id,
      kind,
      priority,
      description,
      dueAt(ctx, now, priority),
      req.user?.id ?? null,
      now.toISOString(),
    );
  addEvent(
    ctx,
    s.id,
    s.status,
    req.user?.id ?? null,
    `Exception opened: ${kind.replace(/_/g, ' ')}`,
  );
  if (priority === 'high') {
    for (const u of ctx.db
      .prepare(`SELECT email FROM users WHERE role = 'dispatcher' AND active = 1`)
      .all()) {
      enqueue(ctx, {
        channel: 'email',
        to: u.email,
        template: 'exception_high',
        payload: {
          id,
          kind,
          shipment: s.id,
          zone: s.zone,
          description,
          due: dueAt(ctx, now, priority),
        },
      });
    }
  }
  audit(ctx, req, {
    action: 'exception.open',
    entity: 'shipment',
    entityId: s.id,
    after: { id, kind, priority },
  });
  return getException(ctx, id);
}

export function resolve(ctx, req, id, resolution) {
  const e = getException(ctx, id);
  if (e.status !== 'open') throw conflict('This exception is already resolved');
  if (!resolution || resolution.trim().length < 5) throw badRequest('Describe how it was resolved');
  ctx.db
    .prepare(
      `UPDATE exceptions SET status = 'resolved', resolution = ?, resolved_by = ?, resolved_at = ? WHERE id = ?`,
    )
    .run(resolution, req.user.id, ctx.nowIso(), id);
  addEvent(ctx, e.shipment_id, e.shipment_status, req.user.id, `Exception resolved: ${resolution}`);
  audit(ctx, req, {
    action: 'exception.resolve',
    entity: 'shipment',
    entityId: e.shipment_id,
    after: { id, resolution },
  });
  return getException(ctx, id);
}

/** A `missing` exception open for 2 business days or more (handbook 28). */
export function longMissing(ctx, shipmentId) {
  const e = ctx.db
    .prepare(
      `SELECT opened_at FROM exceptions WHERE shipment_id = ? AND kind = 'missing' AND status = 'open' ORDER BY opened_at LIMIT 1`,
    )
    .get(shipmentId);
  if (!e) return false;
  const st = ctx.settings();
  const open = timeToMinutes(st.business_open);
  const close = timeToMinutes(st.business_close);
  return (
    ctx.calendar().businessMinutesBetween(e.opened_at, ctx.now(), open, close) >= 2 * (close - open)
  );
}
