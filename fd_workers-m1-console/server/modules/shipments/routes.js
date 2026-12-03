import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
  assertCourierAccess,
  isMerchant,
  isStaff,
} from '../../middleware/auth.js';
import { validate, str } from '../../lib/validate.js';
import { badRequest, validationError } from '../../lib/errors.js';
import { paged, sortClause } from '../../lib/paging.js';
import { formatRupees } from '../../lib/money.js';
import { shipmentSchema, checkWindow } from './schema.js';
import * as svc from './service.js';

const READ = ['admin', 'dispatcher', 'finance', 'support', 'merchant', 'merchant_admin', 'courier'];
const WRITE = ['admin', 'dispatcher', 'merchant', 'merchant_admin'];
const LIST_COLS = `id, merchant_id, merchant_ref, service, status, priority, fragile, recipient_name, recipient_name_ur, recipient_phone, line1, postcode, zone,
  weight_g, cod_paisa, booked_at, promised_date, courier_id, attempts, hold_reason, total_paisa, delivered_at, created_at, updated_at`;

/** WHERE clause for the shipments list from query filters. Shared with exports and reports. */
export function listWhere(req) {
  const q = req.query;
  const where = [],
    params = [];
  const own = merchantScope(req);
  if (own) {
    where.push('merchant_id = ?');
    params.push(own);
  }
  if (req.user.role === 'courier') {
    where.push('courier_id = ?');
    params.push(req.user.courier_id);
  }
  const multi = (col, v) => {
    const vals = String(v).split(',').filter(Boolean);
    if (vals.length) {
      where.push(`${col} IN (${vals.map(() => '?').join(',')})`);
      params.push(...vals);
    }
  };
  if (q.status) multi('status', q.status);
  if (q.zone) multi('zone', q.zone);
  if (q.merchant_id && !own) {
    where.push('merchant_id = ?');
    params.push(String(q.merchant_id));
  }
  if (q.courier_id) {
    where.push('courier_id = ?');
    params.push(String(q.courier_id));
  }
  if (q.service) {
    where.push('service = ?');
    params.push(String(q.service));
  }
  if (q.priority !== undefined && q.priority !== '') {
    where.push('priority = ?');
    params.push(q.priority === 'true' || q.priority === '1' ? 1 : 0);
  }
  if (q.on_hold === 'true') where.push(`hold_reason = 'cod_verification'`);
  if (q.cod === 'true') where.push('cod_paisa > 0');
  if (q.tag) {
    where.push('id IN (SELECT shipment_id FROM shipment_tags WHERE tag = ?)');
    params.push(String(q.tag).toLowerCase());
  }
  if (q.promised_date) {
    where.push('promised_date = ?');
    params.push(String(q.promised_date));
  }
  if (q.date_from) {
    where.push('promised_date >= ?');
    params.push(String(q.date_from));
  }
  if (q.date_to) {
    where.push('promised_date <= ?');
    params.push(String(q.date_to));
  }
  if (q.q) {
    const term = String(q.q).trim();
    where.push(
      '(id = ? OR merchant_ref = ? OR recipient_phone = ? OR recipient_name LIKE ?)',
    );
    params.push(term.toUpperCase(), term, term.replace(/[\s-]/g, ''), `%${term}%`);
  }
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

export const SORTABLE = [
  'created_at',
  'promised_date',
  'updated_at',
  'status',
  'zone',
  'total_paisa',
  'cod_paisa',
  'recipient_name',
];

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get('/', requireRole(READ), (req, res) => {
    const { where, params } = listWhere(req);
    const out = paged(
      ctx.db,
      {
        select: LIST_COLS,
        from: 'shipments',
        where,
        params,
        order: sortClause(req.query.sort, SORTABLE, 'created_at DESC', 'id DESC'),
      },
      req.query,
    );
    out.items = out.items.map((s) => ({
      ...s,
      priority: !!s.priority,
      fragile: !!s.fragile,
      on_hold: s.hold_reason === 'cod_verification',
    }));
    res.json(out);
  });

  r.post('/', requireRole(WRITE), (req, res) => {
    const b = validate(req.body, shipmentSchema);
    const w = checkWindow(b);
    if (w) throw validationError({ window_end: w });
    const merchantId = isMerchant(req.user) ? req.user.merchant_id : b.merchant_id;
    if (!merchantId) throw badRequest('merchant_id is required');
    const { shipment, created } = svc.book(ctx, req, merchantId, b);
    res.status(created ? 201 : 200).json(svc.present(shipment, { staff: isStaff(req.user) }));
  });

  r.get('/:id', requireRole(READ), (req, res) => {
    const s = svc.getShipment(ctx, req.params.id);
    assertMerchantAccess(req, s.merchant_id);
    if (req.user.role === 'courier') assertCourierAccess(req, s.courier_id);
    const out = svc.present(s, { staff: isStaff(req.user) });
    out.items = ctx.db
      .prepare(
        'SELECT sku, description, qty, unit_value_paisa FROM shipment_items WHERE shipment_id = ? ORDER BY id',
      )
      .all(s.id);
    out.events = ctx.db
      .prepare(
        'SELECT at, status, actor_id, note FROM shipment_events WHERE shipment_id = ? ORDER BY id',
      )
      .all(s.id);
    out.attempts = ctx.db
      .prepare(
        'SELECT at, courier_id, reason, next_attempt_date FROM delivery_attempts WHERE shipment_id = ? ORDER BY id',
      )
      .all(s.id);
    out.pod = ctx.db
      .prepare(
        'SELECT kind, file_id, otp_ok, captured_at FROM pod WHERE shipment_id = ? ORDER BY id',
      )
      .all(s.id);
    out.merchant = ctx.db
      .prepare('SELECT id, code, name FROM merchants WHERE id = ?')
      .get(s.merchant_id);
    out.courier = s.courier_id
      ? ctx.db.prepare('SELECT id, name, phone, zone FROM couriers WHERE id = ?').get(s.courier_id)
      : null;
    out.invoice =
      ctx.db
        .prepare(
          'SELECT i.id, i.number, l.total_paisa FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE l.shipment_id = ? AND l.kind = ?',
        )
        .get(s.id, 'delivery') ?? null;
    out.tickets =
      isStaff(req.user) || isMerchant(req.user)
        ? ctx.db
            .prepare(
              'SELECT id, number, subject, status FROM tickets WHERE shipment_id = ? ORDER BY created_at DESC',
            )
            .all(s.id)
        : [];
    out.return = ctx.db.prepare('SELECT * FROM returns WHERE shipment_id = ?').get(s.id) ?? null;
    // Tags are private to the merchant; staff can see them, couriers cannot (handbook 45).
    if (req.user.role !== 'courier')
      out.tags = ctx.db
        .prepare('SELECT tag FROM shipment_tags WHERE shipment_id = ? ORDER BY tag')
        .all(s.id)
        .map((x) => x.tag);
    res.json(out);
  });

  r.patch('/:id', requireRole(WRITE), (req, res) => {
    const s = svc.getShipment(ctx, req.params.id);
    assertMerchantAccess(req, s.merchant_id);
    const { merchant_id, service, items, description, ...rules } = shipmentSchema;
    const b = validate(req.body, rules, { partial: true });
    const w = checkWindow({
      window_start: b.window_start ?? s.window_start,
      window_end: b.window_end ?? s.window_end,
    });
    if (w) throw validationError({ window_end: w });
    res.json(svc.present(svc.update(ctx, req, s, b)));
  });

  r.post('/:id/cancel', requireRole(WRITE), (req, res) => {
    const s = svc.getShipment(ctx, req.params.id);
    assertMerchantAccess(req, s.merchant_id);
    const b = validate(req.body ?? {}, { reason: str({ max: 300 }) });
    res.json(svc.present(svc.cancel(ctx, req, s, b.reason)));
  });

  r.post('/:id/release-hold', requireRole('admin', 'finance'), (req, res) => {
    res.json(svc.present(svc.releaseHold(ctx, req, svc.getShipment(ctx, req.params.id))));
  });

  r.get('/:id/events', requireRole(READ), (req, res) => {
    const s = svc.getShipment(ctx, req.params.id);
    assertMerchantAccess(req, s.merchant_id);
    res.json(
      ctx.db
        .prepare(
          'SELECT at, status, actor_id, note FROM shipment_events WHERE shipment_id = ? ORDER BY id',
        )
        .all(s.id),
    );
  });

  r.get('/:id/label', requireRole(WRITE), (req, res) => {
    const s = svc.getShipment(ctx, req.params.id);
    assertMerchantAccess(req, s.merchant_id);
    const m = ctx.db.prepare('SELECT name FROM merchants WHERE id = ?').get(s.merchant_id);
    const esc = (v) =>
      String(v ?? '').replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
      );
    res.type('html').send(`<!doctype html><meta charset="utf-8"><title>Label ${esc(s.id)}</title>
<style>body{font:14px system-ui;margin:24px}.l{border:2px solid #000;padding:16px;width:380px}h1{font-size:28px;margin:0}</style>
<div class="l"><h1>${esc(s.id)}</h1><p>${esc(s.zone.toUpperCase())} · promised ${esc(s.promised_date)}${s.priority ? ' · PRIORITY' : ''}</p>
<p><b>${esc(s.recipient_name)}</b><br>${esc(s.line1)}<br>${esc(s.line2)}<br>${esc(s.postcode)}</p>
<p>From: ${esc(m?.name)}${s.cod_paisa ? `<br><b>COD ${formatRupees(s.cod_paisa)} PKR</b>` : ''}</p></div>`);
  });

  // Staff-only comments (handbook 41).
  const STAFF_ROLES = ['admin', 'dispatcher', 'finance', 'support'];
  r.get('/:id/comments', requireRole(STAFF_ROLES), (req, res) => {
    svc.getShipment(ctx, req.params.id);
    res.json(
      ctx.db
        .prepare(
          'SELECT c.*, u.name AS author_name FROM shipment_comments c LEFT JOIN users u ON u.id = c.author_id WHERE c.shipment_id = ? ORDER BY c.id',
        )
        .all(req.params.id),
    );
  });
  r.post('/:id/comments', requireRole(STAFF_ROLES), (req, res) => {
    svc.getShipment(ctx, req.params.id);
    const b = validate(req.body, { body: str({ required: true, min: 1, max: 1000 }) });
    const info = ctx.db
      .prepare(
        'INSERT INTO shipment_comments (shipment_id, author_id, body, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(req.params.id, req.user.id, b.body, ctx.nowIso());
    res
      .status(201)
      .json(
        ctx.db.prepare('SELECT * FROM shipment_comments WHERE id = ?').get(info.lastInsertRowid),
      );
  });
  r.patch('/:id/comments/:cid', requireRole(STAFF_ROLES), (req, res) => {
    const c = ctx.db
      .prepare('SELECT * FROM shipment_comments WHERE id = ? AND shipment_id = ?')
      .get(req.params.cid, req.params.id);
    if (!c) throw badRequest('No such comment');
    if (c.author_id !== req.user.id) throw badRequest('Only the author can edit a comment');
    if (ctx.now().getTime() - Date.parse(c.created_at) > 15 * 60000)
      throw badRequest('Comments can be edited for 15 minutes');
    const b = validate(req.body, { body: str({ required: true, min: 1, max: 1000 }) });
    ctx.db
      .prepare('UPDATE shipment_comments SET body = ?, edited_at = ? WHERE id = ?')
      .run(b.body, ctx.nowIso(), c.id);
    res.json(ctx.db.prepare('SELECT * FROM shipment_comments WHERE id = ?').get(c.id));
  });

  // Merchant tags (handbook 45).
  const TAG = /^[a-z0-9-]{1,20}$/;
  r.put(
    '/:id/tags',
    // Merchants tag their own shipments; staff can see tags but not change them (handbook 45).
    requireRole('admin', 'merchant', 'merchant_admin'),
    (req, res) => {
      const s = svc.getShipment(ctx, req.params.id);
      assertMerchantAccess(req, s.merchant_id);
      const tags = Array.isArray(req.body?.tags)
        ? [...new Set(req.body.tags.map((t) => String(t).trim().toLowerCase()))]
        : null;
      if (!tags) throw badRequest('tags must be a list');
      if (tags.length > 5) throw badRequest('At most 5 tags per shipment');
      for (const t of tags)
        if (!TAG.test(t))
          throw badRequest(`"${t}" is not a valid tag (letters, digits and dashes, up to 20)`);
      ctx.db.transaction(() => {
        ctx.db.prepare('DELETE FROM shipment_tags WHERE shipment_id = ?').run(s.id);
        const ins = ctx.db.prepare('INSERT INTO shipment_tags (shipment_id, tag) VALUES (?, ?)');
        for (const t of tags) ins.run(s.id, t);
      })();
      res.json({ shipment_id: s.id, tags });
    },
  );
  r.get(
    '/tags/all',
    requireRole('admin', 'dispatcher', 'support', 'finance', 'merchant', 'merchant_admin'),
    (req, res) => {
      const own = merchantScope(req);
      res.json(
        ctx.db
          .prepare(
            `SELECT t.tag, COUNT(*) AS shipments FROM shipment_tags t JOIN shipments s ON s.id = t.shipment_id ${own ? 'WHERE s.merchant_id = ?' : ''} GROUP BY t.tag ORDER BY shipments DESC, t.tag LIMIT 100`,
          )
          .all(...(own ? [own] : [])),
      );
    },
  );

  // Printable delivery receipt (handbook 48). Never shows the OTP.
  r.get(
    '/:id/receipt',
    requireRole('admin', 'dispatcher', 'support', 'finance', 'merchant', 'merchant_admin'),
    (req, res) => {
      const s = svc.getShipment(ctx, req.params.id);
      assertMerchantAccess(req, s.merchant_id);
      if (s.status !== 'delivered')
        throw badRequest('A receipt exists only for delivered shipments');
      const pod = ctx.db
        .prepare(
          'SELECT kind, captured_at, courier_id FROM pod WHERE shipment_id = ? ORDER BY id DESC LIMIT 1',
        )
        .get(s.id);
      const courier = pod?.courier_id
        ? ctx.db.prepare('SELECT name FROM couriers WHERE id = ?').get(pod.courier_id)
        : null;
      const m = ctx.db.prepare('SELECT name FROM merchants WHERE id = ?').get(s.merchant_id);
      const esc = (v) =>
        String(v ?? '').replace(
          /[&<>"']/g,
          (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
        );
      const when = new Date(Date.parse(s.delivered_at) + 5 * 3600000)
        .toISOString()
        .replace('T', ' ')
        .slice(0, 16);
      res.type('html')
        .send(`<!doctype html><meta charset="utf-8"><title>Delivery receipt ${esc(s.id)}</title>
<style>body{font:14px system-ui;margin:32px;max-width:560px}dt{color:#666}dd{margin:0 0 8px}</style>
<h1>Delivery receipt</h1><dl><dt>Shipment</dt><dd>${esc(s.id)}${s.merchant_ref ? ` (${esc(s.merchant_ref)})` : ''}</dd><dt>From</dt><dd>${esc(m?.name)}</dd>
<dt>Delivered to</dt><dd>${esc(s.recipient_name)}, ${esc(s.postcode)}</dd><dt>Delivered at</dt><dd>${esc(when)} PKT</dd>
<dt>Proof</dt><dd>${esc(pod?.kind ?? 'unknown')}</dd><dt>Courier</dt><dd>${esc(courier?.name ?? '')}</dd></dl>`);
    },
  );

  app.use('/api/shipments', r);
}
