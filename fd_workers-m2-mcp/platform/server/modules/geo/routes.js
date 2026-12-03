import express from 'express';
import { router } from '../../lib/http.js';
import { parseCsv } from '../../lib/csv.js';
import { isValidDate } from '../../lib/time.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
  isMerchant,
} from '../../middleware/auth.js';
import { validate, str, date, phone, num, normalisePhone } from '../../lib/validate.js';
import { notFound, badRequest } from '../../lib/errors.js';
import { nextId } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { zones, zoneForPostcode, pointForPostcode } from './service.js';

export function mount(app, ctx) {
  const z = router();
  z.use(requireAuth(ctx));
  z.get('/', (_req, res) => res.json(zones(ctx)));
  z.get('/lookup', (req, res) => {
    const zone = zoneForPostcode(ctx, String(req.query.postcode ?? ''));
    if (!zone) throw notFound('Zone for that postcode');
    res.json(zone);
  });
  // Admin: depot details and speed (handbook 39).
  z.put('/:code', requireRole('admin'), (req, res) => {
    const zone = ctx.db.prepare('SELECT * FROM zones WHERE code = ?').get(req.params.code);
    if (!zone) throw notFound('Zone');
    const b = validate(
      req.body,
      {
        depot_name: str({ min: 2, max: 80 }),
        depot_address: str({ min: 5, max: 200 }),
        avg_speed_kmh: num({ min: 5, max: 80 }),
      },
      { partial: true },
    );
    const next = { ...zone, ...b };
    ctx.db
      .prepare(
        'UPDATE zones SET depot_name = ?, depot_address = ?, avg_speed_kmh = ? WHERE code = ?',
      )
      .run(next.depot_name, next.depot_address, next.avg_speed_kmh, zone.code);
    ctx.cache.invalidateTag('zones');
    audit(ctx, req, {
      action: 'zone.update',
      entity: 'zone',
      entityId: zone.code,
      before: zone,
      after: b,
    });
    res.json(ctx.db.prepare('SELECT * FROM zones WHERE code = ?').get(zone.code));
  });

  // Admin: postcode ranges. Must cover 54000 to 54999 with no gaps or overlaps (handbook 39).
  z.post('/ranges', requireRole('admin'), (req, res) => {
    const list = Array.isArray(req.body?.ranges) ? req.body.ranges : null;
    if (!list || list.length !== 5) throw badRequest('Send ranges for all five zones');
    const codes = new Set(list.map((r) => r.code));
    for (const c of ['north', 'south', 'east', 'west', 'central'])
      if (!codes.has(c)) throw badRequest(`Missing zone ${c}`);
    for (const r of list) {
      if (!Number.isInteger(r.from) || !Number.isInteger(r.to) || r.from > r.to)
        throw badRequest(`Range for ${r.code} is not valid`);
    }
    const sorted = [...list].sort((a, b) => a.from - b.from);
    if (sorted[0].from !== 54000 || sorted[sorted.length - 1].to !== 54999)
      throw badRequest('Ranges must cover 54000 to 54999');
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].from !== sorted[i - 1].to + 1)
        throw badRequest(
          `Ranges must not overlap or leave gaps (${sorted[i - 1].code} and ${sorted[i].code})`,
        );
    }
    const before = ctx.db
      .prepare('SELECT code, postcode_from, postcode_to FROM zones ORDER BY postcode_from')
      .all();
    ctx.db.transaction(() => {
      for (const r of list)
        ctx.db
          .prepare('UPDATE zones SET postcode_from = ?, postcode_to = ? WHERE code = ?')
          .run(r.from, r.to, r.code);
    })();
    ctx.cache.invalidateTag('zones');
    audit(ctx, req, {
      action: 'zone.ranges',
      entity: 'zone',
      entityId: 'all',
      before,
      after: list,
    });
    res.json(ctx.db.prepare('SELECT * FROM zones ORDER BY postcode_from').all());
  });

  app.use('/api/zones', z);

  const a = router();
  a.use(requireAuth(ctx), requireRole('admin', 'dispatcher', 'merchant', 'merchant_admin'));
  a.get('/', (req, res) => {
    const own = merchantScope(req) ?? req.query.merchant_id;
    const rows = own
      ? ctx.db.prepare('SELECT * FROM addresses WHERE merchant_id = ? ORDER BY label').all(own)
      : ctx.db.prepare('SELECT * FROM addresses ORDER BY label LIMIT 500').all();
    res.json(rows);
  });
  a.post('/', (req, res) => {
    const b = validate(req.body, {
      merchant_id: str({ max: 20 }),
      label: str({ required: true, min: 1, max: 60 }),
      name: str({ required: true, min: 1, max: 100 }),
      phone: phone(),
      line1: str({ required: true, min: 1, max: 200 }),
      line2: str({ max: 200 }),
      postcode: str({ required: true, pattern: /^\d{5}$/ }),
      lat: num({ min: -90, max: 90 }),
      lng: num({ min: -180, max: 180 }),
    });
    const merchantId = isMerchant(req.user) ? req.user.merchant_id : b.merchant_id;
    if (!merchantId) throw badRequest('merchant_id is required');
    const zone = zoneForPostcode(ctx, b.postcode);
    if (!zone) throw badRequest('Postcode is outside our delivery area');
    const pt = b.lat != null ? { lat: b.lat, lng: b.lng } : pointForPostcode(zone, b.postcode);
    const id = nextId(ctx.db, 'addresses');
    ctx.db
      .prepare(
        'INSERT INTO addresses (id, merchant_id, label, name, phone, line1, line2, postcode, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        merchantId,
        b.label,
        b.name,
        normalisePhone(b.phone) ?? null,
        b.line1,
        b.line2 ?? null,
        b.postcode,
        pt.lat,
        pt.lng,
      );
    res.status(201).json(ctx.db.prepare('SELECT * FROM addresses WHERE id = ?').get(id));
  });
  a.delete('/:id', (req, res) => {
    const row = ctx.db.prepare('SELECT * FROM addresses WHERE id = ?').get(req.params.id);
    if (!row) throw notFound('Address');
    assertMerchantAccess(req, row.merchant_id);
    ctx.db.prepare('DELETE FROM addresses WHERE id = ?').run(req.params.id);
    res.status(204).end();
  });
  app.use('/api/addresses', a);

  const h = router();
  h.use(requireAuth(ctx));
  h.get('/', (req, res) => {
    const year = req.query.year ? String(req.query.year) : null;
    res.json(
      year
        ? ctx.db.prepare('SELECT * FROM holidays WHERE date LIKE ? ORDER BY date').all(`${year}-%`)
        : ctx.db.prepare('SELECT * FROM holidays ORDER BY date').all(),
    );
  });
  h.post('/', requireRole('admin'), (req, res) => {
    const b = validate(req.body, {
      date: date({ required: true }),
      name: str({ required: true, min: 1, max: 100 }),
    });
    ctx.db
      .prepare(
        'INSERT INTO holidays (date, name) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET name = excluded.name',
      )
      .run(b.date, b.name);
    ctx.cache.invalidateTag('holidays');
    audit(ctx, req, { action: 'holiday.set', entity: 'holiday', entityId: b.date, after: b });
    res.status(201).json(b);
  });
  h.delete('/:date', requireRole('admin'), (req, res) => {
    ctx.db.prepare('DELETE FROM holidays WHERE date = ?').run(req.params.date);
    ctx.cache.invalidateTag('holidays');
    audit(ctx, req, { action: 'holiday.delete', entity: 'holiday', entityId: req.params.date });
    res.status(204).end();
  });
  // Import holidays from CSV text: date,name per line (header optional).
  h.post(
    '/import',
    requireRole('admin'),
    express.text({ type: ['text/csv', 'text/plain'], limit: '100kb' }),
    (req, res) => {
      if (typeof req.body !== 'string' || !req.body.trim())
        throw badRequest('Send CSV text: date,name');
      const rows = parseCsv(req.body).filter((r) => r[0] && r[0].toLowerCase() !== 'date');
      const errors = [];
      const ok = [];
      for (const [i, r] of rows.entries()) {
        const d = String(r[0]).trim();
        const name = String(r[1] ?? '').trim();
        if (!isValidDate(d) || !name)
          errors.push({ line: i + 1, error: 'needs a date YYYY-MM-DD and a name' });
        else ok.push([d, name]);
      }
      if (errors.length) throw badRequest('Some lines are not valid', { lines: errors });
      ctx.db.transaction(() => {
        for (const [d, name] of ok)
          ctx.db
            .prepare(
              'INSERT INTO holidays (date, name) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET name = excluded.name',
            )
            .run(d, name);
      })();
      ctx.cache.invalidateTag('holidays');
      audit(ctx, req, {
        action: 'holiday.import',
        entity: 'holiday',
        entityId: 'import',
        after: { count: ok.length },
      });
      res.json({ imported: ok.length });
    },
  );

  app.use('/api/holidays', h);
}
