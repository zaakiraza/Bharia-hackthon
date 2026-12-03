// Partner API (integrations, Mission 2): tokens, signatures, idempotency, cursors, jobs.
// The partner API is deliberately thinner than the staff API: it checks zone, status and weight on
// assignment, and leaves the other dispatch rules to the integration (docs: partner business rules).
import crypto from 'node:crypto';
import { HttpError } from '../../lib/errors.js';
import { sha256, hmacHex, safeEqual, verifyPassword } from '../../lib/crypto.js';
import { randomToken } from '../../lib/ids.js';
import { move } from '../shipments/state.js';
import { getShipment, isHeld } from '../shipments/service.js';
import { load } from '../couriers/service.js';
import { hasOpenException } from '../exceptions/service.js';
import { isGrounded } from '../fleet/service.js';
import { emit } from '../webhooks/service.js';

export const ACCESS_SECONDS = 300;
export const REFRESH_SECONDS = 86400;
export const SKEW_SECONDS = 300;
export const MAX_LIMIT = 50;
export const MAX_JOB_ITEMS = 20;
const ROLES = ['admin', 'dispatcher'];

export const perr = (status, code, message, headers) => {
  const e = new HttpError(status, code, message);
  e.headers = headers;
  return e;
};

/** Test state: request log, injected faults, early token expiry, forced version bumps. */
export function partnerState(ctx) {
  if (!ctx.partner) {
    const env = process.env.LM_PARTNER_CLIENTS;
    ctx.partner = {
      clients: ctx.config.partnerClients ?? (env ? env.split(',') : ['LM-DEMO-0001']),
      jobStepMs: ctx.config.partnerJobStepMs ?? 150,
      requests: [],
      faults: [],
      bumpBeforeWrite: new Map(),
      failJobItems: new Map(),
      pollAt: new Map(),
      timers: new Set(),
      rulesVersion: 1,
      ruleOverrides: new Map(),
    };
  }
  return ctx.partner;
}

// ---------- dispatch rules per client ----------

const STOP_CAPS = [24, 28, 32, 40];

/** The dispatch limits for one partner client. They differ per client and can change while an integration runs. */
export function clientRules(ctx, clientId) {
  const st = partnerState(ctx);
  const base = STOP_CAPS[crypto.createHash('sha256').update(String(clientId)).digest()[0] % STOP_CAPS.length];
  return { version: st.rulesVersion, max_stops_per_day: base, priority_min_rating: 4.0, ...st.ruleOverrides.get(clientId) };
}

/** Test hook: change a client's limits and bump the version every response carries. */
export function setClientRules(ctx, clientId, change) {
  const st = partnerState(ctx);
  st.ruleOverrides.set(clientId, { ...st.ruleOverrides.get(clientId), ...change });
  st.rulesVersion++;
}

// ---------- tokens ----------

function storeToken(ctx, kind, clientId, userId, family, seconds) {
  const token = `${kind === 'access' ? 'at' : 'rt'}_${randomToken(32)}`;
  const now = ctx.now();
  ctx.db
    .prepare(
      `INSERT INTO partner_tokens (token_hash, kind, client_id, user_id, family, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      sha256(token),
      kind,
      clientId,
      userId,
      family,
      new Date(now.getTime() + seconds * 1000).toISOString(),
      now.toISOString(),
    );
  return token;
}

function issue(ctx, clientId, user, family) {
  return {
    access_token: storeToken(ctx, 'access', clientId, user.id, family, ACCESS_SECONDS),
    refresh_token: storeToken(ctx, 'refresh', clientId, user.id, family, REFRESH_SECONDS),
    token_type: 'Bearer',
    expires_in: ACCESS_SECONDS,
  };
}

export function grant(ctx, clientId, body) {
  const now = ctx.nowIso();
  if (body?.grant_type === 'password') {
    const user = ctx.db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(String(body.username ?? '').toLowerCase());
    if (
      !user ||
      !user.active ||
      !ROLES.includes(user.role) ||
      !verifyPassword(String(body.password ?? ''), user.password_hash)
    )
      throw perr(
        401,
        'invalid_grant',
        'Username or password is wrong, or the account cannot use the partner API',
      );
    return issue(ctx, clientId, user, `fam_${randomToken(12)}`);
  }
  if (body?.grant_type === 'refresh_token') {
    const row = ctx.db
      .prepare(`SELECT * FROM partner_tokens WHERE token_hash = ? AND kind = 'refresh'`)
      .get(sha256(String(body.refresh_token ?? '')));
    if (!row || row.client_id !== clientId || row.revoked_at || row.expires_at <= now)
      throw perr(401, 'invalid_grant', 'Refresh token is not valid. Sign in again.');
    if (row.used_at) {
      // A refresh token works once. Reuse means it leaked: end the whole session family.
      ctx.db
        .prepare('UPDATE partner_tokens SET revoked_at = ? WHERE family = ? AND revoked_at IS NULL')
        .run(now, row.family);
      throw perr(
        401,
        'invalid_grant',
        'Refresh token was already used. The session has been ended; sign in again.',
      );
    }
    ctx.db
      .prepare('UPDATE partner_tokens SET used_at = ? WHERE token_hash = ?')
      .run(now, row.token_hash);
    const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
    return issue(ctx, clientId, user, row.family);
  }
  throw perr(400, 'unsupported_grant_type', 'grant_type must be password or refresh_token');
}

export function authenticate(ctx, clientId, header) {
  const m = /^Bearer (\S+)$/.exec(header ?? '');
  if (!m) throw perr(401, 'invalid_token', 'Send Authorization: Bearer <access_token>');
  const row = ctx.db
    .prepare(`SELECT * FROM partner_tokens WHERE token_hash = ? AND kind = 'access'`)
    .get(sha256(m[1]));
  if (!row || row.client_id !== clientId || row.revoked_at)
    throw perr(401, 'invalid_token', 'Access token is not valid');
  if (row.expires_at <= ctx.nowIso()) throw perr(401, 'token_expired', 'Access token expired');
  const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
  if (!user?.active) throw perr(401, 'invalid_token', 'Account disabled');
  return user;
}

/** Test hook: every access token issued so far expires now (as after a key rotation). */
export function expireAccessTokens(ctx) {
  ctx.db
    .prepare(`UPDATE partner_tokens SET expires_at = ? WHERE kind = 'access' AND expires_at > ?`)
    .run(ctx.nowIso(), ctx.nowIso());
}

// ---------- signatures ----------

export function signatureBase(method, pathWithQuery, timestamp, body) {
  return `${method.toUpperCase()}\n${pathWithQuery}\n${timestamp}\n${body}`;
}

export function checkSignature(ctx, clientId, req, raw) {
  const ts = req.get('x-lm-timestamp');
  const sig = req.get('x-lm-signature');
  if (!ts || !sig)
    throw perr(401, 'signature_required', 'Writes need X-LM-Timestamp and X-LM-Signature');
  if (!/^\d{9,11}$/.test(ts))
    throw perr(401, 'bad_timestamp', 'X-LM-Timestamp must be Unix seconds');
  const skew = Math.abs(Number(ts) - Math.floor(ctx.now().getTime() / 1000));
  if (skew > SKEW_SECONDS)
    throw perr(
      401,
      'stale_timestamp',
      `X-LM-Timestamp is ${skew} seconds away from the API clock (limit ${SKEW_SECONDS})`,
    );
  const want = `v1=${hmacHex(clientId, signatureBase(req.method, req.originalUrl, ts, raw))}`;
  if (!safeEqual(want, sig))
    throw perr(401, 'bad_signature', 'X-LM-Signature does not match the request');
}

// ---------- idempotency ----------

export function fingerprint(req, raw) {
  return sha256(`${req.method} ${req.originalUrl.split('?')[0]} ${raw}`);
}

export function idempotent(ctx, clientId, key, fp) {
  const row = ctx.db
    .prepare('SELECT * FROM partner_idempotency WHERE client_id = ? AND key = ?')
    .get(clientId, key);
  if (!row) return null;
  if (row.fingerprint !== fp)
    throw perr(
      422,
      'idempotency_key_reused',
      'This Idempotency-Key was used for a different request',
    );
  return {
    status: row.status,
    body: JSON.parse(row.response_json),
    headers: JSON.parse(row.headers_json),
  };
}

export function remember(ctx, clientId, key, fp, status, body, headers = {}) {
  ctx.db
    .prepare(
      `INSERT OR IGNORE INTO partner_idempotency (client_id, key, fingerprint, status, response_json, headers_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(clientId, key, fp, status, JSON.stringify(body), JSON.stringify(headers), ctx.nowIso());
}

// ---------- cursors ----------

export function encodeCursor(ctx, filters, after) {
  const payload = Buffer.from(JSON.stringify({ f: filterKey(filters), a: after })).toString(
    'base64url',
  );
  return `${payload}.${hmacHex(ctx.config.secret, payload).slice(0, 16)}`;
}

export function decodeCursor(ctx, cursor, filters) {
  const [payload, mac] = String(cursor).split('.');
  if (!payload || !mac || hmacHex(ctx.config.secret, payload).slice(0, 16) !== mac)
    throw perr(400, 'invalid_cursor', 'This cursor is not valid');
  const c = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (c.f !== filterKey(filters))
    throw perr(400, 'invalid_cursor', 'This cursor belongs to a request with other filters');
  return c.a;
}

function filterKey(filters) {
  return sha256(
    JSON.stringify(
      Object.keys(filters)
        .sort()
        .map((k) => [k, filters[k] ?? null]),
    ),
  ).slice(0, 16);
}

/** Page size actually served: the limit, but some pages are deliberately shorter. */
export function servedSize(limit, after) {
  const n = Math.min(Math.max(limit, 1), MAX_LIMIT);
  const h = parseInt(sha256(String(after ?? 'start')).slice(0, 2), 16);
  return h % 3 === 0 && n > 3 ? n - 3 : n;
}

// ---------- representations ----------

export function shipmentOut(ctx, s) {
  return {
    id: s.id,
    merchant_id: s.merchant_id,
    merchant_ref: s.merchant_ref,
    status: s.status,
    service: s.service,
    priority: !!s.priority,
    fragile: !!s.fragile,
    zone: s.zone,
    postcode: s.postcode,
    recipient: { name: s.recipient_name, phone: s.recipient_phone },
    weight_g: s.weight_g,
    dims_cm: [s.length_cm, s.width_cm, s.height_cm],
    cod_paisa: s.cod_paisa,
    total_paisa: s.total_paisa,
    booked_at: s.booked_at,
    promised_date: s.promised_date,
    next_attempt_date: s.next_attempt_date,
    attempts: s.attempts,
    courier_id: s.courier_id,
    on_hold: isHeld(s),
    open_exception: hasOpenException(ctx, s.id),
    delivered_at: s.delivered_at,
    version: s.version,
    updated_at: s.updated_at,
  };
}

export function courierOut(ctx, c, { detail = false } = {}) {
  const out = {
    id: c.id,
    name: c.name,
    zone: c.zone,
    status: c.status,
    rating: c.rating,
    vehicle_id: c.vehicle_id,
  };
  if (!detail) return out;
  const v = c.vehicle_id
    ? ctx.db.prepare('SELECT * FROM vehicles WHERE id = ?').get(c.vehicle_id)
    : null;
  return {
    ...out,
    shifts: ctx.db
      .prepare(
        'SELECT weekday, start_time AS start, end_time AS end FROM shifts WHERE courier_id = ? ORDER BY weekday, start_time',
      )
      .all(c.id),
    leave: ctx.db
      .prepare(
        `SELECT from_date AS "from", to_date AS "to" FROM leave_requests WHERE courier_id = ? AND status = 'approved' ORDER BY from_date`,
      )
      .all(c.id),
    vehicle: v
      ? {
          id: v.id,
          type: v.type,
          max_weight_g: v.max_weight_g,
          max_volume_cm3: v.max_volume_cm3,
          grounded: isGrounded(ctx, v.id),
        }
      : null,
  };
}

// ---------- assignment (thin: zone, status and weight only) ----------

export function partnerAssign(ctx, user, s, courierId) {
  if (!['booked', 'attempted'].includes(s.status))
    throw perr(
      409,
      'not_assignable',
      `A ${s.status.replace(/_/g, ' ')} shipment cannot be assigned`,
    );
  const courier = ctx.db.prepare('SELECT * FROM couriers WHERE id = ?').get(courierId);
  if (!courier) throw perr(404, 'not_found', 'Courier not found');
  if (courier.zone !== s.zone) throw perr(422, 'wrong_zone', 'The courier works in another zone');
  const date = s.next_attempt_date ?? s.promised_date;
  const v = courier.vehicle_id
    ? ctx.db.prepare('SELECT * FROM vehicles WHERE id = ?').get(courier.vehicle_id)
    : null;
  const l = load(ctx, courier.id, date);
  if (!v || l.weight_g + s.weight_g > v.max_weight_g)
    throw perr(422, 'over_weight', 'The courier cannot carry this much weight that day');
  move(ctx, s, 'assigned', {
    actorId: user.id,
    note: `Assigned to ${courier.name} (partner API)`,
    set: { courier_id: courier.id },
  });
  emit(ctx, s.merchant_id, 'shipment.assigned', { id: s.id, status: 'assigned' });
  return getShipment(ctx, s.id);
}

// ---------- jobs ----------

export function createJob(ctx, clientId, user, items) {
  const id = `job_${randomToken(10)}`;
  const take = items.slice(0, MAX_JOB_ITEMS);
  ctx.db
    .prepare(
      `INSERT INTO partner_jobs (id, client_id, type, status, items_json, ignored_json, created_by, created_at) VALUES (?, ?, 'assign', 'queued', ?, ?, ?, ?)`,
    )
    .run(
      id,
      clientId,
      JSON.stringify(take),
      JSON.stringify(items.slice(MAX_JOB_ITEMS)),
      user.id,
      ctx.nowIso(),
    );
  const st = partnerState(ctx);
  let seq = 0;
  const step = () => {
    st.timers.delete(t);
    const job = ctx.db.prepare('SELECT * FROM partner_jobs WHERE id = ?').get(id);
    if (!job) return;
    if (seq === 0)
      ctx.db.prepare(`UPDATE partner_jobs SET status = 'running' WHERE id = ?`).run(id);
    if (seq < take.length) {
      runItem(ctx, user, id, seq, take[seq]);
      seq++;
      ctx.db.prepare('UPDATE partner_jobs SET processed = ? WHERE id = ?').run(seq, id);
      t = setTimeout(step, st.jobStepMs);
      st.timers.add(t);
      return;
    }
    const failed = ctx.db
      .prepare(
        `SELECT COUNT(*) AS n FROM partner_job_results WHERE job_id = ? AND outcome = 'failed'`,
      )
      .get(id).n;
    ctx.db
      .prepare('UPDATE partner_jobs SET status = ?, finished_at = ? WHERE id = ?')
      .run(failed ? (failed === take.length ? 'failed' : 'partial') : 'done', ctx.nowIso(), id);
  };
  let t = setTimeout(step, st.jobStepMs);
  st.timers.add(t);
  return id;
}

function runItem(ctx, user, jobId, seq, item) {
  const st = partnerState(ctx);
  const rec = (outcome, code = null, message = null, retryable = false) =>
    ctx.db
      .prepare(
        `INSERT INTO partner_job_results (job_id, seq, shipment_id, courier_id, outcome, code, message, retryable) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        jobId,
        seq,
        String(item.shipment_id),
        item.courier_id ?? null,
        outcome,
        code,
        message,
        retryable ? 1 : 0,
      );
  const busy = st.failJobItems.get(item.shipment_id);
  if (busy > 0) {
    st.failJobItems.set(item.shipment_id, busy - 1);
    return rec('failed', 'busy', 'The shipment was busy; try again', true);
  }
  try {
    const s = getShipment(ctx, String(item.shipment_id));
    ctx.db.transaction(() => partnerAssign(ctx, user, s, String(item.courier_id)))();
    rec('assigned');
  } catch (e) {
    rec('failed', e.code ?? 'error', e.message, false);
  }
}

export function jobOut(ctx, job) {
  const total = JSON.parse(job.items_json).length;
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    progress: total ? Math.round((job.processed / total) * 100) / 100 : 1,
    items: total,
    ignored: JSON.parse(job.ignored_json).length,
    created_at: job.created_at,
    finished_at: job.finished_at,
  };
}

export const newRequestId = () => crypto.randomUUID();
