import { router } from '../../lib/http.js';
import { validate, str, email, oneOf, phone, bool, normalisePhone } from '../../lib/validate.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { hashPassword } from '../../lib/crypto.js';
import { nextId } from '../../lib/ids.js';
import { notFound, badRequest } from '../../lib/errors.js';
import { paged, sortClause } from '../../lib/paging.js';
import { audit } from '../../lib/audit.js';
import { publicUser, checkPasswordPolicy, forgot } from '../auth/service.js';
import { enqueue } from '../notifications/service.js';

export const ROLES = [
  'admin',
  'dispatcher',
  'finance',
  'support',
  'merchant',
  'merchant_admin',
  'courier',
];
const COLS =
  'id, email, name, phone, role, merchant_id, courier_id, zone, active, created_at, updated_at';

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin'));

  r.get('/', (req, res) => {
    const where = [],
      params = [];
    if (req.query.role) {
      where.push('role = ?');
      params.push(String(req.query.role));
    }
    if (req.query.q) {
      where.push('(name LIKE ? OR email LIKE ?)');
      params.push(`%${req.query.q}%`, `%${req.query.q}%`);
    }
    if (req.query.active !== undefined) {
      where.push('active = ?');
      params.push(req.query.active === 'true' ? 1 : 0);
    }
    res.json(
      paged(
        ctx.db,
        {
          select: COLS,
          from: 'users',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: sortClause(
            req.query.sort,
            ['name', 'email', 'role', 'created_at'],
            'name ASC',
            'id ASC',
          ),
        },
        req.query,
      ),
    );
  });

  r.post('/', (req, res) => {
    const b = validate(req.body, {
      email: email({ required: true }),
      name: str({ required: true, min: 1, max: 100 }),
      phone: phone(),
      role: oneOf(ROLES, { required: true }),
      password: str({ required: true, min: 10, max: 200 }),
      merchant_id: str({ max: 20 }),
      courier_id: str({ max: 20 }),
      zone: str({ max: 20 }),
    });
    checkLinks(ctx, b);
    checkPasswordPolicy(b.email, b.password);
    const id = nextId(ctx.db, 'users');
    const now = ctx.nowIso();
    ctx.db
      .prepare(
        `INSERT INTO users (id, email, name, phone, password_hash, role, merchant_id, courier_id, zone, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        b.email,
        b.name,
        normalisePhone(b.phone) ?? null,
        hashPassword(b.password),
        b.role,
        b.merchant_id ?? null,
        b.courier_id ?? null,
        b.zone ?? null,
        now,
        now,
      );
    const u = ctx.db.prepare(`SELECT ${COLS} FROM users WHERE id = ?`).get(id);
    audit(ctx, req, { action: 'user.create', entity: 'user', entityId: id, after: u });
    res.status(201).json(u);
  });

  r.get('/:id', (req, res) => {
    const u = ctx.db.prepare(`SELECT ${COLS} FROM users WHERE id = ?`).get(req.params.id);
    if (!u) throw notFound('User');
    u.sessions = ctx.db
      .prepare(
        'SELECT id, created_at, user_agent, revoked_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 10',
      )
      .all(u.id);
    res.json(u);
  });

  r.patch('/:id', (req, res) => {
    const before = ctx.db.prepare(`SELECT ${COLS} FROM users WHERE id = ?`).get(req.params.id);
    if (!before) throw notFound('User');
    const b = validate(
      req.body,
      {
        name: str({ min: 1, max: 100 }),
        phone: phone(),
        role: oneOf(ROLES),
        merchant_id: str({ max: 20, nullable: true }),
        courier_id: str({ max: 20, nullable: true }),
        zone: str({ max: 20, nullable: true }),
        active: bool(),
      },
      { partial: true },
    );
    if (b.phone) b.phone = normalisePhone(b.phone);
    if (b.active !== undefined) b.active = b.active ? 1 : 0;
    if (req.params.id === req.user.id && ((b.role && b.role !== 'admin') || b.active === 0))
      throw badRequest('You cannot remove your own admin access');
    checkLinks(ctx, { ...before, ...b });
    const cols = Object.keys(b);
    if (cols.length) {
      ctx.db
        .prepare(
          `UPDATE users SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
        )
        .run(...cols.map((c) => b[c]), ctx.nowIso(), req.params.id);
      if (b.active === 0 || b.role)
        ctx.db
          .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
          .run(ctx.nowIso(), req.params.id);
    }
    const after = ctx.db.prepare(`SELECT ${COLS} FROM users WHERE id = ?`).get(req.params.id);
    audit(ctx, req, {
      action: 'user.update',
      entity: 'user',
      entityId: req.params.id,
      before,
      after,
    });
    res.json(after);
  });

  r.post('/:id/deactivate', (req, res) => {
    if (req.params.id === req.user.id) throw badRequest('You cannot deactivate yourself');
    const info = ctx.db
      .prepare('UPDATE users SET active = 0, updated_at = ? WHERE id = ?')
      .run(ctx.nowIso(), req.params.id);
    if (!info.changes) throw notFound('User');
    ctx.db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(ctx.nowIso(), req.params.id);
    audit(ctx, req, { action: 'user.deactivate', entity: 'user', entityId: req.params.id });
    res.json(publicUser(ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id)));
  });

  // Force a new password: end every session and email a reset link (handbook 34).
  r.post('/:id/force-reset', (req, res) => {
    const u = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!u) throw notFound('User');
    ctx.db
      .prepare('UPDATE users SET must_change_password = 1, updated_at = ? WHERE id = ?')
      .run(ctx.nowIso(), u.id);
    ctx.db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(ctx.nowIso(), u.id);
    const out = forgot(ctx, u.email);
    if (out)
      enqueue(ctx, {
        channel: 'email',
        to: u.email,
        template: 'password_reset',
        payload: { url: `${ctx.config.publicUrl}/reset?token=${out.token}` },
      });
    audit(ctx, req, { action: 'user.force_reset', entity: 'user', entityId: u.id });
    res.json({ ok: true });
  });

  app.use('/api/users', r);
}

function checkLinks(ctx, u) {
  if (['merchant', 'merchant_admin'].includes(u.role)) {
    if (
      !u.merchant_id ||
      !ctx.db.prepare('SELECT 1 FROM merchants WHERE id = ?').get(u.merchant_id)
    )
      throw badRequest('Merchant users need a valid merchant_id');
  }
  if (u.role === 'courier') {
    if (!u.courier_id || !ctx.db.prepare('SELECT 1 FROM couriers WHERE id = ?').get(u.courier_id))
      throw badRequest('Courier users need a valid courier_id');
  }
}
