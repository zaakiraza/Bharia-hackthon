// Merchant onboarding (KYC). Handbook section 33.
import crypto from 'node:crypto';
import { conflict, notFound, badRequest, HttpError } from '../../lib/errors.js';
import { nextId } from '../../lib/ids.js';
import { audit } from '../../lib/audit.js';
import { sha256, hashPassword } from '../../lib/crypto.js';
import { pktDate, daysBetween } from '../../lib/time.js';
import { zoneForPostcode } from '../geo/service.js';
import { saveVersion } from '../rate-cards/routes.js';
import { defaultRateCard } from '../merchants/routes.js';
import { forgot } from '../auth/service.js';
import { enqueue } from '../notifications/service.js';

export const NTN_RE = /^\d{7}-\d$/;
export const CNIC_RE = /^\d{5}-\d{7}-\d$/;
export const EXPIRE_DAYS = 30;

export function getApplication(ctx, id) {
  const a = ctx.db.prepare('SELECT * FROM merchant_applications WHERE id = ?').get(id);
  if (!a) throw notFound('Application');
  a.documents = ctx.db
    .prepare(
      'SELECT d.id, d.kind, d.file_id, d.created_at, f.original_name, f.mime FROM application_documents d JOIN files f ON f.id = d.file_id WHERE d.application_id = ? ORDER BY d.id',
    )
    .all(id);
  return a;
}

/** Public: submit an application. Returns the application and a one-time access key for uploads. */
export function submit(ctx, b) {
  if (!NTN_RE.test(b.ntn))
    throw new HttpError(422, 'validation_failed', 'Some fields are not valid', {
      ntn: 'must look like 1234567-8',
    });
  if (!CNIC_RE.test(b.owner_cnic))
    throw new HttpError(422, 'validation_failed', 'Some fields are not valid', {
      owner_cnic: 'must look like 35202-1234567-1',
    });
  if (!zoneForPostcode(ctx, b.postcode))
    throw new HttpError(422, 'out_of_area', 'We do not pick up from that postcode yet');
  if (ctx.db.prepare('SELECT 1 FROM merchants WHERE ntn = ?').get(b.ntn))
    throw conflict('A merchant with this NTN already exists');
  if (
    ctx.db
      .prepare(
        `SELECT 1 FROM merchant_applications WHERE ntn = ? AND status IN ('submitted', 'in_review', 'more_info')`,
      )
      .get(b.ntn)
  ) {
    throw conflict('An application for this NTN is already in progress');
  }
  const id = nextId(ctx.db, 'merchant_applications');
  const key = crypto.randomBytes(18).toString('base64url');
  const now = ctx.nowIso();
  ctx.db
    .prepare(
      `INSERT INTO merchant_applications (id, business_name, contact_name, email, phone, ntn, owner_cnic, address, postcode, expected_monthly_parcels, status, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?)`,
    )
    .run(
      id,
      b.business_name,
      b.contact_name,
      b.email,
      b.phone,
      b.ntn,
      b.owner_cnic,
      b.address,
      b.postcode,
      b.expected_monthly_parcels ?? 0,
      `key:${sha256(key)}`,
      now,
      now,
    );
  return { application: publicView(getApplication(ctx, id)), access_key: key };
}

export function checkKey(ctx, id, key) {
  const a = ctx.db.prepare('SELECT note FROM merchant_applications WHERE id = ?').get(id);
  const stored = a?.note?.split('\n').find((l) => l.startsWith('key:'));
  if (!stored || stored.slice(4) !== sha256(String(key ?? '')))
    throw new HttpError(403, 'forbidden', 'Wrong application key');
}

export function publicView(a) {
  return {
    id: a.id,
    business_name: a.business_name,
    status: a.status,
    documents: a.documents.map((d) => ({ kind: d.kind, name: d.original_name })),
    message: a.status === 'more_info' ? reviewerNote(a) : null,
  };
}

function reviewerNote(a) {
  return (
    (a.note ?? '')
      .split('\n')
      .filter((l) => !l.startsWith('key:'))
      .join('\n') || null
  );
}

export function addDocument(ctx, id, kind, fileId) {
  const a = getApplication(ctx, id);
  if (!['submitted', 'more_info', 'in_review'].includes(a.status))
    throw conflict('This application is closed');
  ctx.db
    .prepare(
      'INSERT INTO application_documents (application_id, kind, file_id, created_at) VALUES (?, ?, ?, ?)',
    )
    .run(id, kind, fileId, ctx.nowIso());
  ctx.db
    .prepare(`UPDATE files SET owner_type = 'application', owner_id = ? WHERE id = ?`)
    .run(id, fileId);
  if (a.status === 'more_info')
    ctx.db
      .prepare(`UPDATE merchant_applications SET status = 'in_review', updated_at = ? WHERE id = ?`)
      .run(ctx.nowIso(), id);
  return publicView(getApplication(ctx, id));
}

function setStatus(ctx, req, a, status, note) {
  const key = (a.note ?? '').split('\n').find((l) => l.startsWith('key:'));
  const newNote = [key, note].filter(Boolean).join('\n');
  ctx.db
    .prepare(
      `UPDATE merchant_applications SET status = ?, reviewer_id = ?, note = ?, more_info_at = CASE WHEN ? = 'more_info' THEN ? ELSE more_info_at END, updated_at = ? WHERE id = ?`,
    )
    .run(status, req.user.id, newNote, status, ctx.nowIso(), ctx.nowIso(), a.id);
  audit(ctx, req, {
    action: `application.${status}`,
    entity: 'application',
    entityId: a.id,
    before: { status: a.status },
    after: { status, note },
  });
}

export function startReview(ctx, req, id) {
  const a = getApplication(ctx, id);
  if (a.status !== 'submitted') throw conflict(`This application is ${a.status}`);
  setStatus(ctx, req, a, 'in_review');
  return getApplication(ctx, id);
}

export function askMore(ctx, req, id, note) {
  const a = getApplication(ctx, id);
  if (a.status !== 'in_review') throw conflict('Start the review first');
  if (!note) throw badRequest('Say what is missing');
  setStatus(ctx, req, a, 'more_info', note);
  enqueue(ctx, {
    channel: 'email',
    to: a.email,
    template: 'password_reset',
    payload: { url: `${ctx.config.publicUrl}/apply/${a.id}` },
  });
  return getApplication(ctx, id);
}

export function reject(ctx, req, id, note) {
  const a = getApplication(ctx, id);
  if (!['submitted', 'in_review', 'more_info'].includes(a.status))
    throw conflict(`This application is ${a.status}`);
  if (!note) throw badRequest('Give a reason');
  setStatus(ctx, req, a, 'rejected', note);
  return getApplication(ctx, id);
}

/** Approve: create the merchant, contract, rate card and a merchant_admin user who gets a set-password link. */
export function approve(ctx, req, id, { code, terms_days = 15, discount_bp = 0 }) {
  const a = getApplication(ctx, id);
  if (a.status !== 'in_review') throw conflict('Only applications in review can be approved');
  if (!a.documents.some((d) => ['business_registration', 'utility_bill'].includes(d.kind)))
    throw new HttpError(
      422,
      'documents_missing',
      'A business registration or utility bill is required',
    );
  if (ctx.db.prepare('SELECT 1 FROM merchants WHERE code = ?').get(code))
    throw conflict('Merchant code is taken');
  if (ctx.db.prepare('SELECT 1 FROM users WHERE email = ?').get(a.email))
    throw conflict('A user with this email already exists');
  const zone = zoneForPostcode(ctx, a.postcode);
  const today = pktDate(ctx.now());
  const merchantId = nextId(ctx.db, 'merchants');
  ctx.db.transaction(() => {
    ctx.db
      .prepare(
        `INSERT INTO merchants (id, code, name, legal_name, ntn, email, phone, address, zone, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
      )
      .run(
        merchantId,
        code,
        a.business_name,
        a.business_name,
        a.ntn,
        a.email,
        a.phone,
        a.address,
        zone.code,
        ctx.nowIso(),
      );
    ctx.db
      .prepare(
        `INSERT INTO contracts (merchant_id, terms_days, credit_limit_paisa, discount_bp, starts_on, status) VALUES (?, ?, 0, ?, ?, 'active')`,
      )
      .run(merchantId, terms_days, discount_bp, today);
    ctx.db
      .prepare('INSERT INTO rate_cards (id, merchant_id, name) VALUES (?, ?, ?)')
      .run(nextId(ctx.db, 'rate_cards'), merchantId, `${a.business_name} standard`);
    const uid = nextId(ctx.db, 'users');
    ctx.db
      .prepare(
        `INSERT INTO users (id, email, name, phone, password_hash, role, merchant_id, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'merchant_admin', ?, 1, ?, ?)`,
      )
      .run(
        uid,
        a.email,
        a.contact_name,
        a.phone,
        hashPassword(crypto.randomBytes(24).toString('hex')),
        merchantId,
        ctx.nowIso(),
        ctx.nowIso(),
      );
    ctx.db
      .prepare(
        `UPDATE merchant_applications SET status = 'approved', merchant_id = ?, reviewer_id = ?, updated_at = ? WHERE id = ?`,
      )
      .run(merchantId, req.user.id, ctx.nowIso(), id);
  })();
  saveVersion(ctx, req, merchantId, defaultRateCard(today));
  const reset = forgot(ctx, a.email);
  if (reset)
    enqueue(ctx, {
      channel: 'email',
      to: a.email,
      template: 'password_reset',
      payload: { url: `${ctx.config.publicUrl}/reset?token=${reset.token}` },
    });
  audit(ctx, req, {
    action: 'application.approved',
    entity: 'application',
    entityId: id,
    after: { merchant_id: merchantId },
  });
  return getApplication(ctx, id);
}

/** Close applications waiting for more information for over 30 days. */
export function expireStale(ctx) {
  const today = pktDate(ctx.now());
  let n = 0;
  for (const a of ctx.db
    .prepare(`SELECT id, more_info_at FROM merchant_applications WHERE status = 'more_info'`)
    .all()) {
    if (a.more_info_at && daysBetween(pktDate(a.more_info_at), today) > EXPIRE_DAYS) {
      ctx.db
        .prepare(`UPDATE merchant_applications SET status = 'expired', updated_at = ? WHERE id = ?`)
        .run(ctx.nowIso(), a.id);
      n++;
    }
  }
  return { expired: n };
}
