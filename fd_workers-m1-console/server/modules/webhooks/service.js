// Merchant webhooks: signed, retried. Handbook section 18.
import { hmacHex } from '../../lib/crypto.js';
import { backoffMs } from '../notifications/service.js';
import { assertPublicUrl } from './net.js';

export const EVENTS = [
  'shipment.booked',
  'shipment.assigned',
  'shipment.out_for_delivery',
  'shipment.delivered',
  'shipment.attempted',
  'shipment.return_to_origin',
  'shipment.returned',
  'shipment.cancelled',
  'invoice.issued',
];

export function sign(secret, body) {
  return `sha256=${hmacHex(secret, body)}`;
}

/** Queue an event for every active webhook of the merchant that subscribes to it. */
export function emit(ctx, merchantId, event, data) {
  const hooks = ctx.db
    .prepare('SELECT * FROM webhooks WHERE merchant_id = ? AND active = 1')
    .all(merchantId);
  const now = ctx.nowIso();
  for (const h of hooks) {
    const events = h.events.split(',');
    if (!events.includes(event) && !events.includes('*')) continue;
    const body = JSON.stringify({ event, created_at: now, data });
    ctx.db
      .prepare(
        `INSERT INTO webhook_deliveries (webhook_id, event, body, status, attempts, next_attempt_at, created_at) VALUES (?, ?, ?, 'pending', 0, ?, ?)`,
      )
      .run(h.id, event, body, now, now);
  }
}

/** POST one body to a webhook. Returns the HTTP status. Throws on network errors or refused URLs. */
export async function send(ctx, hook, body, event) {
  await assertPublicUrl(ctx, hook.url);
  const res = await ctx.fetch(hook.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'LastMile-Webhooks/7',
      'X-LM-Event': event,
      'X-LM-Signature': sign(hook.secret, body), // HMAC of the exact body bytes (handbook 18)
    },
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
  });
  return res.status;
}

export async function processDeliveries(ctx, { limit = 100 } = {}) {
  const s = ctx.settings();
  const now = ctx.now();
  const due = ctx.db
    .prepare(
      `SELECT d.*, w.url, w.secret, w.active FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id
    WHERE d.status = 'pending' AND d.next_attempt_at <= ? ORDER BY d.id LIMIT ?`,
    )
    .all(now.toISOString(), limit);
  const out = { delivered: 0, retry: 0, failed: 0 };
  for (const d of due) {
    let code = null;
    try {
      code = await send(ctx, d, d.body, d.event);
    } catch {
      code = null;
    }
    const attempts = d.attempts + 1;
    if (code && code >= 200 && code < 300) {
      ctx.db
        .prepare(
          `UPDATE webhook_deliveries SET status = 'delivered', attempts = ?, response_code = ? WHERE id = ?`,
        )
        .run(attempts, code, d.id);
      out.delivered++;
    } else if (attempts >= s.outbox_max_attempts) {
      ctx.db
        .prepare(
          `UPDATE webhook_deliveries SET status = 'failed', attempts = ?, response_code = ? WHERE id = ?`,
        )
        .run(attempts, code, d.id);
      out.failed++;
    } else {
      ctx.db
        .prepare(
          `UPDATE webhook_deliveries SET attempts = ?, response_code = ?, next_attempt_at = ? WHERE id = ?`,
        )
        .run(attempts, code, new Date(now.getTime() + backoffMs(attempts)).toISOString(), d.id);
      out.retry++;
    }
  }
  return out;
}
