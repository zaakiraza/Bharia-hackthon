import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
  isMerchant,
} from '../../middleware/auth.js';
import { validate, str, int, date, oneOf } from '../../lib/validate.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { paged, sortClause } from '../../lib/paging.js';
import { pktDate } from '../../lib/time.js';
import * as svc from './service.js';

const READ = ['admin', 'dispatcher', 'support', 'merchant', 'merchant_admin', 'courier'];

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get('/', requireRole(READ), (req, res) => {
    const where = [];
    const params = [];
    const own = merchantScope(req);
    if (own) {
      where.push('p.merchant_id = ?');
      params.push(own);
    } else if (req.query.merchant_id) {
      where.push('p.merchant_id = ?');
      params.push(String(req.query.merchant_id));
    }
    if (req.user.role === 'courier') {
      where.push('p.courier_id = ?');
      params.push(req.user.courier_id);
    }
    for (const k of ['date', 'zone', 'slot', 'status']) {
      if (req.query[k]) {
        const vals = String(req.query[k]).split(',');
        where.push(`p.${k} IN (${vals.map(() => '?').join(',')})`);
        params.push(...vals);
      }
    }
    res.json(
      paged(
        ctx.db,
        {
          select: 'p.*, m.name AS merchant_name, c.name AS courier_name',
          from: 'pickups p JOIN merchants m ON m.id = p.merchant_id LEFT JOIN couriers c ON c.id = p.courier_id',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: sortClause(
            req.query.sort,
            ['date', 'created_at', 'zone'],
            'p.date DESC, p.slot ASC',
            'p.id DESC',
          ),
        },
        req.query,
      ),
    );
  });

  r.get('/slots', requireRole(READ), (_req, res) => {
    const now = ctx.now();
    res.json(
      Object.entries(svc.SLOTS).map(([slot, s]) => ({
        slot,
        ...s,
        earliest_date: svc.earliestPickupDate(ctx, now, slot),
      })),
    );
  });

  r.post('/', requireRole('admin', 'dispatcher', 'merchant', 'merchant_admin'), (req, res) => {
    const b = validate(req.body, {
      merchant_id: str({ max: 20 }),
      date: date(),
      slot: oneOf(['morning', 'afternoon'], { required: true }),
      expected_parcels: int({ required: true, min: 1, max: 500 }),
      notes: str({ max: 300 }),
    });
    const merchantId = isMerchant(req.user) ? req.user.merchant_id : b.merchant_id;
    if (!merchantId) throw badRequest('merchant_id is required');
    const { pickup, created } = svc.request(ctx, req, merchantId, b);
    res.status(created ? 201 : 200).json(pickup);
  });

  r.get('/:id', requireRole(READ), (req, res) => {
    const p = svc.getPickup(ctx, req.params.id);
    assertMerchantAccess(req, p.merchant_id);
    if (req.user.role === 'courier' && p.courier_id !== req.user.courier_id) throw forbidden();
    p.shipments = ctx.db
      .prepare('SELECT id, recipient_name, status FROM shipments WHERE pickup_id = ? ORDER BY id')
      .all(p.id);
    res.json(p);
  });

  r.post('/:id/assign', requireRole('admin', 'dispatcher'), (req, res) => {
    const b = validate(req.body, { courier_id: str({ required: true, max: 20 }) });
    res.json(svc.assign(ctx, req, req.params.id, b.courier_id));
  });

  r.post('/:id/complete', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    const b = validate(req.body, { collected_parcels: int({ required: true, min: 0, max: 1000 }) });
    res.json(svc.complete(ctx, req, req.params.id, b.collected_parcels));
  });

  r.post('/:id/missed', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    const b = validate(req.body ?? {}, { reason: str({ max: 300 }) });
    res.json(svc.miss(ctx, req, req.params.id, b.reason));
  });

  r.post(
    '/:id/reschedule',
    requireRole('admin', 'dispatcher', 'merchant', 'merchant_admin'),
    (req, res) => {
      const p = svc.getPickup(ctx, req.params.id);
      assertMerchantAccess(req, p.merchant_id);
      const b = validate(req.body, { date: date({ required: true }) });
      res.status(201).json(svc.reschedule(ctx, req, req.params.id, b.date));
    },
  );

  r.post(
    '/:id/cancel',
    requireRole('admin', 'dispatcher', 'merchant', 'merchant_admin'),
    (req, res) => {
      const p = svc.getPickup(ctx, req.params.id);
      assertMerchantAccess(req, p.merchant_id);
      res.json(svc.cancel(ctx, req, req.params.id));
    },
  );

  r.get('/board/:date', requireRole('admin', 'dispatcher'), (req, res) => {
    const day = req.params.date === 'today' ? pktDate(ctx.now()) : req.params.date;
    const rows = ctx.db
      .prepare(
        `SELECT p.*, m.name AS merchant_name, c.name AS courier_name FROM pickups p JOIN merchants m ON m.id = p.merchant_id
         LEFT JOIN couriers c ON c.id = p.courier_id WHERE p.date = ? AND p.status != 'cancelled' ORDER BY p.zone, p.slot, m.name`,
      )
      .all(day);
    const byZone = {};
    for (const p of rows) (byZone[p.zone] ??= []).push(p);
    res.json({ date: day, zones: byZone, total: rows.length });
  });

  // Weekly pickup plan (handbook 46).
  r.get('/plan/mine', requireRole('merchant', 'merchant_admin'), (req, res) => {
    res.json(
      ctx.db
        .prepare(
          'SELECT weekday, slot, expected_parcels FROM pickup_plans WHERE merchant_id = ? ORDER BY weekday, slot',
        )
        .all(req.user.merchant_id),
    );
  });
  r.put('/plan/mine', requireRole('merchant', 'merchant_admin'), (req, res) => {
    const rows = Array.isArray(req.body?.plan) ? req.body.plan : null;
    if (!rows || rows.length > 12) throw badRequest('plan must be a list of at most 12 entries');
    for (const x of rows) {
      if (!Number.isInteger(x.weekday) || x.weekday < 1 || x.weekday > 6)
        throw badRequest('weekday must be 1 (Monday) to 6 (Saturday)');
      if (!['morning', 'afternoon'].includes(x.slot))
        throw badRequest('slot must be morning or afternoon');
      if (
        !Number.isInteger(x.expected_parcels) ||
        x.expected_parcels < 1 ||
        x.expected_parcels > 500
      )
        throw badRequest('expected_parcels must be 1 to 500');
    }
    ctx.db.transaction(() => {
      ctx.db.prepare('DELETE FROM pickup_plans WHERE merchant_id = ?').run(req.user.merchant_id);
      const ins = ctx.db.prepare(
        'INSERT INTO pickup_plans (merchant_id, weekday, slot, expected_parcels) VALUES (?, ?, ?, ?)',
      );
      for (const x of rows) ins.run(req.user.merchant_id, x.weekday, x.slot, x.expected_parcels);
    })();
    res.json(
      ctx.db
        .prepare(
          'SELECT weekday, slot, expected_parcels FROM pickup_plans WHERE merchant_id = ? ORDER BY weekday, slot',
        )
        .all(req.user.merchant_id),
    );
  });

  app.use('/api/pickups', r);
}
