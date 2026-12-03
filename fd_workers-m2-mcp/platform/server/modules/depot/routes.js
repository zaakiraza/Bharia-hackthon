import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate, str, oneOf, date } from '../../lib/validate.js';
import { pktDate } from '../../lib/time.js';
import * as svc from './service.js';

const ZONES = ['north', 'south', 'east', 'west', 'central'];

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'dispatcher'));

  r.post('/scans', (req, res) => {
    const b = validate(req.body, {
      shipment_id: str({ required: true, max: 20 }),
      kind: oneOf(['inbound', 'sorted', 'outbound'], { required: true }),
      depot: oneOf(ZONES, { required: true }),
      route_id: str({ max: 20 }),
    });
    const out = svc.scan(ctx, req, { ...b, shipment_id: b.shipment_id.toUpperCase() });
    res.status(out.duplicate ? 200 : 201).json(out);
  });

  r.get('/scans/:shipmentId', (req, res) => {
    res.json(
      ctx.db
        .prepare('SELECT * FROM scans WHERE shipment_id = ? ORDER BY id')
        .all(req.params.shipmentId),
    );
  });

  r.post('/routes/:id/outbound', (req, res) => res.json(svc.bagOut(ctx, req, req.params.id)));

  r.get('/board', (req, res) => {
    const b = validate(req.query, { depot: oneOf(ZONES, { required: true }), date: date() });
    res.json(svc.board(ctx, b.depot, b.date ?? pktDate(ctx.now())));
  });

  app.use('/api/depot', r);
}
