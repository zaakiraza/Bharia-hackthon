import { router, sendCsv } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { badRequest } from '../../lib/errors.js';
import { isValidDate, pktDate, addDays, daysBetween } from '../../lib/time.js';
import { toCsv } from '../../lib/csv.js';
import { formatRupees } from '../../lib/money.js';
import { listWhere } from '../shipments/routes.js';
import * as svc from './service.js';

function range(ctx, q) {
  const to = String(q.to ?? pktDate(ctx.now()));
  const from = String(q.from ?? addDays(to, -6));
  if (!isValidDate(from) || !isValidDate(to))
    throw badRequest('from and to must be dates YYYY-MM-DD');
  if (from > to) throw badRequest('from must be on or before to');
  if (daysBetween(from, to) > 366) throw badRequest('The range can be at most one year');
  return { from, to };
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'dispatcher', 'finance'));

  r.get('/zones', (req, res) => {
    const { from, to } = range(ctx, req.query);
    const out = svc.zoneReport(ctx, from, to);
    if (req.query.format === 'csv')
      return sendCsv(res, `zones-${from}-${to}.csv`, toCsv(out.zones));
    res.json(out);
  });

  r.get('/on-time', (req, res) => {
    const { from, to } = range(ctx, req.query);
    const out = svc.onTimeReport(ctx, from, to, req.query.zone ? String(req.query.zone) : null);
    if (req.query.format === 'csv')
      return sendCsv(res, `on-time-${from}-${to}.csv`, toCsv(out.days));
    res.json(out);
  });

  r.get('/cod-ageing', requireRole('admin', 'finance'), (req, res) => {
    const out = svc.codAgeing(ctx, pktDate(ctx.now()));
    if (req.query.format === 'csv')
      return sendCsv(
        res,
        'cod-ageing.csv',
        toCsv(out.rows.map((x) => ({ ...x, open: formatRupees(x.open_paisa) }))),
      );
    res.json(out);
  });

  r.get('/revenue', requireRole('admin', 'finance'), (req, res) => {
    const { from, to } = range(ctx, req.query);
    const out = svc.revenue(ctx, from, to);
    if (req.query.format === 'csv') {
      return sendCsv(
        res,
        `revenue-${from}-${to}.csv`,
        toCsv(
          out.merchants.map((m) => ({
            merchant: m.merchant_name,
            shipments: m.shipments,
            revenue: formatRupees(m.revenue_paisa),
            tax: formatRupees(m.tax_paisa),
            at_current_rates: formatRupees(m.at_current_rates_paisa),
            change_pct: m.change_pct,
          })),
        ),
      );
    }
    res.json(out);
  });

  // Shipments export: same filters as the shipments list.
  r.get('/shipments.csv', (req, res) => {
    const { where, params } = listWhere(req);
    const rows = ctx.db
      .prepare(
        `SELECT s.id, s.merchant_ref, m.name AS merchant, s.status, s.zone, s.recipient_name, s.line1, s.postcode, s.promised_date, s.courier_id,
      s.cod_paisa, s.total_paisa, s.delivered_at FROM shipments s JOIN merchants m ON m.id = s.merchant_id WHERE s.id IN (SELECT id FROM shipments ${where})
      ORDER BY s.created_at DESC, s.id DESC LIMIT 20000`,
      )
      .all(...params);
    sendCsv(
      res,
      'shipments.csv',
      toCsv(
        rows.map((x) => ({
          ...x,
          cod: formatRupees(x.cod_paisa),
          total: formatRupees(x.total_paisa),
          cod_paisa: undefined,
          total_paisa: undefined,
        })),
        [
          'id',
          'merchant_ref',
          'merchant',
          'status',
          'zone',
          'recipient_name',
          'line1',
          'postcode',
          'promised_date',
          'courier_id',
          'cod',
          'total',
          'delivered_at',
        ],
      ),
    );
  });

  app.use('/api/reports', r);
}
