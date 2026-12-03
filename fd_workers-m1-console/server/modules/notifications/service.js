// Outbox for SMS and email. Handbook section 17.
import { normalisePhone } from '../../lib/validate.js';

export function render(text, payload) {
  return String(text ?? '').replace(/\{\{(\w+)\}\}/g, (_, k) => payload[k] ?? '');
}

export function enqueue(ctx, { channel, to, template, payload = {}, lang }) {
  if (
    lang === 'ur' &&
    ctx.db.prepare('SELECT 1 FROM notification_templates WHERE code = ?').get(`${template}_ur`)
  )
    template = `${template}_ur`;
  const now = ctx.nowIso();
  const addr = channel === 'sms' ? normalisePhone(to) : to;
  const optedOut =
    channel === 'sms' && ctx.db.prepare('SELECT 1 FROM sms_optouts WHERE phone = ?').get(addr);
  const info = ctx.db
    .prepare(
      `INSERT INTO outbox (channel, to_addr, template, payload_json, status, attempts, next_attempt_at, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    )
    .run(
      channel,
      addr,
      template,
      JSON.stringify(payload),
      optedOut ? 'skipped' : 'pending',
      now,
      now,
    );
  return info.lastInsertRowid;
}

/** Delay before the next try after `attempts` failures: 1, 2, 4, 8 minutes. */
export function backoffMs(attempts) {
  return 2 ** (attempts - 1) * 60000;
}

/** Send every due message once. Returns counts. */
export async function processOutbox(ctx, { limit = 200 } = {}) {
  const s = ctx.settings();
  const now = ctx.now();
  const due = ctx.db
    .prepare(
      `SELECT * FROM outbox WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT ?`,
    )
    .all(now.toISOString(), limit);
  const out = { sent: 0, retry: 0, failed: 0 };
  for (const m of due) {
    const tpl = ctx.db
      .prepare('SELECT * FROM notification_templates WHERE code = ?')
      .get(m.template);
    const payload = JSON.parse(m.payload_json);
    const msg = {
      channel: m.channel,
      to: m.to_addr,
      subject: render(tpl?.subject, payload),
      body: render(tpl?.body, payload),
    };
    let err = null;
    try {
      await ctx.transport.send(msg);
    } catch (e) {
      err = e;
    }
    const attempts = m.attempts + 1;
    if (!err) {
      ctx.db
        .prepare(
          `UPDATE outbox SET status = 'sent', attempts = ?, sent_at = ?, last_error = NULL WHERE id = ?`,
        )
        .run(attempts, now.toISOString(), m.id);
      out.sent++;
    } else if (attempts >= s.outbox_max_attempts) {
      ctx.db
        .prepare(`UPDATE outbox SET status = 'failed', attempts = ?, last_error = ? WHERE id = ?`)
        .run(attempts, String(err.message ?? err), m.id);
      out.failed++;
    } else {
      ctx.db
        .prepare(`UPDATE outbox SET attempts = ?, last_error = ?, next_attempt_at = ? WHERE id = ?`)
        .run(
          attempts,
          String(err.message ?? err),
          new Date(now.getTime() + backoffMs(attempts)).toISOString(),
          m.id,
        );
      out.retry++;
    }
  }
  return out;
}
