import crypto from 'node:crypto';
import { hashPassword, verifyPassword, sha256, signToken, verifyTotp } from '../../lib/crypto.js';
import { unauthorized, tooMany, badRequest, HttpError } from '../../lib/errors.js';

const MIN = 60000;

/** Password rules (handbook 34): at least 10 characters, and not containing the email name. */
export function checkPasswordPolicy(email, password) {
  if (typeof password !== 'string' || password.length < 10)
    throw badRequest('Password must be at least 10 characters');
  const local = String(email ?? '')
    .split('@')[0]
    .toLowerCase();
  if (local.length >= 3 && password.toLowerCase().includes(local))
    throw badRequest('Password must not contain your email name');
}

export function issueAccess(ctx, user, sid) {
  const s = ctx.settings();
  const exp = Math.floor(ctx.now().getTime() / 1000) + s.access_ttl_min * 60;
  return {
    token: signToken({ typ: 'access', sub: user.id, role: user.role, sid, exp }, ctx.config.secret),
    expires_in: s.access_ttl_min * 60,
  };
}

function newRefresh() {
  return crypto.randomBytes(32).toString('base64url');
}

export function createSession(ctx, user, userAgent) {
  const s = ctx.settings();
  const sid = crypto.randomUUID();
  const refresh = newRefresh();
  const now = ctx.now();
  ctx.db
    .prepare(
      `INSERT INTO sessions (id, user_id, refresh_hash, expires_at, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      sid,
      user.id,
      sha256(refresh),
      new Date(now.getTime() + s.refresh_ttl_days * 1440 * MIN).toISOString(),
      userAgent ?? null,
      now.toISOString(),
    );
  const access = issueAccess(ctx, user, sid);
  return {
    access_token: access.token,
    expires_in: access.expires_in,
    refresh_token: refresh,
    session_id: sid,
  };
}

/** Failed sign-ins for this email within the lockout window, since the last success. Handbook section 4. */
export function recentFailures(ctx, email) {
  const s = ctx.settings();
  const since = new Date(ctx.now().getTime() - s.lockout_window_min * MIN).toISOString();
  const lastOk = ctx.db
    .prepare('SELECT MAX(at) AS at FROM login_attempts WHERE email = ? AND ok = 1')
    .get(email).at;
  const from = lastOk && lastOk > since ? lastOk : since;
  return ctx.db
    .prepare(
      'SELECT COUNT(*) AS n, MAX(at) AS last FROM login_attempts WHERE email = ? AND ok = 0 AND at > ?',
    )
    .get(email, from);
}

export function login(ctx, { email, password, otp, device }, meta) {
  const s = ctx.settings();
  const now = ctx.now();
  const fails = recentFailures(ctx, email);
  // While locked, refuse without checking the password (handbook 4).
  if (fails.n >= s.lockout_attempts) {
    const unlock = Date.parse(fails.last) + s.lockout_window_min * MIN;
    if (unlock > now.getTime())
      throw tooMany(
        'Account locked after too many failed sign-ins. Try again later.',
        Math.ceil((unlock - now.getTime()) / 1000),
      );
  }
  const user = ctx.db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const ok = !!user && user.active === 1 && verifyPassword(password, user.password_hash);
  ctx.db
    .prepare('INSERT INTO login_attempts (email, ip, ok, at) VALUES (?, ?, ?, ?)')
    .run(email, meta.ip ?? null, ok ? 1 : 0, now.toISOString());
  if (!ok) throw unauthorized('Email or password is wrong');

  if (user.role === 'admin' && user.totp_secret) {
    const dev = device ? sha256(device) : null;
    const trusted =
      dev &&
      ctx.db
        .prepare('SELECT 1 FROM trusted_devices WHERE user_id = ? AND device_hash = ?')
        .get(user.id, dev);
    if (!trusted) {
      if (!otp)
        throw new HttpError(
          401,
          'otp_required',
          'Enter the 6-digit code from your authenticator app',
        );
      if (!verifyTotp(user.totp_secret, otp, now.getTime()))
        throw unauthorized('The code is not correct');
      if (dev)
        ctx.db
          .prepare('INSERT OR IGNORE INTO trusted_devices VALUES (?, ?, ?)')
          .run(user.id, dev, now.toISOString());
    }
  }
  return { user: publicUser(user), ...createSession(ctx, user, meta.userAgent) };
}

/**
 * Rotate a refresh token. Reuse of the previous token within the grace period returns the current pair
 * (two tabs refreshing together); later reuse ends every session of the user. Handbook section 4.
 */
export function refresh(ctx, token) {
  if (typeof token !== 'string' || !token) throw badRequest('refresh_token is required');
  const s = ctx.settings();
  const now = ctx.now();
  const h = sha256(token);
  const out = ctx.db.transaction(() => {
    let sess = ctx.db.prepare('SELECT * FROM sessions WHERE refresh_hash = ?').get(h);
    if (sess) {
      if (sess.revoked_at || sess.expires_at <= now.toISOString())
        throw unauthorized('Session ended');
      const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(sess.user_id);
      if (!user?.active) throw unauthorized('Account disabled');
      const next = newRefresh();
      ctx.db
        .prepare(
          'UPDATE sessions SET prev_refresh_hash = ?, refresh_hash = ?, rotated_at = ?, pending_refresh = ?, last_used_at = ? WHERE id = ?',
        )
        .run(h, sha256(next), now.toISOString(), next, now.toISOString(), sess.id);
      const a = issueAccess(ctx, user, sess.id);
      return { access_token: a.token, expires_in: a.expires_in, refresh_token: next };
    }
    sess = ctx.db.prepare('SELECT * FROM sessions WHERE prev_refresh_hash = ?').get(h);
    if (!sess) throw unauthorized('Unknown refresh token');
    const age = now.getTime() - Date.parse(sess.rotated_at);
    if (!sess.revoked_at && age <= s.refresh_grace_s * 1000 && sess.pending_refresh) {
      const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(sess.user_id);
      const a = issueAccess(ctx, user, sess.id);
      return {
        access_token: a.token,
        expires_in: a.expires_in,
        refresh_token: sess.pending_refresh,
      };
    }
    // Reuse after the grace period: treat as theft. Committed before the error is thrown.
    ctx.db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now.toISOString(), sess.user_id);
    return null;
  })();
  if (!out) throw unauthorized('Refresh token reused; all sessions ended');
  return out;
}

export function logout(ctx, sid) {
  ctx.db
    .prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
    .run(ctx.nowIso(), sid);
}

/** Start a password reset. Always succeeds from the caller's view so emails cannot be probed. */
export function forgot(ctx, email) {
  const user = ctx.db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(email);
  if (!user) return null;
  const s = ctx.settings();
  const now = ctx.now();
  const token = crypto.randomBytes(24).toString('base64url');
  ctx.db
    .prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL')
    .run(now.toISOString(), user.id);
  ctx.db
    .prepare(
      'INSERT INTO password_resets (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)',
    )
    .run(
      user.id,
      sha256(token),
      new Date(now.getTime() + s.reset_ttl_min * MIN).toISOString(),
      now.toISOString(),
    );
  return { user, token };
}

export function reset(ctx, token, password) {
  const now = ctx.nowIso();
  const row = ctx.db
    .prepare('SELECT * FROM password_resets WHERE token_hash = ?')
    .get(sha256(String(token ?? '')));
  // Valid for 30 minutes and only once (handbook 4).
  if (!row || row.used_at || row.expires_at <= now)
    throw badRequest('This reset link is invalid or has expired');
  const user = ctx.db.prepare('SELECT email FROM users WHERE id = ?').get(row.user_id);
  checkPasswordPolicy(user.email, password);
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(now, row.id);
    ctx.db
      .prepare(
        'UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?',
      )
      .run(hashPassword(password), now, row.user_id);
    ctx.db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now, row.user_id);
  })();
}

export function publicUser(u) {
  const { password_hash, totp_secret, ...rest } = u;
  return rest;
}
