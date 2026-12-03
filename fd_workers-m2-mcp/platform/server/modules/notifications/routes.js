import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate, str, phone, oneOf, normalisePhone } from '../../lib/validate.js';
import { paged } from '../../lib/paging.js';
import { notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { processOutbox, render } from './service.js';

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'support'));

  r.get('/outbox', (req, res) => {
    const where = [],
      params = [];
    if (req.query.status) {
      where.push('status = ?');
      params.push(String(req.query.status));
    }
    if (req.query.channel) {
      where.push('channel = ?');
      params.push(String(req.query.channel));
    }
    if (req.query.to) {
      where.push('to_addr = ?');
      params.push(String(req.query.to));
    }
    res.json(
      paged(
        ctx.db,
        {
          select: '*',
          from: 'outbox',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: 'id DESC',
        },
        req.query,
      ),
    );
  });

  r.post('/outbox/run', async (_req, res) => res.json(await processOutbox(ctx)));

  r.post('/outbox/:id/retry', (req, res) => {
    const info = ctx.db
      .prepare(
        `UPDATE outbox SET status = 'pending', attempts = 0, next_attempt_at = ? WHERE id = ? AND status = 'failed'`,
      )
      .run(ctx.nowIso(), req.params.id);
    if (!info.changes) throw notFound('Failed message');
    res.json({ ok: true });
  });

  r.get('/templates', (_req, res) =>
    res.json(ctx.db.prepare('SELECT * FROM notification_templates ORDER BY code').all()),
  );
  r.get('/templates/:code', (req, res) => {
    const t = ctx.db
      .prepare('SELECT * FROM notification_templates WHERE code = ?')
      .get(req.params.code);
    if (!t) throw notFound('Template');
    res.json(t);
  });
  r.put('/templates/:code', requireRole('admin'), (req, res) => {
    const before = ctx.db
      .prepare('SELECT * FROM notification_templates WHERE code = ?')
      .get(req.params.code);
    if (!before) throw notFound('Template');
    const b = validate(req.body, {
      subject: str({ max: 200, nullable: true }),
      body: str({ required: true, min: 1, max: 1000 }),
    });
    ctx.db
      .prepare('UPDATE notification_templates SET subject = ?, body = ? WHERE code = ?')
      .run(b.subject ?? before.subject, b.body, req.params.code);
    audit(ctx, req, {
      action: 'template.update',
      entity: 'template',
      entityId: req.params.code,
      before,
      after: b,
    });
    res.json(
      ctx.db.prepare('SELECT * FROM notification_templates WHERE code = ?').get(req.params.code),
    );
  });
  r.post('/templates/:code/preview', (req, res) => {
    const t = ctx.db
      .prepare('SELECT * FROM notification_templates WHERE code = ?')
      .get(req.params.code);
    if (!t) throw notFound('Template');
    res.json({ subject: render(t.subject, req.body ?? {}), body: render(t.body, req.body ?? {}) });
  });

  r.get('/optouts', (_req, res) =>
    res.json(ctx.db.prepare('SELECT * FROM sms_optouts ORDER BY at DESC').all()),
  );
  r.post('/optouts', (req, res) => {
    const b = validate(req.body, {
      phone: phone({ required: true }),
      action: oneOf(['add', 'remove'], { default: 'add' }),
    });
    const p = normalisePhone(b.phone);
    if (b.action === 'remove') ctx.db.prepare('DELETE FROM sms_optouts WHERE phone = ?').run(p);
    else
      ctx.db
        .prepare('INSERT OR IGNORE INTO sms_optouts (phone, at) VALUES (?, ?)')
        .run(p, ctx.nowIso());
    res.json({ phone: p, opted_out: b.action === 'add' });
  });

  app.use('/api/notifications', r);
}
