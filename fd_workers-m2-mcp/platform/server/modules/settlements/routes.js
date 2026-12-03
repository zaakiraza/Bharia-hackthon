import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
} from '../../middleware/auth.js';
import { validate, str, date } from '../../lib/validate.js';
import { paged, sortClause } from '../../lib/paging.js';
import * as svc from './service.js';

const READ = ['admin', 'finance', 'merchant', 'merchant_admin'];

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get('/', requireRole(READ), (req, res) => {
    const where = [];
    const params = [];
    const own = merchantScope(req);
    if (own) {
      where.push('s.merchant_id = ?');
      params.push(own);
    } else if (req.query.merchant_id) {
      where.push('s.merchant_id = ?');
      params.push(String(req.query.merchant_id));
    }
    if (req.query.status) {
      where.push('s.status = ?');
      params.push(String(req.query.status));
    }
    if (req.query.week_start) {
      where.push('s.week_start = ?');
      params.push(String(req.query.week_start));
    }
    res.json(
      paged(
        ctx.db,
        {
          select: 's.*, m.name AS merchant_name',
          from: 'settlements s JOIN merchants m ON m.id = s.merchant_id',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: sortClause(
            req.query.sort,
            ['week_start', 'total_paisa'],
            's.week_start DESC',
            's.id DESC',
          ),
        },
        req.query,
      ),
    );
  });

  r.get('/preview', requireRole('admin', 'finance'), (req, res) => {
    const b = validate(req.query, {
      merchant_id: str({ required: true }),
      week_start: date({ required: true }),
    });
    res.json(svc.statementFor(ctx, b.merchant_id, b.week_start));
  });

  r.post('/run', requireRole('admin', 'finance'), (req, res) => {
    const b = validate(req.body, { week_start: date({ required: true }) });
    res.status(201).json(svc.runWeek(ctx, req, b.week_start));
  });

  r.get('/:id', requireRole(READ), (req, res) => {
    const s = svc.getSettlement(ctx, req.params.id);
    assertMerchantAccess(req, s.merchant_id);
    res.json(s);
  });

  r.post('/:id/paid', requireRole('admin', 'finance'), (req, res) => {
    const b = validate(req.body, { bank_reference: str({ required: true, min: 4, max: 60 }) });
    res.json(svc.markPaid(ctx, req, req.params.id, b.bank_reference));
  });

  app.use('/api/settlements', r);
}
