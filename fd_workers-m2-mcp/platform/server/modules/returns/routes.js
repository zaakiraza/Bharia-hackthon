import { router } from '../../lib/http.js';
import { requireAuth, requireRole, merchantScope } from '../../middleware/auth.js';
import { validate, str, oneOf, date } from '../../lib/validate.js';
import { conflict, notFound } from '../../lib/errors.js';
import { paged } from '../../lib/paging.js';
import { audit } from '../../lib/audit.js';
import { move } from '../shipments/state.js';
import { getShipment, present } from '../shipments/service.js';
import { enqueue } from '../notifications/service.js';
import { emit } from '../webhooks/service.js';
import * as svc from './service.js';

export function mount(app, ctx) {
  const s = router();
  s.use(requireAuth(ctx));

  // Single shipment leaves with its courier (without a planned route).
  s.post('/:id/out-for-delivery', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    const sh = getShipment(ctx, req.params.id);
    if (sh.status !== 'assigned') throw conflict('Only assigned shipments can go out for delivery');
    if (req.user.role === 'courier' && sh.courier_id !== req.user.courier_id)
      throw conflict('This is not your shipment');
    move(ctx, sh, 'out_for_delivery', { actorId: req.user.id });
    enqueue(ctx, {
      channel: 'sms',
      to: sh.recipient_phone,
      template: 'out_for_delivery',
      payload: { id: sh.id, otp: sh.otp },
      lang: sh.recipient_name_ur ? 'ur' : 'en',
    });
    emit(ctx, sh.merchant_id, 'shipment.out_for_delivery', {
      id: sh.id,
      status: 'out_for_delivery',
    });
    res.json(present(getShipment(ctx, sh.id)));
  });

  s.post('/:id/attempt', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    const b = validate(req.body, {
      reason: oneOf(svc.REASONS, { required: true }),
      note: str({ max: 300 }),
    });
    res.json(present(svc.attempt(ctx, req, req.params.id, b.reason, b.note)));
  });
  app.use('/api/shipments', s);

  const r = router();
  r.use(requireAuth(ctx));
  r.get(
    '/',
    requireRole('admin', 'dispatcher', 'support', 'merchant', 'merchant_admin'),
    (req, res) => {
      const where = [],
        params = [];
      const own = merchantScope(req);
      if (own) {
        where.push('s.merchant_id = ?');
        params.push(own);
      }
      if (req.query.status) {
        where.push('r.status = ?');
        params.push(String(req.query.status));
      }
      if (req.query.zone) {
        where.push('s.zone = ?');
        params.push(String(req.query.zone));
      }
      res.json(
        paged(
          ctx.db,
          {
            select:
              'r.*, s.merchant_id, s.recipient_name, s.zone, s.attempts, s.status AS shipment_status',
            from: 'returns r JOIN shipments s ON s.id = r.shipment_id',
            where: where.length ? `WHERE ${where.join(' AND ')}` : '',
            params,
            order: 'r.created_at DESC, r.id DESC',
          },
          req.query,
        ),
      );
    },
  );

  // Dispatcher sends a shipment back without waiting for three attempts (merchant request, refused, etc.).
  r.post('/:shipmentId', requireRole('admin', 'dispatcher'), (req, res) => {
    const b = validate(req.body, { reason: str({ required: true, min: 1, max: 300 }) });
    const sh = getShipment(ctx, req.params.shipmentId);
    if (sh.status !== 'attempted')
      throw conflict('Only shipments with a failed attempt can be sent back');
    const out = ctx.db.transaction(() => svc.startReturn(ctx, req, sh, b.reason))();
    audit(ctx, req, {
      action: 'return.start',
      entity: 'shipment',
      entityId: sh.id,
      after: { reason: b.reason },
    });
    res.status(201).json(present(out));
  });

  r.post('/:id/receive', requireRole('admin', 'dispatcher'), (req, res) =>
    res.json(svc.receiveReturn(ctx, req, req.params.id)),
  );
  app.use('/api/returns', r);

  const j = router();
  j.use(requireAuth(ctx), requireRole('admin', 'dispatcher'));
  j.post('/reattempts', (req, res) => {
    const b = validate(req.body ?? {}, { date: date() });
    res.json(svc.runReattempts(ctx, req, b.date));
  });
  app.use('/api/jobs', j);
}
