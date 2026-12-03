// Scheduled jobs. Handbook section 26.
import { pktParts, addDays, weekStart, pktDate } from '../../lib/time.js';
import { conflict, notFound } from '../../lib/errors.js';
import { processOutbox } from '../notifications/service.js';
import { processDeliveries } from '../webhooks/service.js';
import { runReattempts } from '../returns/service.js';
import { runWeek as runInvoices } from '../billing/service.js';
import { runWeek as runSettlements } from '../settlements/service.js';
import { flagMissing } from '../cash/service.js';
import { expireStale } from '../onboarding/service.js';
import { enqueue } from '../notifications/service.js';
import { autoDecide } from '../customer-returns/service.js';
import { runPlans } from '../pickups/service.js';
import { emailMerchant } from '../prefs/service.js';
import { merchantAnalytics } from '../analytics/service.js';
import { formatRupees } from '../../lib/money.js';
import { revenue, zoneReport } from '../reports/service.js';

/** Monday 07:30: email each active report schedule last week's CSV (handbook 52). */
export function scheduledReports(ctx) {
  const ws = addDays(weekStart(pktDate(ctx.now())), -7);
  const we = addDays(ws, 6);
  let sent = 0;
  for (const s of ctx.db
    .prepare(
      'SELECT * FROM report_schedules WHERE active = 1 AND (last_sent_week IS NULL OR last_sent_week < ?)',
    )
    .all(ws)) {
    const rows =
      s.report === 'revenue' ? revenue(ctx, ws, we).merchants : zoneReport(ctx, ws, we).zones;
    for (const to of s.recipients.split(',')) {
      enqueue(ctx, {
        channel: 'email',
        to,
        template: 'scheduled_report',
        payload: { report: s.report, week: ws, rows: rows.length },
      });
    }
    ctx.db.prepare('UPDATE report_schedules SET last_sent_week = ? WHERE id = ?').run(ws, s.id);
    sent++;
  }
  return { schedules: sent };
}

/** Monday summary of last week for every merchant (handbook 44). */
export function weeklySummaries(ctx) {
  const ws = addDays(weekStart(pktDate(ctx.now())), -7);
  const we = addDays(ws, 6);
  let sent = 0;
  for (const m of ctx.db
    .prepare(`SELECT id, name FROM merchants WHERE status = 'active' ORDER BY id`)
    .all()) {
    const a = merchantAnalytics(ctx, m.id, ws, we);
    if (!a.totals.shipments) continue;
    const inv = ctx.db
      .prepare('SELECT total_paisa FROM invoices WHERE merchant_id = ? AND period_start = ?')
      .get(m.id, ws);
    emailMerchant(ctx, m.id, 'weekly_summary', 'weekly_summary', {
      week: ws,
      merchant: m.name,
      shipments: a.totals.shipments,
      delivered_pct: a.totals.success_pct ?? 0,
      on_time_pct: a.totals.on_time_pct ?? 0,
      cod: formatRupees(a.totals.cod_collected_paisa),
      invoice: inv ? formatRupees(inv.total_paisa) : 'not issued yet',
    });
    sent++;
  }
  return { merchants: sent };
}

/** Nightly clean-up of old sign-in attempts and finished messages (handbook 40). */
export function retention(ctx) {
  const now = ctx.now().getTime();
  const day = 86400000;
  const logins = ctx.db
    .prepare('DELETE FROM login_attempts WHERE at < ?')
    .run(new Date(now - 90 * day).toISOString()).changes; // sign-in attempts: 90 days
  const messages = ctx.db
    .prepare(`DELETE FROM outbox WHERE status IN ('sent', 'failed', 'skipped') AND created_at < ?`)
    .run(new Date(now - 180 * day).toISOString()).changes; // finished messages: 180 days
  return { logins, messages };
}

/** Weekly reminders for courier documents expiring within 30 days (handbook 36). */
export function documentReminders(ctx) {
  const today = pktDate(ctx.now());
  const week = weekStart(today);
  const docs = ctx.db
    .prepare(
      `SELECT d.*, c.name AS courier FROM courier_documents d JOIN couriers c ON c.id = d.courier_id
       WHERE c.status = 'active' AND d.expires_on IS NOT NULL AND d.expires_on >= ? AND d.expires_on <= ?`,
    )
    .all(today, addDays(today, 30));
  const staff = ctx.db
    .prepare(`SELECT email FROM users WHERE role = 'dispatcher' AND active = 1`)
    .all();
  let sent = 0;
  for (const d of docs) {
    const done = ctx.db
      .prepare(
        'INSERT OR IGNORE INTO document_reminders (document_id, week, sent_at) VALUES (?, ?, ?)',
      )
      .run(d.id, week, ctx.nowIso());
    if (!done.changes) continue;
    for (const u of staff)
      enqueue(ctx, {
        channel: 'email',
        to: u.email,
        template: 'document_expiring',
        payload: { courier: d.courier, kind: d.kind, number: d.number, expires: d.expires_on },
      });
    sent++;
  }
  return { documents: sent };
}

const SYSTEM = { user: { id: 'system', role: 'admin' }, ip: null };

/** Each job: when it is due (given PKT parts of now and the last successful run) and what it does. */
export const JOBS = {
  outbox: { label: 'Send due SMS and email', every: 'minute', run: (ctx) => processOutbox(ctx) },
  webhooks: {
    label: 'Deliver due webhooks',
    every: 'minute',
    run: (ctx) => processDeliveries(ctx),
  },
  locks: {
    label: 'Release expired dispatch locks',
    every: 'minute',
    run: (ctx) => ({
      released: ctx.db.prepare('DELETE FROM dispatch_locks WHERE expires_at <= ?').run(ctx.nowIso())
        .changes,
    }),
  },
  reattempts: {
    label: 'Re-attempt scheduler',
    every: 'working day 07:00',
    due: (ctx, p) => ctx.calendar().isWorkingDay(p.date) && p.minutes >= 7 * 60,
    run: (ctx) => runReattempts(ctx, SYSTEM),
  },
  invoices: {
    label: 'Weekly invoices',
    every: 'Monday 09:00',
    due: (_ctx, p) => p.weekday === 1 && p.minutes >= 9 * 60,
    run: (ctx) => runInvoices(ctx, SYSTEM, addDays(weekStart(pktDate(ctx.now())), -7)),
  },
  deposits: {
    label: 'Flag deposits missing from the bank statement',
    every: 'working day 08:00',
    due: (ctx, p) => ctx.calendar().isWorkingDay(p.date) && p.minutes >= 8 * 60,
    run: (ctx) => flagMissing(ctx),
  },
  documents: {
    label: 'Remind about expiring courier documents',
    every: 'daily 08:30',
    due: (_ctx, p) => p.minutes >= 8 * 60 + 30,
    run: (ctx) => documentReminders(ctx),
  },
  return_requests: {
    label: 'Decide unanswered customer return requests',
    every: 'working day 09:30',
    due: (ctx, p) => ctx.calendar().isWorkingDay(p.date) && p.minutes >= 9 * 60 + 30,
    run: (ctx) => autoDecide(ctx),
  },
  retention: {
    label: 'Delete old sign-in attempts and finished messages',
    every: 'daily 03:00',
    due: (_ctx, p) => p.minutes >= 3 * 60,
    run: (ctx) => retention(ctx),
  },
  weekly_summary: {
    label: 'Weekly summary emails to merchants',
    every: 'Monday 08:00',
    due: (_ctx, p) => p.weekday === 1 && p.minutes >= 8 * 60,
    run: (ctx) => weeklySummaries(ctx),
  },
  pickup_plans: {
    label: 'Create pickups from weekly plans',
    every: 'working day 06:00',
    due: (ctx, p) => ctx.calendar().isWorkingDay(p.date) && p.minutes >= 6 * 60,
    run: (ctx) => runPlans(ctx),
  },
  scheduled_reports: {
    label: 'Email scheduled weekly reports',
    every: 'Monday 07:30',
    due: (_ctx, p) => p.weekday === 1 && p.minutes >= 7 * 60 + 30,
    run: (ctx) => scheduledReports(ctx),
  },
  applications: {
    label: 'Expire stale merchant applications',
    every: 'daily 02:00',
    due: (_ctx, p) => p.minutes >= 2 * 60,
    run: (ctx) => expireStale(ctx),
  },
  settlements: {
    label: 'Weekly settlements',
    every: 'Tuesday 09:00',
    due: (_ctx, p) => p.weekday === 2 && p.minutes >= 9 * 60,
    run: (ctx) => runSettlements(ctx, SYSTEM, addDays(weekStart(pktDate(ctx.now())), -7)),
  },
};

const running = new WeakMap();
function runningSet(ctx) {
  if (!running.has(ctx)) running.set(ctx, new Set());
  return running.get(ctx);
}

/** Run one job now, logging the run. Refuses to start a job that is already running. */
export async function runJob(ctx, name, trigger = 'manual') {
  const job = JOBS[name];
  if (!job) throw notFound('Job');
  const set = runningSet(ctx);
  if (set.has(name)) throw conflict(`${job.label} is already running`);
  set.add(name);
  const id = ctx.db
    .prepare(`INSERT INTO job_runs (job, started_at, status, trigger) VALUES (?, ?, 'running', ?)`)
    .run(name, ctx.nowIso(), trigger).lastInsertRowid;
  try {
    const result = await job.run(ctx);
    ctx.db
      .prepare(`UPDATE job_runs SET status = 'ok', finished_at = ?, result_json = ? WHERE id = ?`)
      .run(ctx.nowIso(), JSON.stringify(result ?? null), id);
    return { id, job: name, status: 'ok', result };
  } catch (e) {
    ctx.db
      .prepare(`UPDATE job_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?`)
      .run(ctx.nowIso(), String(e.message ?? e), id);
    return { id, job: name, status: 'failed', error: String(e.message ?? e) };
  } finally {
    set.delete(name);
  }
}

/** Is a daily/weekly job due now? Due at most once per PKT day, after its time. */
export function isDue(ctx, name) {
  const job = JOBS[name];
  if (job.every === 'minute') return true;
  const p = pktParts(ctx.now());
  if (!job.due(ctx, p)) return false;
  const last = ctx.db
    .prepare(
      `SELECT started_at FROM job_runs WHERE job = ? AND status = 'ok' AND trigger = 'schedule' ORDER BY id DESC LIMIT 1`,
    )
    .get(name);
  return !last || pktDate(last.started_at) < p.date;
}

export async function tick(ctx) {
  const out = [];
  for (const name of Object.keys(JOBS)) {
    if (isDue(ctx, name) && !runningSet(ctx).has(name))
      out.push(await runJob(ctx, name, 'schedule'));
  }
  return out;
}

/** Start the minute timer (not used in tests). */
export function startScheduler(ctx, intervalMs = 60000) {
  const t = setInterval(() => {
    tick(ctx).catch((e) => ctx.log.error(e));
  }, intervalMs);
  t.unref?.();
  return () => clearInterval(t);
}
