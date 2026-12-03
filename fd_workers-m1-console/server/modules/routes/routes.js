import { router } from '../../lib/http.js';
import { requireAuth, requireRole, assertCourierAccess } from '../../middleware/auth.js';
import { validate, str, date, arrayOf, int } from '../../lib/validate.js';
import { pktDate } from '../../lib/time.js';
import * as svc from './service.js';

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'dispatcher', 'courier'));

  r.get('/', (req, res) => {
    const where = ['r.date = ?'],
      params = [String(req.query.date ?? pktDate(ctx.now()))];
    if (req.user.role === 'courier') {
      where.push('r.courier_id = ?');
      params.push(req.user.courier_id);
    } else if (req.query.courier_id) {
      where.push('r.courier_id = ?');
      params.push(String(req.query.courier_id));
    }
    if (req.query.zone) {
      where.push('c.zone = ?');
      params.push(String(req.query.zone));
    }
    res.json(
      ctx.db
        .prepare(
          `SELECT r.*, c.name AS courier_name, c.zone, (SELECT COUNT(*) FROM route_stops WHERE route_id = r.id) AS stops
      FROM routes r JOIN couriers c ON c.id = r.courier_id WHERE ${where.join(' AND ')} ORDER BY c.name, r.id`,
        )
        .all(...params),
    );
  });

  r.post('/build', requireRole('admin', 'dispatcher'), (req, res) => {
    const b = validate(req.body, { courier_id: str({ required: true, max: 20 }), date: date() });
    res.status(201).json(svc.build(ctx, b.courier_id, b.date ?? pktDate(ctx.now())));
  });

  r.get('/:id', (req, res) => {
    const route = svc.routeDetail(ctx, req.params.id);
    assertCourierAccess(req, route.courier_id);
    res.json(route);
  });

  r.post('/:id/reorder', requireRole('admin', 'dispatcher'), (req, res) => {
    const b = validate(req.body, {
      stop_ids: arrayOf(int({ min: 1 }), { required: true, min: 1 }),
    });
    res.json(svc.reorder(ctx, req.params.id, b.stop_ids));
  });

  r.post('/:id/start', (req, res) => {
    const route = svc.routeDetail(ctx, req.params.id);
    assertCourierAccess(req, route.courier_id);
    res.json(svc.start(ctx, req, req.params.id));
  });

  r.post('/:id/improve', requireRole('admin', 'dispatcher'), (req, res) =>
    res.json(svc.improve(ctx, req.params.id)),
  );

  app.use('/api/routes', r);
}
