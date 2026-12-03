import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, PKT } from '../helpers.js';

let p, merchant, disp, admin;
beforeAll(async () => {
  p = await platform();
  merchant = await p.as('khaadi01@merchant.pk');
  disp = await p.as('dispatch');
  admin = await p.as('admin');
});

describe('booking', () => {
  it('books with price and promised day (before cut-off = same day)', async () => {
    const r = await merchant.post('/api/shipments').send(newShipment());
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('booked');
    expect(r.body.promised_date).toBe('2026-12-09');
    expect(r.body.zone).toBe('north');
    expect(r.body.otp).toBeUndefined();
    expect(r.body.total_paisa).toBe(
      r.body.base_paisa + r.body.surcharge_paisa - r.body.discount_paisa + r.body.tax_paisa,
    );
    expect(r.body.tracking_token).toMatch(/^[A-Za-z0-9]{16}$/);
  });
  it('after cut-off is next working day; Saturday afternoon is Monday', async () => {
    p.setNow(PKT('2026-12-09', '12:00'));
    expect((await merchant.post('/api/shipments').send(newShipment())).body.promised_date).toBe(
      '2026-12-10',
    );
    p.setNow(PKT('2026-12-12', '13:00'));
    expect((await merchant.post('/api/shipments').send(newShipment())).body.promised_date).toBe(
      '2026-12-14',
    );
    p.setNow(PKT('2026-12-24', '14:00'));
    expect((await merchant.post('/api/shipments').send(newShipment())).body.promised_date).toBe(
      '2026-12-26',
    );
    p.setNow(PKT('2026-12-09', '10:30'));
  });
  it('rejects out-of-area postcodes', async () => {
    const r = await merchant.post('/api/shipments').send(newShipment({ postcode: '75500' }));
    expect(r.status).toBe(422);
  });
  it('dedupes the same merchant_ref within 10 minutes', async () => {
    const a = await merchant.post('/api/shipments').send(newShipment({ merchant_ref: 'DUP-1' }));
    const b = await merchant.post('/api/shipments').send(newShipment({ merchant_ref: 'DUP-1' }));
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.id).toBe(a.body.id);
  });
  it('holds COD over 50,000', async () => {
    const r = await merchant.post('/api/shipments').send(newShipment({ cod_paisa: 5000100 }));
    expect(r.body.on_hold).toBe(true);
    const a = await disp
      .post('/api/dispatch/assign')
      .send({ shipment_id: r.body.id, courier_id: 'CR-0001' });
    expect(a.status).toBe(422);
  });
  it("merchant cannot read another merchant's shipment", async () => {
    const other = p.one(`SELECT id FROM shipments WHERE merchant_id != 'MER-0001' LIMIT 1`);
    expect((await merchant.get(`/api/shipments/${other.id}`)).status).toBe(403);
  });
  it('lists with stable paging', async () => {
    const seen = new Set();
    for (let page = 1; page <= 4; page++) {
      const r = await admin.get(`/api/shipments?sort=promised_date&per_page=50&page=${page}`);
      for (const s of r.body.items) {
        expect(seen.has(s.id)).toBe(false);
        seen.add(s.id);
      }
    }
    expect(seen.size).toBe(200);
  });
  it('searches Urdu names', async () => {
    const s = p.one(
      'SELECT recipient_name_ur FROM shipments WHERE recipient_name_ur IS NOT NULL LIMIT 1',
    );
    const r = await admin.get(
      `/api/shipments?q=${encodeURIComponent(s.recipient_name_ur.split(' ')[0])}`,
    );
    expect(r.body.total).toBeGreaterThan(0);
  });
});

describe('delivery flow', () => {
  it('assigns, routes, delivers with OTP and records COD', async () => {
    const created = await merchant.post('/api/shipments').send(newShipment({ cod_paisa: 150000 }));
    const id = created.body.id;
    const courier = p.one(
      `SELECT c.id FROM couriers c JOIN shifts s ON s.courier_id = c.id AND s.weekday = 3 WHERE c.zone = 'north' AND c.status = 'active' LIMIT 1`,
    );
    const a = await disp
      .post('/api/dispatch/assign')
      .send({ shipment_id: id, courier_id: courier.id });
    expect(a.status).toBe(200);
    const route = await disp
      .post('/api/routes/build')
      .send({ courier_id: courier.id, date: '2026-12-09' });
    expect(route.status).toBe(201);
    const stops = route.body.stops;
    for (let i = 1; i < stops.length; i++) expect(stops[i].eta > stops[i - 1].eta).toBe(true);
    expect((await disp.post(`/api/routes/${route.body.id}/start`)).status).toBe(200);
    const otp = p.one('SELECT otp FROM shipments WHERE id = ?', id).otp;
    expect((await disp.post(`/api/pod/${id}/deliver`).send({ kind: 'photo' })).status).toBe(400);
    const d = await disp.post(`/api/pod/${id}/deliver`).send({ otp });
    expect(d.status).toBe(200);
    expect(d.body.status).toBe('delivered');
    expect(
      p.one('SELECT amount_paisa FROM cod_collections WHERE shipment_id = ?', id).amount_paisa,
    ).toBe(150000);
    expect((await disp.post(`/api/returns/${id}`).send({ reason: 'x' })).status).toBe(409);
  });
  it('three failed attempts go back to the sender', async () => {
    const id = (await merchant.post('/api/shipments').send(newShipment())).body.id;
    const courier = p.one(
      `SELECT c.id FROM couriers c JOIN shifts s ON s.courier_id = c.id AND s.weekday = 3 WHERE c.zone = 'north' LIMIT 1`,
    ).id;
    const days = ['2026-12-09', '2026-12-10', '2026-12-11'];
    for (let i = 0; i < 3; i++) {
      p.setNow(PKT(days[i], '10:30'));
      if (i > 0) {
        const job = await disp.post('/api/jobs/reattempts').send({});
        expect(job.status).toBe(200);
        const st = p.one('SELECT status, courier_id FROM shipments WHERE id = ?', id);
        if (st.status === 'booked')
          await disp.post('/api/dispatch/assign').send({ shipment_id: id, courier_id: courier });
      } else {
        expect(
          (await disp.post('/api/dispatch/assign').send({ shipment_id: id, courier_id: courier }))
            .status,
        ).toBe(200);
      }
      expect((await disp.post(`/api/shipments/${id}/out-for-delivery`)).status).toBe(200);
      const r = await disp
        .post(`/api/shipments/${id}/attempt`)
        .send({ reason: 'recipient_absent' });
      expect(r.status).toBe(200);
      if (i < 2) expect(r.body.next_attempt_date).toBe(days[i + 1]);
    }
    expect(p.one('SELECT status FROM shipments WHERE id = ?', id).status).toBe('return_to_origin');
    p.setNow(PKT('2026-12-09', '10:30'));
  });
});

describe('tracking', () => {
  it('shows status but no private data', async () => {
    const s = p.one(`SELECT tracking_token FROM shipments WHERE cod_paisa > 0 LIMIT 1`);
    const r = await p.anon().get(`/api/track/${s.tracking_token}`);
    expect(r.status).toBe(200);
    const text = JSON.stringify(r.body);
    expect(text).not.toMatch(/03\d{9}/);
    expect(r.body.cod_paisa).toBeUndefined();
    expect((await p.anon().get('/api/track/U0hQLTAwMDAwMQ')).status).toBe(404);
  });
});
