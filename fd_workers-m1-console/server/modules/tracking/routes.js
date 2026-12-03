import { router } from '../../lib/http.js';
import { notFound } from '../../lib/errors.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { defaultRateCard } from '../merchants/routes.js';
import { pktDate } from '../../lib/time.js';

const PUBLIC_STATUS = {
  booked: 'Booked',
  assigned: 'Preparing for delivery',
  out_for_delivery: 'Out for delivery',
  attempted: 'Delivery attempted',
  delivered: 'Delivered',
  return_to_origin: 'Returning to sender',
  returned: 'Returned to sender',
  cancelled: 'Cancelled',
};

/** Public tracking by token. Never shows phone numbers, addresses or COD amounts (handbook 19). */
export function trackingView(ctx, token) {
  const s = ctx.db
    .prepare(
      `SELECT s.id, s.status, s.promised_date, s.next_attempt_date, s.zone, s.service, s.delivered_at, m.name AS merchant
    FROM shipments s JOIN merchants m ON m.id = s.merchant_id WHERE s.tracking_token = ?`,
    )
    .get(token);
  if (!s) return null;
  const events = ctx.db
    .prepare('SELECT at, status FROM shipment_events WHERE shipment_id = ? ORDER BY id')
    .all(s.id)
    .filter((e, i, all) => i === 0 || e.status !== all[i - 1].status)
    .map((e) => ({ at: e.at, status: e.status, label: PUBLIC_STATUS[e.status] ?? e.status }));
  return {
    reference: s.id,
    merchant: s.merchant,
    status: s.status,
    status_label: PUBLIC_STATUS[s.status] ?? s.status,
    promised_date: s.next_attempt_date ?? s.promised_date,
    zone: s.zone,
    service: s.service,
    delivered_at: s.delivered_at,
    timeline: events,
  };
}

export function mount(app, ctx) {
  const r = router();
  r.use(rateLimit(ctx, { windowMs: 60000, max: 60, key: (req) => `track:${req.ip}` }));
  r.get('/:token', (req, res) => {
    const v = /^[A-Za-z0-9]{16}$/.test(req.params.token)
      ? trackingView(ctx, req.params.token)
      : null;
    if (!v) throw notFound('Tracking number');
    res.set('Cache-Control', 'no-store');
    res.json(v);
  });
  app.use('/api/track', r);

  // Public standard prices (handbook 52).
  app.get('/api/public/prices', (_req, res) => {
    const card = defaultRateCard(pktDate(ctx.now()));
    res.json({
      fuel_bp: card.fuel_bp,
      cod_bp: card.cod_bp,
      cod_min_paisa: card.cod_min_paisa,
      fragile_paisa: card.fragile_paisa,
      same_day_paisa: card.same_day_paisa,
      tax_bp: ctx.settings().tax_bp,
      bands: card.bands,
    });
  });
}
