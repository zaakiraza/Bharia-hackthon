import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate, int, date, str, oneOf } from '../../lib/validate.js';
import { notFound, forbidden } from '../../lib/errors.js';
import { pktDate } from '../../lib/time.js';
import * as svc from './service.js';

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));
  const vehicle = (id) => {
    const v = ctx.db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id);
    if (!v) throw notFound('Vehicle');
    return v;
  };
  const ownVehicle = (req, id) => {
    if (req.user.role !== 'courier') return;
    const c = ctx.db
      .prepare('SELECT vehicle_id FROM couriers WHERE id = ?')
      .get(req.user.courier_id);
    if (c?.vehicle_id !== id) throw forbidden();
  };

  r.get('/vehicles/:id', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    ownVehicle(req, req.params.id);
    const v = vehicle(req.params.id);
    res.json({
      ...v,
      service: svc.serviceStatus(ctx, v),
      grounded: svc.isGrounded(ctx, v.id),
      services: ctx.db
        .prepare('SELECT * FROM vehicle_services WHERE vehicle_id = ? ORDER BY serviced_on DESC')
        .all(v.id),
      defects: ctx.db
        .prepare('SELECT * FROM vehicle_defects WHERE vehicle_id = ? ORDER BY reported_at DESC')
        .all(v.id),
      fuel: ctx.db
        .prepare('SELECT * FROM fuel_logs WHERE vehicle_id = ? ORDER BY date DESC LIMIT 20')
        .all(v.id),
    });
  });
  r.post('/vehicles/:id/odometer', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    ownVehicle(req, req.params.id);
    vehicle(req.params.id);
    const b = validate(req.body, { km: int({ required: true, min: 0, max: 2000000 }) });
    res.status(201).json(svc.recordOdometer(ctx, req, req.params.id, b.km));
  });
  r.post('/vehicles/:id/services', requireRole('admin', 'dispatcher'), (req, res) => {
    vehicle(req.params.id);
    const b = validate(req.body, {
      serviced_on: date(),
      odometer_km: int({ required: true, min: 0 }),
      workshop: str({ max: 100 }),
      cost_paisa: int({ min: 0 }),
      notes: str({ max: 500 }),
    });
    svc.logService(ctx, req, req.params.id, b);
    res.status(201).json(svc.serviceStatus(ctx, vehicle(req.params.id)));
  });
  r.post('/vehicles/:id/defects', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    ownVehicle(req, req.params.id);
    vehicle(req.params.id);
    const b = validate(req.body, {
      description: str({ required: true, min: 5, max: 500 }),
      severity: oneOf(['minor', 'unsafe'], { required: true }),
    });
    res.status(201).json(svc.reportDefect(ctx, req, req.params.id, b.description, b.severity));
  });
  r.post('/defects/:id/fix', requireRole('admin', 'dispatcher'), (req, res) =>
    res.json(svc.fixDefect(ctx, req.params.id)),
  );
  r.post('/vehicles/:id/fuel', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    ownVehicle(req, req.params.id);
    vehicle(req.params.id);
    const b = validate(req.body, {
      date: date(),
      litres_ml: int({ required: true, min: 100, max: 200000 }),
      amount_paisa: int({ required: true, min: 1 }),
      odometer_km: int({ required: true, min: 0 }),
    });
    const info = ctx.db
      .prepare(
        'INSERT INTO fuel_logs (vehicle_id, date, litres_ml, amount_paisa, odometer_km, courier_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        req.params.id,
        b.date ?? pktDate(ctx.now()),
        b.litres_ml,
        b.amount_paisa,
        b.odometer_km,
        req.user.courier_id ?? null,
        ctx.nowIso(),
      );
    res
      .status(201)
      .json(ctx.db.prepare('SELECT * FROM fuel_logs WHERE id = ?').get(info.lastInsertRowid));
  });
  r.get('/due', requireRole('admin', 'dispatcher'), (req, res) =>
    res.json(svc.upcoming(ctx, Number(req.query.days ?? 14))),
  );
  r.get('/fuel-report', requireRole('admin', 'dispatcher', 'finance'), (req, res) => {
    const b = validate(req.query, { month: str({ required: true, pattern: /^\d{4}-\d{2}$/ }) });
    res.json(svc.fuelReport(ctx, b.month));
  });
  app.use('/api/fleet', r);
}
