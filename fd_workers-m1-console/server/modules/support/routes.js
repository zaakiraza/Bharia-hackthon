import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
  isMerchant,
  isStaff,
} from '../../middleware/auth.js';
import { validate, str, oneOf, bool, arrayOf } from '../../lib/validate.js';
import { notFound, badRequest, conflict } from '../../lib/errors.js';
import { paged, sortClause } from '../../lib/paging.js';
import { audit } from '../../lib/audit.js';
import { nextId } from '../../lib/ids.js';
import { slaDue, slaState } from './service.js';

const READ = ['admin', 'support', 'dispatcher', 'merchant', 'merchant_admin'];
const CATEGORIES = ['general', 'delivery', 'damage', 'cod', 'billing', 'api', 'other'];

export function ticketDetail(ctx, req, id) {
  const t = ctx.db
    .prepare(
      'SELECT t.*, m.name AS merchant_name FROM tickets t LEFT JOIN merchants m ON m.id = t.merchant_id WHERE t.id = ?',
    )
    .get(id);
  if (!t) throw notFound('Ticket');
  assertMerchantAccess(req, t.merchant_id);
  const staff = isStaff(req.user);
  t.messages = ctx.db
    .prepare(
      `SELECT tm.id, tm.body, tm.internal, tm.created_at, tm.author_id, u.name AS author_name, u.role AS author_role
    FROM ticket_messages tm LEFT JOIN users u ON u.id = tm.author_id WHERE tm.ticket_id = ? ${staff ? '' : 'AND tm.internal = 0'} ORDER BY tm.id`,
    )
    .all(id)
    .map((m) => ({
      ...m,
      internal: !!m.internal,
      attachments: ctx.db
        .prepare(
          'SELECT f.id, f.original_name, f.mime, f.size FROM message_attachments ma JOIN files f ON f.id = ma.file_id WHERE ma.message_id = ?',
        )
        .all(m.id),
    }));
  t.sla = slaState(ctx, t);
  t.escalated = !!t.escalated;
  return t;
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get('/', requireRole(READ), (req, res) => {
    const where = [],
      params = [];
    const own = merchantScope(req);
    if (own) {
      where.push('t.merchant_id = ?');
      params.push(own);
    } else if (req.query.merchant_id) {
      where.push('t.merchant_id = ?');
      params.push(String(req.query.merchant_id));
    }
    if (req.query.status) {
      const v = String(req.query.status).split(',');
      where.push(`t.status IN (${v.map(() => '?').join(',')})`);
      params.push(...v);
    }
    if (req.query.assignee_id) {
      where.push('t.assignee_id = ?');
      params.push(String(req.query.assignee_id));
    }
    if (req.query.priority) {
      where.push('t.priority = ?');
      params.push(String(req.query.priority));
    }
    if (req.query.q) {
      where.push('(t.subject LIKE ? OR t.shipment_id = ?)');
      params.push(`%${req.query.q}%`, String(req.query.q).toUpperCase());
    }
    if (req.query.breached === 'true') {
      where.push('t.first_response_at IS NULL AND t.first_response_due < ?');
      params.push(ctx.nowIso());
    }
    const out = paged(
      ctx.db,
      {
        select: 't.*, m.name AS merchant_name',
        from: 'tickets t LEFT JOIN merchants m ON m.id = t.merchant_id',
        where: where.length ? `WHERE ${where.join(' AND ')}` : '',
        params,
        order: sortClause(
          req.query.sort,
          ['created_at', 'first_response_due', 'resolution_due', 'priority'],
          't.created_at DESC',
          't.id DESC',
        ),
      },
      req.query,
    );
    out.items = out.items.map((t) => ({ ...t, escalated: !!t.escalated, sla: slaState(ctx, t) }));
    res.json(out);
  });

  r.post('/', requireRole(READ), (req, res) => {
    const b = validate(req.body, {
      merchant_id: str({ max: 20 }),
      shipment_id: str({ max: 20 }),
      subject: str({ required: true, min: 3, max: 150 }),
      category: oneOf(CATEGORIES, { default: 'general' }),
      priority: oneOf(['low', 'normal', 'high', 'urgent'], { default: 'normal' }),
      body: str({ required: true, min: 1, max: 5000 }),
    });
    let merchantId = isMerchant(req.user) ? req.user.merchant_id : (b.merchant_id ?? null);
    if (b.shipment_id) {
      const s = ctx.db.prepare('SELECT merchant_id FROM shipments WHERE id = ?').get(b.shipment_id);
      if (!s) throw badRequest('Unknown shipment');
      if (merchantId && s.merchant_id !== merchantId)
        throw badRequest('That shipment belongs to another merchant');
      merchantId = s.merchant_id;
    }
    const now = ctx.now();
    const id = nextId(ctx.db, 'tickets');
    const number = Number(id.split('-')[1]);
    const due = slaDue(ctx, now);
    ctx.db.transaction(() => {
      ctx.db
        .prepare(
          `INSERT INTO tickets (id, number, merchant_id, shipment_id, subject, category, status, priority, created_by, created_at, first_response_due, resolution_due)
        VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          number,
          merchantId,
          b.shipment_id ?? null,
          b.subject,
          b.category,
          b.priority,
          req.user.id,
          now.toISOString(),
          due.first_response_due,
          due.resolution_due,
        );
      ctx.db
        .prepare(
          'INSERT INTO ticket_messages (ticket_id, author_id, body, internal, created_at) VALUES (?, ?, ?, 0, ?)',
        )
        .run(id, req.user.id, b.body, now.toISOString());
    })();
    res.status(201).json(ticketDetail(ctx, req, id));
  });

  r.get('/:id', requireRole(READ), (req, res) => res.json(ticketDetail(ctx, req, req.params.id)));

  r.patch('/:id', requireRole('admin', 'support'), (req, res) => {
    const before = ticketDetail(ctx, req, req.params.id);
    const b = validate(
      req.body,
      {
        status: oneOf(['open', 'pending', 'resolved', 'closed']),
        priority: oneOf(['low', 'normal', 'high', 'urgent']),
        assignee_id: str({ max: 20, nullable: true }),
        category: oneOf(CATEGORIES),
      },
      { partial: true },
    );
    if (b.assignee_id) {
      const u = ctx.db
        .prepare('SELECT role FROM users WHERE id = ? AND active = 1')
        .get(b.assignee_id);
      if (!u || !['admin', 'support'].includes(u.role))
        throw badRequest('Tickets can be assigned to support staff only');
    }
    const set = { ...b };
    if (b.status === 'resolved' && !before.resolved_at) set.resolved_at = ctx.nowIso();
    if (b.status === 'open' && before.resolved_at) set.resolved_at = null;
    const cols = Object.keys(set);
    if (cols.length)
      ctx.db
        .prepare(`UPDATE tickets SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
        .run(...cols.map((c) => set[c]), req.params.id);
    audit(ctx, req, {
      action: 'ticket.update',
      entity: 'ticket',
      entityId: req.params.id,
      before: { status: before.status, priority: before.priority, assignee_id: before.assignee_id },
      after: b,
    });
    res.json(ticketDetail(ctx, req, req.params.id));
  });

  r.post('/:id/messages', requireRole(READ), (req, res) => {
    const t = ticketDetail(ctx, req, req.params.id);
    if (t.status === 'closed') throw conflict('This ticket is closed');
    const b = validate(req.body, {
      body: str({ required: true, min: 1, max: 5000 }),
      internal: bool({ default: false }),
      file_ids: arrayOf(str({ max: 20 }), { max: 3 }),
    });
    const staff = isStaff(req.user);
    if (b.internal && !staff) throw badRequest('Only staff can add internal notes');
    for (const fid of b.file_ids ?? []) {
      const f = ctx.db.prepare('SELECT * FROM files WHERE id = ?').get(fid);
      // Only a fresh upload, or a file already on this ticket: never another ticket's or record's file.
      if (!f || (f.owner_type && !(f.owner_type === 'ticket' && f.owner_id === t.id)))
        throw badRequest(`File ${fid} cannot be attached`);
    }
    const now = ctx.nowIso();
    ctx.db
      .prepare(
        'INSERT INTO ticket_messages (ticket_id, author_id, body, internal, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(t.id, req.user.id, b.body, b.internal ? 1 : 0, now);
    const msgId = ctx.db
      .prepare('SELECT MAX(id) AS id FROM ticket_messages WHERE ticket_id = ?')
      .get(t.id).id;
    for (const fid of b.file_ids ?? []) {
      ctx.db
        .prepare('INSERT OR IGNORE INTO message_attachments (message_id, file_id) VALUES (?, ?)')
        .run(msgId, fid);
      ctx.db
        .prepare(`UPDATE files SET owner_type = 'ticket', owner_id = ? WHERE id = ?`)
        .run(t.id, fid);
    }
    if (staff && !b.internal && !t.first_response_at)
      ctx.db.prepare('UPDATE tickets SET first_response_at = ? WHERE id = ?').run(now, t.id);
    if (!staff && t.status === 'pending')
      ctx.db.prepare(`UPDATE tickets SET status = 'open' WHERE id = ?`).run(t.id);
    if (staff && !b.internal && t.status === 'open')
      ctx.db.prepare(`UPDATE tickets SET status = 'pending' WHERE id = ?`).run(t.id);
    res.status(201).json(ticketDetail(ctx, req, t.id));
  });

  r.post('/:id/escalate', requireRole('admin', 'support'), (req, res) => {
    const t = ticketDetail(ctx, req, req.params.id);
    if (t.escalated) throw conflict('Already escalated');
    ctx.db.prepare(`UPDATE tickets SET escalated = 1, priority = 'urgent' WHERE id = ?`).run(t.id);
    ctx.db
      .prepare(
        'INSERT INTO ticket_messages (ticket_id, author_id, body, internal, created_at) VALUES (?, ?, ?, 1, ?)',
      )
      .run(
        t.id,
        req.user.id,
        `Escalated: ${String(req.body?.reason ?? 'no reason given').slice(0, 500)}`,
        ctx.nowIso(),
      );
    audit(ctx, req, { action: 'ticket.escalate', entity: 'ticket', entityId: t.id });
    res.json(ticketDetail(ctx, req, t.id));
  });

  app.use('/api/tickets', r);
}
