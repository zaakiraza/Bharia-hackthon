import { describe, it, expect, beforeAll } from 'vitest';
import { platform, PKT, NOW } from '../helpers.js';

let p, admin, madmin, merchant, disp;
beforeAll(async () => {
  p = await platform();
  admin = await p.as('admin');
  madmin = await p.as('admin.khaadi01@merchant.pk');
  merchant = await p.as('khaadi01@merchant.pk');
  disp = await p.as('dispatch');
});

describe('account security', () => {
  it('lists own sessions, marks the current one, ends others', async () => {
    const a = await p.login('finance2@lastmile.pk');
    const b = await p.login('finance2@lastmile.pk');
    const me = (t) => p.anon().get('/api/auth/me/sessions').set('Authorization', `Bearer ${t}`);
    const list = await me(a.access_token);
    expect(list.body.length).toBeGreaterThanOrEqual(2);
    expect(list.body.filter((x) => x.current)).toHaveLength(1);
    const r = await p
      .anon()
      .post('/api/auth/me/sessions/revoke-others')
      .set('Authorization', `Bearer ${a.access_token}`);
    expect(r.body.ended).toBeGreaterThanOrEqual(1);
    expect((await me(b.access_token)).status).toBe(401);
    expect((await me(a.access_token)).status).toBe(200);
  });
  it("cannot end someone else's session", async () => {
    const other = p.one(
      `SELECT id FROM sessions WHERE user_id != (SELECT id FROM users WHERE email = 'dispatch@lastmile.pk') AND revoked_at IS NULL LIMIT 1`,
    );
    expect((await disp.delete(`/api/auth/me/sessions/${other.id}`)).status).toBe(400);
  });
  it('sign-in history shows failures', async () => {
    await p
      .anon()
      .post('/api/auth/login')
      .send({ email: 'support2@lastmile.pk', password: 'nope' });
    const s = await p.as('support2');
    const r = await s.get('/api/auth/me/logins');
    expect(r.body.some((x) => x.ok === false)).toBe(true);
    expect(r.body.length).toBeLessThanOrEqual(20);
  });
  it('password policy: length and no email name', async () => {
    const s = await p.as('dispatch2');
    expect(
      (await s.patch('/api/auth/me').send({ password: 'short', current_password: 'Password123!' }))
        .status,
    ).toBe(422);
    expect(
      (
        await s
          .patch('/api/auth/me')
          .send({ password: 'dispatch2-is-me!', current_password: 'Password123!' })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin.post('/api/users').send({
          email: 'neo@lastmile.pk',
          name: 'Neo',
          role: 'support',
          password: 'neo-password-1',
        })
      ).status,
    ).toBe(400);
  });
  it('force reset ends sessions and sends a link', async () => {
    const u = p.one(`SELECT id FROM users WHERE email = 'support@lastmile.pk'`).id;
    const l = await p.login('support@lastmile.pk');
    expect((await admin.post(`/api/users/${u}/force-reset`)).body.ok).toBe(true);
    expect(
      (await p.anon().get('/api/auth/me').set('Authorization', `Bearer ${l.access_token}`)).status,
    ).toBe(401);
    expect(
      p.one('SELECT must_change_password FROM users WHERE id = ?', u).must_change_password,
    ).toBe(1);
    const token = JSON.parse(
      p.one(
        `SELECT payload_json FROM outbox WHERE to_addr = 'support@lastmile.pk' AND template = 'password_reset' ORDER BY id DESC`,
      ).payload_json,
    ).url.split('token=')[1];
    expect(
      (
        await p
          .anon()
          .post('/api/auth/password/reset')
          .send({ token, password: 'A-much-better-one-9' })
      ).status,
    ).toBe(200);
    expect(
      p.one('SELECT must_change_password FROM users WHERE id = ?', u).must_change_password,
    ).toBe(0);
  });
});

describe('merchant teams', () => {
  it('merchant_admin adds a merchant user to their own merchant and invites them', async () => {
    const r = await madmin.post('/api/team').send({
      email: 'packer@khaadi.pk',
      name: 'Packer One',
      role: 'admin',
      merchant_id: 'MER-0002',
    });
    expect(r.status).toBe(201);
    expect(r.body.role).toBe('merchant');
    const u = p.one(`SELECT * FROM users WHERE email = 'packer@khaadi.pk'`);
    expect(u.merchant_id).toBe('MER-0001');
    expect(
      p.one(
        `SELECT COUNT(*) n FROM outbox WHERE to_addr = 'packer@khaadi.pk' AND template = 'team_invite'`,
      ).n,
    ).toBe(1);
    expect(
      (await madmin.post('/api/team').send({ email: 'packer@khaadi.pk', name: 'Again' })).status,
    ).toBe(409);
  });
  it('team list is own merchant only; cannot manage admins or other merchants', async () => {
    const list = await madmin.get('/api/team');
    expect(
      list.body.every(
        (x) => p.one('SELECT merchant_id FROM users WHERE id = ?', x.id).merchant_id === 'MER-0001',
      ),
    ).toBe(true);
    const self = p.one(`SELECT id FROM users WHERE email = 'admin.khaadi01@merchant.pk'`).id;
    expect((await madmin.post(`/api/team/${self}/deactivate`)).status).toBe(400);
    const other = p.one(
      `SELECT id FROM users WHERE role = 'merchant' AND merchant_id != 'MER-0001' LIMIT 1`,
    ).id;
    expect((await madmin.post(`/api/team/${other}/deactivate`)).status).toBe(404);
    expect((await merchant.get('/api/team')).status).toBe(403);
  });
  it("deactivate ends the member's sessions; invite refused afterwards", async () => {
    const u = p.one(`SELECT id FROM users WHERE email = 'packer@khaadi.pk'`).id;
    expect((await madmin.post(`/api/team/${u}/deactivate`)).body.active).toBe(0);
    expect((await madmin.post(`/api/team/${u}/invite`)).status).toBe(409);
  });
  it('at most 20 active users', async () => {
    const n = p.one(`SELECT COUNT(*) n FROM users WHERE merchant_id = 'MER-0001' AND active = 1`).n;
    for (let i = 0; i < 20 - n; i++)
      expect(
        (await madmin.post('/api/team').send({ email: `t${i}@khaadi.pk`, name: `T${i}` })).status,
      ).toBe(201);
    expect(
      (await madmin.post('/api/team').send({ email: 'one-too-many@khaadi.pk', name: 'X' })).status,
    ).toBe(409);
  });
});

describe('messages', () => {
  it('pickup assigned and missed email the merchant', async () => {
    const pu = (
      await merchant
        .post('/api/pickups')
        .send({ slot: 'afternoon', date: '2026-12-10', expected_parcels: 3 })
    ).body;
    const zone = p.one(`SELECT zone FROM merchants WHERE id = 'MER-0001'`).zone;
    const c = p.one(
      `SELECT c.id FROM couriers c JOIN shifts s ON s.courier_id = c.id AND s.weekday = 4 WHERE c.zone = ? AND c.status = 'active' LIMIT 1`,
      zone,
    ).id;
    await disp.post(`/api/pickups/${pu.id}/assign`).send({ courier_id: c });
    await disp.post(`/api/pickups/${pu.id}/missed`).send({ reason: 'Gate locked' });
    const email = p.one(`SELECT email FROM merchants WHERE id = 'MER-0001'`).email;
    const sent = p
      .all('SELECT template, payload_json FROM outbox WHERE to_addr = ? ORDER BY id', email)
      .map((x) => x.template);
    expect(sent).toEqual(expect.arrayContaining(['pickup_assigned', 'pickup_missed']));
  });
  it('high priority exceptions email every dispatcher', async () => {
    const s = p.one(
      `SELECT id FROM shipments WHERE status = 'booked' AND id NOT IN (SELECT shipment_id FROM exceptions) LIMIT 1`,
    ).id;
    const sup = await p.as('support2');
    await sup.post('/api/exceptions').send({
      shipment_id: s,
      kind: 'address_problem',
      priority: 'high',
      description: 'No such street',
    });
    const n = p.one(`SELECT COUNT(*) n FROM users WHERE role = 'dispatcher' AND active = 1`).n;
    expect(
      p.one(
        `SELECT COUNT(*) n FROM outbox WHERE template = 'exception_high' AND payload_json LIKE ?`,
        `%${s}%`,
      ).n,
    ).toBe(n);
  });
  it('document reminders once per document per week', async () => {
    const { documentReminders } = await import('../../server/modules/jobs/service.js');
    await disp
      .post('/api/couriers/CR-0003/documents')
      .send({ kind: 'licence', number: 'EXP-1', expires_on: '2026-12-20' });
    await disp
      .post('/api/couriers/CR-0003/documents')
      .send({ kind: 'insurance', number: 'FAR-1', expires_on: '2027-06-01' });
    expect(documentReminders(p.ctx).documents).toBe(1);
    expect(documentReminders(p.ctx).documents).toBe(0);
    p.setNow(PKT('2026-12-14', '09:00'));
    expect(documentReminders(p.ctx).documents).toBe(1);
    p.setNow(NOW);
  });
});
