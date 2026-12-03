// Delivery with proof. Handbook sections 12 and 13.
import { conflict, badRequest, HttpError } from '../../lib/errors.js';
import { pktDate } from '../../lib/time.js';
import { move } from '../shipments/state.js';
import { getShipment } from '../shipments/service.js';
import { enqueue } from '../notifications/service.js';
import { emit } from '../webhooks/service.js';
import { audit } from '../../lib/audit.js';

export function deliver(ctx, req, shipmentId, { otp, kind, file_id }) {
  return ctx.db.transaction(() => {
    const s = getShipment(ctx, shipmentId);
    if (s.status !== 'out_for_delivery')
      throw conflict('Only shipments out for delivery can be delivered');
    if (req.user.role === 'courier' && s.courier_id !== req.user.courier_id)
      throw new HttpError(403, 'forbidden', 'This is not your shipment');
    const now = ctx.now();
    const proofKind = kind ?? (otp ? 'otp' : null);
    if (s.cod_paisa > 0 && proofKind !== 'otp')
      throw badRequest("Cash on delivery needs the recipient's OTP");
    if (!proofKind) throw badRequest('Proof of delivery is required: OTP, signature or photo');
    let otpOk = null;
    if (proofKind === 'otp') {
      otpOk = String(otp ?? '') === s.otp;
      if (!otpOk) throw new HttpError(422, 'wrong_otp', 'The OTP does not match');
    } else {
      if (!file_id) throw badRequest(`A ${proofKind} needs an uploaded file`);
      const f = ctx.db.prepare('SELECT * FROM files WHERE id = ?').get(file_id);
      if (!f) throw badRequest('Unknown file');
      // Proof must be a fresh upload: never a file that already belongs to another record.
      if (f.owner_type && !(f.owner_type === 'pod' && f.owner_id === s.id))
        throw badRequest('This file cannot be used as proof');
      ctx.db
        .prepare(`UPDATE files SET owner_type = 'pod', owner_id = ? WHERE id = ?`)
        .run(s.id, f.id);
    }
    ctx.db
      .prepare(
        'INSERT INTO pod (shipment_id, kind, file_id, otp_ok, courier_id, captured_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        s.id,
        proofKind,
        file_id ?? null,
        otpOk === null ? null : 1,
        s.courier_id,
        now.toISOString(),
      );
    move(ctx, s, 'delivered', { actorId: req.user.id, set: { delivered_at: now.toISOString() } });
    // Every shipment state change is audited (handbook 22).
    audit(ctx, req, { action: 'shipment.deliver', entity: 'shipment', entityId: s.id, before: { status: 'out_for_delivery' }, after: { status: 'delivered', proof: proofKind } });
    ctx.db
      .prepare('UPDATE route_stops SET done_at = ? WHERE shipment_id = ? AND done_at IS NULL')
      .run(now.toISOString(), s.id);
    if (s.cod_paisa > 0) {
      ctx.db
        .prepare(
          'INSERT INTO cod_collections (shipment_id, courier_id, date, amount_paisa, collected_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(s.id, s.courier_id, pktDate(now), s.cod_paisa, now.toISOString());
    }
    enqueue(ctx, {
      channel: 'sms',
      to: s.recipient_phone,
      template: 'delivered',
      payload: { id: s.id },
      lang: s.recipient_name_ur ? 'ur' : 'en',
    });
    emit(ctx, s.merchant_id, 'shipment.delivered', {
      id: s.id,
      status: 'delivered',
      delivered_at: now.toISOString(),
    });
    return getShipment(ctx, s.id);
  })();
}
