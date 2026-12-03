import crypto from 'node:crypto';
import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  assertMerchantAccess,
  merchantScope,
} from '../../middleware/auth.js';
import {
  validate,
  str,
  email,
  phone,
  oneOf,
  int,
  bool,
  date,
  normalisePhone,
} from '../../lib/validate.js';
import { notFound, badRequest, conflict } from '../../lib/errors.js';
import { paged, sortClause } from '../../lib/paging.js';
import { nextId } from '../../lib/ids.js';
import { sha256 } from '../../lib/crypto.js';
import { audit } from '../../lib/audit.js';
import { pktDate } from '../../lib/time.js';
import { saveVersion } from '../rate-cards/routes.js';

const ALL_READ = ['admin', 'dispatcher', 'finance', 'support', 'merchant', 'merchant_admin'];
const MAX_KEYS = 5;

export function merchantDetail(ctx, id) {
  const m = ctx.db.prepare('SELECT * FROM merchants WHERE id = ?').get(id);
  if (!m) throw notFound('Merchant');
  m.contract =
    ctx.db
      .prepare(
        `SELECT * FROM contracts WHERE merchant_id = ? AND status = 'active' ORDER BY starts_on DESC LIMIT 1`,
      )
      .get(id) ?? null;
  m.contacts = ctx.db
    .prepare('SELECT * FROM merchant_contacts WHERE merchant_id = ? ORDER BY id')
    .all(id);
  const open = ctx.db
    .prepare(
      `SELECT COALESCE(SUM(total_paisa - credited_paisa - paid_paisa), 0) AS v FROM invoices WHERE merchant_id = ? AND status = 'issued'`,
    )
    .get(id).v;
  m.balance_paisa = open;
  m.over_credit_limit =
    !!m.contract && m.contract.credit_limit_paisa > 0 && open > m.contract.credit_limit_paisa;
  m.stats = ctx.db
    .prepare(
      `SELECT COUNT(*) AS shipments, SUM(status = 'delivered') AS delivered, SUM(status IN ('return_to_origin','returned')) AS returned
    FROM shipments WHERE merchant_id = ?`,
    )
    .get(id);
  return m;
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get('/', requireRole(ALL_READ), (req, res) => {
    const where = [],
      params = [];
    const own = merchantScope(req);
    if (own) {
      where.push('id = ?');
      params.push(own);
    }
    if (req.query.status) {
      where.push('status = ?');
      params.push(String(req.query.status));
    }
    if (req.query.zone) {
      where.push('zone = ?');
      params.push(String(req.query.zone));
    }
    if (req.query.q) {
      where.push('(name LIKE ? OR code LIKE ?)');
      params.push(`%${req.query.q}%`, `%${req.query.q}%`);
    }
    res.json(
      paged(
        ctx.db,
        {
          select: '*',
          from: 'merchants',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: sortClause(req.query.sort, ['name', 'code', 'created_at'], 'name ASC', 'id ASC'),
        },
        req.query,
      ),
    );
  });

  r.get('/:id', requireRole(ALL_READ), (req, res) => {
    assertMerchantAccess(req, req.params.id);
    res.json(merchantDetail(ctx, req.params.id));
  });

  r.post('/', requireRole('admin'), (req, res) => {
    const b = validate(req.body, {
      code: str({ required: true, min: 2, max: 12, pattern: /^[A-Z0-9-]+$/ }),
      name: str({ required: true, min: 1, max: 120 }),
      legal_name: str({ max: 200 }),
      ntn: str({ max: 20 }),
      email: email(),
      phone: phone(),
      address: str({ max: 300 }),
      zone: oneOf(['north', 'south', 'east', 'west', 'central']),
      terms_days: oneOf([7, 15, 30], { default: 15 }),
      discount_bp: int({ min: 0, max: 5000, default: 0 }),
      credit_limit_paisa: int({ min: 0, default: 0 }),
    });
    if (ctx.db.prepare('SELECT 1 FROM merchants WHERE code = ?').get(b.code))
      throw conflict('Merchant code is taken');
    const id = nextId(ctx.db, 'merchants');
    const today = pktDate(ctx.now());
    ctx.db.transaction(() => {
      ctx.db
        .prepare(
          `INSERT INTO merchants (id, code, name, legal_name, ntn, email, phone, address, zone, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
        )
        .run(
          id,
          b.code,
          b.name,
          b.legal_name ?? null,
          b.ntn ?? null,
          b.email ?? null,
          normalisePhone(b.phone) ?? null,
          b.address ?? null,
          b.zone ?? null,
          ctx.nowIso(),
        );
      ctx.db
        .prepare(
          `INSERT INTO contracts (merchant_id, terms_days, credit_limit_paisa, discount_bp, starts_on, status) VALUES (?, ?, ?, ?, ?, 'active')`,
        )
        .run(id, b.terms_days, b.credit_limit_paisa, b.discount_bp, today);
      ctx.db
        .prepare('INSERT INTO rate_cards (id, merchant_id, name) VALUES (?, ?, ?)')
        .run(nextId(ctx.db, 'rate_cards'), id, `${b.name} standard`);
    })();
    saveVersion(ctx, req, id, defaultRateCard(today));
    audit(ctx, req, { action: 'merchant.create', entity: 'merchant', entityId: id, after: b });
    res.status(201).json(merchantDetail(ctx, id));
  });

  r.patch('/:id', requireRole('admin'), (req, res) => {
    const before = ctx.db.prepare('SELECT * FROM merchants WHERE id = ?').get(req.params.id);
    if (!before) throw notFound('Merchant');
    const b = validate(
      req.body,
      {
        name: str({ min: 1, max: 120 }),
        legal_name: str({ max: 200 }),
        ntn: str({ max: 20 }),
        email: email(),
        phone: phone(),
        address: str({ max: 300 }),
        zone: oneOf(['north', 'south', 'east', 'west', 'central']),
        status: oneOf(['active', 'suspended', 'closed']),
      },
      { partial: true },
    );
    if (b.phone) b.phone = normalisePhone(b.phone);
    const cols = Object.keys(b);
    if (cols.length)
      ctx.db
        .prepare(`UPDATE merchants SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
        .run(...cols.map((c) => b[c]), req.params.id);
    audit(ctx, req, {
      action: 'merchant.update',
      entity: 'merchant',
      entityId: req.params.id,
      before,
      after: b,
    });
    res.json(merchantDetail(ctx, req.params.id));
  });

  r.get('/:id/contract', requireRole('admin', 'finance'), (req, res) => {
    res.json(
      ctx.db
        .prepare('SELECT * FROM contracts WHERE merchant_id = ? ORDER BY starts_on DESC')
        .all(req.params.id),
    );
  });

  // A new contract replaces the active one from its start date.
  r.put('/:id/contract', requireRole('admin', 'finance'), (req, res) => {
    if (!ctx.db.prepare('SELECT 1 FROM merchants WHERE id = ?').get(req.params.id))
      throw notFound('Merchant');
    const b = validate(req.body, {
      terms_days: oneOf([7, 15, 30], { required: true }),
      credit_limit_paisa: int({ min: 0, required: true }),
      discount_bp: int({ min: 0, max: 5000, required: true }),
      net_settlement: bool({ default: false }),
      customer_returns: bool({ default: false }),
      starts_on: date({ required: true }),
    });
    if (b.starts_on < pktDate(ctx.now())) throw badRequest('A contract cannot start in the past');
    const before = ctx.db
      .prepare(`SELECT * FROM contracts WHERE merchant_id = ? AND status = 'active'`)
      .all(req.params.id);
    ctx.db.transaction(() => {
      ctx.db
        .prepare(
          `UPDATE contracts SET ends_on = date(?, '-1 day') WHERE merchant_id = ? AND status = 'active' AND ends_on IS NULL AND starts_on < ?`,
        )
        .run(b.starts_on, req.params.id, b.starts_on);
      ctx.db
        .prepare(
          `UPDATE contracts SET status = 'replaced' WHERE merchant_id = ? AND status = 'active' AND starts_on >= ?`,
        )
        .run(req.params.id, b.starts_on);
      ctx.db
        .prepare(
          `INSERT INTO contracts (merchant_id, terms_days, credit_limit_paisa, discount_bp, net_settlement, customer_returns, starts_on, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
        )
        .run(
          req.params.id,
          b.terms_days,
          b.credit_limit_paisa,
          b.discount_bp,
          b.net_settlement ? 1 : 0,
          b.customer_returns ? 1 : 0,
          b.starts_on,
        );
    })();
    audit(ctx, req, {
      action: 'contract.update',
      entity: 'merchant',
      entityId: req.params.id,
      before,
      after: b,
    });
    res.json(
      ctx.db
        .prepare('SELECT * FROM contracts WHERE merchant_id = ? ORDER BY starts_on DESC')
        .all(req.params.id),
    );
  });

  r.get('/:id/contacts', requireRole(ALL_READ), (req, res) => {
    assertMerchantAccess(req, req.params.id);
    res.json(
      ctx.db
        .prepare('SELECT * FROM merchant_contacts WHERE merchant_id = ? ORDER BY id')
        .all(req.params.id),
    );
  });
  r.post('/:id/contacts', requireRole('admin'), (req, res) => {
    const b = validate(req.body, {
      name: str({ required: true, min: 1, max: 100 }),
      email: email(),
      phone: phone(),
      role: str({ max: 60 }),
    });
    const info = ctx.db
      .prepare(
        'INSERT INTO merchant_contacts (merchant_id, name, email, phone, role) VALUES (?, ?, ?, ?, ?)',
      )
      .run(req.params.id, b.name, b.email ?? null, normalisePhone(b.phone) ?? null, b.role ?? null);
    res
      .status(201)
      .json(
        ctx.db.prepare('SELECT * FROM merchant_contacts WHERE id = ?').get(info.lastInsertRowid),
      );
  });
  r.delete('/:id/contacts/:cid', requireRole('admin'), (req, res) => {
    ctx.db
      .prepare('DELETE FROM merchant_contacts WHERE id = ? AND merchant_id = ?')
      .run(req.params.cid, req.params.id);
    res.status(204).end();
  });

  // API keys: shown once at creation, then only the last 4 characters. Handbook section 5.
  const keyRoles = requireRole('admin', 'merchant_admin');
  r.get('/:id/api-keys', keyRoles, (req, res) => {
    assertMerchantAccess(req, req.params.id);
    res.json(
      ctx.db
        .prepare(
          'SELECT id, name, last4, created_at, last_used_at, revoked_at FROM api_keys WHERE merchant_id = ? ORDER BY id',
        )
        .all(req.params.id),
    );
  });
  r.post('/:id/api-keys', keyRoles, (req, res) => {
    assertMerchantAccess(req, req.params.id);
    const b = validate(req.body, { name: str({ required: true, min: 1, max: 60 }) });
    const active = ctx.db
      .prepare('SELECT COUNT(*) AS n FROM api_keys WHERE merchant_id = ? AND revoked_at IS NULL')
      .get(req.params.id).n;
    if (active >= MAX_KEYS)
      throw conflict(`A merchant can have at most ${MAX_KEYS} active API keys`);
    const key = `lm_live_${crypto.randomBytes(24).toString('base64url')}`;
    const info = ctx.db
      .prepare(
        'INSERT INTO api_keys (merchant_id, name, key_hash, last4, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(req.params.id, b.name, sha256(key), key.slice(-4), ctx.nowIso());
    audit(ctx, req, {
      action: 'apikey.create',
      entity: 'merchant',
      entityId: req.params.id,
      after: { key_id: info.lastInsertRowid, name: b.name },
    });
    res.status(201).json({ id: info.lastInsertRowid, name: b.name, key, last4: key.slice(-4) });
  });
  r.delete('/:id/api-keys/:kid', keyRoles, (req, res) => {
    assertMerchantAccess(req, req.params.id);
    const info = ctx.db
      .prepare(
        'UPDATE api_keys SET revoked_at = ? WHERE id = ? AND merchant_id = ? AND revoked_at IS NULL',
      )
      .run(ctx.nowIso(), req.params.kid, req.params.id);
    if (!info.changes) throw notFound('API key');
    audit(ctx, req, {
      action: 'apikey.revoke',
      entity: 'merchant',
      entityId: req.params.id,
      after: { key_id: req.params.kid },
    });
    res.status(204).end();
  });

  app.use('/api/merchants', r);
}

/** Standard rate card for a new merchant. */
export function defaultRateCard(effective_from) {
  const zonesPrice = { north: 0, south: 2000, east: 1000, west: 1000, central: -1000 };
  const steps = [
    [500, 18000],
    [1000, 22000],
    [2000, 26000],
    [5000, 34000],
    [10000, 52000],
    [20000, 85000],
    [30000, 120000],
  ];
  const bands = [];
  for (const [zone, adj] of Object.entries(zonesPrice))
    for (const [g, p] of steps) bands.push({ zone, max_weight_g: g, price_paisa: p + adj });
  return {
    effective_from,
    fuel_bp: 1200,
    cod_bp: 150,
    cod_min_paisa: 3000,
    fragile_paisa: 5000,
    same_day_paisa: 15000,
    bands,
  };
}
