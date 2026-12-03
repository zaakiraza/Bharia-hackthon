import { router } from '../../lib/http.js';
import { requireAuth, requireRole, isMerchant, isStaff, merchantScope } from '../../middleware/auth.js';
import { validate, bool } from '../../lib/validate.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { paged } from '../../lib/paging.js';
import { audit } from '../../lib/audit.js';
import { DEFAULTS, getSettings } from '../../lib/settings.js';
import { pktDate, isValidTime } from '../../lib/time.js';
import { search } from './search.js';

export function mount(app, ctx) {
  const s = router();
  s.use(requireAuth(ctx));
  s.get('/', requireRole('admin', 'finance', 'dispatcher', 'support'), (_req, res) =>
    res.json(getSettings(ctx.db)),
  );
  s.put('/', requireRole('admin'), (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const errors = {};
    for (const [k, v] of Object.entries(body)) {
      if (!(k in DEFAULTS)) {
        errors[k] = 'unknown setting';
        continue;
      }
      if (typeof DEFAULTS[k] === 'number' && (!Number.isInteger(v) || v < 0))
        errors[k] = 'must be a whole number';
      if (typeof DEFAULTS[k] === 'string' && !isValidTime(v)) errors[k] = 'must be a time HH:MM';
    }
    if (Object.keys(errors).length) throw badRequest('Some settings are not valid', errors);
    const before = getSettings(ctx.db);
    const up = ctx.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    ctx.db.transaction(() => {
      for (const [k, v] of Object.entries(body)) up.run(k, String(v));
    })();
    ctx.cache.invalidateTag('settings');
    ctx.cache.invalidateTag('holidays');
    audit(ctx, req, {
      action: 'settings.update',
      entity: 'settings',
      entityId: 'global',
      before,
      after: body,
    });
    res.json(getSettings(ctx.db));
  });
  app.use('/api/settings', s);

  const f = router();
  f.use(requireAuth(ctx));
  f.get('/', (_req, res) =>
    res.json(
      ctx.db
        .prepare('SELECT key, enabled, description FROM feature_flags ORDER BY key')
        .all()
        .map((x) => ({ ...x, enabled: !!x.enabled })),
    ),
  );
  f.put('/:key', requireRole('admin'), (req, res) => {
    const b = validate(req.body, { enabled: bool({ required: true }) });
    const before = ctx.db.prepare('SELECT * FROM feature_flags WHERE key = ?').get(req.params.key);
    if (!before) throw notFound('Feature flag');
    ctx.db
      .prepare('UPDATE feature_flags SET enabled = ? WHERE key = ?')
      .run(b.enabled ? 1 : 0, req.params.key);
    audit(ctx, req, {
      action: 'flag.update',
      entity: 'flag',
      entityId: req.params.key,
      before: { enabled: !!before.enabled },
      after: b,
    });
    res.json({ key: req.params.key, enabled: b.enabled, description: before.description });
  });
  app.use('/api/flags', f);

  const a = router();
  a.use(requireAuth(ctx), requireRole('admin'));
  a.get('/', (req, res) => {
    const where = [],
      params = [];
    for (const k of ['entity', 'entity_id', 'actor_id', 'action'])
      if (req.query[k]) {
        where.push(`${k} = ?`);
        params.push(String(req.query[k]));
      }
    if (req.query.from) {
      where.push('at >= ?');
      params.push(String(req.query.from));
    }
    if (req.query.to) {
      where.push('at <= ?');
      params.push(String(req.query.to));
    }
    const out = paged(
      ctx.db,
      {
        select: '*',
        from: 'audit_log',
        where: where.length ? `WHERE ${where.join(' AND ')}` : '',
        params,
        order: 'id DESC',
      },
      req.query,
    );
    out.items = out.items.map((x) => ({
      ...x,
      before: x.before_json ? JSON.parse(x.before_json) : null,
      after: x.after_json ? JSON.parse(x.after_json) : null,
      before_json: undefined,
      after_json: undefined,
    }));
    res.json(out);
  });
  app.use('/api/audit', a);

  app.get('/api/search', requireAuth(ctx), (req, res) => res.json(search(ctx, req, req.query.q)));

  // Last 14 days of volumes and on-time deliveries for the dashboard chart.
  app.get('/api/dashboard/trend', requireAuth(ctx), (req, res) => {
    const own = merchantScope(req);
    const courier = req.user.role === 'courier' ? req.user.courier_id : null;
    const to = pktDate(ctx.now());
    const from = new Date(Date.parse(`${to}T00:00:00Z`) - 13 * 864e5).toISOString().slice(0, 10);
    const rows = ctx.db
      .prepare(
        `SELECT promised_date AS date, COUNT(*) AS shipments, SUM(status = 'delivered') AS delivered,
           SUM(status = 'delivered' AND substr(datetime(delivered_at, '+5 hours'), 1, 10) <= COALESCE(next_attempt_date, promised_date)) AS on_time
         FROM shipments WHERE promised_date BETWEEN ? AND ? AND status != 'cancelled' ${own ? 'AND merchant_id = ?' : courier ? 'AND courier_id = ?' : ''}
         GROUP BY promised_date ORDER BY promised_date`,
      )
      .all(from, to, ...(own ? [own] : courier ? [courier] : []));
    res.json({ from, to, days: rows });
  });

  app.get('/api/dashboard', requireAuth(ctx), (req, res) => {
    const today = pktDate(ctx.now());
    const own = merchantScope(req);
    // Merchants see their own shipments, couriers only theirs; staff see everything (handbook 3).
    const courier = req.user.role === 'courier' ? req.user.courier_id : null;
    const w = own ? 'AND merchant_id = ?' : courier ? 'AND courier_id = ?' : '';
    const p = own ? [own] : courier ? [courier] : [];
    const counts = ctx.db
      .prepare(
        `SELECT status, COUNT(*) AS n FROM shipments WHERE COALESCE(next_attempt_date, promised_date) = ? ${w} GROUP BY status`,
      )
      .all(today, ...p);
    const out = {
      date: today,
      today: Object.fromEntries(counts.map((c) => [c.status, c.n])),
      on_hold: ctx.db
        .prepare(
          `SELECT COUNT(*) AS n FROM shipments WHERE hold_reason = 'cod_verification' AND status IN ('booked','attempted') ${w}`,
        )
        .get(...p).n,
      overdue: ctx.db
        .prepare(
          `SELECT COUNT(*) AS n FROM shipments WHERE status IN ('booked','assigned','attempted') AND COALESCE(next_attempt_date, promised_date) < ? ${w}`,
        )
        .get(today, ...p).n,
    };
    if (isStaff(req.user)) {
      out.open_tickets = ctx.db
        .prepare(`SELECT COUNT(*) AS n FROM tickets WHERE status IN ('open','pending')`)
        .get().n;
      out.breached_tickets = ctx.db
        .prepare(
          `SELECT COUNT(*) AS n FROM tickets WHERE first_response_at IS NULL AND first_response_due < ? AND status IN ('open','pending')`,
        )
        .get(ctx.nowIso()).n;
      out.failed_messages = ctx.db
        .prepare(`SELECT COUNT(*) AS n FROM outbox WHERE status = 'failed'`)
        .get().n;
      // Overdue: unpaid balance past the due date and no open dispute (handbook 14 and 49).
      out.overdue_invoices = ctx.db
        .prepare(
          `SELECT COUNT(*) AS n FROM invoices WHERE status = 'issued' AND due_date < ? AND total_paisa > credited_paisa + paid_paisa
           AND id NOT IN (SELECT invoice_id FROM invoice_disputes WHERE status = 'open')`,
        )
        .get(today).n;
      out.over_credit_limit = ctx.db
        .prepare(
          `SELECT COUNT(*) AS n FROM merchants m JOIN contracts c ON c.merchant_id = m.id AND c.status = 'active' AND c.credit_limit_paisa > 0
        WHERE (SELECT COALESCE(SUM(total_paisa - credited_paisa - paid_paisa), 0) FROM invoices i WHERE i.merchant_id = m.id AND i.status = 'issued') > c.credit_limit_paisa`,
        )
        .get().n;
    }
    res.json(out);
  });
}
