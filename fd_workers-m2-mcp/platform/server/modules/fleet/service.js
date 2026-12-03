// Fleet maintenance. Handbook section 32.
import { conflict, notFound, badRequest } from '../../lib/errors.js';
import { pktDate, addDays } from '../../lib/time.js';

export const SERVICE_KM = { bike: 3000, car: 10000, van: 15000, truck: 15000 };
export const SERVICE_MONTHS = 6;

export function lastOdometer(ctx, vehicleId) {
  return (
    ctx.db
      .prepare(
        'SELECT km, at FROM odometer_readings WHERE vehicle_id = ? ORDER BY at DESC, id DESC LIMIT 1',
      )
      .get(vehicleId) ?? null
  );
}

function addMonths(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/** Service status: next due km and date, and whether it is overdue. */
export function serviceStatus(ctx, v) {
  const last = ctx.db
    .prepare(
      'SELECT * FROM vehicle_services WHERE vehicle_id = ? ORDER BY serviced_on DESC, id DESC LIMIT 1',
    )
    .get(v.id);
  const odo = lastOdometer(ctx, v.id);
  const km = odo?.km ?? last?.odometer_km ?? 0;
  const dueKm = (last?.odometer_km ?? 0) + SERVICE_KM[v.type];
  const dueDate = last ? addMonths(last.serviced_on, SERVICE_MONTHS) : null;
  const today = pktDate(ctx.now());
  const overdue = km >= dueKm || (dueDate !== null && today > dueDate);
  return {
    odometer_km: km,
    last_service: last ?? null,
    due_km: dueKm,
    due_date: dueDate,
    km_left: dueKm - km,
    overdue,
  };
}

export function openUnsafe(ctx, vehicleId) {
  return ctx.db
    .prepare(
      `SELECT COUNT(*) n FROM vehicle_defects WHERE vehicle_id = ? AND status = 'open' AND severity = 'unsafe'`,
    )
    .get(vehicleId).n;
}

export function isGrounded(ctx, vehicleId) {
  const v = ctx.db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicleId);
  if (!v) return false;
  return serviceStatus(ctx, v).overdue || openUnsafe(ctx, v.id) > 0;
}

export function recordOdometer(ctx, req, vehicleId, km) {
  const last = lastOdometer(ctx, vehicleId);
  if (last && km < last.km)
    throw badRequest(`The reading is lower than the last one (${last.km} km)`);
  ctx.db
    .prepare('INSERT INTO odometer_readings (vehicle_id, km, at, courier_id) VALUES (?, ?, ?, ?)')
    .run(vehicleId, km, ctx.nowIso(), req.user.courier_id ?? null);
  return lastOdometer(ctx, vehicleId);
}

export function logService(ctx, req, vehicleId, b) {
  const last = lastOdometer(ctx, vehicleId);
  if (last && b.odometer_km < last.km)
    throw badRequest(`The service odometer is lower than the last reading (${last.km} km)`);
  ctx.db
    .prepare(
      'INSERT INTO vehicle_services (vehicle_id, serviced_on, odometer_km, workshop, cost_paisa, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      vehicleId,
      b.serviced_on ?? pktDate(ctx.now()),
      b.odometer_km,
      b.workshop ?? null,
      b.cost_paisa ?? 0,
      b.notes ?? null,
      req.user.id,
      ctx.nowIso(),
    );
  ctx.db
    .prepare('INSERT INTO odometer_readings (vehicle_id, km, at) VALUES (?, ?, ?)')
    .run(vehicleId, b.odometer_km, ctx.nowIso());
}

export function reportDefect(ctx, req, vehicleId, description, severity) {
  const info = ctx.db
    .prepare(
      `INSERT INTO vehicle_defects (vehicle_id, description, severity, status, reported_by, reported_at) VALUES (?, ?, ?, 'open', ?, ?)`,
    )
    .run(vehicleId, description, severity, req.user.id, ctx.nowIso());
  return ctx.db.prepare('SELECT * FROM vehicle_defects WHERE id = ?').get(info.lastInsertRowid);
}

export function fixDefect(ctx, id) {
  const d = ctx.db.prepare('SELECT * FROM vehicle_defects WHERE id = ?').get(id);
  if (!d) throw notFound('Defect');
  if (d.status === 'fixed') throw conflict('Already fixed');
  ctx.db
    .prepare(`UPDATE vehicle_defects SET status = 'fixed', fixed_at = ? WHERE id = ?`)
    .run(ctx.nowIso(), id);
  return ctx.db.prepare('SELECT * FROM vehicle_defects WHERE id = ?').get(id);
}

/** km per litre per vehicle per month, from fuel logs. */
export function fuelReport(ctx, month) {
  const rows = ctx.db
    .prepare(
      `SELECT vehicle_id, MIN(odometer_km) min_km, MAX(odometer_km) max_km, SUM(litres_ml) ml, SUM(amount_paisa) paisa, COUNT(*) fills
      FROM fuel_logs WHERE substr(date, 1, 7) = ? GROUP BY vehicle_id ORDER BY vehicle_id`,
    )
    .all(month);
  return rows.map((r) => {
    const km = r.max_km - r.min_km;
    return { ...r, km, km_per_litre: r.ml ? Math.round((km / (r.ml / 1000)) * 10) / 10 : null };
  });
}

export function upcoming(ctx, days = 14) {
  const today = pktDate(ctx.now());
  const limit = addDays(today, days);
  return ctx.db
    .prepare(`SELECT * FROM vehicles WHERE status = 'active' ORDER BY id`)
    .all()
    .map((v) => ({ ...v, service: serviceStatus(ctx, v), unsafe_defects: openUnsafe(ctx, v.id) }))
    .filter(
      (v) =>
        v.service.overdue ||
        v.unsafe_defects ||
        v.service.km_left < 500 ||
        (v.service.due_date && v.service.due_date <= limit),
    );
}
