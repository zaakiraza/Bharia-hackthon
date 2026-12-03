// Customer returns: recipients ask, merchants decide, a reverse shipment is booked. Handbook section 37.
import { conflict, notFound, badRequest, HttpError } from '../../lib/errors.js';
import { nextId, randomToken, randomOtp } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { pktDate, daysBetween } from '../../lib/time.js';
import { zoneForPostcode, pointForPostcode } from '../geo/service.js';
import { quote, contractFor } from '../rate-cards/pricing.js';
import { addEvent } from '../shipments/state.js';
import { startReturn } from '../returns/service.js';
import { enqueue } from '../notifications/service.js';
import { emailMerchant } from '../prefs/service.js';

export const REASONS = ['damaged', 'wrong_item', 'not_as_described', 'changed_mind'];
export const REQUEST_DAYS = 7;
export const DECIDE_WORKING_DAYS = 3;

export function getRequest(ctx, id) {
  const r = ctx.db
    .prepare(
      `SELECT rr.*, s.recipient_name, s.postcode, s.zone, s.delivered_at FROM return_requests rr JOIN shipments s ON s.id = rr.shipment_id WHERE rr.id = ?`,
    )
    .get(id);
  if (!r) throw notFound('Return request');
  return r;
}

/** Public: the recipient asks to return a delivered parcel. */
export function requestReturn(ctx, s, reason, comment) {
  if (s.direction === 'reverse') throw conflict('A return cannot be returned');
  if (s.status !== 'delivered') throw conflict('Only delivered parcels can be returned');
  if (daysBetween(pktDate(s.delivered_at), pktDate(ctx.now())) > REQUEST_DAYS) {
    throw conflict(`Returns can be requested within ${REQUEST_DAYS} days of delivery`);
  }
  if (!REASONS.includes(reason)) throw badRequest(`reason must be one of: ${REASONS.join(', ')}`);
  if (ctx.db.prepare('SELECT 1 FROM return_requests WHERE shipment_id = ?').get(s.id))
    throw conflict('A return was already requested for this parcel');
  const id = nextId(ctx.db, 'return_requests');
  ctx.db
    .prepare(
      `INSERT INTO return_requests (id, shipment_id, merchant_id, reason, comment, status, created_at) VALUES (?, ?, ?, ?, ?, 'requested', ?)`,
    )
    .run(
      id,
      s.id,
      s.merchant_id,
      reason,
      comment ? String(comment).slice(0, 500) : null,
      ctx.nowIso(),
    );
  addEvent(
    ctx,
    s.id,
    s.status,
    null,
    `Recipient asked to return the parcel (${reason.replace(/_/g, ' ')})`,
  );
  emailMerchant(ctx, s.merchant_id, 'returns', 'return_requested', {
    shipment: s.id,
    reason: reason.replace(/_/g, ' '),
  });
  return getRequest(ctx, id);
}

/** Book the reverse shipment: recipient's address -> merchant's address, standard, no COD. */
export function bookReverse(ctx, actorId, original) {
  const merchant = ctx.db.prepare('SELECT * FROM merchants WHERE id = ?').get(original.merchant_id);
  const pc = /(\d{5})\s*$/.exec(merchant.address ?? '')?.[1];
  const zone =
    (pc && zoneForPostcode(ctx, pc)) ||
    ctx.db.prepare('SELECT * FROM zones WHERE code = ?').get(merchant.zone);
  if (!zone)
    throw new HttpError(422, 'no_return_address', 'The merchant has no return address in our area');
  const now = ctx.now();
  const day = pktDate(now);
  const cal = ctx.calendar();
  const promised = cal.nextWorkingDay(day);
  const price = quote(ctx, merchant.id, day, {
    ...original,
    zone: zone.code,
    cod_paisa: 0,
    fragile: !!original.fragile,
    service: 'standard',
  });
  const id = nextId(ctx.db, 'shipments');
  const postcode = pc ?? String(zone.postcode_from);
  const pt = pointForPostcode(zone, postcode);
  const iso = now.toISOString();
  ctx.db
    .prepare(
      `INSERT INTO shipments (id, merchant_id, merchant_ref, tracking_token, service, status, priority, fragile, recipient_name, recipient_phone, line1, line2,
        postcode, zone, lat, lng, weight_g, length_cm, width_cm, height_cm, cod_paisa, items_count, booked_at, promised_date, otp, rate_version_id,
        base_paisa, surcharge_paisa, discount_paisa, tax_paisa, total_paisa, direction, original_shipment_id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'standard', 'booked', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reverse', ?, ?, ?, ?)`,
    )
    .run(
      id,
      merchant.id,
      `RET-${original.id}`,
      randomToken(16),
      original.fragile,
      merchant.name,
      merchant.phone ?? original.recipient_phone,
      merchant.address ?? zone.depot_address,
      `Return from ${original.recipient_name}, ${original.line1}`,
      postcode,
      zone.code,
      pt.lat,
      pt.lng,
      original.weight_g,
      original.length_cm,
      original.width_cm,
      original.height_cm,
      original.items_count,
      iso,
      promised,
      randomOtp(),
      price.version_id,
      price.base,
      price.surcharge,
      price.discount,
      price.tax,
      price.total,
      original.id,
      actorId,
      iso,
      iso,
    );
  ctx.db
    .prepare(
      'INSERT INTO shipment_items (shipment_id, description, qty, unit_value_paisa) SELECT ?, description, qty, unit_value_paisa FROM shipment_items WHERE shipment_id = ?',
    )
    .run(id, original.id);
  addEvent(ctx, id, 'booked', actorId, `Customer return of ${original.id}`);
  return id;
}

export function decide(ctx, req, id, approve, { auto = false } = {}) {
  return ctx.db.transaction(() => {
    const r = getRequest(ctx, id);
    if (r.status !== 'requested') throw conflict(`This request is already ${r.status}`);
    const original = ctx.db.prepare('SELECT * FROM shipments WHERE id = ?').get(r.shipment_id);
    const actor = req?.user?.id ?? null;
    let reverse = null;
    // Approving books a separate reverse shipment (handbook 37); the delivered original stays delivered.
    if (approve) reverse = bookReverse(ctx, actor, original);
    ctx.db
      .prepare(
        `UPDATE return_requests SET status = ?, decided_by = ?, decided_at = ?, auto_decided = ?, reverse_shipment_id = ? WHERE id = ?`,
      )
      .run(approve ? 'approved' : 'rejected', actor, ctx.nowIso(), auto ? 1 : 0, reverse, id);
    enqueue(ctx, {
      channel: 'sms',
      to: original.recipient_phone,
      template: 'return_decided',
      payload: {
        shipment: original.id,
        decision: approve ? 'approved' : 'not approved',
        next: approve
          ? 'A courier will collect it on the next working day.'
          : 'Please contact the shop.',
      },
      lang: original.recipient_name_ur ? 'ur' : 'en',
    });
    if (req)
      audit(ctx, req, {
        action: approve ? 'return_request.approve' : 'return_request.reject',
        entity: 'shipment',
        entityId: original.id,
        after: { request: id, reverse },
      });
    return getRequest(ctx, id);
  })();
}

/** Requests older than 3 working days: approved when the contract allows customer returns, else rejected. */
export function autoDecide(ctx) {
  const cal = ctx.calendar();
  const today = pktDate(ctx.now());
  const out = { approved: 0, rejected: 0 };
  for (const r of ctx.db
    .prepare(`SELECT * FROM return_requests WHERE status = 'requested' ORDER BY created_at`)
    .all()) {
    let day = pktDate(r.created_at);
    for (let i = 0; i < DECIDE_WORKING_DAYS; i++) day = cal.nextWorkingDay(day);
    if (today <= day) continue;
    const allowed = !!contractFor(ctx, r.merchant_id, today)?.customer_returns;
    decide(ctx, null, r.id, allowed, { auto: true });
    out[allowed ? 'approved' : 'rejected']++;
  }
  return out;
}
