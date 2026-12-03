import { pktParts, timeToMinutes } from '../../lib/time.js';
import { notFound, badRequest, conflict, HttpError } from '../../lib/errors.js';
import { nextId, randomToken, randomOtp } from '../../lib/ids.js';
import { normalisePhone } from '../../lib/validate.js';
import { audit } from '../../lib/audit.js';
import { zoneForPostcode, pointForPostcode } from '../geo/service.js';
import { quote } from '../rate-cards/pricing.js';
import { move, addEvent } from './state.js';
import { enqueue } from '../notifications/service.js';
import { emit } from '../webhooks/service.js';

/**
 * Promised delivery day. Handbook section 7: standard before 12:00 PKT on a working day is same day,
 * otherwise the next working day; express until 15:00 on working days, always same day.
 */
export function promisedDate(ctx, bookedAt, service) {
  const s = ctx.settings();
  const cal = ctx.calendar();
  const p = pktParts(bookedAt);
  const working = cal.isWorkingDay(p.date);
  if (service === 'express') {
    if (!working || p.minutes >= timeToMinutes(s.cutoff_express)) {
      throw new HttpError(
        422,
        'express_closed',
        `Same-day express can be booked until ${s.cutoff_express} on working days`,
      );
    }
    return p.date;
  }
  // Cut-off is on the PKT wall clock (handbook 1 and 7), never UTC.
  if (working && p.minutes < timeToMinutes(s.cutoff_standard)) return p.date;
  return cal.nextWorkingDay(p.date);
}

export function getShipment(ctx, id) {
  const s = ctx.db.prepare('SELECT * FROM shipments WHERE id = ?').get(id);
  if (!s) throw notFound('Shipment');
  return s;
}

/** Public shape: never includes the OTP. */
export function present(s, { staff = true } = {}) {
  if (!s) return s;
  const { otp, ...rest } = s;
  rest.priority = !!rest.priority;
  rest.fragile = !!rest.fragile;
  rest.on_hold = rest.hold_reason === 'cod_verification';
  if (!staff) delete rest.rate_version_id;
  return rest;
}

/**
 * Create and book a shipment. `input` is validated. Returns { shipment, created }.
 * The same merchant_ref within the dedupe window returns the existing shipment (handbook 7).
 */
export function book(ctx, req, merchantId, input) {
  const s = ctx.settings();
  const now = ctx.now();
  const merchant = ctx.db.prepare('SELECT * FROM merchants WHERE id = ?').get(merchantId);
  if (!merchant) throw badRequest('Unknown merchant');
  if (merchant.status !== 'active') throw conflict('This merchant account is not active');
  const zone = zoneForPostcode(ctx, input.postcode);
  if (!zone) throw new HttpError(422, 'out_of_area', 'Postcode is outside our delivery area');

  return ctx.db.transaction(() => {
    if (input.merchant_ref) {
      const since = new Date(now.getTime() - s.dedupe_window_min * 60000).toISOString();
      const dup = ctx.db
        .prepare(
          'SELECT * FROM shipments WHERE merchant_id = ? AND merchant_ref = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1',
        )
        .get(merchantId, input.merchant_ref, since);
      if (dup) return { shipment: dup, created: false };
    }
    const promised = promisedDate(ctx, now, input.service);
    const bookingDate = pktParts(now).date;
    const price = quote(ctx, merchantId, bookingDate, { ...input, zone: zone.code });
    const id = nextId(ctx.db, 'shipments');
    const pt =
      input.lat != null
        ? { lat: input.lat, lng: input.lng }
        : pointForPostcode(zone, input.postcode);
    const hold = input.cod_paisa > s.cod_hold_paisa ? 'cod_verification' : null;
    const items = input.items?.length
      ? input.items
      : [{ description: input.description ?? 'Parcel', qty: 1, unit_value_paisa: 0 }];
    const nowIso = now.toISOString();
    ctx.db
      .prepare(
        `INSERT INTO shipments (id, merchant_id, merchant_ref, tracking_token, service, status, priority, fragile, recipient_name, recipient_name_ur,
      recipient_phone, line1, line2, postcode, zone, lat, lng, weight_g, length_cm, width_cm, height_cm, cod_paisa, items_count, booked_at, promised_date,
      window_start, window_end, otp, hold_reason, rate_version_id, base_paisa, surcharge_paisa, discount_paisa, tax_paisa, total_paisa, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'booked', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        merchantId,
        input.merchant_ref ?? null,
        randomToken(16),
        input.service,
        input.priority ? 1 : 0,
        input.fragile ? 1 : 0,
        input.recipient_name,
        input.recipient_name_ur ?? null,
        normalisePhone(input.recipient_phone),
        input.line1,
        input.line2 ?? null,
        input.postcode,
        zone.code,
        pt.lat,
        pt.lng,
        input.weight_g,
        input.length_cm,
        input.width_cm,
        input.height_cm,
        input.cod_paisa,
        items.reduce((n, i) => n + (i.qty ?? 1), 0),
        nowIso,
        promised,
        input.window_start ?? null,
        input.window_end ?? null,
        randomOtp(),
        hold,
        price.version_id,
        price.base,
        price.surcharge,
        price.discount,
        price.tax,
        price.total,
        req.user.id,
        nowIso,
        nowIso,
      );
    const ins = ctx.db.prepare(
      'INSERT INTO shipment_items (shipment_id, sku, description, qty, unit_value_paisa) VALUES (?, ?, ?, ?, ?)',
    );
    for (const it of items)
      ins.run(id, it.sku ?? null, it.description, it.qty ?? 1, it.unit_value_paisa ?? 0);
    addEvent(ctx, id, 'booked', req.user.id, hold ? 'Held for COD verification' : null);
    const shipment = getShipment(ctx, id);
    enqueue(ctx, {
      channel: 'sms',
      to: shipment.recipient_phone,
      template: 'booked',
      payload: {
        id,
        merchant: merchant.name,
        track_url: `${ctx.config.publicUrl}/track/${shipment.tracking_token}`,
      },
      lang: shipment.recipient_name_ur ? 'ur' : 'en',
    });
    emit(ctx, merchantId, 'shipment.booked', {
      id,
      status: 'booked',
      promised_date: promised,
      merchant_ref: shipment.merchant_ref,
    });
    return { shipment, created: true };
  })();
}

const EDITABLE = [
  'recipient_name',
  'recipient_name_ur',
  'recipient_phone',
  'line1',
  'line2',
  'postcode',
  'weight_g',
  'length_cm',
  'width_cm',
  'height_cm',
  'cod_paisa',
  'fragile',
  'priority',
  'window_start',
  'window_end',
  'merchant_ref',
];

/** Edit a shipment until it is assigned (handbook 7). Price is recalculated with the booking-date rate card. */
export function update(ctx, req, s, patch) {
  if (!['draft', 'booked'].includes(s.status))
    throw conflict('A shipment can only be edited before it is assigned to a courier');
  const next = { ...s };
  for (const k of EDITABLE) if (patch[k] !== undefined) next[k] = patch[k];
  if (patch.recipient_phone) next.recipient_phone = normalisePhone(patch.recipient_phone);
  const zone = zoneForPostcode(ctx, next.postcode);
  if (!zone) throw new HttpError(422, 'out_of_area', 'Postcode is outside our delivery area');
  next.zone = zone.code;
  if (patch.postcode) Object.assign(next, pointForPostcode(zone, next.postcode));
  const price = quote(ctx, s.merchant_id, pktParts(s.booked_at).date, {
    ...next,
    fragile: !!next.fragile,
  });
  next.base_paisa = price.base;
  next.surcharge_paisa = price.surcharge;
  next.discount_paisa = price.discount;
  next.tax_paisa = price.tax;
  next.total_paisa = price.total;
  next.rate_version_id = price.version_id;
  const st = ctx.settings();
  next.hold_reason =
    next.cod_paisa > st.cod_hold_paisa
      ? s.hold_reason === 'released'
        ? 'released'
        : 'cod_verification'
      : null;
  if (s.hold_reason === 'released' && next.cod_paisa <= s.cod_paisa) next.hold_reason = 'released';
  const cols = [
    ...EDITABLE,
    'zone',
    'lat',
    'lng',
    'base_paisa',
    'surcharge_paisa',
    'discount_paisa',
    'tax_paisa',
    'total_paisa',
    'rate_version_id',
    'hold_reason',
  ];
  for (const k of ['fragile', 'priority']) next[k] = next[k] ? 1 : 0;
  ctx.db
    .prepare(
      `UPDATE shipments SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
    )
    .run(...cols.map((c) => next[c] ?? null), ctx.nowIso(), s.id);
  addEvent(ctx, s.id, s.status, req.user.id, 'Details updated');
  audit(ctx, req, {
    action: 'shipment.update',
    entity: 'shipment',
    entityId: s.id,
    before: pick(s, cols),
    after: pick(next, cols),
  });
  return getShipment(ctx, s.id);
}

export function cancel(ctx, req, s, reason) {
  if (!['draft', 'booked', 'assigned'].includes(s.status))
    throw conflict('Only shipments that are not yet out for delivery can be cancelled');
  move(ctx, s, 'cancelled', {
    actorId: req.user.id,
    note: reason ?? null,
    set: { courier_id: null, route_id: null },
  });
  ctx.db.prepare('DELETE FROM route_stops WHERE shipment_id = ?').run(s.id);
  ctx.db.prepare('DELETE FROM dispatch_locks WHERE shipment_id = ?').run(s.id);
  audit(ctx, req, {
    action: 'shipment.cancel',
    entity: 'shipment',
    entityId: s.id,
    after: { reason },
  });
  emit(ctx, s.merchant_id, 'shipment.cancelled', { id: s.id, status: 'cancelled' });
  return getShipment(ctx, s.id);
}

/** Finance releases a COD hold (handbook 13). */
export function releaseHold(ctx, req, s) {
  if (s.hold_reason !== 'cod_verification') throw conflict('This shipment is not on hold');
  ctx.db
    .prepare(`UPDATE shipments SET hold_reason = 'released', updated_at = ? WHERE id = ?`)
    .run(ctx.nowIso(), s.id);
  addEvent(ctx, s.id, s.status, req.user.id, 'COD verified; hold released');
  audit(ctx, req, { action: 'shipment.release_hold', entity: 'shipment', entityId: s.id });
  return getShipment(ctx, s.id);
}

/** Held shipments cannot be dispatched. 'released' is not a hold. */
export function isHeld(s) {
  return s.hold_reason === 'cod_verification';
}

function pick(o, keys) {
  const r = {};
  for (const k of keys) r[k] = o[k];
  return r;
}
