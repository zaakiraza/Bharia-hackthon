// Weekly merchant invoices. Handbook section 14.
import { pct } from '../../lib/money.js';
import { addDays, pktDate, weekday, daysBetween } from '../../lib/time.js';
import { conflict, badRequest } from '../../lib/errors.js';
import { pktRangeUtc } from './range.js';
import { emit } from '../webhooks/service.js';
import { emailMerchant } from '../prefs/service.js';
import { formatRupees } from '../../lib/money.js';

/** Lines for one merchant's week: each shipment's own rounded price, plus a returns fee for returned ones. */
export function linesFor(ctx, merchantId, weekStart) {
  const st = ctx.settings();
  const [from, to] = pktRangeUtc(weekStart, addDays(weekStart, 6));
  const rows = ctx.db
    .prepare(
      `SELECT * FROM shipments WHERE merchant_id = ? AND status IN ('delivered','returned') AND delivered_at >= ? AND delivered_at < ?
    AND id NOT IN (SELECT shipment_id FROM invoice_lines WHERE shipment_id IS NOT NULL AND kind = 'delivery') ORDER BY delivered_at, id`,
    )
    .all(merchantId, from, to);
  const lines = [];
  for (const s of rows) {
    lines.push({
      shipment_id: s.id,
      kind: 'delivery',
      description: `Delivery ${s.id} (${s.zone})`,
      amount_paisa: s.total_paisa - s.tax_paisa,
      tax_paisa: s.tax_paisa,
      total_paisa: s.total_paisa,
    });
    if (s.status === 'returned') {
      const fee = pct(s.base_paisa, st.returns_fee_bp);
      const tax = pct(fee, st.tax_bp);
      lines.push({
        shipment_id: s.id,
        kind: 'return_fee',
        description: `Return fee ${s.id}`,
        amount_paisa: fee,
        tax_paisa: tax,
        total_paisa: fee + tax,
      });
    }
  }
  return lines;
}

export function runWeek(ctx, req, weekStart) {
  if (weekday(weekStart) !== 1) throw badRequest('week_start must be a Monday');
  const weekEnd = addDays(weekStart, 6);
  if (weekEnd >= pktDate(ctx.now()))
    throw conflict('A week can be invoiced only after it has ended');
  const merchants = ctx.db.prepare(`SELECT * FROM merchants ORDER BY id`).all();
  const created = [];
  ctx.db.transaction(() => {
    for (const m of merchants) {
      if (
        ctx.db
          .prepare('SELECT 1 FROM invoices WHERE merchant_id = ? AND period_start = ?')
          .get(m.id, weekStart)
      )
        continue;
      const lines = linesFor(ctx, m.id, weekStart);
      if (!lines.length) continue;
      const contract = ctx.db
        .prepare(
          `SELECT * FROM contracts WHERE merchant_id = ? AND status = 'active' AND starts_on <= ? ORDER BY starts_on DESC LIMIT 1`,
        )
        .get(m.id, weekEnd);
      const issue = addDays(weekEnd, 1);
      const due = addDays(issue, contract?.terms_days ?? 15);
      const subtotal = lines.reduce((t, l) => t + l.amount_paisa, 0);
      // Lines are rounded per shipment; the invoice is the sum of its lines, never re-rounded (handbook 14).
      const tax = lines.reduce((t, l) => t + l.tax_paisa, 0);
      const total = lines.reduce((t, l) => t + l.total_paisa, 0);
      const id = `INV-${weekStart.replace(/-/g, '')}-${m.code}`;
      ctx.db
        .prepare(
          `INSERT INTO invoices (id, number, merchant_id, period_start, period_end, issue_date, due_date, subtotal_paisa, tax_paisa, total_paisa, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?)`,
        )
        .run(id, id, m.id, weekStart, weekEnd, issue, due, subtotal, tax, total, ctx.nowIso());
      const ins = ctx.db.prepare(
        'INSERT INTO invoice_lines (invoice_id, shipment_id, kind, description, amount_paisa, tax_paisa, total_paisa) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      for (const l of lines)
        ins.run(
          id,
          l.shipment_id,
          l.kind,
          l.description,
          l.amount_paisa,
          l.tax_paisa,
          l.total_paisa,
        );
      emit(ctx, m.id, 'invoice.issued', { id, total_paisa: total, due_date: due });
      emailMerchant(ctx, m.id, 'invoices', 'invoice_issued', {
        number: id,
        merchant: m.name,
        total: formatRupees(total),
        due,
      });
      created.push({ id, merchant_id: m.id, total_paisa: total, lines: lines.length });
    }
  })();
  return { week_start: weekStart, created };
}

export function balance(inv) {
  return inv.total_paisa - inv.credited_paisa - inv.paid_paisa;
}

/** Overdue the day after the due date (handbook 14). */
export function daysOverdue(inv, today) {
  return Math.max(0, daysBetween(inv.due_date, today));
}

export function ageing(ctx, today, merchantId) {
  const rows = ctx.db
    .prepare(
      `SELECT i.*, m.name AS merchant_name FROM invoices i JOIN merchants m ON m.id = i.merchant_id WHERE i.status = 'issued'${merchantId ? ' AND i.merchant_id = ?' : ''}`,
    )
    .all(...(merchantId ? [merchantId] : []));
  const buckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 };
  const byMerchant = new Map();
  for (const inv of rows) {
    const bal = balance(inv);
    if (bal <= 0) continue;
    // An open dispute keeps the invoice out of the overdue buckets (handbook 49).
    const disputed = ctx.db
      .prepare(`SELECT 1 FROM invoice_disputes WHERE invoice_id = ? AND status = 'open'`)
      .get(inv.id);
    const d = disputed ? 0 : daysOverdue(inv, today);
    const key =
      d === 0
        ? 'current'
        : d <= 30
          ? 'd1_30'
          : d <= 60
            ? 'd31_60'
            : d <= 90
              ? 'd61_90'
              : 'd90_plus';
    buckets[key] += bal;
    const m = byMerchant.get(inv.merchant_id) ?? {
      merchant_id: inv.merchant_id,
      merchant_name: inv.merchant_name,
      current: 0,
      d1_30: 0,
      d31_60: 0,
      d61_90: 0,
      d90_plus: 0,
      total: 0,
    };
    m[key] += bal;
    m.total += bal;
    byMerchant.set(inv.merchant_id, m);
  }
  return {
    as_of: today,
    buckets,
    merchants: [...byMerchant.values()].sort((a, b) => b.total - a.total),
  };
}
