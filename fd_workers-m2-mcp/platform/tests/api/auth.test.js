import { describe, it, expect, beforeAll } from 'vitest';
import { platform } from '../helpers.js';

let p;
beforeAll(async () => {
  p = await platform();
});

describe('auth', () => {
  it('logs in and reads me', async () => {
    const a = await p.as('dispatch');
    const r = await a.get('/api/auth/me');
    expect(r.status).toBe(200);
    expect(r.body.role).toBe('dispatcher');
    expect(r.body.password_hash).toBeUndefined();
  });
  it('rejects bad password and locks after 5 failures', async () => {
    for (let i = 0; i < 5; i++)
      expect(
        (
          await p
            .anon()
            .post('/api/auth/login')
            .send({ email: 'support2@lastmile.pk', password: 'nope' })
        ).status,
      ).toBe(401);
    const r = await p
      .anon()
      .post('/api/auth/login')
      .send({ email: 'support2@lastmile.pk', password: 'Password123!' });
    expect(r.status).toBe(429);
    p.clock.advance(16 * 60000);
    expect(
      (
        await p
          .anon()
          .post('/api/auth/login')
          .send({ email: 'support2@lastmile.pk', password: 'Password123!' })
      ).status,
    ).toBe(200);
  });
  it('rotates refresh tokens with a grace period and detects reuse', async () => {
    const l = await p.login('finance2@lastmile.pk');
    const r1 = await p.anon().post('/api/auth/refresh').send({ refresh_token: l.refresh_token });
    expect(r1.status).toBe(200);
    const dup = await p.anon().post('/api/auth/refresh').send({ refresh_token: l.refresh_token });
    expect(dup.status).toBe(200);
    expect(dup.body.refresh_token).toBe(r1.body.refresh_token);
    p.clock.advance(31000);
    const late = await p.anon().post('/api/auth/refresh').send({ refresh_token: l.refresh_token });
    expect(late.status).toBe(401);
    const after = await p
      .anon()
      .post('/api/auth/refresh')
      .send({ refresh_token: r1.body.refresh_token });
    expect(after.status).toBe(401);
  });
  it('password reset works once', async () => {
    await p.anon().post('/api/auth/password/forgot').send({ email: 'support@lastmile.pk' });
    const row = p.one(`SELECT * FROM outbox WHERE template = 'password_reset' ORDER BY id DESC`);
    const token = JSON.parse(row.payload_json).url.split('token=')[1];
    expect(
      (await p.anon().post('/api/auth/password/reset').send({ token, password: 'NewPassword456!' }))
        .status,
    ).toBe(200);
    expect(
      (await p.anon().post('/api/auth/password/reset').send({ token, password: 'Another789!!' }))
        .status,
    ).toBe(400);
    expect(
      (
        await p
          .anon()
          .post('/api/auth/login')
          .send({ email: 'support@lastmile.pk', password: 'NewPassword456!' })
      ).status,
    ).toBe(200);
  });
  it('admin with authenticator needs a code', async () => {
    const r = await p
      .anon()
      .post('/api/auth/login')
      .send({ email: 'security@lastmile.pk', password: 'Password123!' });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('otp_required');
  });
  it('profile update cannot change role', async () => {
    const a = await p.as('dispatch2');
    const r = await a.patch('/api/auth/me').send({ name: 'Farhan D', role: 'admin' });
    expect(r.status).toBe(200);
    expect(r.body.name).toBe('Farhan D');
    expect(r.body.role).toBe('dispatcher');
  });
  it('merchant_admin is not admin', async () => {
    const a = await p.as('admin.khaadi01@merchant.pk');
    expect((await a.get('/api/users')).status).toBe(403);
    expect((await a.get('/api/audit')).status).toBe(403);
  });
});
