import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, PKT } from '../helpers.js';

let p, fin, fin2, admin, merchant;
beforeAll(async () => {
  p = await platform();
  fin = await p.as('finance');
  fin2 = await p.as('finance2');
  admin = await p.as('admin');
  merchant = await p.as('khaadi01@merchant.pk');
});

describe('pricing', () => {
  it('quote follows the handbook steps', async () => {
    const r = await merchant
      .post('/api/rate-cards/quote')
      .send({ zone: 'north', weight_g: 800, length_cm: 40, width_cm: 30, height_cm: 20 });
    expect(r.status).toBe(200);
    expect(r.body.chargeable_g).toBe(5000); // volumetric 4.8 kg -> 5 kg
    expect(r.body.total).toBe(r.body.taxable + r.body.tax);
  });
  it('a new rate card version applies to new bookings at once but never to old ones', async () => {
    const before = await merchant.post('/api/shipments').send(newShipment());
    const card = (await fin.get('/api/rate-cards/merchant/MER-0001')).body;
    const v = (await fin.get(`/api/rate-cards/versions/${card.versions[0].id}`)).body;
    const r = await fin.post('/api/rate-cards/merchant/MER-0001/versions').send({
      effective_from: '2026-12-09',
      fuel_bp: v.fuel_bp,
      cod_bp: v.cod_bp,
      cod_min_paisa: v.cod_min_paisa,
      fragile_paisa: v.fragile_paisa,
      same_day_paisa: v.same_day_paisa,
      bands: v.bands.map((b) => ({ ...b, price_paisa: b.price_paisa + 10000 })),
    });
    expect(r.status).toBe(201);
    const after = await merchant.post('/api/shipments').send(newShipment());
    expect(after.body.base_paisa).toBe(before.body.base_paisa + 10000);
    const old = p.one('SELECT base_paisa FROM shipments WHERE id = ?', before.body.id);
    expect(old.base_paisa).toBe(before.body.base_paisa);
    expect(
      (
        await fin
          .post('/api/rate-cards/merchant/MER-0001/versions')
          .send({ effective_from: '2026-11-01', bands: v.bands })
      ).status,
    ).toBe(400);
  });
});

describe('invoices', () => {
  it('seeded invoices add up line by line', () => {
    for (const inv of p.all('SELECT * FROM invoices LIMIT 20')) {
      const t = p.one(
        'SELECT SUM(amount_paisa) a, SUM(tax_paisa) t, SUM(total_paisa) s FROM invoice_lines WHERE invoice_id = ?',
        inv.id,
      );
      expect(inv.total_paisa).toBe(t.s);
      expect(inv.subtotal_paisa + inv.tax_paisa).toBe(inv.total_paisa);
    }
  });
  it('merchant sees own invoices only', async () => {
    const own = p.one(`SELECT id FROM invoices WHERE merchant_id = 'MER-0001' LIMIT 1`);
    const other = p.one(`SELECT id FROM invoices WHERE merchant_id != 'MER-0001' LIMIT 1`);
    expect((await merchant.get(`/api/invoices/${own.id}`)).status).toBe(200);
    expect((await merchant.get(`/api/invoices/${other.id}`)).status).toBe(403);
    const list = await merchant.get('/api/invoices');
    expect(list.body.items.every((i) => i.merchant_id === 'MER-0001')).toBe(true);
  });
  it('credit notes and payments settle the invoice', async () => {
    const inv = p.one(
      `SELECT * FROM invoices WHERE status = 'issued' AND credited_paisa = 0 AND paid_paisa = 0 LIMIT 1`,
    );
    expect(
      (
        await fin
          .post(`/api/invoices/${inv.id}/credit-notes`)
          .send({ amount_paisa: inv.total_paisa + 1, reason: 'too much' })
      ).status,
    ).toBe(400);
    const c = await fin
      .post(`/api/invoices/${inv.id}/credit-notes`)
      .send({ amount_paisa: 1000, reason: 'Damaged parcel' });
    expect(c.body.balance_paisa).toBe(inv.total_paisa - 1000);
    const pay = await fin
      .post(`/api/invoices/${inv.id}/payments`)
      .send({ amount_paisa: inv.total_paisa - 1000, method: 'bank' });
    expect(pay.body.status).toBe('paid');
  });
  it('overdue starts the day after the due date', async () => {
    const inv = p.one(
      `SELECT * FROM invoices WHERE status = 'issued' AND paid_paisa = 0 AND credited_paisa = 0 ORDER BY due_date DESC LIMIT 1`,
    );
    p.setNow(PKT(inv.due_date, '23:00'));
    expect((await fin.get(`/api/invoices/${inv.id}`)).body.overdue).toBe(false);
    p.setNow(PKT(inv.due_date, '23:00').replace(/T.*/, 'T19:30:00.000Z'));
    expect((await fin.get(`/api/invoices/${inv.id}`)).body.overdue).toBe(true);
    p.setNow(PKT('2026-12-09', '10:30'));
  });
  it('weekly run invoices last week once', async () => {
    p.setNow(PKT('2026-12-14', '09:00'));
    const r = await fin.post('/api/invoices/run').send({ week_start: '2026-12-07' });
    expect(r.status).toBe(201);
    const again = await fin.post('/api/invoices/run').send({ week_start: '2026-12-07' });
    expect(again.body.created.length).toBe(0);
    expect((await fin.post('/api/invoices/run').send({ week_start: '2026-12-08' })).status).toBe(
      400,
    );
    p.setNow(PKT('2026-12-09', '10:30'));
  });
});

describe('COD reconciliation', () => {
  it('matches to the paisa and flags differences', async () => {
    const day = p.one(
      `SELECT date FROM cod_collections WHERE date < '2026-12-09' GROUP BY date ORDER BY date DESC LIMIT 1`,
    ).date;
    const r = await fin.get(`/api/cod/reconciliation?date=${day}`);
    expect(r.status).toBe(200);
    for (const row of r.body.rows)
      expect(row.difference_paisa).toBe(row.handed_paisa - row.collected_paisa);
    const c = r.body.rows[0];
    await fin
      .post('/api/cod/handovers')
      .send({ courier_id: c.courier_id, date: day, amount_paisa: 1 });
    const r2 = await fin.get(`/api/cod/reconciliation?date=${day}&courier_id=${c.courier_id}`);
    expect(r2.body.rows[0].status).toBe(c.difference_paisa === -1 ? 'matched' : 'mismatch');
  });
});

describe('payouts', () => {
  it('computes stop pay, bonus and penalty; creator cannot approve', async () => {
    p.setNow(PKT('2026-12-14', '09:00'));
    const r = await fin.post('/api/payouts/runs').send({ week_start: '2026-12-07' });
    expect(r.status).toBe(201);
    for (const l of r.body.lines) {
      expect(l.stop_pay_paisa).toBe(l.delivered * 12000 + l.failed * 6000);
      expect(l.total_paisa).toBe(l.stop_pay_paisa + l.bonus_paisa - l.penalty_paisa);
      if (l.on_time_bp >= 9500)
        expect(l.bonus_paisa).toBe(Math.floor((l.stop_pay_paisa * 1000 + 5000) / 10000));
      else expect(l.bonus_paisa).toBe(0);
    }
    expect((await fin.post(`/api/payouts/runs/${r.body.id}/approve`)).status).toBe(409);
    expect((await fin2.post(`/api/payouts/runs/${r.body.id}/approve`)).status).toBe(200);
    p.setNow(PKT('2026-12-09', '10:30'));
  });
});
