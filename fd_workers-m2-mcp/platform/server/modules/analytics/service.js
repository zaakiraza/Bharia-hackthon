// Merchant analytics and operational reports.
import { addDays, pktDate } from '../../lib/time.js';
import { pktRangeUtc } from '../billing/range.js';
import { onTime } from '../payouts/service.js';

/** Daily volumes, delivery success and COD for one merchant over a range. */
export function merchantAnalytics(ctx, merchantId, from, to) {
  const rows = ctx.db
    .prepare(
      `SELECT id, status, promised_date, next_attempt_date, window_end, delivered_at, cod_paisa, total_paisa, zone, attempts
       FROM shipments WHERE merchant_id = ? AND promised_date BETWEEN ? AND ? AND status != 'cancelled'`,
    )
    .all(merchantId, from, to);
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const day = rows.filter((s) => s.promised_date === d);
    const delivered = day.filter((s) => s.status === 'delivered');
    days.push({
      date: d,
      shipments: day.length,
      delivered: delivered.length,
      on_time: delivered.filter(onTime).length,
      returned: day.filter((s) => ['return_to_origin', 'returned'].includes(s.status)).length,
      cod_paisa: delivered.reduce((t, s) => t + s.cod_paisa, 0),
      spend_paisa: day.reduce((t, s) => t + s.total_paisa, 0),
    });
  }
  const byZone = {};
  for (const s of rows) {
    const z = (byZone[s.zone] ??= { zone: s.zone, shipments: 0, delivered: 0 });
    z.shipments++;
    if (s.status === 'delivered') z.delivered++;
  }
  const delivered = rows.filter((s) => s.status === 'delivered');
  const firstTime = delivered.filter((s) => s.attempts === 0).length;
  return {
    merchant_id: merchantId,
    from,
    to,
    totals: {
      shipments: rows.length,
      delivered: delivered.length,
      success_pct: rows.length ? Math.round((delivered.length * 1000) / rows.length) / 10 : null,
      first_attempt_pct: delivered.length
        ? Math.round((firstTime * 1000) / delivered.length) / 10
        : null,
      on_time_pct: delivered.length
        ? Math.round((delivered.filter(onTime).length * 1000) / delivered.length) / 10
        : null,
      cod_collected_paisa: delivered.reduce((t, s) => t + s.cod_paisa, 0),
      spend_paisa: rows.reduce((t, s) => t + s.total_paisa, 0),
    },
    days,
    zones: Object.values(byZone).sort((a, b) => b.shipments - a.shipments),
  };
}

export function failureReasons(ctx, from, to, zone) {
  const [a, b] = pktRangeUtc(from, to);
  return ctx.db
    .prepare(
      `SELECT da.reason, COUNT(*) AS attempts, COUNT(DISTINCT da.shipment_id) AS shipments FROM delivery_attempts da
       JOIN shipments s ON s.id = da.shipment_id WHERE da.at >= ? AND da.at < ?${zone ? ' AND s.zone = ?' : ''}
       GROUP BY da.reason ORDER BY attempts DESC`,
    )
    .all(a, b, ...(zone ? [zone] : []));
}

export function courierPerformance(ctx, from, to, zone) {
  const [a, b] = pktRangeUtc(from, to);
  const couriers = ctx.db
    .prepare(
      `SELECT id, name, zone, rating FROM couriers WHERE status = 'active'${zone ? ' AND zone = ?' : ''} ORDER BY name`,
    )
    .all(...(zone ? [zone] : []));
  return couriers.map((c) => {
    const delivered = ctx.db
      .prepare(
        `SELECT * FROM shipments WHERE courier_id = ? AND status = 'delivered' AND delivered_at >= ? AND delivered_at < ?`,
      )
      .all(c.id, a, b);
    const failed = ctx.db
      .prepare(
        'SELECT COUNT(*) n FROM delivery_attempts WHERE courier_id = ? AND at >= ? AND at < ?',
      )
      .get(c.id, a, b).n;
    const total = delivered.length + failed;
    return {
      courier_id: c.id,
      name: c.name,
      zone: c.zone,
      rating: c.rating,
      delivered: delivered.length,
      failed,
      success_pct: total ? Math.round((delivered.length * 1000) / total) / 10 : null,
      on_time_pct: delivered.length
        ? Math.round((delivered.filter(onTime).length * 1000) / delivered.length) / 10
        : null,
      cod_paisa: delivered.reduce((t, s) => t + s.cod_paisa, 0),
    };
  });
}

export function pickupReport(ctx, from, to) {
  return ctx.db
    .prepare(
      `SELECT zone, COUNT(*) AS pickups, SUM(status = 'picked_up') AS done, SUM(status = 'missed') AS missed,
         SUM(status = 'cancelled') AS cancelled, SUM(COALESCE(collected_parcels, 0)) AS parcels, SUM(expected_parcels) AS expected
       FROM pickups WHERE date BETWEEN ? AND ? GROUP BY zone ORDER BY zone`,
    )
    .all(from, to);
}

/** Route manifest for printing: stops in order with what to collect. */
export function manifest(ctx, routeId) {
  const route = ctx.db
    .prepare(
      'SELECT r.*, c.name AS courier_name, c.phone AS courier_phone, c.zone FROM routes r JOIN couriers c ON c.id = r.courier_id WHERE r.id = ?',
    )
    .get(routeId);
  if (!route) return null;
  route.stops = ctx.db
    .prepare(
      `SELECT rs.seq, rs.eta, s.id, s.recipient_name, s.recipient_phone, s.line1, s.line2, s.postcode, s.cod_paisa, s.priority, s.fragile,
         s.window_start, s.window_end, s.delivery_instructions, s.weight_g FROM route_stops rs JOIN shipments s ON s.id = rs.shipment_id
       WHERE rs.route_id = ? ORDER BY rs.seq`,
    )
    .all(routeId);
  route.cod_total_paisa = route.stops.reduce((t, s) => t + s.cod_paisa, 0);
  route.weight_total_g = route.stops.reduce((t, s) => t + s.weight_g, 0);
  return route;
}

/** End-of-day cash handover sheet for a depot. */
export function handoverSheet(ctx, depot, date) {
  const couriers = ctx.db
    .prepare(`SELECT id, name FROM couriers WHERE zone = ? ORDER BY name`)
    .all(depot);
  const rows = couriers
    .map((c) => {
      const col = ctx.db
        .prepare(
          'SELECT COUNT(*) n, COALESCE(SUM(amount_paisa), 0) v FROM cod_collections WHERE courier_id = ? AND date = ?',
        )
        .get(c.id, date);
      const hand = ctx.db
        .prepare(
          'SELECT COALESCE(SUM(amount_paisa), 0) v FROM cash_handovers WHERE courier_id = ? AND date = ?',
        )
        .get(c.id, date).v;
      return {
        courier_id: c.id,
        name: c.name,
        stops: col.n,
        collected_paisa: col.v,
        handed_paisa: hand,
      };
    })
    .filter((r) => r.stops || r.handed_paisa);
  return { depot, date, rows, today: pktDate(ctx.now()) };
}
