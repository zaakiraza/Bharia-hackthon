// Courier load and capacity. Handbook section 9.
export const WORKING = ['assigned', 'out_for_delivery'];

/** The day a shipment is worked on: its re-attempt day if any, else its promised day. */
export const WORK_DATE_SQL = 'COALESCE(next_attempt_date, promised_date)';

export function load(ctx, courierId, date) {
  const r = ctx.db
    .prepare(
      `SELECT COUNT(*) AS stops, COALESCE(SUM(weight_g), 0) AS weight_g, COALESCE(SUM(length_cm * width_cm * height_cm), 0) AS volume_cm3
    FROM shipments WHERE courier_id = ? AND status IN ('assigned','out_for_delivery') AND ${WORK_DATE_SQL} = ?`,
    )
    .get(courierId, date);
  return r;
}

export function vehicleOf(ctx, courier) {
  return courier.vehicle_id
    ? ctx.db.prepare('SELECT * FROM vehicles WHERE id = ?').get(courier.vehicle_id)
    : null;
}

/** Can the courier take this shipment on `date`? Both weight and volume must fit. */
export function fits(ctx, courier, shipment, date) {
  const v = vehicleOf(ctx, courier);
  if (!v) return { ok: false, reason: 'Courier has no vehicle' };
  const l = load(ctx, courier.id, date);
  const vol = shipment.length_cm * shipment.width_cm * shipment.height_cm;
  if (l.weight_g + shipment.weight_g > v.max_weight_g)
    return { ok: false, reason: 'Over the vehicle weight limit' };
  // Volume must fit too (handbook 9). Stored in cm3 (1 litre = 1000 cm3).
  if (l.volume_cm3 + vol > v.max_volume_cm3)
    return { ok: false, reason: 'Over the vehicle volume limit' };
  return { ok: true, load: l, vehicle: v };
}
