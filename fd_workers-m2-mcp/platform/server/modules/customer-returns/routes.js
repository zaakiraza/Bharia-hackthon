import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
} from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { validate, str, oneOf, bool } from '../../lib/validate.js';
import { notFound } from '../../lib/errors.js';
import { paged } from '../../lib/paging.js';
import * as svc from './service.js';

export function mount(app, ctx) {
  const pub = router();
  pub.use(rateLimit(ctx, { windowMs: 60000, max: 10, key: (req) => `rr:${req.ip}` }));
  pub.post('/:token/return', (req, res) => {
    const s = /^[A-Za-z0-9]{16}$/.test(req.params.token)
      ? ctx.db.prepare('SELECT * FROM shipments WHERE tracking_token = ?').get(req.params.token)
      : null;
    if (!s) throw notFound('Tracking number');
    const b = validate(req.body, {
      reason: oneOf(svc.REASONS, { required: true }),
      comment: str({ max: 500 }),
    });
    const r = svc.requestReturn(ctx, s, b.reason, b.comment);
    res.status(201).json({ id: r.id, status: r.status });
  });
  app.use('/api/track', pub);

  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'support', 'merchant', 'merchant_admin'));
  r.get('/', (req, res) => {
    const where = [];
    const params = [];
    const own = merchantScope(req);
    if (own) {
      where.push('rr.merchant_id = ?');
      params.push(own);
    }
    if (req.query.status) {
      where.push('rr.status = ?');
      params.push(String(req.query.status));
    }
    res.json(
      paged(
        ctx.db,
        {
          select: 'rr.*, s.recipient_name, s.zone, m.name AS merchant_name',
          from: 'return_requests rr JOIN shipments s ON s.id = rr.shipment_id JOIN merchants m ON m.id = rr.merchant_id',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: 'rr.created_at DESC, rr.id DESC',
        },
        req.query,
      ),
    );
  });
  r.get('/:id', (req, res) => {
    const x = svc.getRequest(ctx, req.params.id);
    assertMerchantAccess(req, x.merchant_id);
    res.json(x);
  });
  r.post('/:id/decide', (req, res) => {
    const x = svc.getRequest(ctx, req.params.id);
    assertMerchantAccess(req, x.merchant_id);
    const b = validate(req.body, { approve: bool({ required: true }) });
    res.json(svc.decide(ctx, req, req.params.id, b.approve));
  });
  app.use('/api/return-requests', r);
}
