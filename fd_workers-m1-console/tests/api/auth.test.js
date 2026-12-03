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
  it('admin with authenticator needs a code', async () => {
    const r = await p
      .anon()
      .post('/api/auth/login')
      .send({ email: 'security@lastmile.pk', password: 'Password123!' });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('otp_required');
  });
});
