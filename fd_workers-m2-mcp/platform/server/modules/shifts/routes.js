import { router } from '../../lib/http.js';
import { requireAuth, requireRole, assertCourierAccess } from '../../middleware/auth.js';
import { validate, int, time, date, str, arrayOf } from '../../lib/validate.js';
import { notFound, badRequest, conflict, validationError } from '../../lib/errors.js';
import { nextId } from '../../lib/ids.js';
import { paged } from '../../lib/paging.js';
import { audit } from '../../lib/audit.js';
import { isOnShift, leaveDays, shiftSpan } from './service.js';

export function mount(app, ctx) {
  const c = router();
  c.use(requireAuth(ctx));

  c.get('/:id/shifts', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    assertCourierAccess(req, req.params.id);
    res.json(
      ctx.db
        .prepare(
          'SELECT id, weekday, start_time, end_time FROM shifts WHERE courier_id = ? ORDER BY weekday, start_time',
        )
        .all(req.params.id),
    );
  });

  c.put('/:id/shifts', requireRole('admin', 'dispatcher'), (req, res) => {
    if (!ctx.db.prepare('SELECT 1 FROM couriers WHERE id = ?').get(req.params.id))
      throw notFound('Courier');
    const shiftRule = {
      check: (v) => {
        if (!v || typeof v !== 'object') return 'must be an object';
        if (!Number.isInteger(v.weekday) || v.weekday < 0 || v.weekday > 6)
          return 'weekday must be 0 (Sunday) to 6';
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v.start_time ?? ''))
          return 'start_time must be HH:MM';
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v.end_time ?? ''))
          return 'end_time must be HH:MM (midnight is 00:00)';
        if (v.start_time === v.end_time) return 'a shift cannot start and end at the same time';
      },
    };
    const b = validate(req.body, { shifts: arrayOf(shiftRule, { required: true, max: 14 }) });
    for (let d = 0; d < 7; d++) {
      const day = b.shifts
        .filter((s) => s.weekday === d)
        .map(shiftSpan)
        .sort((x, y) => x.start - y.start);
      for (let i = 1; i < day.length; i++)
        if (day[i].start < day[i - 1].end)
          throw validationError({ shifts: `shifts overlap on weekday ${d}` });
    }
    const before = ctx.db
      .prepare('SELECT weekday, start_time, end_time FROM shifts WHERE courier_id = ?')
      .all(req.params.id);
    ctx.db.transaction(() => {
      ctx.db.prepare('DELETE FROM shifts WHERE courier_id = ?').run(req.params.id);
      const ins = ctx.db.prepare(
        'INSERT INTO shifts (courier_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)',
      );
      for (const s of b.shifts) ins.run(req.params.id, s.weekday, s.start_time, s.end_time);
    })();
    audit(ctx, req, {
      action: 'shifts.update',
      entity: 'courier',
      entityId: req.params.id,
      before,
      after: b.shifts,
    });
    res.json(
      ctx.db
        .prepare(
          'SELECT id, weekday, start_time, end_time FROM shifts WHERE courier_id = ? ORDER BY weekday, start_time',
        )
        .all(req.params.id),
    );
  });

  c.get('/:id/on-shift', requireRole('admin', 'dispatcher'), (req, res) => {
    const at = req.query.at ? new Date(String(req.query.at)) : ctx.now();
    if (Number.isNaN(at.getTime())) throw badRequest('at must be a date-time');
    res.json({
      courier_id: req.params.id,
      at: at.toISOString(),
      on_shift: isOnShift(ctx, req.params.id, at),
    });
  });
  app.use('/api/couriers', c);

  const l = router();
  l.use(requireAuth(ctx));

  l.get('/', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    const where = [],
      params = [];
    if (req.user.role === 'courier') {
      where.push('l.courier_id = ?');
      params.push(req.user.courier_id);
    } else if (req.query.courier_id) {
      where.push('l.courier_id = ?');
      params.push(String(req.query.courier_id));
    }
    if (req.query.status) {
      where.push('l.status = ?');
      params.push(String(req.query.status));
    }
    if (req.query.from) {
      where.push('l.to_date >= ?');
      params.push(String(req.query.from));
    }
    if (req.query.to) {
      where.push('l.from_date <= ?');
      params.push(String(req.query.to));
    }
    res.json(
      paged(
        ctx.db,
        {
          select: 'l.*, c.name AS courier_name, c.leave_used_days, c.leave_allowance_days',
          from: 'leave_requests l JOIN couriers c ON c.id = l.courier_id',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: 'l.from_date DESC, l.id DESC',
        },
        req.query,
      ),
    );
  });

  l.post('/', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    const b = validate(req.body, {
      courier_id: str({ max: 20 }),
      from_date: date({ required: true }),
      to_date: date({ required: true }),
      reason: str({ max: 300 }),
    });
    const courierId = req.user.role === 'courier' ? req.user.courier_id : b.courier_id;
    const courier = ctx.db.prepare('SELECT * FROM couriers WHERE id = ?').get(courierId ?? '');
    if (!courier) throw badRequest('courier_id is required');
    if (b.to_date < b.from_date)
      throw validationError({ to_date: 'must be on or after from_date' });
    const overlap = ctx.db
      .prepare(
        `SELECT 1 FROM leave_requests WHERE courier_id = ? AND status IN ('pending','approved') AND from_date <= ? AND to_date >= ?`,
      )
      .get(courierId, b.to_date, b.from_date);
    if (overlap) throw conflict('This leave overlaps another request');
    const days = leaveDays(ctx, b.from_date, b.to_date);
    if (days === 0) throw validationError({ to_date: 'the range has no working days' });
    const id = nextId(ctx.db, 'leave_requests');
    ctx.db
      .prepare(
        `INSERT INTO leave_requests (id, courier_id, from_date, to_date, days, reason, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(id, courierId, b.from_date, b.to_date, days, b.reason ?? null, ctx.nowIso());
    res.status(201).json(ctx.db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id));
  });

  const decide = (status) => (req, res) => {
    const lv = ctx.db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(req.params.id);
    if (!lv) throw notFound('Leave request');
    if (lv.status !== 'pending') throw conflict(`This request is already ${lv.status}`);
    const courier = ctx.db.prepare('SELECT * FROM couriers WHERE id = ?').get(lv.courier_id);
    ctx.db.transaction(() => {
      const info = ctx.db
        .prepare(
          `UPDATE leave_requests SET status = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'`,
        )
        .run(status, req.user.id, ctx.nowIso(), lv.id);
      if (!info.changes) throw conflict('This request was decided by someone else');
      if (status === 'approved') {
        if (courier.leave_used_days + lv.days > courier.leave_allowance_days)
          throw conflict('Not enough leave allowance left');
        ctx.db
          .prepare('UPDATE couriers SET leave_used_days = leave_used_days + ? WHERE id = ?')
          .run(lv.days, lv.courier_id);
      }
    })();
    audit(ctx, req, {
      action: `leave.${status}`,
      entity: 'leave',
      entityId: lv.id,
      before: { status: lv.status },
      after: { status, days: lv.days },
    });
    res.json(ctx.db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(lv.id));
  };
  l.post('/:id/approve', requireRole('admin', 'dispatcher'), decide('approved'));
  l.post('/:id/reject', requireRole('admin', 'dispatcher'), decide('rejected'));

  l.post('/:id/cancel', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    const lv = ctx.db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(req.params.id);
    if (!lv) throw notFound('Leave request');
    assertCourierAccess(req, lv.courier_id);
    if (!['pending', 'approved'].includes(lv.status))
      throw conflict(`This request is ${lv.status}`);
    ctx.db.transaction(() => {
      ctx.db
        .prepare(
          `UPDATE leave_requests SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE id = ?`,
        )
        .run(req.user.id, ctx.nowIso(), lv.id);
      if (lv.status === 'approved')
        ctx.db
          .prepare('UPDATE couriers SET leave_used_days = leave_used_days - ? WHERE id = ?')
          .run(lv.days, lv.courier_id);
    })();
    res.json(ctx.db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(lv.id));
  });
  app.use('/api/leave', l);
}
