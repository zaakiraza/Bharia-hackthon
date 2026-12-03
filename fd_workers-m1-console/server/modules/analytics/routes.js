import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  isMerchant,
  assertCourierAccess,
} from '../../middleware/auth.js';
import { validate, date, oneOf, str } from '../../lib/validate.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { addDays, pktDate, daysBetween } from '../../lib/time.js';
import { formatRupees } from '../../lib/money.js';
import { toCsv } from '../../lib/csv.js';
import { sendCsv } from '../../lib/http.js';
import * as svc from './service.js';

const ZONES = ['north', 'south', 'east', 'west', 'central'];
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

function range(ctx, q) {
  const to = q.to ?? pktDate(ctx.now());
  const from = q.from ?? addDays(to, -29);
  if (from > to || daysBetween(from, to) > 366)
    throw badRequest('Choose a range of at most one year');
  return { from, to };
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get(
    '/merchant',
    requireRole('admin', 'finance', 'dispatcher', 'merchant', 'merchant_admin'),
    (req, res) => {
      const b = validate(req.query, { merchant_id: str({ max: 20 }), from: date(), to: date() });
      const merchantId = isMerchant(req.user) ? req.user.merchant_id : b.merchant_id;
      if (!merchantId) throw badRequest('merchant_id is required');
      const { from, to } = range(ctx, b);
      res.json(svc.merchantAnalytics(ctx, merchantId, from, to));
    },
  );

  r.get('/failure-reasons', requireRole('admin', 'dispatcher', 'finance'), (req, res) => {
    const b = validate(req.query, {
      from: date(),
      to: date(),
      zone: oneOf(ZONES),
      format: oneOf(['csv']),
    });
    const { from, to } = range(ctx, b);
    const rows = svc.failureReasons(ctx, from, to, b.zone);
    if (b.format === 'csv') return sendCsv(res, `failure-reasons-${from}-${to}.csv`, toCsv(rows));
    res.json({ from, to, zone: b.zone ?? null, reasons: rows });
  });

  r.get('/courier-performance', requireRole('admin', 'dispatcher', 'finance'), (req, res) => {
    const b = validate(req.query, {
      from: date(),
      to: date(),
      zone: oneOf(ZONES),
      format: oneOf(['csv']),
    });
    const { from, to } = range(ctx, b);
    const rows = svc.courierPerformance(ctx, from, to, b.zone);
    if (b.format === 'csv')
      return sendCsv(
        res,
        `courier-performance-${from}-${to}.csv`,
        toCsv(rows.map((x) => ({ ...x, cod: formatRupees(x.cod_paisa), cod_paisa: undefined }))),
      );
    res.json({ from, to, couriers: rows });
  });

  r.get('/pickups', requireRole('admin', 'dispatcher'), (req, res) => {
    const b = validate(req.query, { from: date(), to: date() });
    const { from, to } = range(ctx, b);
    res.json({ from, to, zones: svc.pickupReport(ctx, from, to) });
  });

  r.get('/manifest/:routeId', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    const m = svc.manifest(ctx, req.params.routeId);
    if (!m) throw notFound('Route');
    assertCourierAccess(req, m.courier_id);
    if (req.query.format !== 'html') return res.json(m);
    res.type('html').send(`<!doctype html><meta charset="utf-8"><title>Manifest ${esc(m.id)}</title>
<style>body{font:12px system-ui;margin:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top}.n{text-align:right}</style>
<h1>Route ${esc(m.id)} · ${esc(m.date)}</h1><p>${esc(m.courier_name)} (${esc(m.courier_phone)}) · ${esc(m.zone)} · starts ${esc(m.start_time)} · ${m.stops.length} stops · ${(m.weight_total_g / 1000).toFixed(1)} kg · COD to collect ${formatRupees(m.cod_total_paisa)} PKR</p>
<table><tr><th>#</th><th>Shipment</th><th>Recipient</th><th>Address</th><th>Window</th><th>Notes</th><th class=n>COD</th><th>Signature</th></tr>
${m.stops.map((s) => `<tr><td>${s.seq}</td><td>${esc(s.id)}${s.priority ? ' ★' : ''}${s.fragile ? ' (fragile)' : ''}</td><td>${esc(s.recipient_name)}<br>${esc(s.recipient_phone)}</td><td>${esc(s.line1)}<br>${esc(s.line2)} ${esc(s.postcode)}</td><td>${esc(s.window_start ?? '')}${s.window_end ? `-${esc(s.window_end)}` : ''}</td><td>${esc(s.delivery_instructions ?? '')}</td><td class=n>${s.cod_paisa ? formatRupees(s.cod_paisa) : ''}</td><td></td></tr>`).join('\n')}
</table>`);
  });

  r.get('/handover-sheet', requireRole('admin', 'finance'), (req, res) => {
    const b = validate(req.query, {
      depot: oneOf(ZONES, { required: true }),
      date: date(),
      format: oneOf(['html']),
    });
    const sheet = svc.handoverSheet(ctx, b.depot, b.date ?? pktDate(ctx.now()));
    if (b.format !== 'html') return res.json(sheet);
    res.type('html')
      .send(`<!doctype html><meta charset="utf-8"><title>Cash handover ${esc(sheet.depot)} ${esc(sheet.date)}</title>
<style>body{font:13px system-ui;margin:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:6px}.n{text-align:right}</style>
<h1>Cash handover · ${esc(sheet.depot)} depot · ${esc(sheet.date)}</h1>
<table><tr><th>Courier</th><th class=n>COD stops</th><th class=n>Collected</th><th class=n>Handed over</th><th>Courier signature</th><th>Received by</th></tr>
${sheet.rows.map((x) => `<tr><td>${esc(x.name)} (${esc(x.courier_id)})</td><td class=n>${x.stops}</td><td class=n>${formatRupees(x.collected_paisa)}</td><td class=n>${x.handed_paisa ? formatRupees(x.handed_paisa) : ''}</td><td></td><td></td></tr>`).join('\n')}
</table>`);
  });

  app.use('/api/analytics', r);
}
