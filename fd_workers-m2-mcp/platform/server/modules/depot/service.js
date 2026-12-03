// Depot scanning. Handbook section 27.
import { conflict, notFound, badRequest, HttpError } from '../../lib/errors.js';
import { pktDate } from '../../lib/time.js';
import { pktRangeUtc } from '../billing/range.js';
import { open as openException } from '../exceptions/service.js';
import { start as startRoute } from '../routes/service.js';

const ORDER = ['inbound', 'sorted', 'outbound'];

export function lastScan(ctx, shipmentId) {
  return (
    ctx.db
      .prepare('SELECT * FROM scans WHERE shipment_id = ? ORDER BY id DESC LIMIT 1')
      .get(shipmentId) ?? null
  );
}

/**
 * Record a scan. Returns { scan, duplicate }. Wrong depot opens a misroute exception and is refused.
 */
export function scan(ctx, req, { shipment_id, kind, depot, route_id }) {
  const s = ctx.db.prepare('SELECT * FROM shipments WHERE id = ?').get(shipment_id);
  if (!s) throw notFound('Shipment');
  if (['delivered', 'returned', 'cancelled'].includes(s.status))
    throw conflict(`This shipment is ${s.status}`);
  if (s.zone !== depot) {
    openException(ctx, req, {
      shipment_id: s.id,
      kind: 'misroute',
      priority: 'high',
      description: `Scanned at ${depot} depot; belongs to ${s.zone}`,
    });
    throw new HttpError(
      422,
      'misroute',
      `This parcel belongs to the ${s.zone} depot. A misroute exception was opened.`,
    );
  }
  const last = lastScan(ctx, s.id);
  if (last && last.kind === kind) return { scan: last, duplicate: true };
  const want = last ? ORDER[ORDER.indexOf(last.kind) + 1] : 'inbound';
  if (kind !== want) throw conflict(`Next scan for this parcel must be ${want}`);
  if (kind === 'sorted') {
    if (!s.route_id) throw conflict('This parcel is not on a route yet');
    if (route_id && route_id !== s.route_id)
      throw new HttpError(
        422,
        'wrong_bag',
        `This parcel belongs in the bag of route ${s.route_id}`,
      );
  }
  if (kind === 'outbound' && !['assigned', 'out_for_delivery'].includes(s.status))
    throw conflict('Only assigned parcels can leave the depot');
  const info = ctx.db
    .prepare(
      'INSERT INTO scans (shipment_id, kind, depot, route_id, scanned_by, at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(s.id, kind, depot, kind === 'inbound' ? null : s.route_id, req.user.id, ctx.nowIso());
  return {
    scan: ctx.db.prepare('SELECT * FROM scans WHERE id = ?').get(info.lastInsertRowid),
    duplicate: false,
  };
}

/** Outbound-scan a whole route bag: every sorted parcel leaves and the route starts. */
export function bagOut(ctx, req, routeId) {
  const route = ctx.db
    .prepare(
      'SELECT r.*, c.zone FROM routes r JOIN couriers c ON c.id = r.courier_id WHERE r.id = ?',
    )
    .get(routeId);
  if (!route) throw notFound('Route');
  if (route.status !== 'planned') throw conflict('This route has already left');
  const stops = ctx.db
    .prepare(
      `SELECT s.id FROM route_stops rs JOIN shipments s ON s.id = rs.shipment_id WHERE rs.route_id = ? ORDER BY rs.seq`,
    )
    .all(routeId);
  const unsorted = stops.filter((x) => lastScan(ctx, x.id)?.kind !== 'sorted');
  if (unsorted.length)
    throw new HttpError(
      422,
      'not_sorted',
      `${unsorted.length} parcel(s) are not sorted into this bag yet`,
      { shipments: unsorted.map((x) => x.id) },
    );
  return ctx.db.transaction(() => {
    for (const x of stops)
      scan(ctx, req, { shipment_id: x.id, kind: 'outbound', depot: route.zone, route_id: routeId });
    return startRoute(ctx, req, routeId);
  })();
}

export function board(ctx, depot, date) {
  if (!depot) throw badRequest('depot is required');
  const [from, to] = pktRangeUtc(date, date);
  const expected = ctx.db
    .prepare(
      `SELECT COUNT(*) n FROM shipments WHERE zone = ? AND COALESCE(next_attempt_date, promised_date) = ? AND status NOT IN ('cancelled')`,
    )
    .get(depot, date).n;
  const counts = Object.fromEntries(
    ctx.db
      .prepare(
        `SELECT kind, COUNT(DISTINCT shipment_id) n FROM scans WHERE depot = ? AND at >= ? AND at < ? GROUP BY kind`,
      )
      .all(depot, from, to)
      .map((r) => [r.kind, r.n]),
  );
  const bags = ctx.db
    .prepare(
      `SELECT r.id, c.name AS courier_name, r.status, COUNT(rs.id) AS stops,
         SUM(CASE WHEN (SELECT kind FROM scans sc WHERE sc.shipment_id = rs.shipment_id ORDER BY sc.id DESC LIMIT 1) = 'sorted' THEN 1 ELSE 0 END) AS sorted
       FROM routes r JOIN couriers c ON c.id = r.courier_id LEFT JOIN route_stops rs ON rs.route_id = r.id
       WHERE c.zone = ? AND r.date = ? GROUP BY r.id ORDER BY c.name`,
    )
    .all(depot, date);
  const misroutes = ctx.db
    .prepare(
      `SELECT COUNT(*) n FROM exceptions e JOIN shipments s ON s.id = e.shipment_id WHERE e.kind = 'misroute' AND e.status = 'open' AND s.zone = ?`,
    )
    .get(depot).n;
  return {
    depot,
    date,
    expected,
    inbound: counts.inbound ?? 0,
    sorted: counts.sorted ?? 0,
    outbound: counts.outbound ?? 0,
    bags,
    open_misroutes: misroutes,
    today: pktDate(ctx.now()),
  };
}
