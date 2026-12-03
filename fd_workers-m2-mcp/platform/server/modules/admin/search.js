// Global search. Handbook section 21: search text is always a parameter, never part of the SQL.
import { merchantScope } from '../../middleware/auth.js';

export function search(ctx, req, q, limit = 8) {
  const term = String(q ?? '').trim();
  if (term.length < 2) return { shipments: [], merchants: [], couriers: [], tickets: [] };
  const like = `%${term}%`;
  const own = merchantScope(req);
  const role = req.user.role;
  const out = {};
  const ownSql = own ? ' AND merchant_id = ?' : '';
  const ownP = own ? [own] : [];
  out.shipments =
    role === 'courier'
      ? []
      : ctx.db
          .prepare(
            `SELECT id, merchant_ref, recipient_name, recipient_name_ur, status, zone FROM shipments
    WHERE (id = ? OR merchant_ref = ? OR recipient_phone = ? OR recipient_name LIKE ? OR recipient_name_ur LIKE ?)${ownSql}
    ORDER BY created_at DESC LIMIT ?`,
          )
          .all(term.toUpperCase(), term, term.replace(/[\s-]/g, ''), like, like, ...ownP, limit);
  out.merchants = own
    ? []
    : ctx.db
        .prepare(
          'SELECT id, code, name FROM merchants WHERE name LIKE ? OR code LIKE ? ORDER BY name LIMIT ?',
        )
        .all(like, like, limit);
  out.couriers =
    own || role === 'courier'
      ? []
      : ctx.db
          .prepare(
            'SELECT id, name, zone FROM couriers WHERE name LIKE ? OR id = ? OR phone = ? ORDER BY name LIMIT ?',
          )
          .all(like, term.toUpperCase(), term, limit);
  out.tickets =
    ['admin', 'support'].includes(role) || own
      ? ctx.db
          .prepare(
            `SELECT id, number, subject, status FROM tickets WHERE (subject LIKE ? OR id = ?)${ownSql} ORDER BY created_at DESC LIMIT ?`,
          )
          .all(like, term.toUpperCase(), ...ownP, limit)
      : [];
  return out;
}
