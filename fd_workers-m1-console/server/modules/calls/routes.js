// Call log and canned replies (handbook 38).
import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate, str, oneOf, phone, normalisePhone } from '../../lib/validate.js';
import { badRequest, notFound, conflict } from '../../lib/errors.js';
import { paged } from '../../lib/paging.js';
import { pktParts, timeToMinutes } from '../../lib/time.js';
import { render } from '../notifications/service.js';

export function inBusinessHours(ctx, iso) {
  const st = ctx.settings();
  const p = pktParts(iso);
  return (
    ctx.calendar().isWorkingDay(p.date) &&
    p.minutes >= timeToMinutes(st.business_open) &&
    p.minutes < timeToMinutes(st.business_close)
  );
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'support'));

  r.get('/', (req, res) => {
    const where = [];
    const params = [];
    if (req.query.phone) {
      where.push('c.phone = ?');
      params.push(normalisePhone(String(req.query.phone)));
    }
    for (const k of ['shipment_id', 'ticket_id', 'outcome', 'agent_id']) {
      if (req.query[k]) {
        where.push(`c.${k} = ?`);
        params.push(String(req.query[k]));
      }
    }
    if (req.query.callbacks === 'due') {
      where.push(`c.outcome = 'callback' AND c.callback_done_at IS NULL AND c.callback_at <= ?`);
      params.push(ctx.nowIso());
    }
    res.json(
      paged(
        ctx.db,
        {
          select: 'c.*, u.name AS agent_name',
          from: 'calls c LEFT JOIN users u ON u.id = c.agent_id',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: 'c.at DESC, c.id DESC',
        },
        req.query,
      ),
    );
  });

  r.post('/', (req, res) => {
    const b = validate(req.body, {
      direction: oneOf(['in', 'out'], { required: true }),
      phone: phone({ required: true }),
      shipment_id: str({ max: 20 }),
      ticket_id: str({ max: 20 }),
      outcome: oneOf(['resolved', 'callback', 'no_answer', 'escalated'], { required: true }),
      callback_at: str({ max: 40 }),
      notes: str({ max: 2000 }),
    });
    if (b.shipment_id && !ctx.db.prepare('SELECT 1 FROM shipments WHERE id = ?').get(b.shipment_id))
      throw badRequest('Unknown shipment');
    if (b.ticket_id && !ctx.db.prepare('SELECT 1 FROM tickets WHERE id = ?').get(b.ticket_id))
      throw badRequest('Unknown ticket');
    if (b.outcome === 'callback') {
      const t = Date.parse(b.callback_at ?? '');
      if (Number.isNaN(t) || t <= ctx.now().getTime())
        throw badRequest('A callback needs a time in the future');
      if (!inBusinessHours(ctx, new Date(t).toISOString()))
        throw badRequest(
          'Callbacks must be within business hours (09:00 to 18:00 PKT on working days)',
        );
      b.callback_at = new Date(t).toISOString();
    } else b.callback_at = null;
    const info = ctx.db
      .prepare(
        'INSERT INTO calls (direction, phone, shipment_id, ticket_id, outcome, callback_at, notes, agent_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        b.direction,
        normalisePhone(b.phone),
        b.shipment_id ?? null,
        b.ticket_id ?? null,
        b.outcome,
        b.callback_at,
        b.notes ?? null,
        req.user.id,
        ctx.nowIso(),
      );
    res
      .status(201)
      .json(ctx.db.prepare('SELECT * FROM calls WHERE id = ?').get(info.lastInsertRowid));
  });

  r.post('/:id/callback-done', (req, res) => {
    const c = ctx.db.prepare('SELECT * FROM calls WHERE id = ?').get(req.params.id);
    if (!c) throw notFound('Call');
    if (c.outcome !== 'callback' || c.callback_done_at)
      throw conflict('No open callback on this call');
    ctx.db.prepare('UPDATE calls SET callback_done_at = ? WHERE id = ?').run(ctx.nowIso(), c.id);
    res.json(ctx.db.prepare('SELECT * FROM calls WHERE id = ?').get(c.id));
  });

  r.get('/lookup', (req, res) => {
    const p = normalisePhone(String(req.query.phone ?? ''));
    if (!/^03\d{9}$/.test(p)) throw badRequest('phone must be a mobile number');
    res.json({
      phone: p,
      shipments: ctx.db
        .prepare(
          `SELECT id, status, merchant_id, promised_date FROM shipments WHERE recipient_phone = ? ORDER BY created_at DESC LIMIT 10`,
        )
        .all(p),
      calls: ctx.db.prepare('SELECT * FROM calls WHERE phone = ? ORDER BY at DESC LIMIT 10').all(p),
      opted_out: !!ctx.db.prepare('SELECT 1 FROM sms_optouts WHERE phone = ?').get(p),
    });
  });

  app.use('/api/calls', r);

  const m = router();
  m.use(requireAuth(ctx), requireRole('admin', 'support'));
  m.get('/', (_req, res) =>
    res.json(ctx.db.prepare('SELECT * FROM canned_replies ORDER BY category, title').all()),
  );
  m.post('/', (req, res) => {
    const b = validate(req.body, {
      title: str({ required: true, min: 2, max: 80 }),
      body: str({ required: true, min: 2, max: 2000 }),
      category: str({ max: 40 }),
    });
    if (ctx.db.prepare('SELECT 1 FROM canned_replies WHERE title = ?').get(b.title))
      throw conflict('A reply with this title exists');
    const info = ctx.db
      .prepare(
        'INSERT INTO canned_replies (title, body, category, created_by, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(b.title, b.body, b.category ?? null, req.user.id, ctx.nowIso());
    res
      .status(201)
      .json(ctx.db.prepare('SELECT * FROM canned_replies WHERE id = ?').get(info.lastInsertRowid));
  });
  m.put('/:id', (req, res) => {
    const b = validate(
      req.body,
      {
        title: str({ min: 2, max: 80 }),
        body: str({ min: 2, max: 2000 }),
        category: str({ max: 40, nullable: true }),
      },
      { partial: true },
    );
    const row = ctx.db.prepare('SELECT * FROM canned_replies WHERE id = ?').get(req.params.id);
    if (!row) throw notFound('Canned reply');
    const next = { ...row, ...b };
    ctx.db
      .prepare(
        'UPDATE canned_replies SET title = ?, body = ?, category = ?, updated_at = ? WHERE id = ?',
      )
      .run(next.title, next.body, next.category, ctx.nowIso(), row.id);
    res.json(ctx.db.prepare('SELECT * FROM canned_replies WHERE id = ?').get(row.id));
  });
  m.delete('/:id', (req, res) => {
    ctx.db.prepare('DELETE FROM canned_replies WHERE id = ?').run(req.params.id);
    res.status(204).end();
  });
  // Fill a reply's placeholders from a ticket.
  m.get('/:id/render', (req, res) => {
    const row = ctx.db.prepare('SELECT * FROM canned_replies WHERE id = ?').get(req.params.id);
    if (!row) throw notFound('Canned reply');
    const t = req.query.ticket_id
      ? ctx.db
          .prepare(
            `SELECT t.*, m.name AS merchant_name, s.promised_date, s.next_attempt_date FROM tickets t LEFT JOIN merchants m ON m.id = t.merchant_id LEFT JOIN shipments s ON s.id = t.shipment_id WHERE t.id = ?`,
          )
          .get(String(req.query.ticket_id))
      : null;
    res.json({
      body: render(row.body, {
        shipment: t?.shipment_id ?? '',
        merchant: t?.merchant_name ?? '',
        promised_date: t?.next_attempt_date ?? t?.promised_date ?? '',
      }),
    });
  });
  app.use('/api/canned-replies', m);
}
