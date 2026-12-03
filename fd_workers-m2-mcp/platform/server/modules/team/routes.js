// Merchant teams managed by a merchant_admin (handbook 35).
import crypto from 'node:crypto';
import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate, str, email, phone, normalisePhone } from '../../lib/validate.js';
import { notFound, conflict, badRequest } from '../../lib/errors.js';
import { nextId } from '../../lib/ids.js';
import { hashPassword } from '../../lib/crypto.js';
import { audit } from '../../lib/audit.js';
import { forgot } from '../auth/service.js';
import { enqueue } from '../notifications/service.js';

export const MAX_TEAM = 20;

function invite(ctx, user, merchantName) {
  const out = forgot(ctx, user.email);
  if (out) {
    enqueue(ctx, {
      channel: 'email',
      to: user.email,
      template: 'team_invite',
      payload: { merchant: merchantName, url: `${ctx.config.publicUrl}/reset?token=${out.token}` },
    });
  }
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('merchant_admin'));
  const COLS = 'id, email, name, phone, role, active, created_at';

  r.get('/', (req, res) => {
    res.json(
      ctx.db
        .prepare(`SELECT ${COLS} FROM users WHERE merchant_id = ? ORDER BY role DESC, name`)
        .all(req.user.merchant_id),
    );
  });

  r.post('/', (req, res) => {
    const b = validate(req.body, {
      email: email({ required: true }),
      name: str({ required: true, min: 1, max: 100 }),
      phone: phone(),
    });
    const active = ctx.db
      .prepare(`SELECT COUNT(*) n FROM users WHERE merchant_id = ? AND active = 1`)
      .get(req.user.merchant_id).n;
    if (active >= MAX_TEAM)
      throw conflict(`A merchant team can have at most ${MAX_TEAM} active users`);
    if (ctx.db.prepare('SELECT 1 FROM users WHERE email = ?').get(b.email))
      throw conflict('A user with this email already exists');
    const id = nextId(ctx.db, 'users');
    const now = ctx.nowIso();
    ctx.db
      .prepare(
        `INSERT INTO users (id, email, name, phone, password_hash, role, merchant_id, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'merchant', ?, 1, ?, ?)`,
      )
      .run(
        id,
        b.email,
        b.name,
        normalisePhone(b.phone) ?? null,
        hashPassword(crypto.randomBytes(24).toString('hex')),
        req.user.merchant_id,
        now,
        now,
      );
    const m = ctx.db.prepare('SELECT name FROM merchants WHERE id = ?').get(req.user.merchant_id);
    const u = ctx.db.prepare(`SELECT ${COLS} FROM users WHERE id = ?`).get(id);
    invite(ctx, u, m.name);
    audit(ctx, req, {
      action: 'team.add',
      entity: 'user',
      entityId: id,
      after: { email: b.email, merchant_id: req.user.merchant_id },
    });
    res.status(201).json(u);
  });

  const member = (req) => {
    const u = ctx.db
      .prepare(`SELECT * FROM users WHERE id = ? AND merchant_id = ?`)
      .get(req.params.id, req.user.merchant_id);
    if (!u) throw notFound('Team member');
    if (u.role !== 'merchant') throw badRequest('Only merchant users can be managed here');
    return u;
  };

  r.post('/:id/deactivate', (req, res) => {
    const u = member(req);
    ctx.db
      .prepare('UPDATE users SET active = 0, updated_at = ? WHERE id = ?')
      .run(ctx.nowIso(), u.id);
    ctx.db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(ctx.nowIso(), u.id);
    audit(ctx, req, { action: 'team.deactivate', entity: 'user', entityId: u.id });
    res.json(ctx.db.prepare(`SELECT ${COLS} FROM users WHERE id = ?`).get(u.id));
  });

  r.post('/:id/invite', (req, res) => {
    const u = member(req);
    if (!u.active) throw conflict('This user is deactivated');
    invite(
      ctx,
      u,
      ctx.db.prepare('SELECT name FROM merchants WHERE id = ?').get(req.user.merchant_id).name,
    );
    res.json({ ok: true });
  });

  app.use('/api/team', r);
}
