import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, PKT, NOW } from '../helpers.js';

let p, admin, merchant, other, sup, disp, courier;
beforeAll(async () => {
  p = await platform();
  admin = await p.as('admin');
  merchant = await p.as('khaadi01@merchant.pk');
  other = await p.as(
    p.one(`SELECT email FROM users WHERE role = 'merchant' AND merchant_id != 'MER-0001' LIMIT 1`)
      .email,
  );
  sup = await p.as('support');
  disp = await p.as('dispatch');
  courier = await p.as('courier.north@lastmile.pk');
});

describe('tags', () => {
  it('tag own shipments and filter by tag', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    expect(
      (await merchant.put(`/api/shipments/${s.id}/tags`).send({ tags: ['Eid-Sale', 'vip', 'vip'] }))
        .body.tags,
    ).toEqual(['eid-sale', 'vip']);
    expect(
      (await merchant.put(`/api/shipments/${s.id}/tags`).send({ tags: ['bad tag'] })).status,
    ).toBe(400);
    expect(
      (
        await merchant
          .put(`/api/shipments/${s.id}/tags`)
          .send({ tags: ['a', 'b', 'c', 'd', 'e', 'f'] })
      ).status,
    ).toBe(400);
    const list = await merchant.get('/api/shipments?tag=vip');
    expect(list.body.items.map((x) => x.id)).toContain(s.id);
    expect((await merchant.get(`/api/shipments/${s.id}`)).body.tags).toEqual(['eid-sale', 'vip']);
    expect((await other.put(`/api/shipments/${s.id}/tags`).send({ tags: ['x'] })).status).toBe(403);
    expect(
      (await other.get('/api/shipments/tags/all')).body.find((t) => t.tag === 'vip'),
    ).toBeUndefined();
  });
});

describe('weekly pickup plans', () => {
  it("creates today's pickups once, skipping open slots and holidays", async () => {
    const { runPlans } = await import('../../server/modules/pickups/service.js');
    const bad = await merchant
      .put('/api/pickups/plan/mine')
      .send({ plan: [{ weekday: 0, slot: 'morning', expected_parcels: 5 }] });
    expect(bad.status).toBe(400);
    await merchant.put('/api/pickups/plan/mine').send({
      plan: [
        { weekday: 4, slot: 'morning', expected_parcels: 12 },
        { weekday: 4, slot: 'afternoon', expected_parcels: 4 },
      ],
    });
    expect((await merchant.get('/api/pickups/plan/mine')).body).toHaveLength(2);
    p.setNow(PKT('2026-12-10', '06:05'));
    await merchant
      .post('/api/pickups')
      .send({ slot: 'afternoon', date: '2026-12-10', expected_parcels: 9 });
    const r = runPlans(p.ctx);
    expect(r.created).toBeGreaterThanOrEqual(1);
    const mine = p.all(
      `SELECT slot, expected_parcels FROM pickups WHERE merchant_id = 'MER-0001' AND date = '2026-12-10' AND status = 'requested' ORDER BY slot`,
    );
    expect(mine).toEqual([
      { slot: 'afternoon', expected_parcels: 9 },
      { slot: 'morning', expected_parcels: 12 },
    ]);
    expect(runPlans(p.ctx).created).toBe(0);
    p.setNow(PKT('2026-12-25', '06:05'));
    expect(runPlans(p.ctx).skipped_holiday).toBe(true);
    p.setNow(NOW);
  });
});

describe('Urdu SMS', () => {
  it('Urdu template when the recipient has an Urdu name', async () => {
    await merchant
      .post('/api/shipments')
      .send(newShipment({ recipient_phone: '03219990001', recipient_name_ur: 'علی' }));
    await merchant.post('/api/shipments').send(newShipment({ recipient_phone: '03219990002' }));
    expect(p.one(`SELECT template FROM outbox WHERE to_addr = '03219990001'`).template).toBe(
      'booked_ur',
    );
    expect(p.one(`SELECT template FROM outbox WHERE to_addr = '03219990002'`).template).toBe(
      'booked',
    );
  });
});

describe('ticket attachments', () => {
  it('merchant attaches a photo; other merchants cannot read it', async () => {
    const f = await merchant
      .post('/api/files')
      .set('Content-Type', 'image/png')
      .set('X-File-Name', 'box.png')
      .send(Buffer.from('89504e47', 'hex'));
    expect(f.status).toBe(201);
    const t = (
      await merchant.post('/api/tickets').send({ subject: 'Damaged box', body: 'See photo' })
    ).body;
    const m = await merchant
      .post(`/api/tickets/${t.id}/messages`)
      .send({ body: 'Photo attached', file_ids: [f.body.id] });
    expect(m.body.messages.at(-1).attachments.map((x) => x.id)).toEqual([f.body.id]);
    expect((await merchant.get(`/api/files/${f.body.id}`)).status).toBe(200);
    expect((await other.get(`/api/files/${f.body.id}`)).status).toBe(403);
    expect((await sup.get(`/api/files/${f.body.id}`)).status).toBe(200);
    expect(
      (
        await merchant
          .post(`/api/tickets/${t.id}/messages`)
          .send({ body: 'x', file_ids: ['FIL-99999'] })
      ).status,
    ).toBe(400);
  });
});

describe('receipts and health', () => {
  it('delivery receipt without the OTP', async () => {
    const s = p.one(
      `SELECT * FROM shipments WHERE merchant_id = 'MER-0001' AND status = 'delivered' LIMIT 1`,
    );
    const r = await merchant.get(`/api/shipments/${s.id}/receipt`);
    expect(r.text).toContain('Delivery receipt');
    expect(r.text).not.toContain(s.otp);
    const open = p.one(
      `SELECT id FROM shipments WHERE merchant_id = 'MER-0001' AND status = 'booked' LIMIT 1`,
    );
    expect((await merchant.get(`/api/shipments/${open.id}/receipt`)).status).toBe(400);
  });
  it('system health for admins', async () => {
    const r = await admin.get('/api/admin/health');
    expect(r.body.tables.find((t) => t.table === 'shipments').rows).toBeGreaterThan(0);
    expect(r.body.database_bytes).toBeGreaterThan(0);
    expect((await disp.get('/api/admin/health')).status).toBe(403);
    expect((await courier.get('/api/admin/health')).status).toBe(403);
  });
});
