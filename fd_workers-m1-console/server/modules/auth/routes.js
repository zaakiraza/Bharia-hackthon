import { router } from '../../lib/http.js';
import { validate, str, email } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { hashPassword, verifyPassword } from '../../lib/crypto.js';
import { badRequest } from '../../lib/errors.js';
import { normalisePhone, phone } from '../../lib/validate.js';
import { audit } from '../../lib/audit.js';
import * as svc from './service.js';
import { enqueue } from '../notifications/service.js';

export function mount(app, ctx) {
  const r = router();
  const perIp = rateLimit(ctx, { windowMs: 60000, max: 20, key: (req) => `login:${req.ip}` });

  r.post('/login', (req, res) => {
    const b = validate(req.body, {
      email: email({ required: true }),
      password: str({ required: true, max: 200 }),
      otp: str({ max: 6 }),
      device: str({ max: 200 }),
    });
    res.json(svc.login(ctx, b, { ip: req.ip, userAgent: req.get('user-agent') }));
  });

  r.post('/refresh', (req, res) => res.json(svc.refresh(ctx, req.body?.refresh_token)));

  r.post('/logout', requireAuth(ctx), (req, res) => {
    svc.logout(ctx, req.sessionId);
    res.status(204).end();
  });

  r.post(
    '/password/forgot',
    rateLimit(ctx, { windowMs: 3600000, max: 5, key: (req) => `forgot:${req.ip}` }),
    (req, res) => {
      const b = validate(req.body, { email: email({ required: true }) });
      const out = svc.forgot(ctx, b.email);
      if (out)
        enqueue(ctx, {
          channel: 'email',
          to: out.user.email,
          template: 'password_reset',
          payload: { url: `${ctx.config.publicUrl}/reset?token=${out.token}` },
        });
      res
        .status(202)
        .json({ ok: true, message: 'If the email exists, a reset link has been sent' });
    },
  );

  r.post('/password/reset', (req, res) => {
    svc.reset(ctx, req.body?.token, req.body?.password);
    res.json({ ok: true });
  });

  r.get('/me', requireAuth(ctx), (req, res) => res.json(req.user));

  // Self-service profile: name, phone and password only. Handbook section 3.
  r.patch('/me', requireAuth(ctx), (req, res) => {
    const b = validate(
      req.body,
      {
        name: str({ min: 1, max: 100 }),
        phone: phone(),
        password: str({ min: 10, max: 200 }),
        current_password: str({ max: 200 }),
      },
      { partial: true },
    );
    const before = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    // Users may change only their own name, phone and password; never role, merchant or zone (handbook 3).
    const set = {};
    if (b.name !== undefined) set.name = b.name;
    if (b.phone !== undefined) set.phone = normalisePhone(b.phone);
    if (b.password !== undefined) {
      if (!verifyPassword(b.current_password ?? '', before.password_hash))
        throw badRequest('Current password is wrong');
      svc.checkPasswordPolicy(before.email, b.password);
      set.password_hash = hashPassword(b.password);
      set.must_change_password = 0;
    }
    const cols = Object.keys(set);
    if (cols.length) {
      ctx.db
        .prepare(
          `UPDATE users SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
        )
        .run(...cols.map((c) => set[c]), ctx.nowIso(), req.user.id);
      audit(ctx, req, {
        action: 'profile.update',
        entity: 'user',
        entityId: req.user.id,
        before: { name: before.name, phone: before.phone },
        after: { name: set.name ?? before.name, phone: set.phone ?? before.phone },
      });
    }
    res.json(svc.publicUser(ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)));
  });

  // Saved filters (shipments list and others).
  r.get('/me/filters', requireAuth(ctx), (req, res) => {
    res.json(
      ctx.db
        .prepare('SELECT * FROM saved_filters WHERE user_id = ? AND screen = ? ORDER BY id')
        .all(req.user.id, String(req.query.screen ?? 'shipments')),
    );
  });
  r.post('/me/filters', requireAuth(ctx), (req, res) => {
    const b = validate(req.body, {
      screen: str({ required: true, max: 40 }),
      name: str({ required: true, min: 1, max: 60 }),
      query: str({ required: true, max: 1000 }),
    });
    const info = ctx.db
      .prepare(
        'INSERT INTO saved_filters (user_id, screen, name, query, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(req.user.id, b.screen, b.name, b.query, ctx.nowIso());
    res.status(201).json({ id: info.lastInsertRowid, ...b });
  });
  r.delete('/me/filters/:id', requireAuth(ctx), (req, res) => {
    ctx.db
      .prepare('DELETE FROM saved_filters WHERE id = ? AND user_id = ?')
      .run(req.params.id, req.user.id);
    res.status(204).end();
  });

  // Account security (handbook 34): own sessions and sign-in history.
  r.get('/me/sessions', requireAuth(ctx), (req, res) => {
    const rows = ctx.db
      .prepare(
        `SELECT id, user_agent, created_at, COALESCE(last_used_at, created_at) AS last_used_at, expires_at FROM sessions
         WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC`,
      )
      .all(req.user.id, ctx.nowIso());
    res.json(rows.map((x) => ({ ...x, current: x.id === req.sessionId })));
  });
  r.delete('/me/sessions/:id', requireAuth(ctx), (req, res) => {
    const info = ctx.db
      .prepare(
        'UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
      )
      .run(ctx.nowIso(), req.params.id, req.user.id);
    if (!info.changes) throw badRequest('No such session');
    res.status(204).end();
  });
  r.post('/me/sessions/revoke-others', requireAuth(ctx), (req, res) => {
    const info = ctx.db
      .prepare(
        'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL',
      )
      .run(ctx.nowIso(), req.user.id, req.sessionId ?? '');
    res.json({ ended: info.changes });
  });
  r.get('/me/logins', requireAuth(ctx), (req, res) => {
    if (!req.user.email) return res.json([]);
    res.json(
      ctx.db
        .prepare('SELECT at, ip, ok FROM login_attempts WHERE email = ? ORDER BY id DESC LIMIT 20')
        .all(req.user.email)
        .map((x) => ({ ...x, ok: !!x.ok })),
    );
  });

  app.use('/api/auth', r);
}
