import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, PKT, NOW } from '../helpers.js';

let p, disp, sup, merchant, admin;
beforeAll(async () => {
  p = await platform();
  disp = await p.as('dispatch');
  sup = await p.as('support');
  admin = await p.as('admin');
  merchant = await p.as('khaadi01@merchant.pk');
});

const northCourier = () =>
  p.one(
    `SELECT c.id FROM couriers c JOIN shifts s ON s.courier_id = c.id AND s.weekday = 3 WHERE c.zone = 'north' AND c.status = 'active' ORDER BY c.rating DESC, c.id LIMIT 1`,
  ).id;

async function routed() {
  const s = (await merchant.post('/api/shipments').send(newShipment())).body;
  const c = northCourier();
  await disp.post('/api/dispatch/assign').send({ shipment_id: s.id, courier_id: c });
  const route = (await disp.post('/api/routes/build').send({ courier_id: c, date: '2026-12-09' }))
    .body;
  return { s, route };
}

describe('depot scanning', () => {
  it('scans run inbound, sorted, outbound; repeats are ignored', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    expect(
      (
        await disp
          .post('/api/depot/scans')
          .send({ shipment_id: s.id, kind: 'sorted', depot: 'north' })
      ).status,
    ).toBe(409);
    expect(
      (
        await disp
          .post('/api/depot/scans')
          .send({ shipment_id: s.id, kind: 'inbound', depot: 'north' })
      ).status,
    ).toBe(201);
    const dup = await disp
      .post('/api/depot/scans')
      .send({ shipment_id: s.id, kind: 'inbound', depot: 'north' });
    expect(dup.status).toBe(200);
    expect(dup.body.duplicate).toBe(true);
    expect(
      (
        await disp
          .post('/api/depot/scans')
          .send({ shipment_id: s.id, kind: 'sorted', depot: 'north' })
      ).status,
    ).toBe(409);
  });
  it('wrong depot is a misroute: refused and an exception opens', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    const r = await disp
      .post('/api/depot/scans')
      .send({ shipment_id: s.id, kind: 'inbound', depot: 'south' });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('misroute');
    const ex = p.one(`SELECT * FROM exceptions WHERE shipment_id = ? AND kind = 'misroute'`, s.id);
    expect(ex.priority).toBe('high');
    expect(ex.status).toBe('open');
  });
  it('sorting checks the bag; a full bag leaves and the route starts', async () => {
    const { s, route } = await routed();
    await disp
      .post('/api/depot/scans')
      .send({ shipment_id: s.id, kind: 'inbound', depot: 'north' });
    expect(
      (
        await disp
          .post('/api/depot/scans')
          .send({ shipment_id: s.id, kind: 'sorted', depot: 'north', route_id: 'RT-99999' })
      ).status,
    ).toBe(422);
    expect((await disp.post(`/api/depot/routes/${route.id}/outbound`)).status).toBe(422);
    for (const stop of route.stops) {
      await disp
        .post('/api/depot/scans')
        .send({ shipment_id: stop.shipment_id, kind: 'inbound', depot: 'north' });
      await disp.post('/api/depot/scans').send({
        shipment_id: stop.shipment_id,
        kind: 'sorted',
        depot: 'north',
        route_id: route.id,
      });
    }
    const out = await disp.post(`/api/depot/routes/${route.id}/outbound`);
    expect(out.status).toBe(200);
    expect(out.body.status).toBe('started');
    expect(p.one('SELECT status FROM shipments WHERE id = ?', s.id).status).toBe(
      'out_for_delivery',
    );
    expect((await disp.post(`/api/depot/routes/${route.id}/outbound`)).status).toBe(409);
  });
  it('board counts scans for the day', async () => {
    const r = await disp.get('/api/depot/board?depot=north&date=2026-12-09');
    expect(r.status).toBe(200);
    expect(r.body.inbound).toBeGreaterThan(0);
    expect(r.body.bags.length).toBeGreaterThan(0);
    expect(r.body.open_misroutes).toBeGreaterThanOrEqual(0);
  });
});

describe('exceptions', () => {
  it('SLA: high 4 business hours, normal 1 business day', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    const hi = await sup.post('/api/exceptions').send({
      shipment_id: s.id,
      kind: 'address_problem',
      priority: 'high',
      description: 'No such house number',
    });
    expect(hi.body.due_at).toBe(PKT('2026-12-09', '14:30'));
    const s2 = (await merchant.post('/api/shipments').send(newShipment())).body;
    const no = await sup
      .post('/api/exceptions')
      .send({ shipment_id: s2.id, kind: 'damaged_in_depot', description: 'Box wet after rain' });
    expect(no.body.due_at).toBe(PKT('2026-12-10', '10:30'));
  });
  it('an open exception blocks dispatch until resolved', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    const e = (
      await sup
        .post('/api/exceptions')
        .send({ shipment_id: s.id, kind: 'address_problem', description: 'Street missing' })
    ).body;
    expect(
      (
        await disp
          .post('/api/dispatch/assign')
          .send({ shipment_id: s.id, courier_id: northCourier() })
      ).status,
    ).toBe(422);
    const auto = await disp.post('/api/dispatch/auto').send({ zone: 'north', date: '2026-12-09' });
    expect(auto.body.assigned.find((x) => x.id === s.id)).toBeUndefined();
    expect(
      (await sup.post(`/api/exceptions/${e.id}/resolve`).send({ resolution: 'ok' })).status,
    ).toBe(400);
    expect(
      (
        await sup
          .post(`/api/exceptions/${e.id}/resolve`)
          .send({ resolution: 'Called recipient, corrected street' })
      ).body.status,
    ).toBe('resolved');
    expect(
      (
        await disp
          .post('/api/dispatch/assign')
          .send({ shipment_id: s.id, courier_id: northCourier() })
      ).status,
    ).toBe(200);
  });
  it('the same open exception is not opened twice', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    const a = await sup
      .post('/api/exceptions')
      .send({ shipment_id: s.id, kind: 'other', description: 'First report' });
    const b = await sup
      .post('/api/exceptions')
      .send({ shipment_id: s.id, kind: 'other', description: 'Second report' });
    expect(b.body.id).toBe(a.body.id);
  });
  it('overdue filter and merchant visibility', async () => {
    p.setNow(PKT('2026-12-11', '12:00'));
    const r = await disp.get('/api/exceptions?overdue=true&per_page=100');
    expect(r.body.items.length).toBeGreaterThan(0);
    expect(r.body.items.every((x) => x.overdue)).toBe(true);
    const m = await merchant.get('/api/exceptions?per_page=100');
    expect(m.body.items.every((x) => x.merchant_id === 'MER-0001')).toBe(true);
    p.setNow(NOW);
  });
  it('a missing parcel open 2 business days can be claimed as lost at once', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    await sup
      .post('/api/exceptions')
      .send({ shipment_id: s.id, kind: 'missing', description: 'Not found in depot' });
    expect((await merchant.get(`/api/claims/check/${s.id}`)).body.loss).not.toBeNull();
    p.setNow(PKT('2026-12-11', '10:30'));
    expect((await merchant.get(`/api/claims/check/${s.id}`)).body.loss).toBeNull();
    p.setNow(NOW);
  });
});

describe('recipient choices', () => {
  it('move the day once within 5 working days; assigned parcels go back to dispatch', async () => {
    const { s } = await routed();
    const opt = await p.anon().get(`/api/track/${s.tracking_token}/options`);
    expect(opt.body.reschedule_dates).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-14',
      '2026-12-15',
    ]);
    expect(
      (
        await p
          .anon()
          .post(`/api/track/${s.tracking_token}/reschedule`)
          .send({ date: '2026-12-13' })
      ).status,
    ).toBe(422);
    const r = await p
      .anon()
      .post(`/api/track/${s.tracking_token}/reschedule`)
      .send({ date: '2026-12-11' });
    expect(r.status).toBe(200);
    const after = p.one('SELECT * FROM shipments WHERE id = ?', s.id);
    expect(after.status).toBe('booked');
    expect(after.courier_id).toBeNull();
    expect(after.next_attempt_date).toBe('2026-12-11');
    expect(
      (
        await p
          .anon()
          .post(`/api/track/${s.tracking_token}/reschedule`)
          .send({ date: '2026-12-12' })
      ).status,
    ).toBe(409);
    expect((await p.anon().get(`/api/track/${s.tracking_token}`)).body.promised_date).toBe(
      '2026-12-11',
    );
  });
  it('instructions until out for delivery', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    expect(
      (
        await p
          .anon()
          .post(`/api/track/${s.tracking_token}/instructions`)
          .send({ text: 'Leave with the guard' })
      ).status,
    ).toBe(200);
    expect(
      p.one('SELECT delivery_instructions FROM shipments WHERE id = ?', s.id).delivery_instructions,
    ).toBe('Leave with the guard');
    expect(
      (
        await p
          .anon()
          .post(`/api/track/${s.tracking_token}/instructions`)
          .send({ text: 'x'.repeat(201) })
      ).status,
    ).toBe(400);
  });
});

describe('feedback and ratings', () => {
  it('rate once within 7 days of delivery', async () => {
    const s = p.one(
      `SELECT * FROM shipments WHERE status = 'delivered' AND delivered_at >= '2026-12-07' AND id NOT IN (SELECT shipment_id FROM feedback) LIMIT 1`,
    );
    expect(
      (await p.anon().post(`/api/track/${s.tracking_token}/feedback`).send({ stars: 6 })).status,
    ).toBe(422);
    expect(
      (
        await p
          .anon()
          .post(`/api/track/${s.tracking_token}/feedback`)
          .send({ stars: 5, comment: 'Very polite' })
      ).status,
    ).toBe(201);
    expect(
      (await p.anon().post(`/api/track/${s.tracking_token}/feedback`).send({ stars: 1 })).status,
    ).toBe(409);
    const old = p.one(
      `SELECT * FROM shipments WHERE status = 'delivered' AND delivered_at < '2026-11-25' AND id NOT IN (SELECT shipment_id FROM feedback) LIMIT 1`,
    );
    expect(
      (await p.anon().post(`/api/track/${old.tracking_token}/feedback`).send({ stars: 4 })).status,
    ).toBe(409);
  });
  it('rating is the average of the last 100 once there are 10', async () => {
    const { refreshRating } = await import('../../server/modules/feedback/service.js');
    const c = p.one(
      `SELECT id, base_rating FROM couriers WHERE id NOT IN (SELECT courier_id FROM feedback WHERE courier_id IS NOT NULL) LIMIT 1`,
    );
    const ships = p.all(
      `SELECT id FROM shipments WHERE id NOT IN (SELECT shipment_id FROM feedback) LIMIT 12`,
    );
    for (let i = 0; i < 9; i++)
      p.db
        .prepare('INSERT INTO feedback (shipment_id, courier_id, stars, at) VALUES (?, ?, 1, ?)')
        .run(ships[i].id, c.id, NOW);
    expect(refreshRating(p.ctx, c.id)).toBe(c.base_rating);
    p.db
      .prepare('INSERT INTO feedback (shipment_id, courier_id, stars, at) VALUES (?, ?, 5, ?)')
      .run(ships[9].id, c.id, NOW);
    expect(refreshRating(p.ctx, c.id)).toBe(1.4);
  });
  it('scorecards per courier', async () => {
    const r = await admin.get('/api/quality/scorecards?week_start=2026-11-30&zone=north');
    expect(r.status).toBe(200);
    expect(r.body.couriers.every((c) => c.zone === 'north')).toBe(true);
    expect(r.body.couriers.some((c) => c.deliveries > 0)).toBe(true);
    expect((await merchant.get('/api/quality/scorecards')).status).toBe(403);
  });
});
