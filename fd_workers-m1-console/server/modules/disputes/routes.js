// Invoice disputes (handbook 49).
import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
} from '../../middleware/auth.js';
import { validate, str, int, bool } from '../../lib/validate.js';
import { notFound, conflict, badRequest } from '../../lib/errors.js';
import { nextId } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { pktDate, daysBetween } from '../../lib/time.js';
import { slaDue } from '../support/service.js';

export const DISPUTE_DAYS = 15;

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get('/', requireRole('admin', 'finance', 'merchant', 'merchant_admin'), (req, res) => {
    const own = merchantScope(req);
    const status = req.query.status ? String(req.query.status) : null;
    const rows = ctx.db
      .prepare(
        `SELECT d.*, i.number, i.merchant_id, l.description, l.total_paisa AS line_total_paisa FROM invoice_disputes d
         JOIN invoices i ON i.id = d.invoice_id JOIN invoice_lines l ON l.id = d.line_id
         WHERE 1 = 1 ${own ? 'AND i.merchant_id = ?' : ''} ${status ? 'AND d.status = ?' : ''} ORDER BY d.created_at DESC LIMIT 200`,
      )
      .all(...[own, status].filter(Boolean));
    res.json(rows);
  });

  r.post('/', requireRole('admin', 'merchant', 'merchant_admin'), (req, res) => {
    const b = validate(req.body, {
      line_id: int({ required: true, min: 1 }),
      reason: str({ required: true, min: 10, max: 1000 }),
    });
    const line = ctx.db
      .prepare(
        'SELECT l.*, i.merchant_id, i.issue_date, i.status AS invoice_status, i.number FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE l.id = ?',
      )
      .get(b.line_id);
    if (!line) throw notFound('Invoice line');
    assertMerchantAccess(req, line.merchant_id);
    if (line.invoice_status === 'void') throw conflict('This invoice is void');
    if (daysBetween(line.issue_date, pktDate(ctx.now())) > DISPUTE_DAYS)
      throw conflict(`Disputes can be raised within ${DISPUTE_DAYS} days of the invoice date`);
    if (ctx.db.prepare('SELECT 1 FROM invoice_disputes WHERE line_id = ?').get(line.id))
      throw conflict('This line is already disputed');
    const now = ctx.now();
    const ticketId = nextId(ctx.db, 'tickets');
    const due = slaDue(ctx, now);
    const id = ctx.db.transaction(() => {
      ctx.db
        .prepare(
          `INSERT INTO tickets (id, number, merchant_id, shipment_id, subject, category, status, priority, created_by, created_at, first_response_due, resolution_due)
           VALUES (?, ?, ?, ?, ?, 'billing', 'open', 'normal', ?, ?, ?, ?)`,
        )
        .run(
          ticketId,
          Number(ticketId.split('-')[1]),
          line.merchant_id,
          line.shipment_id,
          `Invoice ${line.number}: ${line.description}`,
          req.user.id,
          now.toISOString(),
          due.first_response_due,
          due.resolution_due,
        );
      ctx.db
        .prepare(
          'INSERT INTO ticket_messages (ticket_id, author_id, body, internal, created_at) VALUES (?, ?, ?, 0, ?)',
        )
        .run(ticketId, req.user.id, b.reason, now.toISOString());
      return ctx.db
        .prepare(
          `INSERT INTO invoice_disputes (invoice_id, line_id, reason, status, ticket_id, created_by, created_at) VALUES (?, ?, ?, 'open', ?, ?, ?)`,
        )
        .run(line.invoice_id, line.id, b.reason, ticketId, req.user.id, now.toISOString())
        .lastInsertRowid;
    })();
    res.status(201).json(ctx.db.prepare('SELECT * FROM invoice_disputes WHERE id = ?').get(id));
  });

  r.post('/:id/decide', requireRole('admin', 'finance'), (req, res) => {
    const b = validate(req.body, {
      accept: bool({ required: true }),
      amount_paisa: int({ min: 1 }),
      note: str({ max: 500 }),
    });
    const d = ctx.db
      .prepare(
        'SELECT d.*, l.total_paisa AS line_total FROM invoice_disputes d JOIN invoice_lines l ON l.id = d.line_id WHERE d.id = ?',
      )
      .get(req.params.id);
    if (!d) throw notFound('Dispute');
    if (d.status !== 'open') throw conflict(`This dispute is already ${d.status}`);
    const inv = ctx.db.prepare('SELECT * FROM invoices WHERE id = ?').get(d.invoice_id);
    let creditId = null;
    ctx.db.transaction(() => {
      if (b.accept) {
        const amount = b.amount_paisa ?? d.line_total;
        const open = inv.total_paisa - inv.credited_paisa - inv.paid_paisa;
        if (amount > d.line_total)
          throw badRequest('The credit cannot be more than the line total');
        if (amount > open) throw badRequest('The credit cannot be more than the open balance');
        creditId = nextId(ctx.db, 'credit_notes');
        ctx.db
          .prepare(
            'INSERT INTO credit_notes (id, number, invoice_id, amount_paisa, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .run(
            creditId,
            creditId,
            inv.id,
            amount,
            `Dispute ${d.id}: ${b.note ?? d.reason}`.slice(0, 300),
            req.user.id,
            ctx.nowIso(),
          );
        ctx.db
          .prepare('UPDATE invoices SET credited_paisa = credited_paisa + ? WHERE id = ?')
          .run(amount, inv.id);
        ctx.db
          .prepare(
            `UPDATE invoices SET status = 'paid' WHERE id = ? AND total_paisa - credited_paisa - paid_paisa <= 0`,
          )
          .run(inv.id);
      } else if (!b.note) {
        throw badRequest('Give a reason when declining');
      }
      ctx.db
        .prepare(
          'UPDATE invoice_disputes SET status = ?, credit_note_id = ?, decision_note = ?, decided_by = ?, decided_at = ? WHERE id = ?',
        )
        .run(
          b.accept ? 'accepted' : 'declined',
          creditId,
          b.note ?? null,
          req.user.id,
          ctx.nowIso(),
          d.id,
        );
      if (d.ticket_id)
        ctx.db
          .prepare(`UPDATE tickets SET status = 'resolved', resolved_at = ? WHERE id = ?`)
          .run(ctx.nowIso(), d.ticket_id);
    })();
    audit(ctx, req, {
      action: b.accept ? 'dispute.accept' : 'dispute.decline',
      entity: 'invoice',
      entityId: d.invoice_id,
      after: { dispute: d.id, credit_note: creditId },
    });
    res.json(ctx.db.prepare('SELECT * FROM invoice_disputes WHERE id = ?').get(d.id));
  });

  app.use('/api/disputes', r);
}

/** Invoices with an open dispute are not overdue (handbook 49). */
export function hasOpenDispute(ctx, invoiceId) {
  return !!ctx.db
    .prepare(`SELECT 1 FROM invoice_disputes WHERE invoice_id = ? AND status = 'open'`)
    .get(invoiceId);
}
