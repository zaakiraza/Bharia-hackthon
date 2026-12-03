import { verifyToken, sha256 } from '../lib/crypto.js';
import { unauthorized, forbidden } from '../lib/errors.js';

export const STAFF = ['admin', 'dispatcher', 'finance', 'support'];
export const MERCHANT_ROLES = ['merchant', 'merchant_admin'];

/** Attach req.user from a Bearer access token or a merchant API key. Rejects when neither is valid. */
export function requireAuth(ctx) {
  return (req, _res, next) => {
    const h = req.get('authorization') || '';
    const key = req.get('x-api-key');
    if (h.startsWith('Bearer ')) {
      const p = verifyToken(h.slice(7), ctx.config.secret);
      if (!p || p.typ !== 'access') return next(unauthorized('Invalid token'));
      if (p.exp * 1000 <= ctx.clock.now().getTime()) return next(unauthorized('Token expired'));
      const s = ctx.db.prepare('SELECT revoked_at FROM sessions WHERE id = ?').get(p.sid);
      if (!s || s.revoked_at) return next(unauthorized('Session ended'));
      const u = ctx.db
        .prepare(
          'SELECT id, email, name, phone, role, merchant_id, courier_id, zone, active, must_change_password FROM users WHERE id = ?',
        )
        .get(p.sub);
      if (!u || !u.active) return next(unauthorized('Account disabled'));
      req.user = u;
      req.sessionId = p.sid;
      return next();
    }
    if (key) {
      const k = ctx.db
        .prepare('SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL')
        .get(sha256(key));
      if (!k) return next(unauthorized('Invalid API key'));
      ctx.db
        .prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?')
        .run(ctx.clock.now().toISOString(), k.id);
      req.user = {
        id: `apikey:${k.id}`,
        role: 'merchant',
        merchant_id: k.merchant_id,
        name: k.name,
        api_key: true,
      };
      return next();
    }
    return next(unauthorized());
  };
}

/** Allow only the listed roles (exact match). Handbook section 3. */
export function requireRole(...roles) {
  const allowed = new Set(roles.flat());
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!allowed.has(req.user.role)) return next(forbidden());
    next();
  };
}

export const isMerchant = (u) => MERCHANT_ROLES.includes(u?.role);
export const isStaff = (u) => STAFF.includes(u?.role);

/** For merchant users, the merchant they are limited to; null for staff. */
export function merchantScope(req) {
  return isMerchant(req.user) ? req.user.merchant_id : null;
}

/** Throw 403 unless the user may see a record belonging to `merchantId`. */
export function assertMerchantAccess(req, merchantId) {
  const m = merchantScope(req);
  if (m && m !== merchantId) throw forbidden();
}

export function assertCourierAccess(req, courierId) {
  if (req.user.role === 'courier' && req.user.courier_id !== courierId) throw forbidden();
}
