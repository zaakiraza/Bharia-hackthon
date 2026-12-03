// Shipment state machine. Handbook section 8.
import { conflict } from '../../lib/errors.js';

export const TRANSITIONS = {
  draft: ['booked', 'cancelled'],
  booked: ['assigned', 'cancelled'],
  assigned: ['out_for_delivery', 'booked', 'cancelled'],
  out_for_delivery: ['delivered', 'attempted'],
  attempted: ['assigned', 'booked', 'out_for_delivery', 'return_to_origin'],
  return_to_origin: ['returned'],
  delivered: [],
  returned: [],
  cancelled: [],
};

export const FINAL = ['delivered', 'returned', 'cancelled'];
export const ACTIVE = ['booked', 'assigned', 'out_for_delivery', 'attempted'];

export function canMove(from, to) {
  return (TRANSITIONS[from] ?? []).includes(to);
}

/** Move a shipment to a new status, writing the event. Throws 409 when the move is not allowed. */
export function move(ctx, shipment, to, { actorId = null, note = null, set = {} } = {}) {
  if (!canMove(shipment.status, to))
    throw conflict(
      `A ${shipment.status.replace(/_/g, ' ')} shipment cannot become ${to.replace(/_/g, ' ')}`,
    );
  const now = ctx.nowIso();
  const cols = Object.keys(set);
  ctx.db
    .prepare(
      `UPDATE shipments SET status = ?, updated_at = ?${cols.map((c) => `, ${c} = ?`).join('')} WHERE id = ? AND status = ?`,
    )
    .run(to, now, ...cols.map((c) => set[c]), shipment.id, shipment.status);
  ctx.db
    .prepare(
      'INSERT INTO shipment_events (shipment_id, at, status, actor_id, note) VALUES (?, ?, ?, ?, ?)',
    )
    .run(shipment.id, now, to, actorId, note);
  Object.assign(shipment, set, { status: to, updated_at: now });
  return shipment;
}

export function addEvent(ctx, shipmentId, status, actorId, note) {
  ctx.db
    .prepare(
      'INSERT INTO shipment_events (shipment_id, at, status, actor_id, note) VALUES (?, ?, ?, ?, ?)',
    )
    .run(shipmentId, ctx.nowIso(), status, actorId, note);
}
