// Weekly COD remittance to merchants. Handbook section 25.
import { conflict, badRequest, notFound } from '../../lib/errors.js';
import { addDays, weekday, pktDate } from '../../lib/time.js';
import { pktRangeUtc } from '../billing/range.js';
import { nextId } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { contractFor } from '../rate-cards/pricing.js';
import { emailMerchant } from '../prefs/service.js';
import { formatRupees } from '../../lib/money.js';

export function getSettlement(ctx, id) {
  const s = ctx.db
    .prepare(
      'SELECT s.*, m.name AS merchant_name, m.code AS merchant_code FROM settlements s JOIN merchants m ON m.id = s.merchant_id WHERE s.id = ?',
    )
    .get(id);
  if (!s) throw notFound('Settlement');
  s.lines = ctx.db
    .prepare('SELECT * FROM settlement_lines WHERE settlement_id = ? ORDER BY id')
    .all(id);
  return s;
}

/** Build one merchant's statement for a week (not saved). */
export function statementFor(ctx, merchantId, weekStart) {
  const weekEnd = addDays(weekStart, 6);
  const [from, to] = pktRangeUtc(weekStart, weekEnd);
  const cod = ctx.db
    .prepare(
      `SELECT c.shipment_id, c.amount_paisa FROM cod_collections c JOIN shipments s ON s.id = c.shipment_id
       WHERE s.merchant_id = ? AND c.collected_at >= ? AND c.collected_at < ? ORDER BY c.collected_at, c.id`,
    )
    .all(merchantId, from, to);
  const claims = ctx.db
    .prepare(
      `SELECT * FROM claims WHERE merchant_id = ? AND status = 'approved' AND decided_at < ? AND settlement_id IS NULL ORDER BY decided_at, id`,
    )
    .all(merchantId, to);
  const lines = [];
  for (const c of cod)
    lines.push({
      kind: 'cod',
      reference: c.shipment_id,
      description: `COD collected ${c.shipment_id}`,
      amount_paisa: c.amount_paisa,
    });
  for (const c of claims)
    lines.push({
      kind: 'claim',
      reference: c.id,
      description: `Claim ${c.id} (${c.kind}) for ${c.shipment_id}`,
      amount_paisa: c.amount_approved_paisa,
    });
  let available = lines.reduce((t, l) => t + l.amount_paisa, 0);
  const contract = contractFor(ctx, merchantId, weekEnd);
  const netting = [];
  if (contract?.net_settlement && available > 0) {
    const open = ctx.db
      .prepare(
        `SELECT * FROM invoices WHERE merchant_id = ? AND status = 'issued' AND issue_date <= ? ORDER BY due_date, id`,
      )
      .all(merchantId, addDays(weekEnd, 1));
    for (const inv of open) {
      const bal = inv.total_paisa - inv.credited_paisa - inv.paid_paisa;
      if (bal <= 0 || available <= 0) continue;
      // Net only up to what is available: a statement is never negative (handbook 25).
      const take = Math.min(bal, available);
      available -= take;
      netting.push({ invoice_id: inv.id, amount: take });
      lines.push({
        kind: 'invoice_netting',
        reference: inv.id,
        description: `Netted against invoice ${inv.number}`,
        amount_paisa: -take,
      });
    }
  }
  const sum = (k) => lines.filter((l) => l.kind === k).reduce((t, l) => t + l.amount_paisa, 0);
  return {
    merchant_id: merchantId,
    week_start: weekStart,
    lines,
    netting,
    claims,
    cod_paisa: sum('cod'),
    claims_paisa: sum('claim'),
    netted_paisa: -sum('invoice_netting'),
    total_paisa: lines.reduce((t, l) => t + l.amount_paisa, 0),
  };
}

export function runWeek(ctx, req, weekStart) {
  if (weekday(weekStart) !== 1) throw badRequest('week_start must be a Monday');
  if (addDays(weekStart, 6) >= pktDate(ctx.now()))
    throw conflict('A week can be settled only after it has ended');
  const created = [];
  // All or nothing: one transaction for the whole run (T-113).
  ctx.db.transaction(() => {
    for (const m of ctx.db.prepare('SELECT id FROM merchants ORDER BY id').all()) {
      if (
        ctx.db
          .prepare('SELECT 1 FROM settlements WHERE merchant_id = ? AND week_start = ?')
          .get(m.id, weekStart)
      )
        continue;
      const st = statementFor(ctx, m.id, weekStart);
      if (!st.lines.length) continue;
      const id = nextId(ctx.db, 'settlements');
      ctx.db
        .prepare(
          `INSERT INTO settlements (id, merchant_id, week_start, cod_paisa, claims_paisa, netted_paisa, total_paisa, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?)`,
        )
        .run(
          id,
          m.id,
          weekStart,
          st.cod_paisa,
          st.claims_paisa,
          st.netted_paisa,
          st.total_paisa,
          ctx.nowIso(),
        );
      const ins = ctx.db.prepare(
        'INSERT INTO settlement_lines (settlement_id, kind, reference, description, amount_paisa) VALUES (?, ?, ?, ?, ?)',
      );
      for (const l of st.lines) ins.run(id, l.kind, l.reference, l.description, l.amount_paisa);
      for (const n of st.netting) {
        ctx.db
          .prepare(
            `INSERT INTO payments (invoice_id, amount_paisa, paid_on, method, reference) VALUES (?, ?, ?, 'cod_netting', ?)`,
          )
          .run(n.invoice_id, n.amount, pktDate(ctx.now()), id);
        ctx.db
          .prepare('UPDATE invoices SET paid_paisa = paid_paisa + ? WHERE id = ?')
          .run(n.amount, n.invoice_id);
        ctx.db
          .prepare(
            `UPDATE invoices SET status = 'paid' WHERE id = ? AND total_paisa - credited_paisa - paid_paisa <= 0`,
          )
          .run(n.invoice_id);
      }
      for (const c of st.claims)
        ctx.db
          .prepare(`UPDATE claims SET status = 'settled', settlement_id = ? WHERE id = ?`)
          .run(id, c.id);
      created.push({ id, merchant_id: m.id, total_paisa: st.total_paisa });
    }
  })();
  audit(ctx, req, {
    action: 'settlement.run',
    entity: 'settlement_run',
    entityId: weekStart,
    after: { created: created.length },
  });
  return { week_start: weekStart, created };
}

export function markPaid(ctx, req, id, reference) {
  const s = getSettlement(ctx, id);
  if (s.status !== 'draft') throw conflict('This settlement is already paid');
  ctx.db
    .prepare(`UPDATE settlements SET status = 'paid', bank_reference = ?, paid_at = ? WHERE id = ?`)
    .run(reference, ctx.nowIso(), id);
  audit(ctx, req, {
    action: 'settlement.paid',
    entity: 'settlement',
    entityId: id,
    after: { reference },
  });
  emailMerchant(ctx, s.merchant_id, 'settlements', 'settlement_paid', {
    id,
    amount: formatRupees(s.total_paisa),
    week: s.week_start,
    reference,
  });
  return getSettlement(ctx, id);
}
