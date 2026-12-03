// Bulk actions on many shipments at once. Each shipment is handled on its own: one failure does not stop the rest.
import { router } from '../../lib/http.js';
import { requireAuth, requireRole, assertMerchantAccess } from '../../middleware/auth.js';
import { validate, str, arrayOf, oneOf } from '../../lib/validate.js';
import { HttpError } from '../../lib/errors.js';
import { getShipment, cancel } from '../shipments/service.js';
import { assign, unassign } from '../dispatch/service.js';
import { formatRupees } from '../../lib/money.js';

const MAX = 200;

function each(ids, fn) {
  const results = [];
  for (const id of ids) {
    try {
      results.push({ id, ok: true, status: fn(id)?.status });
    } catch (e) {
      results.push({
        id,
        ok: false,
        error: e instanceof HttpError ? e.message : 'Unexpected error',
      });
    }
  }
  return {
    results,
    ok: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  };
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));
  const idsRule = arrayOf(str({ max: 20 }), { required: true, min: 1, max: MAX });

  r.post(
    '/cancel',
    requireRole('admin', 'dispatcher', 'merchant', 'merchant_admin'),
    (req, res) => {
      const b = validate(req.body, { ids: idsRule, reason: str({ max: 300 }) });
      res.json(
        each(b.ids, (id) => {
          const s = getShipment(ctx, id);
          assertMerchantAccess(req, s.merchant_id);
          return cancel(ctx, req, s, b.reason ?? 'Bulk cancel');
        }),
      );
    },
  );

  r.post('/assign', requireRole('admin', 'dispatcher'), (req, res) => {
    const b = validate(req.body, { ids: idsRule, courier_id: str({ required: true, max: 20 }) });
    res.json(each(b.ids, (id) => assign(ctx, req, id, b.courier_id)));
  });

  r.post('/unassign', requireRole('admin', 'dispatcher'), (req, res) => {
    const b = validate(req.body, { ids: idsRule });
    res.json(each(b.ids, (id) => unassign(ctx, req, id)));
  });

  // Several labels on one printable page.
  r.post(
    '/labels',
    requireRole('admin', 'dispatcher', 'merchant', 'merchant_admin'),
    (req, res) => {
      const b = validate(req.body, { ids: idsRule, size: oneOf(['a6', 'a4'], { default: 'a6' }) });
      const esc = (v) =>
        String(v ?? '').replace(
          /[&<>"']/g,
          (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
        );
      const parts = [];
      for (const id of b.ids) {
        const s = ctx.db
          .prepare(
            'SELECT s.*, m.name AS merchant_name FROM shipments s JOIN merchants m ON m.id = s.merchant_id WHERE s.id = ?',
          )
          .get(id);
        if (!s) continue;
        assertMerchantAccess(req, s.merchant_id);
        parts.push(`<section class="l"><h1>${esc(s.id)}</h1><p>${esc(s.zone.toUpperCase())} · ${esc(s.promised_date)}${s.priority ? ' · PRIORITY' : ''}${s.fragile ? ' · FRAGILE' : ''}</p>
<p><b>${esc(s.recipient_name)}</b><br>${esc(s.line1)}<br>${esc(s.line2)}<br>${esc(s.postcode)}</p><p>From ${esc(s.merchant_name)}${s.cod_paisa ? `<br><b>COD ${formatRupees(s.cod_paisa)} PKR</b>` : ''}</p></section>`);
      }
      res.type('html').send(`<!doctype html><meta charset="utf-8"><title>Labels</title>
<style>body{font:13px system-ui;margin:0}.l{border:2px solid #000;padding:12px;margin:8px;width:${b.size === 'a6' ? '360px' : '520px'};page-break-after:always}h1{font-size:24px;margin:0}</style>${parts.join('\n')}`);
    },
  );

  app.use('/api/bulk', r);
}
