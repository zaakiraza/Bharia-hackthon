import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { paged } from '../../lib/paging.js';
import { JOBS, runJob, isDue } from './service.js';

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin'));
  r.get('/', (_req, res) => {
    res.json(
      Object.entries(JOBS).map(([name, j]) => {
        const last =
          ctx.db
            .prepare('SELECT * FROM job_runs WHERE job = ? ORDER BY id DESC LIMIT 1')
            .get(name) ?? null;
        return { name, label: j.label, every: j.every, due_now: isDue(ctx, name), last_run: last };
      }),
    );
  });
  r.get('/runs', (req, res) => {
    res.json(
      paged(
        ctx.db,
        {
          select: '*',
          from: 'job_runs',
          where: req.query.job ? 'WHERE job = ?' : '',
          params: req.query.job ? [String(req.query.job)] : [],
          order: 'id DESC',
        },
        req.query,
      ),
    );
  });
  r.post('/:name/run', async (req, res) => res.json(await runJob(ctx, req.params.name, 'manual')));
  app.use('/api/admin/jobs', r);

  // System health for admins: database size, table sizes, backlogs, recent job failures, cache.
  const h = router();
  h.use(requireAuth(ctx), requireRole('admin'));
  const started = Date.now();
  h.get('/', (_req, res) => {
    const tables = ctx.db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
      )
      .all()
      .map((t) => ({
        table: t.name,
        rows: ctx.db.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get().n,
      }));
    const pageCount = ctx.db.pragma('page_count', { simple: true });
    const pageSize = ctx.db.pragma('page_size', { simple: true });
    const since = new Date(ctx.now().getTime() - 86400000).toISOString();
    res.json({
      version: '7.2.0',
      uptime_s: Math.round((Date.now() - started) / 1000),
      database_bytes: pageCount * pageSize,
      tables,
      outbox: Object.fromEntries(
        ctx.db
          .prepare('SELECT status, COUNT(*) n FROM outbox GROUP BY status')
          .all()
          .map((x) => [x.status, x.n]),
      ),
      webhooks: Object.fromEntries(
        ctx.db
          .prepare('SELECT status, COUNT(*) n FROM webhook_deliveries GROUP BY status')
          .all()
          .map((x) => [x.status, x.n]),
      ),
      job_failures_24h: ctx.db
        .prepare(
          `SELECT job, COUNT(*) n FROM job_runs WHERE status = 'failed' AND started_at >= ? GROUP BY job`,
        )
        .all(since),
      cache: { entries: ctx.cache.map.size, hits: ctx.cache.hits, misses: ctx.cache.misses },
    });
  });
  app.use('/api/admin/health', h);
}
