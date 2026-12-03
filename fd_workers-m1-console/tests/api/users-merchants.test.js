import { describe, it, expect, beforeAll } from 'vitest';
import { platform } from '../helpers.js';

let p, admin, fin, disp, merchant, madmin;
beforeAll(async () => {
  p = await platform();
  admin = await p.as('admin');
  fin = await p.as('finance');
  disp = await p.as('dispatch');
  merchant = await p.as('khaadi01@merchant.pk');
  madmin = await p.as('admin.khaadi01@merchant.pk');
});

describe('users', () => {
  it('lists users with filters and paging', async () => {
    const r = await admin.get('/api/users?role=dispatcher');
    expect(r.status).toBe(200);
    expect(r.body.items.every((u) => u.role === 'dispatcher')).toBe(true);
    expect(r.body.items[0].password_hash).toBeUndefined();
    const q = await admin.get('/api/users?q=finance');
    expect(q.body.total).toBeGreaterThanOrEqual(2);
  });

  it('only admins manage users', async () => {
    expect((await disp.get('/api/users')).status).toBe(403);
    expect((await fin.post('/api/users').send({})).status).toBe(403);
  });

  it('creates a user with validation', async () => {
    const bad = await admin
      .post('/api/users')
      .send({ email: 'nope', name: '', role: 'boss', password: 'short' });
    expect(bad.status).toBe(422);
    expect(Object.keys(bad.body.error.details)).toEqual(
      expect.arrayContaining(['email', 'name', 'role', 'password']),
    );
    const ok = await admin.post('/api/users').send({
      email: 'new.dispatcher@lastmile.pk',
      name: 'New D',
      role: 'dispatcher',
      password: 'LongEnough123',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.id).toMatch(/^USR-\d{5}$/);
    const dup = await admin.post('/api/users').send({
      email: 'new.dispatcher@lastmile.pk',
      name: 'Again',
      role: 'dispatcher',
      password: 'LongEnough123',
    });
    expect(dup.status).toBe(409);
    expect(
      (
        await p
          .anon()
          .post('/api/auth/login')
          .send({ email: 'new.dispatcher@lastmile.pk', password: 'LongEnough123' })
      ).status,
    ).toBe(200);
  });

  it('merchant users need a merchant, courier users a courier', async () => {
    const r = await admin
      .post('/api/users')
      .send({ email: 'm@x.pk', name: 'M', role: 'merchant', password: 'LongEnough123' });
    expect(r.status).toBe(400);
    const c = await admin.post('/api/users').send({
      email: 'c@x.pk',
      name: 'C',
      role: 'courier',
      password: 'LongEnough123',
      courier_id: 'CR-9999',
    });
    expect(c.status).toBe(400);
  });

  it("changing a role ends the user's sessions", async () => {
    const u = p.one(`SELECT id FROM users WHERE email = 'new.dispatcher@lastmile.pk'`);
    const l = await p.login('new.dispatcher@lastmile.pk', 'LongEnough123');
    const r = await admin.patch(`/api/users/${u.id}`).send({ role: 'support' });
    expect(r.status).toBe(200);
    expect(r.body.role).toBe('support');
    const me = await p.anon().get('/api/auth/me').set('Authorization', `Bearer ${l.access_token}`);
    expect(me.status).toBe(401);
  });

  it('admin cannot remove their own admin access', async () => {
    const me = p.one(`SELECT id FROM users WHERE email = 'admin@lastmile.pk'`);
    expect((await admin.patch(`/api/users/${me.id}`).send({ role: 'support' })).status).toBe(400);
    expect((await admin.post(`/api/users/${me.id}/deactivate`)).status).toBe(400);
  });

  it('deactivated users cannot sign in', async () => {
    const u = p.one(`SELECT id FROM users WHERE email = 'new.dispatcher@lastmile.pk'`);
    expect((await admin.post(`/api/users/${u.id}/deactivate`)).status).toBe(200);
    expect(
      (
        await p
          .anon()
          .post('/api/auth/login')
          .send({ email: 'new.dispatcher@lastmile.pk', password: 'LongEnough123' })
      ).status,
    ).toBe(401);
  });

  it('writes the audit log', () => {
    const rows = p.all(`SELECT action FROM audit_log WHERE entity = 'user'`);
    expect(rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['user.create', 'user.update', 'user.deactivate']),
    );
  });
});

describe('merchants', () => {
  it('staff list all; merchants see only themselves', async () => {
    const all = await fin.get('/api/merchants?per_page=100');
    expect(all.body.total).toBe(8);
    const own = await merchant.get('/api/merchants');
    expect(own.body.items).toHaveLength(1);
    expect(own.body.items[0].id).toBe('MER-0001');
    expect((await merchant.get('/api/merchants/MER-0002')).status).toBe(403);
  });

  it('detail includes contract, balance and stats', async () => {
    const r = await fin.get('/api/merchants/MER-0001');
    expect(r.status).toBe(200);
    expect(r.body.contract.terms_days).toBeDefined();
    expect(typeof r.body.balance_paisa).toBe('number');
    expect(r.body.stats.shipments).toBeGreaterThan(0);
  });

  it('admin creates a merchant with contract and default rate card', async () => {
    const r = await admin
      .post('/api/merchants')
      .send({ code: 'NEWCO', name: 'New Co', zone: 'east', terms_days: 30, discount_bp: 500 });
    expect(r.status).toBe(201);
    expect(r.body.contract.terms_days).toBe(30);
    const card = await fin.get(`/api/rate-cards/merchant/${r.body.id}`);
    expect(card.body.versions).toHaveLength(1);
    expect((await admin.post('/api/merchants').send({ code: 'NEWCO', name: 'Dup' })).status).toBe(
      409,
    );
    expect((await admin.post('/api/merchants').send({ code: 'bad code', name: 'X' })).status).toBe(
      422,
    );
  });

  it('only admin edits merchants', async () => {
    expect((await fin.patch('/api/merchants/MER-0001').send({ name: 'X' })).status).toBe(403);
    const r = await admin.patch('/api/merchants/MER-0001').send({ phone: '0300 111 2222' });
    expect(r.body.phone).toBe('03001112222');
  });

  it('a suspended merchant cannot book', async () => {
    await admin.patch('/api/merchants/MER-0008').send({ status: 'suspended' });
    const m = p.one(`SELECT email FROM users WHERE merchant_id = 'MER-0008' LIMIT 1`);
    if (m) {
      const a = await p.as(m.email);
      const r = await a.post('/api/shipments').send({
        recipient_name: 'X',
        recipient_phone: '03001234567',
        line1: 'x',
        postcode: '54010',
        weight_g: 100,
        length_cm: 1,
        width_cm: 1,
        height_cm: 1,
      });
      expect(r.status).toBe(409);
    }
    const r2 = await disp.post('/api/shipments').send({
      merchant_id: 'MER-0008',
      recipient_name: 'X',
      recipient_phone: '03001234567',
      line1: 'x',
      postcode: '54010',
      weight_g: 100,
      length_cm: 1,
      width_cm: 1,
      height_cm: 1,
    });
    expect(r2.status).toBe(409);
    await admin.patch('/api/merchants/MER-0008').send({ status: 'active' });
  });

  it('contract changes cannot start in the past and keep history', async () => {
    expect(
      (
        await fin
          .put('/api/merchants/MER-0002/contract')
          .send({ terms_days: 7, credit_limit_paisa: 0, discount_bp: 0, starts_on: '2026-01-01' })
      ).status,
    ).toBe(400);
    const r = await fin.put('/api/merchants/MER-0002/contract').send({
      terms_days: 7,
      credit_limit_paisa: 100000,
      discount_bp: 250,
      starts_on: '2026-12-15',
    });
    expect(r.status).toBe(200);
    expect(r.body.length).toBeGreaterThanOrEqual(2);
    expect(r.body.find((c) => c.starts_on === '2026-12-15').discount_bp).toBe(250);
  });

  it('contacts', async () => {
    const c = await admin
      .post('/api/merchants/MER-0001/contacts')
      .send({ name: 'Ops Lead', email: 'ops@x.pk', phone: '03211234567', role: 'Operations' });
    expect(c.status).toBe(201);
    expect(
      (await merchant.get('/api/merchants/MER-0001/contacts')).body.some((x) => x.id === c.body.id),
    ).toBe(true);
    expect((await admin.delete(`/api/merchants/MER-0001/contacts/${c.body.id}`)).status).toBe(204);
  });
});

describe('API keys', () => {
  it('merchant_admin manages own keys; key shown once; works for booking', async () => {
    const r = await madmin.post('/api/merchants/MER-0001/api-keys').send({ name: 'Shop' });
    expect(r.status).toBe(201);
    expect(r.body.key).toMatch(/^lm_live_/);
    const list = await madmin.get('/api/merchants/MER-0001/api-keys');
    expect(JSON.stringify(list.body)).not.toContain(r.body.key);
    const booked = await p.anon().post('/api/shipments').set('X-Api-Key', r.body.key).send({
      recipient_name: 'Api Person',
      recipient_phone: '03001234567',
      line1: 'x',
      postcode: '54010',
      weight_g: 500,
      length_cm: 10,
      width_cm: 10,
      height_cm: 10,
    });
    expect(booked.status).toBe(201);
    expect(booked.body.merchant_id).toBe('MER-0001');
    expect((await madmin.delete(`/api/merchants/MER-0001/api-keys/${r.body.id}`)).status).toBe(204);
    const after = await p.anon().get('/api/shipments').set('X-Api-Key', r.body.key);
    expect(after.status).toBe(401);
  });

  it("cannot manage another merchant's keys; plain merchant cannot manage keys", async () => {
    expect((await madmin.get('/api/merchants/MER-0002/api-keys')).status).toBe(403);
    expect(
      (await merchant.post('/api/merchants/MER-0001/api-keys').send({ name: 'x' })).status,
    ).toBe(403);
  });

  it('at most 5 active keys', async () => {
    for (let i = 0; i < 5; i++)
      await madmin.post('/api/merchants/MER-0001/api-keys').send({ name: `k${i}` });
    const r = await madmin.post('/api/merchants/MER-0001/api-keys').send({ name: 'sixth' });
    expect(r.status).toBe(409);
  });
});
