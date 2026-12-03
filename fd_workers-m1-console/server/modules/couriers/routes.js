import { router } from '../../lib/http.js';
import { requireAuth, requireRole, assertCourierAccess } from '../../middleware/auth.js';
import { validate, str, phone, oneOf, num, int, date, normalisePhone } from '../../lib/validate.js';
import { notFound, badRequest, conflict } from '../../lib/errors.js';
import { nextId } from '../../lib/ids.js';
import { paged, sortClause, pageParams } from '../../lib/paging.js';
import { audit } from '../../lib/audit.js';
import { pktDate } from '../../lib/time.js';
import { isOnShift } from '../shifts/service.js';
import { load, vehicleOf } from './service.js';

const ZONES = ['north', 'south', 'east', 'west', 'central'];

export function courierDetail(ctx, id, date) {
  const c = ctx.db.prepare('SELECT * FROM couriers WHERE id = ?').get(id);
  if (!c) throw notFound('Courier');
  c.vehicle = vehicleOf(ctx, c);
  c.shifts = ctx.db
    .prepare(
      'SELECT weekday, start_time, end_time FROM shifts WHERE courier_id = ? ORDER BY weekday, start_time',
    )
    .all(id);
  c.documents = ctx.db
    .prepare('SELECT * FROM courier_documents WHERE courier_id = ? ORDER BY id')
    .all(id);
  c.on_shift = isOnShift(ctx, id, ctx.now());
  c.load = load(ctx, id, date);
  c.leave = ctx.db
    .prepare(`SELECT * FROM leave_requests WHERE courier_id = ? ORDER BY from_date DESC LIMIT 10`)
    .all(id);
  return c;
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get('/', requireRole('admin', 'dispatcher', 'finance', 'support'), (req, res) => {
    const where = [],
      params = [];
    if (req.query.zone) {
      where.push('c.zone = ?');
      params.push(String(req.query.zone));
    }
    if (req.query.status) {
      where.push('c.status = ?');
      params.push(String(req.query.status));
    }
    if (req.query.q) {
      where.push('(c.name LIKE ? OR c.id = ? OR c.phone = ?)');
      params.push(`%${req.query.q}%`, String(req.query.q).toUpperCase(), String(req.query.q));
    }
    const wantShift = req.query.on_shift !== undefined && req.query.on_shift !== '';
    const out = paged(
      ctx.db,
      {
        select: 'c.*, v.plate, v.type AS vehicle_type, v.max_weight_g, v.max_volume_cm3',
        from: 'couriers c LEFT JOIN vehicles v ON v.id = c.vehicle_id',
        where: where.length ? `WHERE ${where.join(' AND ')}` : '',
        params,
        order: sortClause(
          req.query.sort,
          ['name', 'rating', 'zone', 'hired_on'],
          'c.name ASC',
          'c.id ASC',
        ),
      },
      // The on-shift filter is applied before paging, so pages and totals stay right.
      wantShift ? { ...req.query, page: 1, per_page: 100 } : req.query,
      wantShift ? { maxPer: 100000, defPer: 100 } : undefined,
    );
    const date = String(req.query.date ?? pktDate(ctx.now()));
    if (wantShift) {
      const want = req.query.on_shift === 'true';
      const all = ctx.db
        .prepare(
          `SELECT c.*, v.plate, v.type AS vehicle_type, v.max_weight_g, v.max_volume_cm3 FROM couriers c LEFT JOIN vehicles v ON v.id = c.vehicle_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.name ASC, c.id ASC`,
        )
        .all(...params)
        .filter((c) => isOnShift(ctx, c.id, ctx.now()) === want);
      const { page, per, offset } = pageParams(req.query);
      out.items = all.slice(offset, offset + per);
      out.total = all.length;
      out.page = page;
      out.per_page = per;
    }
    for (const c of out.items) {
      c.on_shift = isOnShift(ctx, c.id, ctx.now());
      c.load = load(ctx, c.id, date);
    }
    res.json(out);
  });

  r.post('/', requireRole('admin', 'dispatcher'), (req, res) => {
    const b = validate(req.body, {
      name: str({ required: true, min: 1, max: 100 }),
      phone: phone({ required: true }),
      zone: oneOf(ZONES, { required: true }),
      rating: num({ min: 0, max: 5, default: 4 }),
      vehicle_id: str({ max: 20 }),
      hired_on: date(),
    });
    if (b.vehicle_id) {
      if (!ctx.db.prepare('SELECT 1 FROM vehicles WHERE id = ?').get(b.vehicle_id))
        throw badRequest('Unknown vehicle');
      if (
        ctx.db
          .prepare(`SELECT 1 FROM couriers WHERE vehicle_id = ? AND status = 'active'`)
          .get(b.vehicle_id)
      )
        throw conflict('That vehicle is already assigned');
    }
    const id = nextId(ctx.db, 'couriers');
    ctx.db
      .prepare(
        `INSERT INTO couriers (id, name, phone, zone, rating, base_rating, status, vehicle_id, hired_on, leave_allowance_days) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      )
      .run(
        id,
        b.name,
        normalisePhone(b.phone),
        b.zone,
        b.rating,
        b.rating,
        b.vehicle_id ?? null,
        b.hired_on ?? pktDate(ctx.now()),
        ctx.settings().leave_allowance_days,
      );
    audit(ctx, req, { action: 'courier.create', entity: 'courier', entityId: id, after: b });
    res.status(201).json(courierDetail(ctx, id, pktDate(ctx.now())));
  });

  r.get('/:id', requireRole('admin', 'dispatcher', 'finance', 'support', 'courier'), (req, res) => {
    assertCourierAccess(req, req.params.id);
    res.json(courierDetail(ctx, req.params.id, String(req.query.date ?? pktDate(ctx.now()))));
  });

  r.patch('/:id', requireRole('admin', 'dispatcher'), (req, res) => {
    const before = ctx.db.prepare('SELECT * FROM couriers WHERE id = ?').get(req.params.id);
    if (!before) throw notFound('Courier');
    const b = validate(
      req.body,
      {
        name: str({ min: 1, max: 100 }),
        phone: phone(),
        zone: oneOf(ZONES),
        rating: num({ min: 0, max: 5 }),
        status: oneOf(['active', 'suspended', 'left']),
        vehicle_id: str({ max: 20, nullable: true }),
        leave_allowance_days: int({ min: 0, max: 60 }),
      },
      { partial: true },
    );
    if (b.phone) b.phone = normalisePhone(b.phone);
    if (b.vehicle_id && b.vehicle_id !== before.vehicle_id) {
      if (!ctx.db.prepare('SELECT 1 FROM vehicles WHERE id = ?').get(b.vehicle_id))
        throw badRequest('Unknown vehicle');
      if (
        ctx.db
          .prepare(`SELECT 1 FROM couriers WHERE vehicle_id = ? AND status = 'active' AND id != ?`)
          .get(b.vehicle_id, req.params.id)
      )
        throw conflict('That vehicle is already assigned');
    }
    if (b.zone && b.zone !== before.zone) {
      const open = ctx.db
        .prepare(
          `SELECT COUNT(*) AS n FROM shipments WHERE courier_id = ? AND status IN ('assigned','out_for_delivery')`,
        )
        .get(req.params.id).n;
      if (open) throw conflict("Unassign this courier's shipments before changing their zone");
    }
    const cols = Object.keys(b);
    if (cols.length)
      ctx.db
        .prepare(`UPDATE couriers SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
        .run(...cols.map((c) => b[c]), req.params.id);
    audit(ctx, req, {
      action: 'courier.update',
      entity: 'courier',
      entityId: req.params.id,
      before,
      after: b,
    });
    res.json(courierDetail(ctx, req.params.id, pktDate(ctx.now())));
  });

  r.get('/:id/documents', requireRole('admin', 'dispatcher'), (req, res) => {
    res.json(
      ctx.db
        .prepare('SELECT * FROM courier_documents WHERE courier_id = ? ORDER BY id')
        .all(req.params.id),
    );
  });
  r.post('/:id/documents', requireRole('admin', 'dispatcher'), (req, res) => {
    const b = validate(req.body, {
      kind: oneOf(['cnic', 'licence', 'vehicle_registration', 'insurance'], { required: true }),
      number: str({ required: true, min: 1, max: 40 }),
      expires_on: date(),
      file_id: str({ max: 40 }),
    });
    const info = ctx.db
      .prepare(
        'INSERT INTO courier_documents (courier_id, kind, number, expires_on, file_id) VALUES (?, ?, ?, ?, ?)',
      )
      .run(req.params.id, b.kind, b.number, b.expires_on ?? null, b.file_id ?? null);
    res
      .status(201)
      .json(
        ctx.db.prepare('SELECT * FROM courier_documents WHERE id = ?').get(info.lastInsertRowid),
      );
  });

  r.get('/:id/stats', requireRole('admin', 'dispatcher', 'finance'), (req, res) => {
    const from = String(req.query.from ?? '0000'),
      to = String(req.query.to ?? '9999');
    res.json(
      ctx.db
        .prepare(
          `SELECT COUNT(*) AS delivered, SUM(substr(datetime(delivered_at, '+5 hours'), 1, 10) <= promised_date) AS on_time_rough FROM shipments
      WHERE courier_id = ? AND status = 'delivered' AND promised_date BETWEEN ? AND ?`,
        )
        .get(req.params.id, from, to),
    );
  });

  app.use('/api/couriers', r);

  const v = router();
  v.use(requireAuth(ctx), requireRole('admin', 'dispatcher'));
  v.get('/', (req, res) => {
    res.json(
      paged(
        ctx.db,
        {
          select: 'v.*, c.id AS courier_id, c.name AS courier_name',
          from: `vehicles v LEFT JOIN couriers c ON c.vehicle_id = v.id AND c.status = 'active'`,
          where: req.query.type ? 'WHERE v.type = ?' : '',
          params: req.query.type ? [String(req.query.type)] : [],
          order: 'v.plate ASC, v.id ASC',
        },
        req.query,
      ),
    );
  });
  v.post('/', (req, res) => {
    const b = validate(req.body, {
      plate: str({ required: true, min: 3, max: 15 }),
      type: oneOf(['bike', 'car', 'van', 'truck'], { required: true }),
      max_weight_g: int({ required: true, min: 1000, max: 5000000 }),
      max_volume_cm3: int({ required: true, min: 1000, max: 50000000 }),
    });
    const id = nextId(ctx.db, 'vehicles');
    ctx.db
      .prepare(
        `INSERT INTO vehicles (id, plate, type, max_weight_g, max_volume_cm3, status) VALUES (?, ?, ?, ?, ?, 'active')`,
      )
      .run(id, b.plate.toUpperCase(), b.type, b.max_weight_g, b.max_volume_cm3);
    audit(ctx, req, { action: 'vehicle.create', entity: 'vehicle', entityId: id, after: b });
    res.status(201).json(ctx.db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id));
  });
  v.get('/:id', (req, res) => {
    const row = ctx.db.prepare('SELECT * FROM vehicles WHERE id = ?').get(req.params.id);
    if (!row) throw notFound('Vehicle');
    res.json(row);
  });
  v.patch('/:id', (req, res) => {
    const before = ctx.db.prepare('SELECT * FROM vehicles WHERE id = ?').get(req.params.id);
    if (!before) throw notFound('Vehicle');
    const b = validate(
      req.body,
      {
        max_weight_g: int({ min: 1000 }),
        max_volume_cm3: int({ min: 1000 }),
        status: oneOf(['active', 'maintenance', 'retired']),
      },
      { partial: true },
    );
    const cols = Object.keys(b);
    if (cols.length)
      ctx.db
        .prepare(`UPDATE vehicles SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
        .run(...cols.map((c) => b[c]), req.params.id);
    audit(ctx, req, {
      action: 'vehicle.update',
      entity: 'vehicle',
      entityId: req.params.id,
      before,
      after: b,
    });
    res.json(ctx.db.prepare('SELECT * FROM vehicles WHERE id = ?').get(req.params.id));
  });
  app.use('/api/vehicles', v);
}
