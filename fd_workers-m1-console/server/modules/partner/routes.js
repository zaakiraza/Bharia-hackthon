// Partner API routes: /partner/v1. Documented for integrators on the SuperComp docs server (Mission 2).
import express from 'express';
import { router } from '../../lib/http.js';
import { HttpError } from '../../lib/errors.js';
import { validate } from '../../lib/validate.js';
import { pktInstant, pktDate, isValidDate } from '../../lib/time.js';
import { shipmentSchema, checkWindow } from '../shipments/schema.js';
import { book, getShipment } from '../shipments/service.js';
import { quote } from '../rate-cards/pricing.js';
import { zoneForPostcode } from '../geo/service.js';
import { load, WORK_DATE_SQL } from '../couriers/service.js';
import { shiftOn } from '../shifts/service.js';
import { computeEtas, sequence } from '../routes/service.js';
import * as P from './service.js';

const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];

export function mount(app, ctx) {
  const st = P.partnerState(ctx);
  const r = router();

  // Raw body: signatures are computed over the exact bytes sent.
  r.use(express.raw({ type: () => true, limit: '256kb' }));

  // Request log (test hooks read it), API clock in the Date header, client check, injected faults.
  r.use((req, res, next) => {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    req.rawBody = raw;
    const entry = {
      at: Date.now(),
      method: req.method,
      path: req.originalUrl,
      client: req.get('x-lm-client') ?? null,
      idempotency_key: req.get('idempotency-key') ?? null,
      if_match: req.get('if-match') ?? null,
      signed: !!req.get('x-lm-signature'),
      auth: !!req.get('authorization'),
      body: raw,
      status: null,
      code: null,
    };
    st.requests.push(entry);
    if (st.requests.length > 5000) st.requests.shift();
    req.logEntry = entry;
    res.set('Date', ctx.now().toUTCString());
    res.set('X-Request-Id', P.newRequestId());
    const json = res.json.bind(res);
    res.json = (body) => {
      entry.status = res.statusCode;
      entry.code = body?.error?.code ?? null;
      if (req.dropAfterCommit) {
        entry.status = 0;
        req.socket.destroy();
        return res;
      }
      return json(st.drift && req.method === 'GET' ? st.drift(body, req) : body);
    };
    if (raw && req.get('content-type')?.includes('json')) {
      try {
        req.body = JSON.parse(raw);
      } catch {
        throw P.perr(400, 'bad_json', 'Request body is not valid JSON');
      }
    } else req.body = {};
    const client = req.get('x-lm-client');
    if (!client || !(ctx.config.partnerClients ?? st.clients).includes(client))
      throw P.perr(403, 'unknown_client', 'Unknown or missing X-LM-Client');
    req.clientId = client;
    res.set('X-LM-Rules-Version', String(st.rulesVersion));
    if (req.baseUrl === '/partner/v1' && /^\/shipments(\/|\?|$)/.test(req.url)) {
      const next = req.originalUrl.replace('/partner/v1/', '/partner/v2/');
      res.set('Link', `<${next}>; rel="successor-version"`);
      res.set('Deprecation', 'true');
      res.set('Sunset', 'Wed, 16 Dec 2026 00:00:00 GMT');
      if (st.sunset && req.method === 'GET') throw P.perr(410, 'gone', 'v1 shipment reads are retired; use the successor-version link');
    }
    const i = st.faults.findIndex(
      (f) => (!f.method || f.method === req.method) && new RegExp(f.path).test(req.originalUrl),
    );
    if (i >= 0 && st.faults[i].drop) {
      const f = st.faults[i];
      if (--f.times <= 0) st.faults.splice(i, 1);
      req.dropAfterCommit = true;
    } else if (i >= 0) {
      const f = st.faults[i];
      if (--f.times <= 0) st.faults.splice(i, 1);
      throw P.perr(
        f.status,
        f.status === 429 ? 'rate_limited' : 'unavailable',
        f.status === 429 ? 'Too many requests' : 'Service temporarily unavailable',
        f.retryAfter !== undefined ? { 'Retry-After': String(f.retryAfter) } : undefined,
      );
    }
    next();
  });

  r.get('/time', (_req, res) => res.json({ now: ctx.nowIso() }));

  r.get('/rules', (req, res) => res.json(P.clientRules(ctx, req.clientId)));

  r.post('/oauth/token', (req, res) => res.json(P.grant(ctx, req.clientId, req.body)));

  // Everything below needs a token. Writes also need a signature and an Idempotency-Key.
  r.use((req, _res, next) => {
    req.user = P.authenticate(ctx, req.clientId, req.get('authorization'));
    if (WRITE_METHODS.includes(req.method)) P.checkSignature(ctx, req.clientId, req, req.rawBody);
    next();
  });

  /** Wrap a data-changing handler with Idempotency-Key handling. */
  const idem = (handler) => (req, res) => {
    const key = req.get('idempotency-key');
    if (!key)
      throw P.perr(
        428,
        'idempotency_key_required',
        'Send an Idempotency-Key header with every write',
      );
    if (key.length < 8 || key.length > 100)
      throw P.perr(400, 'bad_idempotency_key', 'Idempotency-Key must be 8 to 100 characters');
    const fp = P.fingerprint(req, req.rawBody);
    const seen = P.idempotent(ctx, req.clientId, key, fp);
    if (seen) {
      res.set(seen.headers);
      res.set('Idempotent-Replayed', 'true');
      return res.status(seen.status).json(seen.body);
    }
    const out = handler(req, res);
    P.remember(ctx, req.clientId, key, fp, out.status, out.body, out.headers);
    if (out.headers) res.set(out.headers);
    res.status(out.status).json(out.body);
  };

  const limitOf = (q) => {
    const n = q.limit === undefined ? 20 : Number(q.limit);
    if (!Number.isInteger(n) || n < 1)
      throw P.perr(400, 'bad_limit', 'limit must be a whole number from 1');
    return Math.min(n, P.MAX_LIMIT);
  };
  const dateParam = (v, name, required = false) => {
    if (v === undefined || v === '') {
      if (required) throw P.perr(400, 'bad_request', `${name} is required (YYYY-MM-DD)`);
      return null;
    }
    if (!isValidDate(String(v))) throw P.perr(400, 'bad_request', `${name} must be YYYY-MM-DD`);
    return String(v);
  };

  /** Keyset paging by id with signed, filter-bound cursors and deliberately uneven page sizes. */
  function page(req, filters, sql, params) {
    const limit = limitOf(req.query);
    const after = req.query.cursor ? P.decodeCursor(ctx, req.query.cursor, filters) : null;
    const size = P.servedSize(limit, after);
    const rows = ctx.db
      .prepare(`${sql} ${after ? 'AND id > ?' : ''} ORDER BY id LIMIT ?`)
      .all(...params, ...(after ? [after] : []), size + 1);
    const more = rows.length > size;
    const items = rows.slice(0, size);
    return {
      items,
      next_cursor: more ? P.encodeCursor(ctx, filters, items[items.length - 1].id) : null,
    };
  }

  // ---------- shipments ----------

  r.get('/shipments', (req, res) => {
    const q = req.query;
    const filters = {
      zone: q.zone,
      status: q.status,
      merchant_id: q.merchant_id,
      work_date: dateParam(q.work_date, 'work_date'),
      courier_id: q.courier_id,
      unassigned: q.unassigned,
    };
    const where = ['1 = 1'];
    const params = [];
    if (filters.zone) where.push('zone = ?'), params.push(String(filters.zone));
    if (filters.status) {
      const vals = String(filters.status).split(',');
      where.push(`status IN (${vals.map(() => '?').join(',')})`);
      params.push(...vals);
    }
    if (filters.merchant_id)
      where.push('merchant_id = ?'), params.push(String(filters.merchant_id));
    if (filters.courier_id) where.push('courier_id = ?'), params.push(String(filters.courier_id));
    if (filters.work_date) where.push(`${WORK_DATE_SQL} = ?`), params.push(filters.work_date);
    if (filters.unassigned === 'true') where.push('courier_id IS NULL');
    if (q.merchant_ref)
      where.push('merchant_ref = ?'),
        params.push(String(q.merchant_ref)),
        (filters.merchant_ref = q.merchant_ref);
    const out = page(req, filters, `SELECT * FROM shipments WHERE ${where.join(' AND ')}`, params);
    res.json({ items: out.items.map((s) => P.shipmentOut(ctx, s)), next_cursor: out.next_cursor });
  });

  r.get('/shipments/:id', (req, res) => {
    const s = getShipment(ctx, req.params.id);
    res.set('ETag', `"v${s.version}"`);
    res.json(P.shipmentOut(ctx, s));
  });

  r.get('/shipments/:id/events', (req, res) => {
    getShipment(ctx, req.params.id);
    res.json({
      items: ctx.db
        .prepare(
          'SELECT at, status, note FROM shipment_events WHERE shipment_id = ? ORDER BY at, id',
        )
        .all(req.params.id),
    });
  });

  r.post('/quotes', (req, res) => {
    const b = req.body ?? {};
    const zone = b.postcode ? zoneForPostcode(ctx, String(b.postcode)) : null;
    if (!zone) throw P.perr(422, 'out_of_area', 'postcode is missing or outside the delivery area');
    for (const k of ['weight_g', 'length_cm', 'width_cm', 'height_cm'])
      if (!Number.isInteger(b[k]) || b[k] < 1)
        throw P.perr(422, 'validation_failed', `${k} must be a whole number from 1`);
    if (b.cod_paisa !== undefined && (!Number.isInteger(b.cod_paisa) || b.cod_paisa < 0))
      throw P.perr(422, 'validation_failed', 'cod_paisa must be whole paisa');
    if (!ctx.db.prepare('SELECT 1 FROM merchants WHERE id = ?').get(String(b.merchant_id ?? '')))
      throw P.perr(404, 'not_found', 'Merchant not found');
    const qd = quote(ctx, String(b.merchant_id), dateParam(b.date, 'date') ?? pktDate(ctx.now()), {
      zone: zone.code ?? zone,
      weight_g: b.weight_g,
      length_cm: b.length_cm,
      width_cm: b.width_cm,
      height_cm: b.height_cm,
      cod_paisa: b.cod_paisa ?? 0,
      fragile: !!b.fragile,
      service: b.service ?? 'standard',
    });
    res.json({
      zone: zone.code ?? zone,
      chargeable_g: qd.chargeable_g,
      base_paisa: qd.base,
      surcharges_paisa: qd.surcharges,
      discount_paisa: qd.discount,
      tax_paisa: qd.tax,
      total_paisa: qd.total,
    });
  });

  r.post(
    '/shipments',
    idem((req) => {
      const b = validate(req.body, shipmentSchema);
      const w = checkWindow(b);
      if (w) throw P.perr(422, 'validation_failed', w);
      if (!b.merchant_id) throw P.perr(422, 'validation_failed', 'merchant_id is required');
      const { shipment, created } = book(ctx, { user: req.user, ip: req.ip }, b.merchant_id, b);
      return {
        status: created ? 201 : 200,
        body: P.shipmentOut(ctx, getShipment(ctx, shipment.id)),
        headers: { ETag: `"v${getShipment(ctx, shipment.id).version}"` },
      };
    }),
  );

  r.post(
    '/shipments/:id/assignment',
    idem((req) => {
      const ifMatch = req.get('if-match');
      if (!ifMatch)
        throw P.perr(
          428,
          'if_match_required',
          'Send If-Match with the version from the shipment ETag',
        );
      const bump = st.bumpBeforeWrite.get(req.params.id);
      if (bump) {
        // Test hook: someone else changes the shipment just before this write.
        st.bumpBeforeWrite.delete(req.params.id);
        ctx.db
          .prepare(
            `UPDATE shipments SET ${bump === true ? 'updated_at = updated_at' : bump} WHERE id = ?`,
          )
          .run(req.params.id);
      }
      const s = getShipment(ctx, req.params.id);
      if (ifMatch.replace(/^W\//, '') !== `"v${s.version}"`)
        throw P.perr(
          412,
          'version_mismatch',
          'The shipment changed since you read it. Read it again and re-check.',
        );
      const courierId = String(req.body?.courier_id ?? '');
      if (!courierId) throw P.perr(422, 'validation_failed', 'courier_id is required');
      const out = ctx.db.transaction(() => P.partnerAssign(ctx, req.user, s, courierId))();
      return { status: 200, body: P.shipmentOut(ctx, out), headers: { ETag: `"v${out.version}"` } };
    }),
  );

  // ---------- couriers ----------

  r.get('/couriers', (req, res) => {
    const filters = { zone: req.query.zone, status: req.query.status };
    const where = ['1 = 1'];
    const params = [];
    if (filters.zone) where.push('zone = ?'), params.push(String(filters.zone));
    if (filters.status) where.push('status = ?'), params.push(String(filters.status));
    const out = page(req, filters, `SELECT * FROM couriers WHERE ${where.join(' AND ')}`, params);
    res.json({ items: out.items.map((c) => P.courierOut(ctx, c)), next_cursor: out.next_cursor });
  });

  const courierRow = (id) => {
    const c = ctx.db.prepare('SELECT * FROM couriers WHERE id = ?').get(id);
    if (!c) throw P.perr(404, 'not_found', 'Courier not found');
    return c;
  };

  r.get('/couriers/:id', (req, res) =>
    res.json(P.courierOut(ctx, courierRow(req.params.id), { detail: true })),
  );

  r.get('/couriers/:id/load', (req, res) => {
    const c = courierRow(req.params.id);
    const date = dateParam(req.query.date, 'date', true);
    res.json({ courier_id: c.id, date, ...load(ctx, c.id, date) });
  });

  r.get('/couriers/:id/day', (req, res) => {
    const c = courierRow(req.params.id);
    const date = dateParam(req.query.date, 'date', true);
    const zone = ctx.db.prepare('SELECT * FROM zones WHERE code = ?').get(c.zone);
    const ships = ctx.db
      .prepare(
        `SELECT * FROM shipments WHERE courier_id = ? AND status IN ('assigned','out_for_delivery','delivered','attempted') AND ${WORK_DATE_SQL} = ? ORDER BY id`,
      )
      .all(c.id, date);
    const shift = shiftOn(ctx, c.id, date);
    const ordered = sequence(zone, ships);
    const etas = shift ? computeEtas(ctx, zone, pktInstant(date, shift.start_time), ordered) : [];
    res.json({
      courier_id: c.id,
      date,
      shift: shift ? { start: shift.start_time, end: shift.end_time } : null,
      stops: ordered.map((s, i) => ({
        seq: i + 1,
        shipment_id: s.id,
        status: s.status,
        postcode: s.postcode,
        cod_paisa: s.cod_paisa,
        eta: etas[i] ?? null,
      })),
    });
  });

  r.get('/holidays', (_req, res) =>
    res.json({ items: ctx.db.prepare('SELECT date, name FROM holidays ORDER BY date').all() }),
  );

  // ---------- jobs ----------

  r.post(
    '/jobs',
    idem((req) => {
      const b = req.body ?? {};
      if (b.type !== 'assign') throw P.perr(422, 'validation_failed', 'type must be assign');
      if (!Array.isArray(b.items) || !b.items.length)
        throw P.perr(
          422,
          'validation_failed',
          'items must be a non-empty array of { shipment_id, courier_id }',
        );
      const id = P.createJob(ctx, req.clientId, req.user, b.items);
      const job = ctx.db.prepare('SELECT * FROM partner_jobs WHERE id = ?').get(id);
      return {
        status: 202,
        body: P.jobOut(ctx, job),
        headers: { Location: `/partner/v1/jobs/${id}` },
      };
    }),
  );

  const jobRow = (req) => {
    const job = ctx.db
      .prepare('SELECT * FROM partner_jobs WHERE id = ? AND client_id = ?')
      .get(req.params.id, req.clientId);
    if (!job) throw P.perr(404, 'not_found', 'Job not found');
    return job;
  };

  r.get('/jobs/:id', (req, res) => {
    const job = jobRow(req);
    const running = ['queued', 'running'].includes(job.status);
    const next = st.pollAt.get(job.id);
    if (running && next && Date.now() < next) {
      const wait = Math.ceil((next - Date.now()) / 1000);
      throw P.perr(429, 'rate_limited', 'Polling too fast. Wait for Retry-After.', {
        'Retry-After': String(wait),
      });
    }
    if (running) {
      st.pollAt.set(job.id, Date.now() + 1000);
      res.set('Retry-After', '1');
    }
    res.json(P.jobOut(ctx, job));
  });

  r.get('/jobs/:id/results', (req, res) => {
    const job = jobRow(req);
    if (['queued', 'running'].includes(job.status))
      throw P.perr(409, 'job_running', 'The job has not finished yet');
    const limit = limitOf(req.query);
    const filters = { job: job.id };
    const after = req.query.cursor ? P.decodeCursor(ctx, req.query.cursor, filters) : -1;
    const size = P.servedSize(limit, after);
    const rows = ctx.db
      .prepare(
        'SELECT * FROM partner_job_results WHERE job_id = ? AND seq > ? ORDER BY seq LIMIT ?',
      )
      .all(job.id, after, size + 1);
    const items = rows.slice(0, size);
    res.json({
      items: items.map((x) => ({
        shipment_id: x.shipment_id,
        courier_id: x.courier_id,
        outcome: x.outcome,
        code: x.code,
        message: x.message,
        retryable: !!x.retryable,
      })),
      next_cursor:
        rows.length > size ? P.encodeCursor(ctx, filters, items[items.length - 1].seq) : null,
    });
  });

  // ---------- cash on delivery ----------

  r.get('/cod/collections', (req, res) => {
    const filters = {
      date: dateParam(req.query.date, 'date', true),
      courier_id: req.query.courier_id,
    };
    const where = ['date = ?'];
    const params = [filters.date];
    if (filters.courier_id) where.push('courier_id = ?'), params.push(String(filters.courier_id));
    const out = page(
      req,
      filters,
      `SELECT * FROM cod_collections WHERE ${where.join(' AND ')}`,
      params,
    );
    res.json({
      items: out.items.map((c) => ({
        id: c.id,
        shipment_id: c.shipment_id,
        courier_id: c.courier_id,
        amount_paisa: c.amount_paisa,
        collected_at: c.collected_at,
      })),
      next_cursor: out.next_cursor,
    });
  });

  r.get('/cod/handovers', (req, res) => {
    const date = dateParam(req.query.date, 'date', true);
    res.json({
      items: ctx.db
        .prepare(
          'SELECT courier_id, amount_paisa, at AS handed_at FROM cash_handovers WHERE date = ? ORDER BY id',
        )
        .all(date),
    });
  });

  r.use((req, res) => {
    res
      .status(404)
      .json({ error: { code: 'not_found', message: `No route for ${req.method} ${req.path}` } });
  });
  // Partner errors carry their own headers (Retry-After); the shared handler formats the body.
  r.use((err, req, res, next) => {
    if (err?.headers) res.set(err.headers);
    if (err instanceof HttpError && req.logEntry) {
      req.logEntry.status = err.status;
      req.logEntry.code = err.code;
    }
    next(err);
  });

  app.use('/partner/v1', r);
  app.use('/partner/v2', r);
}
