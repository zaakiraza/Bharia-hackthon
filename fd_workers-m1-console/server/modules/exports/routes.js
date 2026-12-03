// CSV exports for finance and admins (handbook 40).
import { router, sendCsv } from '../../lib/http.js';
import { requireAuth, requireRole, merchantScope } from '../../middleware/auth.js';
import { validate, date } from '../../lib/validate.js';
import { toCsv } from '../../lib/csv.js';
import { formatRupees } from '../../lib/money.js';
import { addDays, pktDate } from '../../lib/time.js';
import { badRequest } from '../../lib/errors.js';
import { pktRangeUtc } from '../billing/range.js';

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));
  const range = (q) => {
    const b = validate(q, { from: date(), to: date() });
    const to = b.to ?? pktDate(ctx.now());
    return { from: b.from ?? addDays(to, -90), to };
  };

  r.get(
    '/invoices.csv',
    requireRole('admin', 'finance', 'merchant', 'merchant_admin'),
    (req, res) => {
      const { from, to } = range(req.query);
      const own = merchantScope(req);
      const rows = ctx.db
        .prepare(
          `SELECT i.number, m.code AS merchant, i.period_start, i.period_end, i.issue_date, i.due_date, i.subtotal_paisa, i.tax_paisa, i.total_paisa,
           i.credited_paisa, i.paid_paisa, i.status FROM invoices i JOIN merchants m ON m.id = i.merchant_id
         WHERE i.issue_date BETWEEN ? AND ?${own ? ' AND i.merchant_id = ?' : ''} ORDER BY i.issue_date, i.number`,
        )
        .all(from, to, ...(own ? [own] : []));
      sendCsv(
        res,
        `invoices-${from}-${to}.csv`,
        toCsv(
          rows.map((x) => ({
            number: x.number,
            merchant: x.merchant,
            period_start: x.period_start,
            period_end: x.period_end,
            issued: x.issue_date,
            due: x.due_date,
            subtotal: formatRupees(x.subtotal_paisa),
            tax: formatRupees(x.tax_paisa),
            total: formatRupees(x.total_paisa),
            credited: formatRupees(x.credited_paisa),
            paid: formatRupees(x.paid_paisa),
            balance: formatRupees(x.total_paisa - x.credited_paisa - x.paid_paisa),
            status: x.status,
          })),
        ),
      );
    },
  );

  r.get(
    '/settlements.csv',
    requireRole('admin', 'finance', 'merchant', 'merchant_admin'),
    (req, res) => {
      const { from, to } = range(req.query);
      const own = merchantScope(req);
      const rows = ctx.db
        .prepare(
          `SELECT s.id, m.code AS merchant, s.week_start, s.cod_paisa, s.claims_paisa, s.netted_paisa, s.total_paisa, s.status, s.bank_reference
         FROM settlements s JOIN merchants m ON m.id = s.merchant_id WHERE s.week_start BETWEEN ? AND ?${own ? ' AND s.merchant_id = ?' : ''} ORDER BY s.week_start, s.id`,
        )
        .all(from, to, ...(own ? [own] : []));
      sendCsv(
        res,
        `settlements-${from}-${to}.csv`,
        toCsv(
          rows.map((x) => ({
            statement: x.id,
            merchant: x.merchant,
            week: x.week_start,
            cod: formatRupees(x.cod_paisa),
            claims: formatRupees(x.claims_paisa),
            netted: formatRupees(x.netted_paisa),
            paid_out: formatRupees(x.total_paisa),
            status: x.status,
            bank_reference: x.bank_reference,
          })),
        ),
      );
    },
  );

  // Audit log export (admins). Days are PKT days (handbook 20).
  r.get('/audit.csv', requireRole('admin'), (req, res) => {
    const { from, to } = range(req.query);
    const rows = ctx.db
      .prepare(
        `SELECT at, actor_id, action, entity, entity_id, ip, before_json, after_json FROM audit_log WHERE at >= ? AND at < ? ORDER BY id`,
      )
      .all(...pktRangeUtc(from, to));
    sendCsv(res, `audit-${from}-${to}.csv`, toCsv(rows));
  });

  r.get('/shipments.csv', requireRole('merchant', 'merchant_admin'), (req, res) => {
    const { from, to } = range(req.query);
    const rows = ctx.db
      .prepare(
        `SELECT id, merchant_ref, status, zone, recipient_name, postcode, promised_date, delivered_at, cod_paisa, total_paisa FROM shipments
         WHERE merchant_id = ? AND promised_date BETWEEN ? AND ? ORDER BY promised_date, id`,
      )
      .all(req.user.merchant_id, from, to);
    sendCsv(
      res,
      `shipments-${from}-${to}.csv`,
      toCsv(
        rows.map((x) => ({
          ...x,
          cod: formatRupees(x.cod_paisa),
          price: formatRupees(x.total_paisa),
          cod_paisa: undefined,
          total_paisa: undefined,
        })),
        [
          'id',
          'merchant_ref',
          'status',
          'zone',
          'recipient_name',
          'postcode',
          'promised_date',
          'delivered_at',
          'cod',
          'price',
        ],
      ),
    );
  });

  // Weekly report schedules (handbook 52).
  r.get('/schedules', requireRole('admin', 'finance'), (_req, res) =>
    res.json(ctx.db.prepare('SELECT * FROM report_schedules ORDER BY id').all()),
  );
  r.post('/schedules', requireRole('admin', 'finance'), (req, res) => {
    const report = req.body?.report;
    const list = String(req.body?.recipients ?? '')
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean);
    if (!['revenue', 'zones'].includes(report)) throw badRequest('report must be revenue or zones');
    if (
      !list.length ||
      list.length > 10 ||
      list.some((x) => !/^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(x))
    )
      throw badRequest('Give 1 to 10 email addresses');
    const info = ctx.db
      .prepare(
        'INSERT INTO report_schedules (report, recipients, active, created_by, created_at) VALUES (?, ?, 1, ?, ?)',
      )
      .run(report, list.join(','), req.user.id, ctx.nowIso());
    res
      .status(201)
      .json(
        ctx.db.prepare('SELECT * FROM report_schedules WHERE id = ?').get(info.lastInsertRowid),
      );
  });
  r.delete('/schedules/:id', requireRole('admin', 'finance'), (req, res) => {
    ctx.db.prepare('UPDATE report_schedules SET active = 0 WHERE id = ?').run(req.params.id);
    res.status(204).end();
  });

  app.use('/api/exports', r);
}
