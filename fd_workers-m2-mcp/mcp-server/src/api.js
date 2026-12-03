// Partner API client. Handles everything the docs require of an integration:
//   m2-client-id   X-LM-Client on every request
//   m2-auth        password login, rotating refresh tokens (single flight), repeat once after refresh
//   m2-signing     HMAC over METHOD\nPATH\nTIMESTAMP\nBODY with the API clock, exact body bytes
//   m2-idempotency one key per logical action, reused on every retry
//   m2-errors      503/429 wait at least Retry-After, at most 3 retries; dropped connections retried with the same key
//   m2-business-rules X-LM-Rules-Version tracking
//   m2-api-reference  v1 shipment reads retired (410) -> follow the successor link to v2
import crypto from 'node:crypto';
import { ToolError } from './errors.js';

export const CLIENT_ID = 'DSP-V923';
const MAX_RETRIES = 3;
const REQUEST_TIMEOUT_MS = 20000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => process.stderr.write(`[lm-api] ${a.join(' ')}\n`);

export class PartnerApi {
  constructor({ baseUrl, user, password }) {
    this.root = String(baseUrl ?? 'http://localhost:3000').replace(/\/+$/, '');
    this.user = user;
    this.password = password;
    this.access = null;
    this.refreshToken = null;
    this.authFlight = null; // shared promise while a login or refresh is running
    this.clockOffsetMs = null; // API clock minus local clock
    this.rulesVersionSeen = null; // last X-LM-Rules-Version header
    this.rules = null; // { version, max_stops_per_day, priority_min_rating }
    this.v2Reads = false; // v1 shipment reads retired
  }

  // ---------- clock ----------

  noteDate(res) {
    const d = res.headers.get('date');
    const t = d ? Date.parse(d) : NaN;
    // Date has 1 s resolution; keep the offset that puts us closest to the API (within the 300 s limit anyway).
    if (!Number.isNaN(t)) this.clockOffsetMs = t + 500 - Date.now();
  }

  async syncClock() {
    const res = await this.fetchRaw('GET', '/partner/v1/time', '', {});
    this.noteDate(res);
    try {
      const body = await res.json();
      const t = Date.parse(body?.now);
      if (!Number.isNaN(t)) this.clockOffsetMs = t - Date.now();
    } catch {
      /* Date header already noted */
    }
  }

  async apiNowSeconds() {
    if (this.clockOffsetMs === null) await this.syncClock();
    return Math.floor((Date.now() + this.clockOffsetMs) / 1000);
  }

  // ---------- low level ----------

  async fetchRaw(method, path, body, headers) {
    const res = await fetch(this.root + path, {
      method,
      headers: { 'X-LM-Client': CLIENT_ID, Accept: 'application/json', ...headers },
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return res;
  }

  // ---------- auth ----------

  async tokenRequest(payload) {
    const body = JSON.stringify(payload);
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await this.fetchRaw('POST', '/partner/v1/oauth/token', body, {
          'Content-Type': 'application/json',
        });
      } catch (e) {
        if (attempt < MAX_RETRIES) {
          await sleep(500 * (attempt + 1));
          continue;
        }
        throw new ToolError('unavailable', `Token request failed: ${e.message}`);
      }
      this.noteDate(res);
      const data = await readJson(res);
      if (res.ok) return data;
      const code = data?.error?.code ?? `http_${res.status}`;
      if ((res.status === 503 || res.status === 429) && attempt < MAX_RETRIES) {
        await sleep(retryAfterMs(res));
        continue;
      }
      const err = new ToolError(code, data?.error?.message ?? `Token request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
  }

  async login() {
    const t = await this.tokenRequest({
      grant_type: 'password',
      username: this.user,
      password: this.password,
    });
    this.access = t.access_token;
    this.refreshToken = t.refresh_token;
  }

  /** Get a usable access token. Concurrent callers share one login/refresh. */
  async ensureToken() {
    if (this.access) return this.access;
    if (!this.authFlight)
      this.authFlight = this.login().finally(() => {
        this.authFlight = null;
      });
    await this.authFlight;
    return this.access;
  }

  /**
   * The token `stale` failed. Refresh once (shared by everyone who saw the same expired token);
   * if the refresh token is refused, sign in again with the password.
   */
  async renew(stale) {
    if (this.authFlight) return this.authFlight;
    if (this.access && this.access !== stale) return; // someone else already renewed
    this.authFlight = (async () => {
      const rt = this.refreshToken;
      this.access = null;
      if (rt) {
        this.refreshToken = null; // a refresh token works once: never send it twice
        try {
          const t = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: rt });
          this.access = t.access_token;
          this.refreshToken = t.refresh_token;
          return;
        } catch (e) {
          log('refresh failed:', e.code ?? e.message, '-> password login');
        }
      }
      await this.login();
    })().finally(() => {
      this.authFlight = null;
    });
    return this.authFlight;
  }

  // ---------- requests ----------

  /**
   * Call the partner API.
   * opts: { query, body, idempotencyKey, ifMatch, allow: [status...] }
   * Returns { status, headers, data }. Throws ToolError with the API's error code otherwise.
   */
  async request(method, path, opts = {}) {
    method = method.toUpperCase();
    const isWrite = !['GET', 'HEAD'].includes(method);
    const qs = opts.query ? buildQuery(opts.query) : '';
    // Serialise once; the same bytes are signed and sent on every attempt.
    const bodyStr = isWrite ? (opts.body === undefined ? '' : JSON.stringify(opts.body)) : '';
    let version = this.v2Reads && !isWrite && /^\/shipments(\/|$)/.test(path) ? 'v2' : 'v1';
    let authRepeated = false;
    let staleRepeated = false;
    let busyRetries = 0;
    let dropRetries = 0;

    for (;;) {
      const fullPath = `/partner/${version}${path}${qs}`;
      const token = await this.ensureToken();
      const headers = { Authorization: `Bearer ${token}` };
      if (isWrite) {
        headers['Content-Type'] = 'application/json';
        const ts = String(await this.apiNowSeconds());
        headers['X-LM-Timestamp'] = ts;
        headers['X-LM-Signature'] = `v1=${crypto
          .createHmac('sha256', CLIENT_ID)
          .update(`${method}\n${fullPath}\n${ts}\n${bodyStr}`)
          .digest('hex')}`;
        if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
      }
      if (opts.ifMatch) headers['If-Match'] = opts.ifMatch;

      let res;
      try {
        res = await this.fetchRaw(method, fullPath, bodyStr, headers);
      } catch (e) {
        // No answer: the write may or may not have happened. Retry with the SAME Idempotency-Key.
        if (dropRetries < MAX_RETRIES && (!isWrite || opts.idempotencyKey || opts.safeRetry)) {
          dropRetries++;
          log(`${method} ${fullPath}: no answer (${e.message}); retry ${dropRetries}`);
          await sleep(300 * dropRetries);
          continue;
        }
        throw new ToolError('unavailable', `No answer from the partner API: ${e.message}`);
      }
      this.noteDate(res);
      const rv = res.headers.get('x-lm-rules-version');
      if (rv !== null && rv !== undefined) this.rulesVersionSeen = String(rv);
      const data = await readJson(res);

      if (res.ok || opts.allow?.includes(res.status))
        return { status: res.status, headers: res.headers, data };

      const code = data?.error?.code ?? `http_${res.status}`;
      const message = data?.error?.message ?? `HTTP ${res.status}`;

      if ((res.status === 503 || res.status === 429) && busyRetries < MAX_RETRIES) {
        busyRetries++;
        const wait = retryAfterMs(res);
        log(`${method} ${fullPath}: ${res.status} ${code}; waiting ${wait} ms (retry ${busyRetries})`);
        await sleep(wait);
        continue;
      }
      if (res.status === 401 && ['token_expired', 'invalid_token'].includes(code) && !authRepeated) {
        authRepeated = true;
        await this.renew(token);
        continue;
      }
      if (res.status === 401 && code === 'stale_timestamp' && !staleRepeated) {
        staleRepeated = true;
        await this.syncClock();
        continue;
      }
      if (res.status === 410 && !isWrite && version === 'v1') {
        // v1 shipment reads retired: the same data lives under the successor version.
        this.v2Reads = true;
        version = 'v2';
        continue;
      }
      const err = new ToolError(code, message);
      err.status = res.status;
      err.headers = res.headers;
      throw err;
    }
  }

  get(path, query, opts = {}) {
    return this.request('GET', path, { ...opts, query });
  }

  /** Every item of a cursor-paged list (all pages, same filters, never stop on a short page). */
  async all(path, query = {}) {
    const items = [];
    let cursor = null;
    const seenCursors = new Set();
    for (let i = 0; i < 1000; i++) {
      const q = { ...query, limit: 50, ...(cursor ? { cursor } : {}) };
      const { data } = await this.get(path, q);
      for (const it of Array.isArray(data?.items) ? data.items : []) items.push(it);
      cursor = data?.next_cursor ?? null;
      if (!cursor || seenCursors.has(cursor)) break;
      seenCursors.add(cursor);
    }
    return items;
  }

  // ---------- rules (m2-business-rules) ----------

  async getRules() {
    if (!this.rules || (this.rulesVersionSeen !== null && String(this.rules.version) !== this.rulesVersionSeen)) {
      const { data } = await this.get('/rules');
      this.rules = {
        version: data?.version ?? null,
        max_stops_per_day: Number(data?.max_stops_per_day ?? Infinity),
        priority_min_rating: Number(data?.priority_min_rating ?? 4.0),
      };
      if (data?.version !== undefined && data?.version !== null) this.rulesVersionSeen = String(data.version);
    }
    return this.rules;
  }
}

export const newKey = () => crypto.randomUUID();

function retryAfterMs(res) {
  const h = res.headers.get('retry-after');
  let s = h === null ? NaN : Number(h);
  if (Number.isNaN(s) && h) {
    const t = Date.parse(h);
    if (!Number.isNaN(t)) s = Math.max(0, (t - Date.now()) / 1000);
  }
  if (!Number.isFinite(s) || s < 0) s = 1;
  // "Wait at least Retry-After seconds": add a margin so we are never early.
  return Math.ceil(s * 1000) + 250;
}

async function readJson(res) {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function buildQuery(q) {
  const parts = [];
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}
