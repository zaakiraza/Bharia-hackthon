import { describe, it, expect, beforeAll } from 'vitest';
import { platform, PKT, NOW } from '../helpers.js';

let p, merchant, fin, sup;
beforeAll(async () => {
  p = await platform();
  merchant = await p.as('khaadi01@merchant.pk');
  fin = await p.as('finance');
  sup = await p.as('support');
});

const recentDelivered = (merchantId = 'MER-0001') =>
  p.one(
    `SELECT * FROM shipments WHERE merchant_id = ? AND status = 'delivered' AND delivered_at >= '2026-12-04' AND id NOT IN (SELECT shipment_id FROM return_requests) LIMIT 1`,
    merchantId,
  );

describe('customer returns', () => {
  it('recipient asks within 7 days, once, with a valid reason', async () => {
    const s = recentDelivered();
    const opts = await p.anon().get(`/api/track/${s.tracking_token}/options`);
    expect(opts.body.can_return).toBe(true);
    expect(
      (await p.anon().post(`/api/track/${s.tracking_token}/return`).send({ reason: 'bored' }))
        .status,
    ).toBe(422);
    const r = await p
      .anon()
      .post(`/api/track/${s.tracking_token}/return`)
      .send({ reason: 'wrong_item', comment: 'Ordered blue, got red' });
    expect(r.status).toBe(201);
    expect(
      (await p.anon().post(`/api/track/${s.tracking_token}/return`).send({ reason: 'damaged' }))
        .status,
    ).toBe(409);
    expect((await p.anon().get(`/api/track/${s.tracking_token}/options`)).body.can_return).toBe(
      false,
    );
    const email = p.one(`SELECT email FROM merchants WHERE id = 'MER-0001'`).email;
    expect(
      p.one(
        `SELECT COUNT(*) n FROM outbox WHERE to_addr = ? AND template = 'return_requested'`,
        email,
      ).n,
    ).toBe(1);
  });
  it('too late or not delivered is refused', async () => {
    const old = p.one(
      `SELECT * FROM shipments WHERE status = 'delivered' AND delivered_at < '2026-11-28' LIMIT 1`,
    );
    expect(
      (await p.anon().post(`/api/track/${old.tracking_token}/return`).send({ reason: 'damaged' }))
        .status,
    ).toBe(409);
    const open = p.one(`SELECT * FROM shipments WHERE status = 'booked' LIMIT 1`);
    expect(
      (await p.anon().post(`/api/track/${open.tracking_token}/return`).send({ reason: 'damaged' }))
        .status,
    ).toBe(409);
  });
  it('merchant approves: a reverse shipment is booked back to the merchant', async () => {
    const rr = p.one(
      `SELECT * FROM return_requests WHERE merchant_id = 'MER-0001' AND status = 'requested' LIMIT 1`,
    );
    const r = await merchant.post(`/api/return-requests/${rr.id}/decide`).send({ approve: true });
    expect(r.body.status).toBe('approved');
    const rev = p.one('SELECT * FROM shipments WHERE id = ?', r.body.reverse_shipment_id);
    const orig = p.one('SELECT * FROM shipments WHERE id = ?', rr.shipment_id);
    expect(rev.direction).toBe('reverse');
    expect(rev.original_shipment_id).toBe(orig.id);
    expect(rev.merchant_ref).toBe(`RET-${orig.id}`);
    expect(rev.cod_paisa).toBe(0);
    expect(rev.weight_g).toBe(orig.weight_g);
    expect(rev.status).toBe('booked');
    expect(rev.promised_date).toBe('2026-12-10');
    expect(rev.total_paisa).toBe(
      rev.base_paisa + rev.surcharge_paisa - rev.discount_paisa + rev.tax_paisa,
    );
    expect(
      (await merchant.post(`/api/return-requests/${rr.id}/decide`).send({ approve: false })).status,
    ).toBe(409);
    const sms = p.one(
      `SELECT * FROM outbox WHERE template = 'return_decided' AND to_addr = ?`,
      orig.recipient_phone,
    );
    expect(sms).toBeTruthy();
  });
  it('a reverse shipment cannot itself be returned', async () => {
    const rev = p.one(`SELECT * FROM shipments WHERE direction = 'reverse' LIMIT 1`);
    p.db
      .prepare(`UPDATE shipments SET status = 'delivered', delivered_at = ? WHERE id = ?`)
      .run(NOW, rev.id);
    expect(
      (await p.anon().post(`/api/track/${rev.tracking_token}/return`).send({ reason: 'damaged' }))
        .status,
    ).toBe(409);
  });
  it('merchants decide only their own requests', async () => {
    const s = recentDelivered('MER-0002');
    if (!s) return;
    const r = await p
      .anon()
      .post(`/api/track/${s.tracking_token}/return`)
      .send({ reason: 'damaged' });
    expect(
      (await merchant.post(`/api/return-requests/${r.body.id}/decide`).send({ approve: true }))
        .status,
    ).toBe(403);
    expect(
      (await merchant.get('/api/return-requests')).body.items.every(
        (x) => x.merchant_id === 'MER-0001',
      ),
    ).toBe(true);
    expect((await fin.get('/api/return-requests')).status).toBe(403);
    expect((await sup.get(`/api/return-requests/${r.body.id}`)).status).toBe(200);
  });
  it('unanswered after 3 working days: approved if the contract allows returns, else rejected', async () => {
    const { autoDecide } = await import('../../server/modules/customer-returns/service.js');
    const a = recentDelivered('MER-0003');
    const b = recentDelivered('MER-0004');
    if (!a || !b) return;
    p.db
      .prepare(
        `UPDATE contracts SET customer_returns = 1 WHERE merchant_id = 'MER-0003' AND status = 'active'`,
      )
      .run();
    const ra = (
      await p.anon().post(`/api/track/${a.tracking_token}/return`).send({ reason: 'changed_mind' })
    ).body;
    const rb = (
      await p.anon().post(`/api/track/${b.tracking_token}/return`).send({ reason: 'changed_mind' })
    ).body;
    p.setNow(PKT('2026-12-12', '18:00'));
    autoDecide(p.ctx);
    expect(p.one('SELECT status FROM return_requests WHERE id = ?', ra.id).status).toBe(
      'requested',
    );
    p.setNow(PKT('2026-12-14', '10:00'));
    autoDecide(p.ctx);
    expect(p.one('SELECT status, auto_decided FROM return_requests WHERE id = ?', ra.id)).toEqual({
      status: 'approved',
      auto_decided: 1,
    });
    expect(p.one('SELECT status FROM return_requests WHERE id = ?', rb.id).status).toBe('rejected');
    p.setNow(NOW);
  });
});
