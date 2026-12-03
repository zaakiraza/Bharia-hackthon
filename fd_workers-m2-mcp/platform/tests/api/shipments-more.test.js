import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, PKT, NOW } from '../helpers.js';

let p, admin, disp, disp2, merchant, sup, courier;
beforeAll(async () => {
  p = await platform();
  admin = await p.as('admin');
  disp = await p.as('dispatch');
  disp2 = await p.as('dispatch2');
  sup = await p.as('support');
  merchant = await p.as('khaadi01@merchant.pk');
  courier = await p.as('courier.north@lastmile.pk');
});

const northCourier = () =>
  p.one(
    `SELECT c.id FROM couriers c JOIN shifts s ON s.courier_id = c.id AND s.weekday = 3 WHERE c.zone = 'north' AND c.status = 'active' ORDER BY c.rating DESC, c.id LIMIT 1`,
  ).id;

describe('validation', () => {
  it('reports every bad field', async () => {
    const r = await merchant
      .post('/api/shipments')
      .send({ recipient_phone: '12345', postcode: 'abc', weight_g: -1, length_cm: 1.5 });
    expect(r.status).toBe(422);
    expect(Object.keys(r.body.error.details)).toEqual(
      expect.arrayContaining([
        'recipient_name',
        'recipient_phone',
        'line1',
        'postcode',
        'weight_g',
        'length_cm',
        'width_cm',
        'height_cm',
      ]),
    );
  });
  it('time windows need both ends in order', async () => {
    expect(
      (await merchant.post('/api/shipments').send(newShipment({ window_start: '14:00' }))).status,
    ).toBe(422);
    expect(
      (
        await merchant
          .post('/api/shipments')
          .send(newShipment({ window_start: '14:00', window_end: '13:00' }))
      ).status,
    ).toBe(422);
    expect(
      (
        await merchant
          .post('/api/shipments')
          .send(newShipment({ window_start: '14:00', window_end: '16:00' }))
      ).status,
    ).toBe(201);
  });
  it('staff must name the merchant', async () => {
    expect((await disp.post('/api/shipments').send(newShipment())).status).toBe(400);
    expect(
      (await disp.post('/api/shipments').send(newShipment({ merchant_id: 'MER-0002' }))).body
        .merchant_id,
    ).toBe('MER-0002');
  });
  it('support and finance cannot book', async () => {
    expect(
      (await sup.post('/api/shipments').send(newShipment({ merchant_id: 'MER-0001' }))).status,
    ).toBe(403);
  });
  it('express closes at 15:00 and on Sundays', async () => {
    p.setNow(PKT('2026-12-09', '15:00'));
    expect(
      (await merchant.post('/api/shipments').send(newShipment({ service: 'express' }))).status,
    ).toBe(422);
    p.setNow(PKT('2026-12-09', '14:59'));
    const r = await merchant.post('/api/shipments').send(newShipment({ service: 'express' }));
    expect(r.body.promised_date).toBe('2026-12-09');
    expect(r.body.surcharge_paisa).toBeGreaterThan(0);
    p.setNow(PKT('2026-12-13', '10:00'));
    expect(
      (await merchant.post('/api/shipments').send(newShipment({ service: 'express' }))).status,
    ).toBe(422);
    p.setNow(NOW);
  });
  it('Sunday morning standard is promised Monday', async () => {
    p.setNow(PKT('2026-12-13', '09:00'));
    expect((await merchant.post('/api/shipments').send(newShipment())).body.promised_date).toBe(
      '2026-12-14',
    );
    p.setNow(NOW);
  });
});

describe('edit and cancel', () => {
  it('edits re-price with the booking-day rate card and keep the zone right', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    const version = p.one(
      'SELECT rate_version_id FROM shipments WHERE id = ?',
      s.id,
    ).rate_version_id;
    const r = await merchant
      .patch(`/api/shipments/${s.id}`)
      .send({ postcode: '54810', weight_g: 4000 });
    expect(r.status).toBe(200);
    expect(r.body.zone).toBe('central');
    expect(r.body.total_paisa).not.toBe(s.total_paisa);
    expect(p.one('SELECT rate_version_id FROM shipments WHERE id = ?', s.id).rate_version_id).toBe(
      version,
    );
  });
  it('raising COD over the limit puts it on hold', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    const r = await merchant.patch(`/api/shipments/${s.id}`).send({ cod_paisa: 5500000 });
    expect(r.body.on_hold).toBe(true);
  });
  it('cannot edit once assigned; cannot cancel once out for delivery', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    await disp.post('/api/dispatch/assign').send({ shipment_id: s.id, courier_id: northCourier() });
    expect((await merchant.patch(`/api/shipments/${s.id}`).send({ line2: 'x' })).status).toBe(409);
    await disp.post(`/api/shipments/${s.id}/out-for-delivery`);
    expect((await merchant.post(`/api/shipments/${s.id}/cancel`).send({})).status).toBe(409);
  });
  it('cancel clears courier and route, and emits events', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    await disp.post('/api/dispatch/assign').send({ shipment_id: s.id, courier_id: northCourier() });
    const r = await merchant
      .post(`/api/shipments/${s.id}/cancel`)
      .send({ reason: 'Customer changed mind' });
    expect(r.body.status).toBe('cancelled');
    expect(r.body.courier_id).toBeNull();
    const ev = await merchant.get(`/api/shipments/${s.id}/events`);
    expect(ev.body.map((e) => e.status)).toEqual(['booked', 'assigned', 'cancelled']);
    expect((await merchant.post(`/api/shipments/${s.id}/cancel`).send({})).status).toBe(409);
  });
  it('label is HTML with escaped fields', async () => {
    const s = (
      await merchant.post('/api/shipments').send(newShipment({ recipient_name: '<b>Bold</b>' }))
    ).body;
    const r = await merchant.get(`/api/shipments/${s.id}/label`);
    expect(r.status).toBe(200);
    expect(r.text).toContain('&lt;b&gt;Bold&lt;/b&gt;');
  });
  it('finance releases holds; dispatch then works', async () => {
    const fin = await p.as('finance');
    const s = (await merchant.post('/api/shipments').send(newShipment({ cod_paisa: 7000000 })))
      .body;
    expect((await disp.post(`/api/shipments/${s.id}/release-hold`)).status).toBe(403);
    const r = await fin.post(`/api/shipments/${s.id}/release-hold`);
    expect(r.body.on_hold).toBe(false);
    expect((await fin.post(`/api/shipments/${s.id}/release-hold`)).status).toBe(409);
    expect(
      (
        await disp
          .post('/api/dispatch/assign')
          .send({ shipment_id: s.id, courier_id: northCourier() })
      ).status,
    ).toBe(200);
  });
});

describe('list filters', () => {
  it('filters by status list, zone, cod and dates', async () => {
    const r = await admin.get(
      '/api/shipments?status=delivered,returned&zone=north&cod=true&date_from=2026-12-01&date_to=2026-12-05&per_page=100',
    );
    expect(r.status).toBe(200);
    for (const s of r.body.items) {
      expect(['delivered', 'returned']).toContain(s.status);
      expect(s.zone).toBe('north');
      expect(s.cod_paisa).toBeGreaterThan(0);
      expect(s.promised_date >= '2026-12-01' && s.promised_date <= '2026-12-05').toBe(true);
    }
  });
  it('rejects unknown sort columns and bad paging', async () => {
    expect((await admin.get('/api/shipments?sort=otp')).status).toBe(400);
    expect((await admin.get('/api/shipments?per_page=1000')).status).toBe(400);
    expect((await admin.get('/api/shipments?page=0')).status).toBe(400);
  });
  it('finds by phone in any format and by reference', async () => {
    const s = p.one(
      `SELECT recipient_phone, merchant_ref FROM shipments WHERE merchant_ref IS NOT NULL LIMIT 1`,
    );
    const ph = `${s.recipient_phone.slice(0, 4)}-${s.recipient_phone.slice(4)}`;
    expect((await admin.get(`/api/shipments?q=${ph}`)).body.total).toBeGreaterThan(0);
    expect((await admin.get(`/api/shipments?q=${s.merchant_ref}`)).body.total).toBe(1);
  });
  it('couriers see only their own shipments', async () => {
    const r = await courier.get('/api/shipments?per_page=100');
    const me = p.one(
      `SELECT courier_id FROM users WHERE email = 'courier.north@lastmile.pk'`,
    ).courier_id;
    expect(r.body.items.every((s) => s.courier_id === me)).toBe(true);
    const other = p.one('SELECT id FROM shipments WHERE courier_id != ? LIMIT 1', me);
    expect((await courier.get(`/api/shipments/${other.id}`)).status).toBe(403);
  });
});

describe('dispatch', () => {
  it('locks keep other dispatchers out until they expire', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    expect((await disp.post(`/api/dispatch/lock/${s.id}`)).status).toBe(200);
    expect((await disp2.post(`/api/dispatch/lock/${s.id}`)).status).toBe(409);
    expect(
      (
        await disp2
          .post('/api/dispatch/assign')
          .send({ shipment_id: s.id, courier_id: northCourier() })
      ).status,
    ).toBe(409);
    p.clock.advance(121000);
    expect((await disp2.post(`/api/dispatch/lock/${s.id}`)).status).toBe(200);
    p.setNow(NOW);
  });
  it('board lists waiting work and couriers with load', async () => {
    const r = await disp.get('/api/dispatch/board?zone=north&date=2026-12-09');
    expect(r.status).toBe(200);
    expect(r.body.couriers.length).toBeGreaterThan(0);
    expect(r.body.couriers[0].load).toHaveProperty('volume_cm3');
    expect((await disp.get('/api/dispatch/board?zone=mars')).status).toBe(400);
  });
  it('refuses wrong zone and couriers not working that day', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    const south = p.one(`SELECT id FROM couriers WHERE zone = 'south' LIMIT 1`).id;
    expect(
      (await disp.post('/api/dispatch/check').send({ shipment_id: s.id, courier_id: south })).body
        .reason,
    ).toMatch(/zone/);
    const off = p.one(
      `SELECT c.id FROM couriers c WHERE c.zone = 'north' AND NOT EXISTS (SELECT 1 FROM shifts s WHERE s.courier_id = c.id AND s.weekday = 3)`,
    );
    if (off)
      expect(
        (await disp.post('/api/dispatch/check').send({ shipment_id: s.id, courier_id: off.id }))
          .body.reason,
      ).toMatch(/shift/);
  });
  it('unassign puts it back to booked', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    await disp.post('/api/dispatch/assign').send({ shipment_id: s.id, courier_id: northCourier() });
    const r = await disp.post('/api/dispatch/unassign').send({ shipment_id: s.id });
    expect(r.body.status).toBe('booked');
    expect(r.body.courier_id).toBeNull();
    expect((await disp.post('/api/dispatch/unassign').send({ shipment_id: s.id })).status).toBe(
      409,
    );
  });
  it('rules can be edited', async () => {
    const rules = (await disp.get('/api/dispatch/rules')).body;
    const r = await disp.put(`/api/dispatch/rules/${rules[0].id}`).send({ max_per_courier: 35 });
    expect(r.body.max_per_courier).toBe(35);
  });
});

describe('routes', () => {
  it('ETA = start + travel + service time of earlier stops', async () => {
    const { travelMinutes } = await import('../../server/modules/geo/service.js');
    const c = northCourier();
    for (let i = 0; i < 3; i++) {
      const s = (
        await merchant
          .post('/api/shipments')
          .send(newShipment({ postcode: String(54010 + i * 30), cod_paisa: i === 1 ? 100000 : 0 }))
      ).body;
      await disp.post('/api/dispatch/assign').send({ shipment_id: s.id, courier_id: c });
    }
    const r = (await disp.post('/api/routes/build').send({ courier_id: c, date: '2026-12-09' }))
      .body;
    const zone = p.one(`SELECT * FROM zones WHERE code = 'north'`);
    const start = Date.parse(PKT('2026-12-09', r.start_time));
    let t = start;
    let prev = { lat: zone.depot_lat, lng: zone.depot_lng };
    for (const stop of r.stops) {
      t += travelMinutes(zone, prev, stop) * 60000;
      expect(stop.eta).toBe(new Date(t).toISOString());
      t += (stop.cod_paisa > 0 ? 10 : 6) * 60000;
      prev = stop;
    }
  });
  it('reorder needs every stop exactly once; started routes are fixed', async () => {
    const route = p.one(
      `SELECT id FROM routes WHERE date = '2026-12-09' AND status = 'planned' ORDER BY created_at DESC LIMIT 1`,
    );
    const stops = (await disp.get(`/api/routes/${route.id}`)).body.stops;
    expect(
      (await disp.post(`/api/routes/${route.id}/reorder`).send({ stop_ids: [stops[0].id] })).status,
    ).toBe(400);
    const rev = stops.map((x) => x.id).reverse();
    const r = await disp.post(`/api/routes/${route.id}/reorder`).send({ stop_ids: rev });
    expect(r.body.stops.map((x) => x.id)).toEqual(rev);
    await disp.post(`/api/routes/${route.id}/start`);
    expect(
      (await disp.post(`/api/routes/${route.id}/reorder`).send({ stop_ids: rev })).status,
    ).toBe(409);
    expect((await disp.post(`/api/routes/${route.id}/start`)).status).toBe(409);
  });
  it('building with nothing assigned is refused', async () => {
    const idle = p.one(
      `SELECT c.id FROM couriers c WHERE c.zone = 'east' AND NOT EXISTS (SELECT 1 FROM shipments s WHERE s.courier_id = c.id AND s.status = 'assigned') LIMIT 1`,
    );
    expect(
      (await disp.post('/api/routes/build').send({ courier_id: idle.id, date: '2026-12-30' }))
        .status,
    ).toBe(400);
  });
});

describe('returns', () => {
  it('a dispatcher can return after one failed attempt; merchant receives it', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    await disp.post('/api/dispatch/assign').send({ shipment_id: s.id, courier_id: northCourier() });
    await disp.post(`/api/shipments/${s.id}/out-for-delivery`);
    await disp.post(`/api/shipments/${s.id}/attempt`).send({ reason: 'refused' });
    expect((await disp.post(`/api/returns/${s.id}`).send({})).status).toBe(422);
    const r = await disp
      .post(`/api/returns/${s.id}`)
      .send({ reason: 'Recipient refused, merchant asked for return' });
    expect(r.body.status).toBe('return_to_origin');
    const ret = p.one('SELECT * FROM returns WHERE shipment_id = ?', s.id);
    const rec = await disp.post(`/api/returns/${ret.id}/receive`);
    expect(rec.body.status).toBe('received');
    expect(p.one('SELECT status FROM shipments WHERE id = ?', s.id).status).toBe('returned');
    expect((await disp.post(`/api/returns/${ret.id}/receive`)).status).toBe(409);
  });
  it('attempt reasons are a fixed list', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    await disp.post('/api/dispatch/assign').send({ shipment_id: s.id, courier_id: northCourier() });
    await disp.post(`/api/shipments/${s.id}/out-for-delivery`);
    expect(
      (await disp.post(`/api/shipments/${s.id}/attempt`).send({ reason: 'aliens' })).status,
    ).toBe(422);
  });
  it('merchants list their own returns', async () => {
    const r = await merchant.get('/api/returns?status=');
    expect(r.body.items.every((x) => x.merchant_id === 'MER-0001')).toBe(true);
  });
});

describe('tracking', () => {
  it('timeline collapses repeats and labels states', async () => {
    const s = p.one(
      `SELECT tracking_token FROM shipments WHERE status = 'delivered' AND attempts > 0 LIMIT 1`,
    );
    const r = await p.anon().get(`/api/track/${s.tracking_token}`);
    expect(r.body.status_label).toBe('Delivered');
    for (let i = 1; i < r.body.timeline.length; i++)
      expect(r.body.timeline[i].status).not.toBe(r.body.timeline[i - 1].status);
    expect(r.headers['cache-control']).toBe('no-store');
  });
  it('rejects malformed tokens', async () => {
    expect((await p.anon().get('/api/track/short')).status).toBe(404);
  });
});
