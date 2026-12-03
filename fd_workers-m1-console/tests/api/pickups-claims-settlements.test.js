import { describe, it, expect, beforeAll } from 'vitest';
import { platform, PKT, NOW } from '../helpers.js';

let p, admin, fin, fin2, disp, merchant, sup;
beforeAll(async () => {
  p = await platform();
  admin = await p.as('admin');
  fin = await p.as('finance');
  fin2 = await p.as('finance2');
  disp = await p.as('dispatch');
  sup = await p.as('support');
  merchant = await p.as('khaadi01@merchant.pk');
});

const courierFor = (zone, weekday) =>
  p.one(
    `SELECT c.id FROM couriers c JOIN shifts s ON s.courier_id = c.id AND s.weekday = ? WHERE c.zone = ? AND c.status = 'active' LIMIT 1`,
    weekday,
    zone,
  ).id;

describe('pickups', () => {
  it('cut-offs pick the earliest day', async () => {
    p.setNow(PKT('2026-12-09', '10:59'));
    const slots = (await merchant.get('/api/pickups/slots')).body;
    expect(slots.find((s) => s.slot === 'morning').earliest_date).toBe('2026-12-09');
    p.setNow(PKT('2026-12-09', '11:00'));
    const s2 = (await merchant.get('/api/pickups/slots')).body;
    expect(s2.find((s) => s.slot === 'morning').earliest_date).toBe('2026-12-10');
    expect(s2.find((s) => s.slot === 'afternoon').earliest_date).toBe('2026-12-09');
    p.setNow(PKT('2026-12-12', '16:00'));
    const s3 = (await merchant.get('/api/pickups/slots')).body;
    expect(s3.every((s) => s.earliest_date === '2026-12-14')).toBe(true);
    p.setNow(NOW);
  });

  it('a second request for the same slot updates the first', async () => {
    const a = await merchant
      .post('/api/pickups')
      .send({ slot: 'afternoon', date: '2026-12-10', expected_parcels: 5 });
    expect(a.status).toBe(201);
    const b = await merchant
      .post('/api/pickups')
      .send({ slot: 'afternoon', date: '2026-12-10', expected_parcels: 9 });
    expect(b.status).toBe(200);
    expect(b.body.id).toBe(a.body.id);
    expect(b.body.expected_parcels).toBe(9);
  });

  it('refuses Sundays, holidays and past cut-off days', async () => {
    expect(
      (
        await merchant
          .post('/api/pickups')
          .send({ slot: 'morning', date: '2026-12-13', expected_parcels: 3 })
      ).status,
    ).toBe(422);
    expect(
      (
        await merchant
          .post('/api/pickups')
          .send({ slot: 'morning', date: '2026-12-25', expected_parcels: 3 })
      ).status,
    ).toBe(422);
    p.setNow(PKT('2026-12-09', '15:30'));
    expect(
      (
        await merchant
          .post('/api/pickups')
          .send({ slot: 'afternoon', date: '2026-12-09', expected_parcels: 3 })
      ).status,
    ).toBe(422);
    p.setNow(NOW);
  });

  it("assign needs a courier in the merchant's zone who works that day", async () => {
    const pu = (
      await merchant
        .post('/api/pickups')
        .send({ slot: 'morning', date: '2026-12-11', expected_parcels: 4 })
    ).body;
    const zone = p.one('SELECT zone FROM merchants WHERE id = ?', 'MER-0001').zone;
    const other = p.one(`SELECT id FROM couriers WHERE zone != ? LIMIT 1`, zone).id;
    expect(
      (await disp.post(`/api/pickups/${pu.id}/assign`).send({ courier_id: other })).status,
    ).toBe(422);
    const c = courierFor(zone, 5);
    const r = await disp.post(`/api/pickups/${pu.id}/assign`).send({ courier_id: c });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('assigned');
  });

  it('complete links waiting shipments; missed can be rescheduled once', async () => {
    const zone = p.one('SELECT zone FROM merchants WHERE id = ?', 'MER-0001').zone;
    const pu = (
      await merchant.post('/api/pickups').send({ slot: 'afternoon', expected_parcels: 2 })
    ).body;
    await disp.post(`/api/pickups/${pu.id}/assign`).send({ courier_id: courierFor(zone, 3) });
    const done = await disp.post(`/api/pickups/${pu.id}/complete`).send({ collected_parcels: 2 });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('picked_up');
    expect(done.body.linked_shipments).toBeLessThanOrEqual(2);
    expect(
      (await disp.post(`/api/pickups/${pu.id}/complete`).send({ collected_parcels: 2 })).status,
    ).toBe(409);

    const pu2 = (
      await merchant
        .post('/api/pickups')
        .send({ slot: 'morning', date: '2026-12-14', expected_parcels: 2 })
    ).body;
    await disp.post(`/api/pickups/${pu2.id}/assign`).send({ courier_id: courierFor(zone, 1) });
    expect(
      (await disp.post(`/api/pickups/${pu2.id}/missed`).send({ reason: 'Shop closed' })).body
        .status,
    ).toBe('missed');
    expect(
      (await merchant.post(`/api/pickups/${pu2.id}/reschedule`).send({ date: '2026-12-13' }))
        .status,
    ).toBe(400);
    const re = await merchant
      .post(`/api/pickups/${pu2.id}/reschedule`)
      .send({ date: '2026-12-15' });
    expect(re.status).toBe(201);
    expect(re.body.rescheduled_from).toBe(pu2.id);
    expect(
      (await merchant.post(`/api/pickups/${pu2.id}/reschedule`).send({ date: '2026-12-16' }))
        .status,
    ).toBe(409);
  });

  it('merchants see only their pickups', async () => {
    const r = await merchant.get('/api/pickups?per_page=100');
    expect(r.body.items.every((x) => x.merchant_id === 'MER-0001')).toBe(true);
    const other = p.one(`SELECT id FROM pickups WHERE merchant_id != 'MER-0001' LIMIT 1`);
    expect((await merchant.get(`/api/pickups/${other.id}`)).status).toBe(403);
  });

  it('day board groups by zone', async () => {
    const r = await disp.get('/api/pickups/board/2026-12-09');
    expect(r.status).toBe(200);
    expect(
      Object.keys(r.body.zones).every((z) =>
        ['north', 'south', 'east', 'west', 'central'].includes(z),
      ),
    ).toBe(true);
  });
});

describe('claims', () => {
  const deliveredRecently = () =>
    p.one(`SELECT s.id FROM shipments s LEFT JOIN claims c ON c.shipment_id = s.id WHERE s.merchant_id = 'MER-0001' AND s.status = 'delivered'
      AND s.delivered_at >= '2026-12-04' AND c.id IS NULL AND (SELECT SUM(qty * unit_value_paisa) FROM shipment_items WHERE shipment_id = s.id) > 100000 LIMIT 1`)
      .id;

  it('checks eligibility and limits', async () => {
    const id = deliveredRecently();
    const chk = await merchant.get(`/api/claims/check/${id}`);
    expect(chk.body.damage).toBeNull();
    expect(chk.body.loss).toMatch(/never arrived/);
    expect(chk.body.max_claim_paisa).toBeLessThanOrEqual(2500000);
    const over = await merchant.post('/api/claims').send({
      shipment_id: id,
      kind: 'damage',
      description: 'Broken screen on arrival',
      amount_claimed_paisa: chk.body.max_claim_paisa + 1,
    });
    expect(over.status).toBe(422);
    const ok = await merchant.post('/api/claims').send({
      shipment_id: id,
      kind: 'damage',
      description: 'Broken screen on arrival',
      amount_claimed_paisa: 50000,
    });
    expect(ok.status).toBe(201);
    expect(
      (
        await merchant.post('/api/claims').send({
          shipment_id: id,
          kind: 'damage',
          description: 'Second claim same parcel',
          amount_claimed_paisa: 100,
        })
      ).status,
    ).toBe(409);
  });

  it('damage claims close 7 days after delivery', async () => {
    const old = p.one(
      `SELECT s.id FROM shipments s LEFT JOIN claims c ON c.shipment_id = s.id WHERE s.merchant_id = 'MER-0001' AND s.status = 'delivered' AND s.delivered_at < '2026-11-30' AND c.id IS NULL LIMIT 1`,
    ).id;
    const r = await merchant.post('/api/claims').send({
      shipment_id: old,
      kind: 'damage',
      description: 'Damaged parcel found late',
      amount_claimed_paisa: 100,
    });
    expect(r.status).toBe(422);
  });

  it('loss needs 14 days past the promised day', async () => {
    const s = p.one(
      `SELECT id FROM shipments WHERE merchant_id = 'MER-0001' AND status IN ('booked','assigned','out_for_delivery') LIMIT 1`,
    );
    const r = await merchant.post('/api/claims').send({
      shipment_id: s.id,
      kind: 'loss',
      description: 'Parcel never arrived',
      amount_claimed_paisa: 100,
    });
    expect(r.status).toBe(422);
  });

  it("merchant cannot claim for another merchant's shipment", async () => {
    const s = p.one(
      `SELECT id FROM shipments WHERE merchant_id != 'MER-0001' AND status = 'delivered' LIMIT 1`,
    );
    expect(
      (
        await merchant.post('/api/claims').send({
          shipment_id: s.id,
          kind: 'damage',
          description: 'Not mine at all',
          amount_claimed_paisa: 100,
        })
      ).status,
    ).toBe(403);
  });

  it('review and decision flow', async () => {
    const c = p.one(
      `SELECT id, amount_claimed_paisa FROM claims WHERE status = 'submitted' AND merchant_id = 'MER-0001' ORDER BY created_at DESC LIMIT 1`,
    );
    expect((await sup.post(`/api/claims/${c.id}/review`)).body.status).toBe('under_review');
    expect((await sup.post(`/api/claims/${c.id}/decide`).send({ approve: true })).status).toBe(403);
    expect(
      (
        await fin
          .post(`/api/claims/${c.id}/decide`)
          .send({ approve: true, amount_approved_paisa: c.amount_claimed_paisa + 1 })
      ).status,
    ).toBe(400);
    expect((await fin.post(`/api/claims/${c.id}/decide`).send({ approve: false })).status).toBe(
      400,
    );
    const ok = await fin
      .post(`/api/claims/${c.id}/decide`)
      .send({ approve: true, amount_approved_paisa: 30000, note: 'Partial: packaging' });
    expect(ok.body.status).toBe('approved');
    expect(ok.body.amount_approved_paisa).toBe(30000);
    expect(
      (await fin.post(`/api/claims/${c.id}/decide`).send({ approve: false, note: 'x' })).status,
    ).toBe(409);
  });
});

describe('settlements', () => {
  it('pays COD plus claims, nets invoices only for net-settlement merchants, never negative', async () => {
    p.setNow(PKT('2026-12-15', '09:30'));
    const prev = await fin.get(
      '/api/settlements/preview?merchant_id=MER-0001&week_start=2026-12-07',
    );
    expect(prev.status).toBe(200);
    const r = await fin.post('/api/settlements/run').send({ week_start: '2026-12-07' });
    expect(r.status).toBe(201);
    for (const c of r.body.created) {
      const st = (await fin.get(`/api/settlements/${c.id}`)).body;
      expect(st.total_paisa).toBe(st.lines.reduce((t, l) => t + l.amount_paisa, 0));
      expect(st.total_paisa).toBeGreaterThanOrEqual(0);
      expect(st.total_paisa).toBe(st.cod_paisa + st.claims_paisa - st.netted_paisa);
      const net = p.one(
        `SELECT net_settlement FROM contracts WHERE merchant_id = ? AND status = 'active' ORDER BY starts_on DESC LIMIT 1`,
        st.merchant_id,
      ).net_settlement;
      if (!net) expect(st.netted_paisa).toBe(0);
    }
    const settledClaim = p.one(`SELECT * FROM claims WHERE amount_approved_paisa = 30000`);
    expect(settledClaim.status).toBe('settled');
    expect(
      (await fin.post('/api/settlements/run').send({ week_start: '2026-12-07' })).body.created,
    ).toHaveLength(0);
    p.setNow(NOW);
  });

  it('netted invoices get cod_netting payments', () => {
    const rows = p.all(`SELECT * FROM payments WHERE method = 'cod_netting'`);
    for (const pay of rows) {
      const inv = p.one('SELECT * FROM invoices WHERE id = ?', pay.invoice_id);
      expect(inv.paid_paisa + inv.credited_paisa).toBeLessThanOrEqual(inv.total_paisa);
    }
  });

  it('merchants read only their statements; finance marks paid once', async () => {
    const own = await merchant.get('/api/settlements');
    expect(own.body.items.every((s) => s.merchant_id === 'MER-0001')).toBe(true);
    const other = p.one(`SELECT id FROM settlements WHERE merchant_id != 'MER-0001' LIMIT 1`);
    expect((await merchant.get(`/api/settlements/${other.id}`)).status).toBe(403);
    const draft = p.one(`SELECT id FROM settlements WHERE status = 'draft' LIMIT 1`);
    expect(
      (await fin.post(`/api/settlements/${draft.id}/paid`).send({ bank_reference: 'IBFT-778899' }))
        .body.status,
    ).toBe('paid');
    expect(
      (await fin2.post(`/api/settlements/${draft.id}/paid`).send({ bank_reference: 'IBFT-778899' }))
        .status,
    ).toBe(409);
  });
});

describe('jobs', () => {
  it('lists jobs and runs one by hand, logging the run', async () => {
    const list = await admin.get('/api/admin/jobs');
    expect(list.body.map((j) => j.name)).toEqual(
      expect.arrayContaining([
        'outbox',
        'webhooks',
        'reattempts',
        'invoices',
        'settlements',
        'locks',
      ]),
    );
    const r = await admin.post('/api/admin/jobs/locks/run');
    expect(r.body.status).toBe('ok');
    const runs = await admin.get('/api/admin/jobs/runs?job=locks');
    expect(runs.body.items[0].trigger).toBe('manual');
    expect((await disp.get('/api/admin/jobs')).status).toBe(403);
  });

  it('daily jobs are due once per day after their time', async () => {
    const { isDue, tick } = await import('../../server/modules/jobs/service.js');
    p.setNow(PKT('2026-12-10', '06:59'));
    expect(isDue(p.ctx, 'reattempts')).toBe(false);
    p.setNow(PKT('2026-12-10', '07:01'));
    expect(isDue(p.ctx, 'reattempts')).toBe(true);
    await tick(p.ctx);
    expect(isDue(p.ctx, 'reattempts')).toBe(false);
    p.setNow(PKT('2026-12-13', '08:00'));
    expect(isDue(p.ctx, 'reattempts')).toBe(false);
    p.setNow(NOW);
  });
});
