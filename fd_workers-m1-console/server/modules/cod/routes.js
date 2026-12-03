import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate, str, int, date } from '../../lib/validate.js';
import { badRequest } from '../../lib/errors.js';
import { paged } from '../../lib/paging.js';
import { pktDate } from '../../lib/time.js';
import { audit } from '../../lib/audit.js';
import { reconciliation } from './service.js';

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get('/collections', requireRole('admin', 'finance', 'courier'), (req, res) => {
    const where = [],
      params = [];
    if (req.query.date) {
      where.push('c.date = ?');
      params.push(String(req.query.date));
    }
    const courier = req.user.role === 'courier' ? req.user.courier_id : req.query.courier_id;
    if (courier) {
      where.push('c.courier_id = ?');
      params.push(String(courier));
    }
    res.json(
      paged(
        ctx.db,
        {
          select: 'c.*, s.merchant_id, s.recipient_name',
          from: 'cod_collections c JOIN shipments s ON s.id = c.shipment_id',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: 'c.collected_at DESC, c.id DESC',
        },
        req.query,
      ),
    );
  });

  r.post('/handovers', requireRole('admin', 'finance'), (req, res) => {
    const b = validate(req.body, {
      courier_id: str({ required: true, max: 20 }),
      date: date(),
      amount_paisa: int({ required: true, min: 0 }),
    });
    if (!ctx.db.prepare('SELECT 1 FROM couriers WHERE id = ?').get(b.courier_id))
      throw badRequest('Unknown courier');
    const d = b.date ?? pktDate(ctx.now());
    const info = ctx.db
      .prepare(
        'INSERT INTO cash_handovers (courier_id, date, amount_paisa, received_by, at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(b.courier_id, d, b.amount_paisa, req.user.id, ctx.nowIso());
    audit(ctx, req, {
      action: 'cod.handover',
      entity: 'courier',
      entityId: b.courier_id,
      after: { date: d, amount_paisa: b.amount_paisa },
    });
    res
      .status(201)
      .json(ctx.db.prepare('SELECT * FROM cash_handovers WHERE id = ?').get(info.lastInsertRowid));
  });

  r.get('/handovers', requireRole('admin', 'finance', 'courier'), (req, res) => {
    const courier = req.user.role === 'courier' ? req.user.courier_id : req.query.courier_id;
    const where = [],
      params = [];
    if (courier) {
      where.push('courier_id = ?');
      params.push(String(courier));
    }
    if (req.query.date) {
      where.push('date = ?');
      params.push(String(req.query.date));
    }
    res.json(
      paged(
        ctx.db,
        {
          select: '*',
          from: 'cash_handovers',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: 'at DESC, id DESC',
        },
        req.query,
      ),
    );
  });

  r.get('/reconciliation', requireRole('admin', 'finance'), (req, res) => {
    res.json(
      reconciliation(
        ctx,
        String(req.query.date ?? pktDate(ctx.now())),
        req.query.courier_id ? String(req.query.courier_id) : null,
      ),
    );
  });

  app.use('/api/cod', r);
}
