import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, NOW } from '../helpers.js';
import { improveOrder, travelTotal } from '../../server/modules/routes/service.js';

let p, disp, sup, merchant, courier;
beforeAll(async () => {
  p = await platform();
  disp = await p.as('dispatch');
  sup = await p.as('support');
  merchant = await p.as('khaadi01@merchant.pk');
  courier = await p.as('courier.north@lastmile.pk');
});

describe('route improvement', () => {
  const zone = { depot_lat: 31.58, depot_lng: 74.33, avg_speed_kmh: 18 };
  const pt = (id, lat, lng, o = {}) => ({ id, lat, lng, ...o });
  it('never makes a route longer and keeps the same stops', () => {
    const stops = [
      pt(1, 31.6, 74.36),
      pt(2, 31.56, 74.3),
      pt(3, 31.61, 74.37),
      pt(4, 31.55, 74.29),
      pt(5, 31.62, 74.38),
    ];
    const out = improveOrder(zone, stops);
    expect(out.map((s) => s.id).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(travelTotal(zone, out)).toBeLessThanOrEqual(travelTotal(zone, stops));
  });
  it('priority first; windowed stops in window order at the end', () => {
    const stops = [
      pt(1, 31.6, 74.36, { window_start: '15:00' }),
      pt(2, 31.56, 74.3),
      pt(3, 31.61, 74.37, { priority: 1 }),
      pt(4, 31.55, 74.29, { window_start: '11:00' }),
    ];
    const out = improveOrder(zone, stops).map((s) => s.id);
    expect(out[0]).toBe(3);
    expect(out.slice(-2)).toEqual([4, 1]);
  });
  it('API improves a planned route only', async () => {
    const c = p.one(
      `SELECT c.id FROM couriers c JOIN shifts s ON s.courier_id = c.id AND s.weekday = 3 WHERE c.zone = 'north' AND c.status = 'active' ORDER BY c.rating DESC LIMIT 1`,
    ).id;
    for (const pc of ['54010', '54190', '54050', '54150']) {
      const s = (await merchant.post('/api/shipments').send(newShipment({ postcode: pc }))).body;
      await disp.post('/api/dispatch/assign').send({ shipment_id: s.id, courier_id: c });
    }
    const route = (await disp.post('/api/routes/build').send({ courier_id: c, date: '2026-12-09' }))
      .body;
    const r = await disp.post(`/api/routes/${route.id}/improve`);
    expect(r.status).toBe(200);
    expect(r.body.travel_after_min).toBeLessThanOrEqual(r.body.travel_before_min);
    expect(r.body.stops).toHaveLength(route.stops.length);
    await disp.post(`/api/routes/${route.id}/start`);
    expect((await disp.post(`/api/routes/${route.id}/improve`)).status).toBe(409);
  });
});

describe('shipment comments', () => {
  it('staff only; author edits within 15 minutes', async () => {
    const s = p.one(`SELECT id FROM shipments ORDER BY id LIMIT 1`).id;
    const c = await sup
      .post(`/api/shipments/${s}/comments`)
      .send({ body: 'Customer called twice' });
    expect(c.status).toBe(201);
    expect((await merchant.get(`/api/shipments/${s}/comments`)).status).toBe(403);
    expect(
      (await disp.patch(`/api/shipments/${s}/comments/${c.body.id}`).send({ body: 'x' })).status,
    ).toBe(400);
    expect(
      (
        await sup
          .patch(`/api/shipments/${s}/comments/${c.body.id}`)
          .send({ body: 'Customer called three times' })
      ).body.edited_at,
    ).toBeTruthy();
    p.clock.advance(16 * 60000);
    expect(
      (await sup.patch(`/api/shipments/${s}/comments/${c.body.id}`).send({ body: 'late edit' }))
        .status,
    ).toBe(400);
    p.setNow(NOW);
    expect((await disp.get(`/api/shipments/${s}/comments`)).body).toHaveLength(1);
  });
});

describe('courier self-service', () => {
  it('own pay this week', async () => {
    const r = await courier.get('/api/my-pay');
    expect(r.body.week_start).toBe('2026-12-07');
    expect(r.body.total_paisa).toBe(
      r.body.stop_pay_paisa + r.body.bonus_paisa - r.body.penalty_paisa,
    );
    expect((await disp.get('/api/my-pay')).status).toBe(403);
  });
});
