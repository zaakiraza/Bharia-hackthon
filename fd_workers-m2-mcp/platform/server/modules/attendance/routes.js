// Courier attendance (handbook 50) and route handover (handbook 51).
import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate, str, date } from '../../lib/validate.js';
import { conflict, badRequest, notFound, HttpError } from '../../lib/errors.js';
import {
  pktParts,
  pktDate,
  addDays,
  weekday,
  timeToMinutes,
  minutesToTime,
  weekStart,
} from '../../lib/time.js';
import { audit } from '../../lib/audit.js';
import { nextId } from '../../lib/ids.js';
import { shiftSpan, onLeave } from '../shifts/service.js';
import { whyNot } from '../dispatch/service.js';
import { routeDetail } from '../routes/service.js';

export const LATE_AFTER_MIN = 15;

/** The shift a check-in at `instant` belongs to: today's shift that has not ended, nearest start. */
export function shiftFor(ctx, courierId, instant) {
  const p = pktParts(instant);
  const shifts = ctx.db
    .prepare('SELECT * FROM shifts WHERE courier_id = ? AND weekday = ? ORDER BY start_time')
    .all(courierId, p.weekday);
  return (
    shifts.find((s) => p.minutes < shiftSpan(s).end && p.minutes >= shiftSpan(s).start - 120) ??
    null
  );
}

export function weeklyAttendance(ctx, ws, zone) {
  const today = pktDate(ctx.now());
  const couriers = ctx.db
    .prepare(
      `SELECT id, name, zone FROM couriers WHERE status = 'active'${zone ? ' AND zone = ?' : ''} ORDER BY name`,
    )
    .all(...(zone ? [zone] : []));
  const cal = ctx.calendar();
  return couriers.map((c) => {
    let shifts = 0;
    let late = 0;
    let absent = 0;
    for (let i = 0; i < 7; i++) {
      const d = addDays(ws, i);
      if (d > today || !cal.isWorkingDay(d) || onLeave(ctx, c.id, d)) continue;
      for (const s of ctx.db
        .prepare('SELECT * FROM shifts WHERE courier_id = ? AND weekday = ?')
        .all(c.id, weekday(d))) {
        if (d === today && pktParts(ctx.now()).minutes < shiftSpan(s).end) continue;
        const a = ctx.db
          .prepare('SELECT * FROM attendance WHERE courier_id = ? AND date = ? AND shift_start = ?')
          .get(c.id, d, s.start_time);
        if (!a) absent++;
        else {
          shifts++;
          if (a.late_minutes > LATE_AFTER_MIN) late++;
        }
      }
    }
    return { courier_id: c.id, name: c.name, zone: c.zone, shifts_worked: shifts, late, absent };
  });
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.post('/check-in', requireRole('courier'), (req, res) => {
    const now = ctx.now();
    const s = shiftFor(ctx, req.user.courier_id, now);
    if (!s) throw new HttpError(422, 'no_shift', 'You have no shift now');
    const p = pktParts(now);
    const late = Math.max(0, p.minutes - timeToMinutes(s.start_time));
    try {
      ctx.db
        .prepare(
          'INSERT INTO attendance (courier_id, date, shift_start, check_in_at, late_minutes) VALUES (?, ?, ?, ?, ?)',
        )
        .run(req.user.courier_id, p.date, s.start_time, now.toISOString(), late);
    } catch {
      throw conflict('You already checked in for this shift');
    }
    res.status(201).json({
      date: p.date,
      shift_start: s.start_time,
      late_minutes: late,
      late: late > LATE_AFTER_MIN,
    });
  });

  r.post('/check-out', requireRole('courier'), (req, res) => {
    const today = pktDate(ctx.now());
    const a = ctx.db
      .prepare(
        'SELECT * FROM attendance WHERE courier_id = ? AND date = ? AND check_out_at IS NULL ORDER BY id DESC LIMIT 1',
      )
      .get(req.user.courier_id, today);
    if (!a) throw conflict('You have not checked in');
    ctx.db.prepare('UPDATE attendance SET check_out_at = ? WHERE id = ?').run(ctx.nowIso(), a.id);
    res.json(ctx.db.prepare('SELECT * FROM attendance WHERE id = ?').get(a.id));
  });

  r.get('/me', requireRole('courier'), (req, res) => {
    res.json(
      ctx.db
        .prepare(
          'SELECT * FROM attendance WHERE courier_id = ? ORDER BY date DESC, id DESC LIMIT 30',
        )
        .all(req.user.courier_id),
    );
  });

  r.get('/report', requireRole('admin', 'dispatcher'), (req, res) => {
    const b = validate(req.query, { week_start: date(), zone: str({ max: 20 }) });
    const ws = b.week_start ?? weekStart(pktDate(ctx.now()));
    res.json({ week_start: ws, couriers: weeklyAttendance(ctx, ws, b.zone) });
  });

  app.use('/api/attendance', r);

  // Route handover: move the still-out stops of a started route to another courier (handbook 51).
  const h = router();
  h.use(requireAuth(ctx), requireRole('admin', 'dispatcher'));
  h.post('/:id/handover', (req, res) => {
    const b = validate(req.body, {
      courier_id: str({ required: true, max: 20 }),
      reason: str({ required: true, min: 3, max: 300 }),
    });
    const route = routeDetail(ctx, req.params.id);
    if (route.status !== 'started') throw conflict('Only started routes can be handed over');
    const to = ctx.db.prepare('SELECT * FROM couriers WHERE id = ?').get(b.courier_id);
    if (!to) throw notFound('Courier');
    if (to.id === route.courier_id) throw badRequest('Choose another courier');
    const moving = route.stops.filter((s) => s.status === 'out_for_delivery');
    if (!moving.length) throw conflict('No stops are still out for delivery');
    const out = ctx.db.transaction(() => {
      for (const stop of moving) {
        const sh = ctx.db.prepare('SELECT * FROM shipments WHERE id = ?').get(stop.shipment_id);
        const why = whyNot(ctx, to, { ...sh, status: 'booked' });
        if (why) throw new HttpError(422, 'cannot_hand_over', `${sh.id}: ${why}`);
        // Count this parcel against the new courier from now on.
        ctx.db
          .prepare('UPDATE shipments SET courier_id = ?, updated_at = ? WHERE id = ?')
          .run(to.id, ctx.nowIso(), sh.id);
      }
      let target = ctx.db
        .prepare('SELECT * FROM routes WHERE courier_id = ? AND date = ?')
        .get(to.id, route.date);
      if (!target) {
        const id = nextId(ctx.db, 'routes');
        ctx.db
          .prepare(
            `INSERT INTO routes (id, courier_id, date, start_time, status, created_at) VALUES (?, ?, ?, ?, 'started', ?)`,
          )
          .run(id, to.id, route.date, minutesToTime(pktParts(ctx.now()).minutes), ctx.nowIso());
        target = ctx.db.prepare('SELECT * FROM routes WHERE id = ?').get(id);
      }
      let seq = ctx.db
        .prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM route_stops WHERE route_id = ?')
        .get(target.id).n;
      for (const stop of moving) {
        ctx.db
          .prepare('UPDATE route_stops SET route_id = ?, seq = ? WHERE id = ?')
          .run(target.id, ++seq, stop.id);
        ctx.db
          .prepare('UPDATE shipments SET route_id = ? WHERE id = ?')
          .run(target.id, stop.shipment_id);
        ctx.db
          .prepare(
            'INSERT INTO shipment_events (shipment_id, at, status, actor_id, note) VALUES (?, ?, ?, ?, ?)',
          )
          .run(
            stop.shipment_id,
            ctx.nowIso(),
            'out_for_delivery',
            req.user.id,
            `Handed over to ${to.name}: ${b.reason}`,
          );
      }
      return { from_route: route.id, to_route: target.id, moved: moving.map((s) => s.shipment_id) };
    })();
    audit(ctx, req, { action: 'route.handover', entity: 'route', entityId: route.id, after: out });
    res.json(out);
  });
  app.use('/api/routes', h);
}
