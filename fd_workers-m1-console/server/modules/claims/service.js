// Damage and loss claims. Handbook section 24.
import { conflict, notFound, badRequest, HttpError } from '../../lib/errors.js';
import { pktDate, addDays, daysBetween } from '../../lib/time.js';
import { nextId } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { longMissing } from '../exceptions/service.js';
import { emailMerchant } from '../prefs/service.js';

export const CLAIM_CAP_PAISA = 2500000; // 25,000 PKR (handbook 24)
export const DAMAGE_WINDOW_DAYS = 7;
export const LOSS_AFTER_DAYS = 14;

export function declaredValue(ctx, shipmentId) {
  return ctx.db
    .prepare(
      'SELECT COALESCE(SUM(qty * unit_value_paisa), 0) AS v FROM shipment_items WHERE shipment_id = ?',
    )
    .get(shipmentId).v;
}

/** Why this shipment cannot be claimed for, or null. */
export function eligibility(ctx, s, kind) {
  const today = pktDate(ctx.now());
  if (kind === 'damage') {
    if (s.status !== 'delivered') return 'Damage claims are for delivered shipments';
    if (daysBetween(pktDate(s.delivered_at), today) > DAMAGE_WINDOW_DAYS) {
      return `Damage must be claimed within ${DAMAGE_WINDOW_DAYS} days of delivery`;
    }
    return null;
  }
  if (['delivered', 'returned', 'cancelled'].includes(s.status))
    return 'Only shipments that never arrived can be claimed as lost';
  if (longMissing(ctx, s.id)) return null;
  const due = s.next_attempt_date ?? s.promised_date;
  if (today <= addDays(due, LOSS_AFTER_DAYS)) {
    return `A shipment counts as lost ${LOSS_AFTER_DAYS} days after its promised day (${addDays(due, LOSS_AFTER_DAYS + 1)})`;
  }
  return null;
}

export function maxClaim(ctx, shipmentId) {
  return Math.min(declaredValue(ctx, shipmentId), CLAIM_CAP_PAISA);
}

export function getClaim(ctx, id) {
  const c = ctx.db
    .prepare(
      `SELECT c.*, m.name AS merchant_name, s.status AS shipment_status FROM claims c
       JOIN merchants m ON m.id = c.merchant_id JOIN shipments s ON s.id = c.shipment_id WHERE c.id = ?`,
    )
    .get(id);
  if (!c) throw notFound('Claim');
  return c;
}

export function submit(
  ctx,
  req,
  { shipment_id, kind, description, amount_claimed_paisa, evidence_file_id },
) {
  const s = ctx.db.prepare('SELECT * FROM shipments WHERE id = ?').get(shipment_id);
  if (!s) throw badRequest('Unknown shipment');
  if (req.user.merchant_id && s.merchant_id !== req.user.merchant_id)
    throw new HttpError(403, 'forbidden', 'Not your shipment');
  if (ctx.db.prepare('SELECT 1 FROM claims WHERE shipment_id = ?').get(s.id))
    throw conflict('This shipment already has a claim');
  const why = eligibility(ctx, s, kind);
  if (why) throw new HttpError(422, 'not_eligible', why);
  const max = maxClaim(ctx, s.id);
  if (amount_claimed_paisa > max)
    throw new HttpError(
      422,
      'over_limit',
      `The most you can claim for this shipment is ${(max / 100).toFixed(2)} PKR`,
    );
  if (evidence_file_id && !ctx.db.prepare('SELECT 1 FROM files WHERE id = ?').get(evidence_file_id))
    throw badRequest('Unknown file');
  const id = nextId(ctx.db, 'claims');
  ctx.db
    .prepare(
      `INSERT INTO claims (id, shipment_id, merchant_id, kind, description, amount_claimed_paisa, status, evidence_file_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?)`,
    )
    .run(
      id,
      s.id,
      s.merchant_id,
      kind,
      description,
      amount_claimed_paisa,
      evidence_file_id ?? null,
      req.user.id,
      ctx.nowIso(),
    );
  if (evidence_file_id)
    ctx.db
      .prepare(`UPDATE files SET owner_type = 'claim', owner_id = ? WHERE id = ?`)
      .run(id, evidence_file_id);
  audit(ctx, req, {
    action: 'claim.submit',
    entity: 'claim',
    entityId: id,
    after: { shipment_id: s.id, kind, amount_claimed_paisa },
  });
  return getClaim(ctx, id);
}

export function review(ctx, req, id) {
  const c = getClaim(ctx, id);
  if (c.status !== 'submitted') throw conflict(`This claim is ${c.status.replace('_', ' ')}`);
  ctx.db.prepare(`UPDATE claims SET status = 'under_review' WHERE id = ?`).run(id);
  return getClaim(ctx, id);
}

export function decide(ctx, req, id, { approve, amount_approved_paisa, note }) {
  const c = getClaim(ctx, id);
  if (!['submitted', 'under_review'].includes(c.status))
    throw conflict(`This claim is already ${c.status}`);
  if (approve) {
    const amount = amount_approved_paisa ?? c.amount_claimed_paisa;
    if (amount < 1 || amount > c.amount_claimed_paisa)
      throw badRequest('The approved amount must be between 0.01 and the amount claimed');
    ctx.db
      .prepare(
        `UPDATE claims SET status = 'approved', amount_approved_paisa = ?, decision_note = ?, decided_by = ?, decided_at = ? WHERE id = ?`,
      )
      .run(amount, note ?? null, req.user.id, ctx.nowIso(), id);
  } else {
    if (!note) throw badRequest('Give a reason when rejecting a claim');
    ctx.db
      .prepare(
        `UPDATE claims SET status = 'rejected', decision_note = ?, decided_by = ?, decided_at = ? WHERE id = ?`,
      )
      .run(note, req.user.id, ctx.nowIso(), id);
  }
  audit(ctx, req, {
    action: approve ? 'claim.approve' : 'claim.reject',
    entity: 'claim',
    entityId: id,
    before: { status: c.status },
    after: { amount_approved_paisa, note },
  });
  emailMerchant(ctx, c.merchant_id, 'claims', 'claim_decided', {
    id,
    shipment: c.shipment_id,
    decision: approve ? 'approved' : 'rejected',
    note: note ?? '',
  });
  return getClaim(ctx, id);
}
