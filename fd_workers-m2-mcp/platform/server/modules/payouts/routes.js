import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate, date, str } from '../../lib/validate.js';
import { notFound, conflict } from '../../lib/errors.js';
import { paged } from '../../lib/paging.js';
import { audit } from '../../lib/audit.js';
import { createRun, payoutFor } from './service.js';
import { weekStart, pktDate } from '../../lib/time.js';

export function runDetail(ctx, id) {
  const run = ctx.db.prepare('SELECT * FROM payout_runs WHERE id = ?').get(id);
  if (!run) throw notFound('Payout run');
  run.lines = ctx.db
    .prepare(
      'SELECT l.*, c.name AS courier_name, c.zone FROM payout_lines l JOIN couriers c ON c.id = l.courier_id WHERE l.run_id = ? ORDER BY c.name, l.id',
    )
    .all(id);
  run.total_paisa = run.lines.reduce((t, l) => t + l.total_paisa, 0);
  return run;
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'finance'));
  r.get('/runs', (req, res) => {
    res.json(
      paged(
        ctx.db,
        {
          select: `r.*, (SELECT COUNT(*) FROM payout_lines WHERE run_id = r.id) AS couriers, (SELECT COALESCE(SUM(total_paisa),0) FROM payout_lines WHERE run_id = r.id) AS total_paisa`,
          from: 'payout_runs r',
          order: 'r.week_start DESC, r.id DESC',
        },
        req.query,
      ),
    );
  });
  r.post('/runs', (req, res) => {
    const b = validate(req.body, { week_start: date({ required: true }) });
    const id = createRun(ctx, req, b.week_start);
    audit(ctx, req, {
      action: 'payout.create',
      entity: 'payout_run',
      entityId: id,
      after: { week_start: b.week_start },
    });
    res.status(201).json(runDetail(ctx, id));
  });
  r.get('/runs/:id', (req, res) => res.json(runDetail(ctx, req.params.id)));
  r.post('/runs/:id/approve', (req, res) => {
    const run = runDetail(ctx, req.params.id);
    if (run.status !== 'draft') throw conflict('This run is already approved');
    if (run.created_by === req.user.id)
      throw conflict('A payout run must be approved by someone other than its creator');
    ctx.db
      .prepare(`UPDATE payout_runs SET status = 'approved', approved_by = ? WHERE id = ?`)
      .run(req.user.id, run.id);
    audit(ctx, req, {
      action: 'payout.approve',
      entity: 'payout_run',
      entityId: run.id,
      after: { total_paisa: run.total_paisa },
    });
    res.json(runDetail(ctx, run.id));
  });
  r.get('/preview', (req, res) => {
    const b = validate(req.query, {
      courier_id: str({ required: true }),
      week_start: date({ required: true }),
    });
    res.json(payoutFor(ctx, b.courier_id, b.week_start));
  });
  app.use('/api/payouts', r);

  // Courier's own pay this week so far (handbook 43).
  const me = router();
  me.use(requireAuth(ctx), requireRole('courier'));
  me.get('/', (req, res) => {
    const ws = weekStart(pktDate(ctx.now()));
    res.json({ week_start: ws, ...payoutFor(ctx, req.user.courier_id, ws) });
  });
  app.use('/api/my-pay', me);
}
