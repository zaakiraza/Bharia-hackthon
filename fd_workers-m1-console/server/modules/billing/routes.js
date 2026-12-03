import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
} from '../../middleware/auth.js';
import { validate, str, int, date, oneOf } from '../../lib/validate.js';
import { notFound, conflict, badRequest } from '../../lib/errors.js';
import { paged, sortClause } from '../../lib/paging.js';
import { pktDate } from '../../lib/time.js';
import { formatRupees } from '../../lib/money.js';
import { audit } from '../../lib/audit.js';
import { nextId } from '../../lib/ids.js';
import { runWeek, balance, daysOverdue, ageing } from './service.js';
import { hasOpenDispute } from '../disputes/routes.js';

const READ = ['admin', 'finance', 'merchant', 'merchant_admin'];

export function invoiceDetail(ctx, id) {
  const inv = ctx.db
    .prepare(
      'SELECT i.*, m.name AS merchant_name, m.code AS merchant_code FROM invoices i JOIN merchants m ON m.id = i.merchant_id WHERE i.id = ?',
    )
    .get(id);
  if (!inv) throw notFound('Invoice');
  inv.lines = ctx.db
    .prepare('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY id')
    .all(id);
  inv.credit_notes = ctx.db
    .prepare('SELECT * FROM credit_notes WHERE invoice_id = ? ORDER BY created_at')
    .all(id);
  inv.payments = ctx.db
    .prepare('SELECT * FROM payments WHERE invoice_id = ? ORDER BY paid_on, id')
    .all(id);
  inv.balance_paisa = balance(inv);
  return inv;
}

function withAge(ctx, inv) {
  const today = pktDate(ctx.now());
  const days = inv.status === 'issued' ? daysOverdue(inv, today) : 0;
  return {
    ...inv,
    balance_paisa: balance(inv),
    days_overdue: days,
    disputed: hasOpenDispute(ctx, inv.id),
    overdue:
      inv.status === 'issued' && balance(inv) > 0 && days > 0 && !hasOpenDispute(ctx, inv.id),
  };
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get('/', requireRole(READ), (req, res) => {
    const where = [],
      params = [];
    const own = merchantScope(req);
    if (own) {
      where.push('i.merchant_id = ?');
      params.push(own);
    } else if (req.query.merchant_id) {
      where.push('i.merchant_id = ?');
      params.push(String(req.query.merchant_id));
    }
    if (req.query.status) {
      where.push('i.status = ?');
      params.push(String(req.query.status));
    }
    if (req.query.from) {
      where.push('i.issue_date >= ?');
      params.push(String(req.query.from));
    }
    if (req.query.to) {
      where.push('i.issue_date <= ?');
      params.push(String(req.query.to));
    }
    if (req.query.overdue === 'true') {
      where.push(
        // An invoice with an open dispute is not overdue (handbook 49).
        `i.status = 'issued' AND i.due_date < ? AND i.total_paisa > i.credited_paisa + i.paid_paisa AND i.id NOT IN (SELECT invoice_id FROM invoice_disputes WHERE status = 'open')`,
      );
      params.push(pktDate(ctx.now()));
    }
    const out = paged(
      ctx.db,
      {
        select: 'i.*, m.name AS merchant_name',
        from: 'invoices i JOIN merchants m ON m.id = i.merchant_id',
        where: where.length ? `WHERE ${where.join(' AND ')}` : '',
        params,
        order: sortClause(
          req.query.sort,
          ['issue_date', 'due_date', 'total_paisa'],
          'i.issue_date DESC',
          'i.id DESC',
        ),
      },
      req.query,
    );
    out.items = out.items.map((i) => withAge(ctx, i));
    res.json(out);
  });

  r.get('/ageing', requireRole('admin', 'finance'), (req, res) =>
    res.json(
      ageing(
        ctx,
        String(req.query.as_of ?? pktDate(ctx.now())),
        req.query.merchant_id ? String(req.query.merchant_id) : null,
      ),
    ),
  );

  r.post('/run', requireRole('admin', 'finance'), (req, res) => {
    const b = validate(req.body, { week_start: date({ required: true }) });
    const out = runWeek(ctx, req, b.week_start);
    audit(ctx, req, {
      action: 'invoice.run',
      entity: 'invoice_run',
      entityId: b.week_start,
      after: { created: out.created.length },
    });
    res.status(201).json(out);
  });

  r.get('/:id', requireRole(READ), (req, res) => {
    const inv = invoiceDetail(ctx, req.params.id);
    assertMerchantAccess(req, inv.merchant_id); // merchants see only their own invoices
    res.json(withAge(ctx, inv));
  });

  r.get('/:id/print', requireRole(READ), (req, res) => {
    const inv = invoiceDetail(ctx, req.params.id);
    assertMerchantAccess(req, inv.merchant_id);
    const esc = (v) =>
      String(v ?? '').replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
      );
    res.type('html').send(`<!doctype html><meta charset="utf-8"><title>${esc(inv.number)}</title>
<style>body{font:13px system-ui;margin:32px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:4px 8px;text-align:left}.n{text-align:right}</style>
<h1>Invoice ${esc(inv.number)}</h1><p>${esc(inv.merchant_name)} · period ${esc(inv.period_start)} to ${esc(inv.period_end)} · issued ${esc(inv.issue_date)} · due ${esc(inv.due_date)}</p>
<table><tr><th>Item</th><th class=n>Amount</th><th class=n>Tax</th><th class=n>Total</th></tr>
${inv.lines.map((l) => `<tr><td>${esc(l.description)}</td><td class=n>${formatRupees(l.amount_paisa)}</td><td class=n>${formatRupees(l.tax_paisa)}</td><td class=n>${formatRupees(l.total_paisa)}</td></tr>`).join('')}
<tr><th>Total</th><th class=n>${formatRupees(inv.subtotal_paisa)}</th><th class=n>${formatRupees(inv.tax_paisa)}</th><th class=n>${formatRupees(inv.total_paisa)}</th></tr></table>`);
  });

  r.post('/:id/credit-notes', requireRole('admin', 'finance'), (req, res) => {
    const b = validate(req.body, {
      amount_paisa: int({ required: true, min: 1 }),
      reason: str({ required: true, min: 3, max: 300 }),
    });
    const out = ctx.db.transaction(() => {
      const inv = invoiceDetail(ctx, req.params.id);
      if (inv.status !== 'issued') throw conflict(`A ${inv.status} invoice cannot be credited`);
      if (b.amount_paisa > balance(inv))
        throw badRequest(
          `The credit is more than the open balance (${formatRupees(balance(inv))} PKR)`,
        );
      const id = nextId(ctx.db, 'credit_notes');
      ctx.db
        .prepare(
          'INSERT INTO credit_notes (id, number, invoice_id, amount_paisa, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(id, id, inv.id, b.amount_paisa, b.reason, req.user.id, ctx.nowIso());
      ctx.db
        .prepare('UPDATE invoices SET credited_paisa = credited_paisa + ? WHERE id = ?')
        .run(b.amount_paisa, inv.id);
      settle(ctx, inv.id);
      audit(ctx, req, {
        action: 'invoice.credit',
        entity: 'invoice',
        entityId: inv.id,
        after: { credit_note: id, amount_paisa: b.amount_paisa },
      });
      return invoiceDetail(ctx, inv.id);
    })();
    res.status(201).json(out);
  });

  r.post('/:id/payments', requireRole('admin', 'finance'), (req, res) => {
    const b = validate(req.body, {
      amount_paisa: int({ required: true, min: 1 }),
      paid_on: date(),
      method: oneOf(['bank', 'cheque', 'cod_netting', 'cash'], { required: true }),
      reference: str({ max: 60 }),
    });
    const out = ctx.db.transaction(() => {
      const inv = invoiceDetail(ctx, req.params.id);
      if (inv.status !== 'issued') throw conflict(`This invoice is ${inv.status}`);
      if (b.amount_paisa > balance(inv))
        throw badRequest('The payment is more than the open balance');
      ctx.db
        .prepare(
          'INSERT INTO payments (invoice_id, amount_paisa, paid_on, method, reference) VALUES (?, ?, ?, ?, ?)',
        )
        .run(
          inv.id,
          b.amount_paisa,
          b.paid_on ?? pktDate(ctx.now()),
          b.method,
          b.reference ?? null,
        );
      ctx.db
        .prepare('UPDATE invoices SET paid_paisa = paid_paisa + ? WHERE id = ?')
        .run(b.amount_paisa, inv.id);
      settle(ctx, inv.id);
      audit(ctx, req, { action: 'invoice.payment', entity: 'invoice', entityId: inv.id, after: b });
      return invoiceDetail(ctx, inv.id);
    })();
    res.status(201).json(out);
  });

  app.use('/api/invoices', r);
}

function settle(ctx, id) {
  ctx.db
    .prepare(
      `UPDATE invoices SET status = 'paid' WHERE id = ? AND total_paisa - credited_paisa - paid_paisa <= 0`,
    )
    .run(id);
}
