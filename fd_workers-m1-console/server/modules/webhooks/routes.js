import crypto from 'node:crypto';
import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
  isMerchant,
} from '../../middleware/auth.js';
import { validate, str, arrayOf, oneOf } from '../../lib/validate.js';
import { notFound, badRequest, HttpError } from '../../lib/errors.js';
import { nextId } from '../../lib/ids.js';
import { paged } from '../../lib/paging.js';
import { audit } from '../../lib/audit.js';
import { EVENTS, send, sign, processDeliveries } from './service.js';
import { assertPublicUrl } from './net.js';

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  const getHook = (req) => {
    const h = ctx.db.prepare('SELECT * FROM webhooks WHERE id = ?').get(req.params.id);
    if (!h) throw notFound('Webhook');
    assertMerchantAccess(req, h.merchant_id);
    return h;
  };
  const shape = (h) => ({
    ...h,
    secret: undefined,
    secret_last4: h.secret.slice(-4),
    events: h.events.split(','),
    active: !!h.active,
  });

  r.get('/', requireRole('admin', 'merchant_admin'), (req, res) => {
    const own = merchantScope(req) ?? req.query.merchant_id;
    const rows = own
      ? ctx.db.prepare('SELECT * FROM webhooks WHERE merchant_id = ? ORDER BY created_at').all(own)
      : ctx.db.prepare('SELECT * FROM webhooks ORDER BY created_at').all();
    res.json(rows.map(shape));
  });

  r.post('/', requireRole('admin', 'merchant_admin'), async (req, res) => {
    const b = validate(req.body, {
      merchant_id: str({ max: 20 }),
      url: str({ required: true, max: 500 }),
      events: arrayOf(oneOf([...EVENTS, '*']), { required: true, min: 1 }),
    });
    const merchantId = isMerchant(req.user) ? req.user.merchant_id : b.merchant_id;
    if (!merchantId) throw badRequest('merchant_id is required');
    try {
      await assertPublicUrl(ctx, b.url);
    } catch (e) {
      throw new HttpError(422, 'url_refused', e.message);
    }
    const id = nextId(ctx.db, 'webhooks');
    const secret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
    ctx.db
      .prepare(
        'INSERT INTO webhooks (id, merchant_id, url, secret, events, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
      )
      .run(id, merchantId, b.url, secret, b.events.join(','), ctx.nowIso());
    audit(ctx, req, {
      action: 'webhook.create',
      entity: 'webhook',
      entityId: id,
      after: { url: b.url, events: b.events },
    });
    res
      .status(201)
      .json({ ...shape(ctx.db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id)), secret });
  });

  r.delete('/:id', requireRole('admin', 'merchant_admin'), (req, res) => {
    const h = getHook(req);
    ctx.db.prepare('UPDATE webhooks SET active = 0 WHERE id = ?').run(h.id);
    audit(ctx, req, { action: 'webhook.disable', entity: 'webhook', entityId: h.id });
    res.status(204).end();
  });

  // "Send test event": same URL rules as real deliveries.
  r.post('/:id/test', requireRole('admin', 'merchant_admin'), async (req, res) => {
    const h = getHook(req);
    const body = JSON.stringify({
      event: 'test',
      created_at: ctx.nowIso(),
      data: { message: 'Hello from Last Mile' },
    });
    // Same URL rules as real deliveries: the host is resolved and private addresses are refused.
    try {
      await assertPublicUrl(ctx, h.url);
    } catch (e) {
      throw new HttpError(422, 'url_refused', e.message);
    }
    try {
      const status = (
        await ctx.fetch(h.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'LastMile-Webhooks/7',
            'X-LM-Event': 'test',
            'X-LM-Signature': sign(h.secret, body),
          },
          body,
          redirect: 'manual',
          signal: AbortSignal.timeout(5000),
        })
      ).status;
      res.json({ ok: status >= 200 && status < 300, status });
    } catch (e) {
      res.status(422).json({ error: { code: 'delivery_failed', message: e.message } });
    }
  });

  r.get('/:id/deliveries', requireRole('admin', 'merchant_admin'), (req, res) => {
    const h = getHook(req);
    res.json(
      paged(
        ctx.db,
        {
          select: 'id, event, status, attempts, response_code, next_attempt_at, created_at',
          from: 'webhook_deliveries',
          where: 'WHERE webhook_id = ?',
          params: [h.id],
          order: 'id DESC',
        },
        req.query,
      ),
    );
  });

  r.post('/deliveries/:did/replay', requireRole('admin', 'merchant_admin'), (req, res) => {
    const d = ctx.db
      .prepare(
        'SELECT d.*, w.merchant_id, w.active FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id WHERE d.id = ?',
      )
      .get(req.params.did);
    if (!d) throw notFound('Delivery');
    assertMerchantAccess(req, d.merchant_id);
    if (!d.active) throw badRequest('The webhook is disabled');
    if (d.status === 'pending') throw badRequest('This delivery is still being tried');
    const now = ctx.nowIso();
    const info = ctx.db
      .prepare(
        `INSERT INTO webhook_deliveries (webhook_id, event, body, status, attempts, next_attempt_at, created_at) VALUES (?, ?, ?, 'pending', 0, ?, ?)`,
      )
      .run(d.webhook_id, d.event, d.body, now, now);
    res.status(201).json({ id: info.lastInsertRowid, replay_of: d.id });
  });

  r.post('/deliveries/run', requireRole('admin'), async (_req, res) =>
    res.json(await processDeliveries(ctx)),
  );

  app.use('/api/webhooks', r);
}
