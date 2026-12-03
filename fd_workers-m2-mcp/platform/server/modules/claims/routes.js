import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
} from '../../middleware/auth.js';
import { validate, str, int, oneOf, bool } from '../../lib/validate.js';
import { paged, sortClause } from '../../lib/paging.js';
import * as svc from './service.js';

const READ = ['admin', 'finance', 'support', 'merchant', 'merchant_admin'];

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get('/', requireRole(READ), (req, res) => {
    const where = [];
    const params = [];
    const own = merchantScope(req);
    if (own) {
      where.push('c.merchant_id = ?');
      params.push(own);
    } else if (req.query.merchant_id) {
      where.push('c.merchant_id = ?');
      params.push(String(req.query.merchant_id));
    }
    if (req.query.status) {
      const v = String(req.query.status).split(',');
      where.push(`c.status IN (${v.map(() => '?').join(',')})`);
      params.push(...v);
    }
    if (req.query.kind) {
      where.push('c.kind = ?');
      params.push(String(req.query.kind));
    }
    res.json(
      paged(
        ctx.db,
        {
          select: 'c.*, m.name AS merchant_name',
          from: 'claims c JOIN merchants m ON m.id = c.merchant_id',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: sortClause(
            req.query.sort,
            ['created_at', 'amount_claimed_paisa'],
            'c.created_at DESC',
            'c.id DESC',
          ),
        },
        req.query,
      ),
    );
  });

  r.get('/check/:shipmentId', requireRole(READ), (req, res) => {
    const s = ctx.db.prepare('SELECT * FROM shipments WHERE id = ?').get(req.params.shipmentId);
    if (!s)
      return res.status(404).json({ error: { code: 'not_found', message: 'Shipment not found' } });
    assertMerchantAccess(req, s.merchant_id);
    res.json({
      shipment_id: s.id,
      damage: svc.eligibility(ctx, s, 'damage'),
      loss: svc.eligibility(ctx, s, 'loss'),
      max_claim_paisa: svc.maxClaim(ctx, s.id),
      existing:
        ctx.db.prepare('SELECT id, status FROM claims WHERE shipment_id = ?').get(s.id) ?? null,
    });
  });

  r.post('/', requireRole('admin', 'support', 'merchant', 'merchant_admin'), (req, res) => {
    const b = validate(req.body, {
      shipment_id: str({ required: true, max: 20 }),
      kind: oneOf(['damage', 'loss'], { required: true }),
      description: str({ required: true, min: 10, max: 2000 }),
      amount_claimed_paisa: int({ required: true, min: 1 }),
      evidence_file_id: str({ max: 20 }),
    });
    res.status(201).json(svc.submit(ctx, req, b));
  });

  r.get('/:id', requireRole(READ), (req, res) => {
    const c = svc.getClaim(ctx, req.params.id);
    assertMerchantAccess(req, c.merchant_id);
    res.json(c);
  });

  r.post('/:id/review', requireRole('admin', 'finance', 'support'), (req, res) =>
    res.json(svc.review(ctx, req, req.params.id)),
  );

  r.post('/:id/decide', requireRole('admin', 'finance'), (req, res) => {
    const b = validate(req.body, {
      approve: bool({ required: true }),
      amount_approved_paisa: int({ min: 1 }),
      note: str({ max: 1000 }),
    });
    res.json(svc.decide(ctx, req, req.params.id, b));
  });

  app.use('/api/claims', r);
}
