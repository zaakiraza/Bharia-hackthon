// Reports. Handbook section 20. All days are PKT.
import { pktDate, daysBetween } from '../../lib/time.js';
import { onTime } from '../payouts/service.js';
import { quote } from '../rate-cards/pricing.js';
import { pktRangeUtc } from '../billing/range.js';

const pctOf = (n, d) => (d ? Math.round((n * 1000) / d) / 10 : null);

function shipmentsInRange(ctx, from, to, zone) {
  return ctx.db
    .prepare(
      `SELECT id, zone, status, promised_date, next_attempt_date, window_end, delivered_at, attempts, merchant_id
    FROM shipments WHERE promised_date BETWEEN ? AND ? AND status != 'cancelled'${zone ? ' AND zone = ?' : ''}`,
    )
    .all(from, to, ...(zone ? [zone] : []));
}

function summarise(rows) {
  const delivered = rows.filter((s) => s.status === 'delivered');
  const onTimeN = delivered.filter(onTime).length;
  return {
    shipments: rows.length,
    delivered: delivered.length,
    on_time: onTimeN,
    on_time_pct: pctOf(onTimeN, delivered.length),
    with_failed_attempt: rows.filter((s) => s.attempts > 0).length,
    returned: rows.filter((s) => ['return_to_origin', 'returned'].includes(s.status)).length,
    open: rows.filter((s) =>
      ['booked', 'assigned', 'out_for_delivery', 'attempted'].includes(s.status),
    ).length,
  };
}

export function zoneReport(ctx, from, to) {
  const rows = shipmentsInRange(ctx, from, to);
  const zones = ctx.db.prepare('SELECT code, name FROM zones ORDER BY postcode_from').all();
  return {
    from,
    to,
    zones: zones.map((z) => ({
      zone: z.code,
      name: z.name,
      ...summarise(rows.filter((s) => s.zone === z.code)),
    })),
    total: summarise(rows),
  };
}

export function onTimeReport(ctx, from, to, zone) {
  const rows = shipmentsInRange(ctx, from, to, zone);
  const byDay = new Map();
  for (const s of rows) {
    const a = byDay.get(s.promised_date) ?? [];
    a.push(s);
    byDay.set(s.promised_date, a);
  }
  return {
    from,
    to,
    zone: zone ?? null,
    days: [...byDay.keys()].sort().map((d) => ({ date: d, ...summarise(byDay.get(d)) })),
  };
}

export function codAgeing(ctx, today) {
  const rows = ctx.db
    .prepare(
      `SELECT c.courier_id, c.date, SUM(c.amount_paisa) AS collected,
    COALESCE((SELECT SUM(amount_paisa) FROM cash_handovers h WHERE h.courier_id = c.courier_id AND h.date = c.date), 0) AS handed
    FROM cod_collections c GROUP BY c.courier_id, c.date`,
    )
    .all();
  const out = [];
  for (const r of rows) {
    const open = r.collected - r.handed;
    if (open <= 0) continue;
    const c = ctx.db.prepare('SELECT name, zone FROM couriers WHERE id = ?').get(r.courier_id);
    out.push({
      courier_id: r.courier_id,
      courier_name: c?.name,
      zone: c?.zone,
      date: r.date,
      days: daysBetween(r.date, today),
      open_paisa: open,
    });
  }
  out.sort((a, b) => b.days - a.days || b.open_paisa - a.open_paisa);
  return { as_of: today, rows: out, total_open_paisa: out.reduce((t, r) => t + r.open_paisa, 0) };
}

/**
 * Revenue by merchant for deliveries in a period, with what the same shipments would cost at today's rates
 * (the "rate review" columns finance use before renewals).
 */
export function revenue(ctx, from, to) {
  const today = pktDate(ctx.now());
  const rows = ctx.db
    .prepare(
      `SELECT s.*, m.name AS merchant_name FROM shipments s JOIN merchants m ON m.id = s.merchant_id
    WHERE s.status IN ('delivered','returned') AND s.delivered_at >= ? AND s.delivered_at < ? ORDER BY s.merchant_id`,
    )
    .all(...pktRangeUtc(from, to));
  const by = new Map();
  for (const s of rows) {
    const m = by.get(s.merchant_id) ?? {
      merchant_id: s.merchant_id,
      merchant_name: s.merchant_name,
      shipments: 0,
      revenue_paisa: 0,
      tax_paisa: 0,
      at_current_rates_paisa: 0,
    };
    m.shipments++;
    m.revenue_paisa += s.total_paisa - s.tax_paisa;
    m.tax_paisa += s.tax_paisa;
    try {
      m.at_current_rates_paisa += quote(ctx, s.merchant_id, today, {
        ...s,
        fragile: !!s.fragile,
      }).taxable;
    } catch {
      m.at_current_rates_paisa += s.total_paisa - s.tax_paisa;
    }
    by.set(s.merchant_id, m);
  }
  const merchants = [...by.values()]
    .map((m) => ({
      ...m,
      change_pct: pctOf(m.at_current_rates_paisa - m.revenue_paisa, m.revenue_paisa),
    }))
    .sort((a, b) => b.revenue_paisa - a.revenue_paisa);
  return { from, to, merchants, total_paisa: merchants.reduce((t, m) => t + m.revenue_paisa, 0) };
}
