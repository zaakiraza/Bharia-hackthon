import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment } from '../helpers.js';

let p, disp, fin, merchant, other, courier;
beforeAll(async () => {
  p = await platform();
  disp = await p.as('dispatch');
  fin = await p.as('finance');
  merchant = await p.as('khaadi01@merchant.pk');
  other = await p.as(
    p.one(`SELECT email FROM users WHERE role = 'merchant' AND merchant_id != 'MER-0001' LIMIT 1`)
      .email,
  );
  courier = await p.as('courier.north@lastmile.pk');
});

const northCourier = () =>
  p.one(
    `SELECT c.id FROM couriers c JOIN shifts s ON s.courier_id = c.id AND s.weekday = 3 WHERE c.zone = 'north' AND c.status = 'active' ORDER BY c.rating DESC, c.id LIMIT 1`,
  ).id;

describe('bulk actions', () => {
  it('cancels each shipment on its own and reports failures', async () => {
    const a = (await merchant.post('/api/shipments').send(newShipment())).body;
    const b = (await merchant.post('/api/shipments').send(newShipment())).body;
    const theirs = p.one(
      `SELECT id FROM shipments WHERE merchant_id != 'MER-0001' AND status = 'booked' LIMIT 1`,
    );
    const r = await merchant
      .post('/api/bulk/cancel')
      .send({ ids: [a.id, b.id, theirs.id, 'SHP-999999'] });
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(2);
    expect(r.body.failed).toBe(2);
    expect(p.one('SELECT status FROM shipments WHERE id = ?', theirs.id).status).toBe('booked');
  });
  it('assigns many, skipping the ones that cannot go', async () => {
    const ok = (await merchant.post('/api/shipments').send(newShipment())).body;
    const held = (await merchant.post('/api/shipments').send(newShipment({ cod_paisa: 6000000 })))
      .body;
    const r = await disp
      .post('/api/bulk/assign')
      .send({ ids: [ok.id, held.id], courier_id: northCourier() });
    expect(r.body.results.find((x) => x.id === ok.id).status).toBe('assigned');
    expect(r.body.results.find((x) => x.id === held.id).ok).toBe(false);
    const u = await disp.post('/api/bulk/unassign').send({ ids: [ok.id] });
    expect(u.body.ok).toBe(1);
  });
  it('labels on one page; merchants cannot print others', async () => {
    const a = (await merchant.post('/api/shipments').send(newShipment())).body;
    const r = await merchant.post('/api/bulk/labels').send({ ids: [a.id] });
    expect(r.text).toContain(a.id);
    const theirs = p.one(`SELECT id FROM shipments WHERE merchant_id != 'MER-0001' LIMIT 1`);
    expect((await merchant.post('/api/bulk/labels').send({ ids: [theirs.id] })).status).toBe(403);
  });
  it('limits the batch size and roles', async () => {
    expect((await disp.post('/api/bulk/cancel').send({ ids: [] })).status).toBe(422);
    expect(
      (
        await disp
          .post('/api/bulk/cancel')
          .send({ ids: Array.from({ length: 201 }, (_, i) => `SHP-${i}`) })
      ).status,
    ).toBe(422);
    expect(
      (await merchant.post('/api/bulk/assign').send({ ids: ['SHP-000001'], courier_id: 'CR-0001' }))
        .status,
    ).toBe(403);
  });
});

describe('analytics', () => {
  it('merchant analytics adds up and is scoped to the merchant', async () => {
    const r = await merchant.get(
      '/api/analytics/merchant?from=2026-11-20&to=2026-12-08&merchant_id=MER-0002',
    );
    expect(r.body.merchant_id).toBe('MER-0001');
    expect(r.body.days).toHaveLength(19);
    expect(r.body.days.reduce((t, d) => t + d.shipments, 0)).toBe(r.body.totals.shipments);
    expect(r.body.zones.reduce((t, z) => t + z.shipments, 0)).toBe(r.body.totals.shipments);
    expect((await fin.get('/api/analytics/merchant')).status).toBe(400);
    expect((await other.get('/api/analytics/merchant')).body.merchant_id).not.toBe('MER-0001');
  });
  it('failure reasons and courier performance', async () => {
    const f = await disp.get('/api/analytics/failure-reasons?from=2026-11-18&to=2026-12-09');
    const total = p.one(
      `SELECT COUNT(*) n FROM delivery_attempts WHERE at >= '2026-11-17T19:00:00.000Z' AND at < '2026-12-09T19:00:00.000Z'`,
    ).n;
    expect(f.body.reasons.reduce((t, r) => t + r.attempts, 0)).toBe(total);
    const c = await disp.get(
      '/api/analytics/courier-performance?from=2026-11-18&to=2026-12-09&zone=north',
    );
    expect(c.body.couriers.every((x) => x.zone === 'north')).toBe(true);
    const csv = await disp.get('/api/analytics/courier-performance?format=csv');
    expect(csv.headers['content-type']).toMatch(/csv/);
    expect((await merchant.get('/api/analytics/failure-reasons')).status).toBe(403);
  });
  it('pickup report per zone', async () => {
    const r = await disp.get('/api/analytics/pickups?from=2026-11-18&to=2026-12-09');
    for (const z of r.body.zones)
      expect(z.done + z.missed + z.cancelled).toBeLessThanOrEqual(z.pickups);
  });
  it('manifest lists stops in order; couriers see only theirs', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment({ cod_paisa: 250000 }))).body;
    const c = northCourier();
    await disp.post('/api/dispatch/assign').send({ shipment_id: s.id, courier_id: c });
    const route = (await disp.post('/api/routes/build').send({ courier_id: c, date: '2026-12-09' }))
      .body;
    const m = await disp.get(`/api/analytics/manifest/${route.id}`);
    expect(m.body.stops.map((x) => x.seq)).toEqual(route.stops.map((x) => x.seq));
    expect(m.body.cod_total_paisa).toBe(m.body.stops.reduce((t, x) => t + x.cod_paisa, 0));
    const html = await disp.get(`/api/analytics/manifest/${route.id}?format=html`);
    expect(html.text).toContain(s.id);
    const me = p.one(
      `SELECT courier_id FROM users WHERE email = 'courier.north@lastmile.pk'`,
    ).courier_id;
    if (me !== c)
      expect((await courier.get(`/api/analytics/manifest/${route.id}`)).status).toBe(403);
  });
  it('handover sheet matches collections', async () => {
    const day = p.one(
      `SELECT date FROM cod_collections WHERE date < '2026-12-09' ORDER BY date DESC LIMIT 1`,
    ).date;
    const r = await fin.get(`/api/analytics/handover-sheet?depot=north&date=${day}`);
    for (const row of r.body.rows) {
      const col = p.one(
        'SELECT COALESCE(SUM(amount_paisa), 0) v FROM cod_collections WHERE courier_id = ? AND date = ?',
        row.courier_id,
        day,
      ).v;
      expect(row.collected_paisa).toBe(col);
    }
  });
});
