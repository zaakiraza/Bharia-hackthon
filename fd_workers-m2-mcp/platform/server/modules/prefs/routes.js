import { router } from '../../lib/http.js';
import { requireAuth, requireRole, assertMerchantAccess } from '../../middleware/auth.js';
import { validate, bool, str, oneOf } from '../../lib/validate.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { KINDS, prefsFor } from './service.js';

const EMAIL = /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/;

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'merchant_admin'));
  r.get('/:merchantId', (req, res) => {
    assertMerchantAccess(req, req.params.merchantId);
    if (!ctx.db.prepare('SELECT 1 FROM merchants WHERE id = ?').get(req.params.merchantId))
      throw notFound('Merchant');
    res.json(prefsFor(ctx, req.params.merchantId));
  });
  r.put('/:merchantId/:kind', (req, res) => {
    assertMerchantAccess(req, req.params.merchantId);
    if (!KINDS.includes(req.params.kind))
      throw badRequest(`kind must be one of: ${KINDS.join(', ')}`);
    const b = validate(req.body, {
      enabled: bool({ required: true }),
      recipients: str({ max: 500, nullable: true }),
    });
    let list = null;
    if (b.recipients) {
      const parts = b.recipients
        .split(',')
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);
      if (parts.length > 5) throw badRequest('At most 5 addresses');
      for (const x of parts) if (!EMAIL.test(x)) throw badRequest(`${x} is not an email address`);
      list = parts.join(',');
    }
    ctx.db
      .prepare(
        `INSERT INTO merchant_email_prefs (merchant_id, kind, enabled, recipients, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(merchant_id, kind) DO UPDATE SET enabled = excluded.enabled, recipients = excluded.recipients, updated_at = excluded.updated_at`,
      )
      .run(req.params.merchantId, req.params.kind, b.enabled ? 1 : 0, list, ctx.nowIso());
    audit(ctx, req, {
      action: 'email_prefs.update',
      entity: 'merchant',
      entityId: req.params.merchantId,
      after: { kind: req.params.kind, enabled: b.enabled, recipients: list },
    });
    res.json(prefsFor(ctx, req.params.merchantId));
  });
  app.use('/api/email-prefs', r);
}
