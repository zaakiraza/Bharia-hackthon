// Merchant email preferences (handbook 44).
import { enqueue } from '../notifications/service.js';

export const KINDS = ['pickups', 'claims', 'settlements', 'invoices', 'returns', 'weekly_summary'];

/** Addresses to send this kind of email to; empty when the merchant turned it off. */
export function recipients(ctx, merchantId, kind) {
  const pref = ctx.db
    .prepare('SELECT * FROM merchant_email_prefs WHERE merchant_id = ? AND kind = ?')
    .get(merchantId, kind);
  if (pref && !pref.enabled) return [];
  if (pref?.recipients)
    return pref.recipients
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
  const m = ctx.db.prepare('SELECT email FROM merchants WHERE id = ?').get(merchantId);
  return m?.email ? [m.email] : [];
}

export function emailMerchant(ctx, merchantId, kind, template, payload) {
  for (const to of recipients(ctx, merchantId, kind))
    enqueue(ctx, { channel: 'email', to, template, payload });
}

export function prefsFor(ctx, merchantId) {
  const rows = ctx.db
    .prepare('SELECT * FROM merchant_email_prefs WHERE merchant_id = ?')
    .all(merchantId);
  return KINDS.map((kind) => {
    const r = rows.find((x) => x.kind === kind);
    return { kind, enabled: r ? !!r.enabled : true, recipients: r?.recipients ?? null };
  });
}
