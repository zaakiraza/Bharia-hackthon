import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate, date, oneOf, int, str } from '../../lib/validate.js';
import { notFound } from '../../lib/errors.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { addDays, weekStart, pktDate } from '../../lib/time.js';
import * as svc from './service.js';

export function mount(app, ctx) {
  // Public: recipient actions by tracking token.
  const pub = router();
  pub.use(rateLimit(ctx, { windowMs: 60000, max: 20, key: (req) => `recipient:${req.ip}` }));
  const byToken = (req) => {
    const s = /^[A-Za-z0-9]{16}$/.test(req.params.token)
      ? ctx.db.prepare('SELECT * FROM shipments WHERE tracking_token = ?').get(req.params.token)
      : null;
    if (!s) throw notFound('Tracking number');
    return s;
  };
  pub.get('/:token/options', (req, res) => {
    const s = byToken(req);
    const change = ctx.db
      .prepare('SELECT * FROM recipient_changes WHERE shipment_id = ?')
      .get(s.id);
    res.json({
      can_reschedule: ['booked', 'assigned', 'attempted'].includes(s.status) && !change?.new_date,
      reschedule_dates: svc.rescheduleOptions(ctx, s),
      can_leave_instructions: ['booked', 'assigned', 'attempted'].includes(s.status),
      instructions: s.delivery_instructions,
      can_rate:
        s.status === 'delivered' &&
        !ctx.db.prepare('SELECT 1 FROM feedback WHERE shipment_id = ?').get(s.id),
      can_return:
        s.status === 'delivered' &&
        s.direction !== 'reverse' &&
        !ctx.db.prepare('SELECT 1 FROM return_requests WHERE shipment_id = ?').get(s.id),
    });
  });
  pub.post('/:token/reschedule', (req, res) => {
    const b = validate(req.body, { date: date({ required: true }) });
    svc.reschedule(ctx, byToken(req), b.date);
    res.json({ ok: true, date: b.date });
  });
  pub.post('/:token/instructions', (req, res) => {
    svc.instructions(ctx, byToken(req), req.body?.text);
    res.json({ ok: true });
  });
  pub.post('/:token/feedback', (req, res) => {
    const b = validate(req.body, {
      stars: int({ required: true, min: 1, max: 5 }),
      comment: str({ max: 500 }),
    });
    svc.rate(ctx, byToken(req), b.stars, b.comment);
    res.status(201).json({ ok: true });
  });
  app.use('/api/track', pub);

  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'dispatcher', 'finance'));
  r.get('/scorecards', (req, res) => {
    const b = validate(req.query, {
      week_start: date(),
      zone: oneOf(['north', 'south', 'east', 'west', 'central']),
    });
    const ws = b.week_start ?? addDays(weekStart(pktDate(ctx.now())), -7);
    res.json({ week_start: ws, couriers: svc.scorecards(ctx, ws, b.zone) });
  });
  r.get('/feedback', (req, res) => {
    const rows = ctx.db
      .prepare(
        `SELECT f.*, s.merchant_id, c.name AS courier_name FROM feedback f JOIN shipments s ON s.id = f.shipment_id LEFT JOIN couriers c ON c.id = f.courier_id
        ${req.query.courier_id ? 'WHERE f.courier_id = ?' : ''} ORDER BY f.at DESC LIMIT 200`,
      )
      .all(...(req.query.courier_id ? [String(req.query.courier_id)] : []));
    res.json(rows);
  });
  app.use('/api/quality', r);
}
