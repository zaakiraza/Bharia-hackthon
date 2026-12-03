import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate, str, oneOf, date, bool, int } from '../../lib/validate.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { pktDate } from '../../lib/time.js';
import { audit } from '../../lib/audit.js';
import { isOnShift, worksOn } from '../shifts/service.js';
import { load, vehicleOf, WORK_DATE_SQL } from '../couriers/service.js';
import * as svc from './service.js';

const ZONES = ['north', 'south', 'east', 'west', 'central'];

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'dispatcher'));

  r.get('/board', (req, res) => {
    const zone = String(req.query.zone ?? 'north');
    if (!ZONES.includes(zone)) throw badRequest('zone is not valid');
    const date = String(req.query.date ?? pktDate(ctx.now()));
    const unassigned = ctx.db
      .prepare(
        `SELECT id, merchant_id, status, priority, fragile, recipient_name, line1, postcode, weight_g, length_cm, width_cm, height_cm,
      cod_paisa, hold_reason, promised_date, next_attempt_date, attempts, window_start, window_end, service
      FROM shipments WHERE zone = ? AND status IN ('booked','attempted') AND courier_id IS NULL AND ${WORK_DATE_SQL} = ?
      ORDER BY priority DESC, booked_at ASC, id ASC`,
      )
      .all(zone, date);
    const late = ctx.db
      .prepare(
        `SELECT COUNT(*) AS n FROM shipments WHERE zone = ? AND status IN ('booked','attempted') AND ${WORK_DATE_SQL} < ?`,
      )
      .get(zone, date).n;
    const couriers = ctx.db
      .prepare(`SELECT * FROM couriers WHERE zone = ? AND status = 'active' ORDER BY name, id`)
      .all(zone)
      .map((c) => {
        const v = vehicleOf(ctx, c);
        return {
          id: c.id,
          name: c.name,
          rating: c.rating,
          works_today: worksOn(ctx, c.id, date),
          on_shift_now: isOnShift(ctx, c.id, ctx.now()),
          vehicle: v && {
            type: v.type,
            plate: v.plate,
            max_weight_g: v.max_weight_g,
            max_volume_cm3: v.max_volume_cm3,
          },
          load: load(ctx, c.id, date),
        };
      });
    const locks = ctx.db
      .prepare('SELECT * FROM dispatch_locks WHERE expires_at > ?')
      .all(ctx.nowIso());
    res.json({
      zone,
      date,
      unassigned: unassigned.map((s) => ({
        ...s,
        priority: !!s.priority,
        fragile: !!s.fragile,
        on_hold: s.hold_reason === 'cod_verification',
      })),
      couriers,
      locks,
      overdue: late,
    });
  });

  r.post('/lock/:shipmentId', (req, res) => {
    if (!ctx.db.prepare('SELECT 1 FROM shipments WHERE id = ?').get(req.params.shipmentId))
      throw notFound('Shipment');
    res.json(svc.lock(ctx, req.params.shipmentId, req.user.id));
  });
  r.delete('/lock/:shipmentId', (req, res) => {
    svc.unlock(ctx, req.params.shipmentId, req.user.id);
    res.status(204).end();
  });

  r.post('/assign', (req, res) => {
    const b = validate(req.body, {
      shipment_id: str({ required: true, max: 20 }),
      courier_id: str({ required: true, max: 20 }),
    });
    res.json(svc.assign(ctx, req, b.shipment_id, b.courier_id));
  });

  r.post('/check', (req, res) => {
    const b = validate(req.body, {
      shipment_id: str({ required: true, max: 20 }),
      courier_id: str({ required: true, max: 20 }),
    });
    const s = ctx.db.prepare('SELECT * FROM shipments WHERE id = ?').get(b.shipment_id);
    const c = ctx.db.prepare('SELECT * FROM couriers WHERE id = ?').get(b.courier_id);
    if (!s || !c) throw notFound('Shipment or courier');
    const why = svc.whyNot(ctx, c, s);
    res.json({ ok: !why, reason: why });
  });

  r.post('/unassign', (req, res) => {
    const b = validate(req.body, { shipment_id: str({ required: true, max: 20 }) });
    res.json(svc.unassign(ctx, req, b.shipment_id));
  });

  r.post('/auto', (req, res) => {
    const b = validate(req.body, { zone: oneOf(ZONES, { required: true }), date: date() });
    res.json(svc.autoDispatch(ctx, req, b.zone, b.date ?? pktDate(ctx.now())));
  });

  r.get('/rules', (_req, res) =>
    res.json(ctx.db.prepare('SELECT * FROM dispatch_rules ORDER BY id').all()),
  );
  r.put('/rules/:id', (req, res) => {
    const before = ctx.db.prepare('SELECT * FROM dispatch_rules WHERE id = ?').get(req.params.id);
    if (!before) throw notFound('Rule');
    const b = validate(
      req.body,
      {
        name: str({ min: 1, max: 60 }),
        enabled: bool(),
        priority_first: bool(),
        max_per_courier: int({ min: 1, max: 200 }),
      },
      { partial: true },
    );
    for (const k of ['enabled', 'priority_first']) if (b[k] !== undefined) b[k] = b[k] ? 1 : 0;
    const cols = Object.keys(b);
    if (cols.length)
      ctx.db
        .prepare(`UPDATE dispatch_rules SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
        .run(...cols.map((c) => b[c]), req.params.id);
    audit(ctx, req, {
      action: 'dispatch_rule.update',
      entity: 'dispatch_rule',
      entityId: req.params.id,
      before,
      after: b,
    });
    res.json(ctx.db.prepare('SELECT * FROM dispatch_rules WHERE id = ?').get(req.params.id));
  });

  app.use('/api/dispatch', r);
}
