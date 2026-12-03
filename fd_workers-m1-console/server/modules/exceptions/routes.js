import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
} from '../../middleware/auth.js';
import { validate, str, oneOf } from '../../lib/validate.js';
import { paged, sortClause } from '../../lib/paging.js';
import * as svc from './service.js';

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get(
    '/',
    requireRole('admin', 'dispatcher', 'support', 'merchant', 'merchant_admin'),
    (req, res) => {
      const where = [];
      const params = [];
      const own = merchantScope(req);
      if (own) {
        where.push('s.merchant_id = ?');
        params.push(own);
      }
      for (const k of ['status', 'kind', 'priority']) {
        if (req.query[k]) {
          where.push(`e.${k} = ?`);
          params.push(String(req.query[k]));
        }
      }
      if (req.query.zone) {
        where.push('s.zone = ?');
        params.push(String(req.query.zone));
      }
      if (req.query.overdue === 'true') {
        where.push(`e.status = 'open' AND e.due_at < ?`);
        params.push(ctx.nowIso());
      }
      const out = paged(
        ctx.db,
        {
          select: 'e.*, s.zone, s.merchant_id, s.recipient_name',
          from: 'exceptions e JOIN shipments s ON s.id = e.shipment_id',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: sortClause(req.query.sort, ['due_at', 'opened_at'], 'e.due_at ASC', 'e.id ASC'),
        },
        req.query,
      );
      const now = ctx.nowIso();
      out.items = out.items.map((e) => ({ ...e, overdue: e.status === 'open' && e.due_at < now }));
      res.json(out);
    },
  );

  r.post('/', requireRole('admin', 'dispatcher', 'support'), (req, res) => {
    const b = validate(req.body, {
      shipment_id: str({ required: true, max: 20 }),
      kind: oneOf(svc.KINDS, { required: true }),
      priority: oneOf(['normal', 'high'], { default: 'normal' }),
      description: str({ required: true, min: 5, max: 1000 }),
    });
    res.status(201).json(svc.open(ctx, req, b));
  });

  r.get(
    '/:id',
    requireRole('admin', 'dispatcher', 'support', 'merchant', 'merchant_admin'),
    (req, res) => {
      const e = svc.getException(ctx, req.params.id);
      assertMerchantAccess(req, e.merchant_id);
      res.json(e);
    },
  );

  r.post('/:id/resolve', requireRole('admin', 'dispatcher', 'support'), (req, res) => {
    const b = validate(req.body, { resolution: str({ required: true, max: 1000 }) });
    res.json(svc.resolve(ctx, req, req.params.id, b.resolution));
  });

  app.use('/api/exceptions', r);
}
