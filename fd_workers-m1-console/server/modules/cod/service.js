// Cash on delivery reconciliation. Handbook section 13.
export function reconciliation(ctx, date, courierId) {
  const params = [date];
  let filter = '';
  if (courierId) {
    filter = ' AND courier_id = ?';
    params.push(courierId);
  }
  const collected = ctx.db
    .prepare(
      `SELECT courier_id, COUNT(*) AS shipments, SUM(amount_paisa) AS collected_paisa FROM cod_collections WHERE date = ?${filter} GROUP BY courier_id`,
    )
    .all(...params);
  const handed = ctx.db
    .prepare(
      `SELECT courier_id, SUM(amount_paisa) AS handed_paisa, COUNT(*) AS handovers FROM cash_handovers WHERE date = ?${filter} GROUP BY courier_id`,
    )
    .all(...params);
  const byCourier = new Map();
  for (const c of collected)
    byCourier.set(c.courier_id, {
      courier_id: c.courier_id,
      shipments: c.shipments,
      collected_paisa: c.collected_paisa,
      handed_paisa: 0,
      handovers: 0,
    });
  for (const h of handed) {
    const row = byCourier.get(h.courier_id) ?? {
      courier_id: h.courier_id,
      shipments: 0,
      collected_paisa: 0,
      handed_paisa: 0,
      handovers: 0,
    };
    row.handed_paisa = h.handed_paisa;
    row.handovers = h.handovers;
    byCourier.set(h.courier_id, row);
  }
  const rows = [...byCourier.values()]
    .sort((a, b) => a.courier_id.localeCompare(b.courier_id))
    .map((r) => {
      const c = ctx.db.prepare('SELECT name, zone FROM couriers WHERE id = ?').get(r.courier_id);
      const diff = r.handed_paisa - r.collected_paisa;
      return {
        ...r,
        courier_name: c?.name,
        zone: c?.zone,
        difference_paisa: diff,
        status: diff === 0 ? 'matched' : r.handovers === 0 ? 'missing' : 'mismatch',
      };
    });
  const totals = rows.reduce(
    (t, r) => ({
      collected_paisa: t.collected_paisa + r.collected_paisa,
      handed_paisa: t.handed_paisa + r.handed_paisa,
    }),
    { collected_paisa: 0, handed_paisa: 0 },
  );
  return {
    date,
    rows,
    totals: { ...totals, difference_paisa: totals.handed_paisa - totals.collected_paisa },
    mismatches: rows.filter((r) => r.status !== 'matched').length,
  };
}
