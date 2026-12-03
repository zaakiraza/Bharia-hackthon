// Route building and ETAs. Handbook section 11.
import { conflict, notFound, badRequest } from '../../lib/errors.js';
import { pktInstant } from '../../lib/time.js';
import { nextId } from '../../lib/ids.js';
import { travelMinutes } from '../geo/service.js';
import { shiftOn } from '../shifts/service.js';
import { WORK_DATE_SQL } from '../couriers/service.js';
import { move } from '../shipments/state.js';
import { enqueue } from '../notifications/service.js';
import { emit } from '../webhooks/service.js';

export function serviceMinutes(ctx, s) {
  const st = ctx.settings();
  return s.cod_paisa > 0 ? st.service_min_cod : st.service_min_stop;
}

/**
 * ETA of each stop: start + travel from the previous stop + service time of every earlier stop.
 * `stops` are shipments in visiting order. Returns ISO strings.
 */
export function computeEtas(ctx, zone, startInstant, stops) {
  let t = startInstant.getTime();
  let prev = { lat: zone.depot_lat, lng: zone.depot_lng };
  const out = [];
  for (const s of stops) {
    t += travelMinutes(zone, prev, s) * 60000;
    out.push(new Date(t).toISOString());
    // The next stop also waits for this stop's service time (handbook 11).
    t += serviceMinutes(ctx, s) * 60000;
    prev = s;
  }
  return out;
}

/** Nearest-neighbour order from the depot; priority stops first. */
export function sequence(zone, shipments) {
  const order = [];
  for (const group of [shipments.filter((s) => s.priority), shipments.filter((s) => !s.priority)]) {
    const left = [...group];
    let at = order.length ? order[order.length - 1] : { lat: zone.depot_lat, lng: zone.depot_lng };
    while (left.length) {
      let best = 0,
        bestD = Infinity;
      left.forEach((s, i) => {
        const d = (s.lat - at.lat) ** 2 + (s.lng - at.lng) ** 2;
        if (d < bestD || (d === bestD && s.id < left[best].id)) {
          best = i;
          bestD = d;
        }
      });
      at = left.splice(best, 1)[0];
      order.push(at);
    }
  }
  return order;
}

function zoneOf(ctx, code) {
  return ctx.db.prepare('SELECT * FROM zones WHERE code = ?').get(code);
}

export function routeDetail(ctx, id) {
  const r = ctx.db
    .prepare(
      'SELECT r.*, c.name AS courier_name, c.zone FROM routes r JOIN couriers c ON c.id = r.courier_id WHERE r.id = ?',
    )
    .get(id);
  if (!r) throw notFound('Route');
  r.stops = ctx.db
    .prepare(
      `SELECT rs.id, rs.seq, rs.eta, rs.arrived_at, rs.done_at, s.id AS shipment_id, s.status, s.recipient_name, s.line1, s.postcode, s.lat, s.lng,
    s.cod_paisa, s.priority, s.window_start, s.window_end FROM route_stops rs JOIN shipments s ON s.id = rs.shipment_id WHERE rs.route_id = ? ORDER BY rs.seq`,
    )
    .all(id);
  return r;
}

function refreshEtas(ctx, routeId) {
  const r = ctx.db
    .prepare(
      'SELECT r.*, c.zone FROM routes r JOIN couriers c ON c.id = r.courier_id WHERE r.id = ?',
    )
    .get(routeId);
  const stops = ctx.db
    .prepare(
      'SELECT rs.id AS stop_id, s.* FROM route_stops rs JOIN shipments s ON s.id = rs.shipment_id WHERE rs.route_id = ? ORDER BY rs.seq',
    )
    .all(routeId);
  const etas = computeEtas(ctx, zoneOf(ctx, r.zone), pktInstant(r.date, r.start_time), stops);
  const upd = ctx.db.prepare('UPDATE route_stops SET eta = ? WHERE id = ?');
  stops.forEach((s, i) => upd.run(etas[i], s.stop_id));
}

export function build(ctx, courierId, date) {
  const courier = ctx.db.prepare('SELECT * FROM couriers WHERE id = ?').get(courierId);
  if (!courier) throw notFound('Courier');
  const existing = ctx.db
    .prepare('SELECT * FROM routes WHERE courier_id = ? AND date = ?')
    .get(courierId, date);
  if (existing && existing.status !== 'planned') throw conflict('This route has already started');
  const shipments = ctx.db
    .prepare(
      `SELECT * FROM shipments WHERE courier_id = ? AND status = 'assigned' AND ${WORK_DATE_SQL} = ?`,
    )
    .all(courierId, date);
  if (!shipments.length) throw badRequest('The courier has no assigned shipments that day');
  const zone = zoneOf(ctx, courier.zone);
  const shift = shiftOn(ctx, courierId, date);
  const start = shift?.start_time ?? '09:00';
  const ordered = sequence(zone, shipments);
  return ctx.db.transaction(() => {
    const id = existing?.id ?? nextId(ctx.db, 'routes');
    if (existing) {
      ctx.db.prepare('DELETE FROM route_stops WHERE route_id = ?').run(id);
      ctx.db.prepare('UPDATE routes SET start_time = ? WHERE id = ?').run(start, id);
    } else {
      ctx.db
        .prepare(
          `INSERT INTO routes (id, courier_id, date, start_time, status, created_at) VALUES (?, ?, ?, ?, 'planned', ?)`,
        )
        .run(id, courierId, date, start, ctx.nowIso());
    }
    const ins = ctx.db.prepare(
      'INSERT INTO route_stops (route_id, shipment_id, seq) VALUES (?, ?, ?)',
    );
    ordered.forEach((s, i) => {
      ins.run(id, s.id, i + 1);
      ctx.db.prepare('UPDATE shipments SET route_id = ? WHERE id = ?').run(id, s.id);
    });
    refreshEtas(ctx, id);
    return routeDetail(ctx, id);
  })();
}

export function reorder(ctx, routeId, stopIds) {
  const r = routeDetail(ctx, routeId);
  if (r.status !== 'planned') throw conflict('A started route cannot be reordered');
  const ids = r.stops.map((s) => s.id);
  if (
    stopIds.length !== ids.length ||
    [...stopIds].sort((a, b) => a - b).join() !== [...ids].sort((a, b) => a - b).join()
  )
    throw badRequest('stop_ids must list every stop of the route once');
  ctx.db.transaction(() => {
    const upd = ctx.db.prepare('UPDATE route_stops SET seq = ? WHERE id = ? AND route_id = ?');
    stopIds.forEach((id, i) => upd.run(-(i + 1), id, routeId));
    ctx.db.prepare('UPDATE route_stops SET seq = -seq WHERE route_id = ?').run(routeId);
    refreshEtas(ctx, routeId);
  })();
  return routeDetail(ctx, routeId);
}

/** Courier leaves the depot: every assigned stop goes out for delivery; recipients get their OTP. */
export function start(ctx, req, routeId) {
  const r = routeDetail(ctx, routeId);
  if (r.status !== 'planned') throw conflict('This route has already started');
  ctx.db.transaction(() => {
    for (const stop of r.stops) {
      const s = ctx.db.prepare('SELECT * FROM shipments WHERE id = ?').get(stop.shipment_id);
      if (s.status !== 'assigned') continue;
      move(ctx, s, 'out_for_delivery', { actorId: req.user.id });
      enqueue(ctx, {
        channel: 'sms',
        to: s.recipient_phone,
        template: 'out_for_delivery',
        payload: { id: s.id, otp: s.otp },
        lang: s.recipient_name_ur ? 'ur' : 'en',
      });
      emit(ctx, s.merchant_id, 'shipment.out_for_delivery', {
        id: s.id,
        status: 'out_for_delivery',
      });
    }
    ctx.db.prepare(`UPDATE routes SET status = 'started' WHERE id = ?`).run(routeId);
  })();
  return routeDetail(ctx, routeId);
}

/** Total travel minutes of a stop order from the depot. */
export function travelTotal(zone, stops) {
  let prev = { lat: zone.depot_lat, lng: zone.depot_lng };
  let t = 0;
  for (const s of stops) {
    t += travelMinutes(zone, prev, s);
    prev = s;
  }
  return t;
}

/**
 * 2-opt on the non-priority, no-window stops: reverse segments while that shortens the route.
 * Priority stops stay first; stops with a time window keep their relative order by window start (handbook 42).
 */
export function improveOrder(zone, stops) {
  const fixed = (s) => s.priority || s.window_start;
  const head = stops.filter((s) => s.priority);
  const windowed = stops
    .filter((s) => !s.priority && s.window_start)
    .sort((a, b) => a.window_start.localeCompare(b.window_start) || a.id - b.id);
  let free = stops.filter((s) => !fixed(s));
  const cost = (list) => travelTotal(zone, [...head, ...list, ...windowed]);
  let best = cost(free);
  let improved = true;
  let rounds = 0;
  while (improved && rounds++ < 50) {
    improved = false;
    for (let i = 0; i < free.length - 1; i++) {
      for (let k = i + 1; k < free.length; k++) {
        const cand = [...free.slice(0, i), ...free.slice(i, k + 1).reverse(), ...free.slice(k + 1)];
        const c = cost(cand);
        if (c < best) {
          best = c;
          free = cand;
          improved = true;
        }
      }
    }
  }
  return [...head, ...free, ...windowed];
}

export function improve(ctx, routeId) {
  const r = routeDetail(ctx, routeId);
  if (r.status !== 'planned') throw conflict('A started route cannot be changed');
  const zone = zoneOf(ctx, r.zone);
  const before = travelTotal(zone, r.stops);
  const order = improveOrder(zone, r.stops);
  const out = reorder(
    ctx,
    routeId,
    order.map((s) => s.id),
  );
  return { ...out, travel_before_min: before, travel_after_min: travelTotal(zone, order) };
}
