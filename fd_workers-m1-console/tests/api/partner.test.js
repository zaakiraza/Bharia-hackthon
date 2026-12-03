import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import request from 'supertest';
import { platform, newShipment, NOW } from '../helpers.js';

const CLIENT = 'LM-TEST-0001';
let p, st;

function sign(method, path, body, ts) {
  return `v1=${crypto.createHmac('sha256', CLIENT).update(`${method}\n${path}\n${ts}\n${body}`).digest('hex')}`;
}
const apiTs = () => Math.floor(p.clock.now().getTime() / 1000);

async function token(username = 'dispatch@lastmile.pk', password = 'Password123!') {
  return (
    await request(p.app)
      .post('/partner/v1/oauth/token')
      .set('X-LM-Client', CLIENT)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ grant_type: 'password', username, password }))
  ).body;
}
const get = (t, path) =>
  request(p.app).get(path).set('X-LM-Client', CLIENT).set('Authorization', `Bearer ${t}`);
function post(t, path, obj, { key = crypto.randomUUID(), ifMatch, ts = apiTs(), badSig } = {}) {
  const body = JSON.stringify(obj);
  const req = request(p.app)
    .post(path)
    .set('X-LM-Client', CLIENT)
    .set('Authorization', `Bearer ${t}`)
    .set('Content-Type', 'application/json')
    .set('X-LM-Timestamp', String(ts))
    .set('X-LM-Signature', badSig ? 'v1=00' : sign('POST', path, body, ts));
  if (key) req.set('Idempotency-Key', key);
  if (ifMatch) req.set('If-Match', ifMatch);
  return req.send(body);
}

beforeAll(async () => {
  p = await platform();
  p.ctx.config.partnerClients = [CLIENT];
  st = (await import('../../server/modules/partner/service.js')).partnerState(p.ctx);
  st.jobStepMs = 5;
});

describe('partner API: auth', () => {
  it('needs a known client id', async () => {
    const r = await request(p.app).get('/partner/v1/time');
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('unknown_client');
    expect((await request(p.app).get('/partner/v1/time').set('X-LM-Client', CLIENT)).body.now).toBe(
      NOW,
    );
  });
  it('password grant; merchants cannot use the partner API', async () => {
    const t = await token();
    expect(t.expires_in).toBe(300);
    expect((await get(t.access_token, '/partner/v1/shipments')).status).toBe(200);
    const m = await request(p.app)
      .post('/partner/v1/oauth/token')
      .set('X-LM-Client', CLIENT)
      .set('Content-Type', 'application/json')
      .send(
        JSON.stringify({
          grant_type: 'password',
          username: 'khaadi01@merchant.pk',
          password: 'Password123!',
        }),
      );
    expect(m.status).toBe(401);
  });
  it('access tokens expire; refresh tokens rotate and work once', async () => {
    const t = await token();
    p.clock.advance(301000);
    const r = await get(t.access_token, '/partner/v1/shipments');
    expect(r.body.error.code).toBe('token_expired');
    const ref = (body) =>
      request(p.app)
        .post('/partner/v1/oauth/token')
        .set('X-LM-Client', CLIENT)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify(body));
    const n = await ref({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
    expect(n.status).toBe(200);
    expect((await get(n.body.access_token, '/partner/v1/shipments')).status).toBe(200);
    const again = await ref({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
    expect(again.status).toBe(401);
    // Reuse ended the family: the new refresh token is dead too.
    expect(
      (await ref({ grant_type: 'refresh_token', refresh_token: n.body.refresh_token })).status,
    ).toBe(401);
    p.setNow(NOW);
  });
});

describe('partner API: paging', () => {
  it('cursor paging returns every row once, with uneven pages', async () => {
    const t = (await token()).access_token;
    const total = p.one(`SELECT COUNT(*) n FROM shipments WHERE zone = 'north'`).n;
    let cursor = null;
    const ids = [];
    const sizes = [];
    do {
      const r = await get(
        t,
        `/partner/v1/shipments?zone=north&limit=10${cursor ? `&cursor=${cursor}` : ''}`,
      );
      ids.push(...r.body.items.map((s) => s.id));
      sizes.push(r.body.items.length);
      cursor = r.body.next_cursor;
    } while (cursor);
    expect(ids.length).toBe(total);
    expect(new Set(ids).size).toBe(total);
    expect(sizes.slice(0, -1).some((n) => n < 10)).toBe(true);
  });
  it('cursors are bound to filters; limit is capped at 50', async () => {
    const t = (await token()).access_token;
    const a = await get(t, '/partner/v1/shipments?zone=north&limit=5');
    const b = await get(t, `/partner/v1/shipments?zone=south&limit=5&cursor=${a.body.next_cursor}`);
    expect(b.body.error.code).toBe('invalid_cursor');
    expect((await get(t, '/partner/v1/shipments?limit=500')).body.items.length).toBeLessThanOrEqual(
      50,
    );
  });
});

describe('partner API: writes', () => {
  let t;
  beforeAll(async () => {
    t = (await token()).access_token;
  });
  it('writes need a valid signature and an Idempotency-Key', async () => {
    const s = p.one(`SELECT id FROM shipments WHERE status = 'booked' ORDER BY id LIMIT 1`).id;
    expect(
      (
        await post(
          t,
          `/partner/v1/shipments/${s}/assignment`,
          { courier_id: 'x' },
          { badSig: true },
        )
      ).body.error.code,
    ).toBe('bad_signature');
    expect(
      (
        await post(
          t,
          `/partner/v1/shipments/${s}/assignment`,
          { courier_id: 'x' },
          { ts: apiTs() - 1000 },
        )
      ).body.error.code,
    ).toBe('stale_timestamp');
    expect(
      (await post(t, `/partner/v1/shipments/${s}/assignment`, { courier_id: 'x' }, { key: null }))
        .status,
    ).toBe(428);
  });
  it('booking is idempotent; reusing a key for another body is refused', async () => {
    const key = crypto.randomUUID();
    const body = { ...newShipment(), merchant_id: 'MER-0001', merchant_ref: 'P-1' };
    const a = await post(t, '/partner/v1/shipments', body, { key });
    expect(a.status).toBe(201);
    const b = await post(t, '/partner/v1/shipments', body, { key });
    expect(b.body.id).toBe(a.body.id);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(
      (await post(t, '/partner/v1/shipments', { ...body, merchant_ref: 'P-2' }, { key })).status,
    ).toBe(422);
  });
  it('assignment needs If-Match; stale versions are refused', async () => {
    const booked = await post(t, '/partner/v1/shipments', {
      ...newShipment(),
      merchant_id: 'MER-0001',
    });
    const g = await get(t, `/partner/v1/shipments/${booked.body.id}`);
    const courier = p.one(
      `SELECT id FROM couriers WHERE zone = ? AND status = 'active' ORDER BY id LIMIT 1`,
      g.body.zone,
    ).id;
    expect(
      (await post(t, `/partner/v1/shipments/${g.body.id}/assignment`, { courier_id: courier }))
        .status,
    ).toBe(428);
    st.bumpBeforeWrite.set(g.body.id, true);
    const stale = await post(
      t,
      `/partner/v1/shipments/${g.body.id}/assignment`,
      { courier_id: courier },
      { ifMatch: g.headers.etag },
    );
    expect(stale.status).toBe(412);
    const g2 = await get(t, `/partner/v1/shipments/${g.body.id}`);
    const ok = await post(
      t,
      `/partner/v1/shipments/${g.body.id}/assignment`,
      { courier_id: courier },
      { ifMatch: g2.headers.etag },
    );
    expect(ok.status).toBe(200);
    expect(ok.body.courier_id).toBe(courier);
  });
  it('the API checks zone but not shifts or priority ratings', async () => {
    const s = (
      await post(t, '/partner/v1/shipments', {
        ...newShipment({ priority: true }),
        merchant_id: 'MER-0001',
      })
    ).body;
    const other = p.one(`SELECT id FROM couriers WHERE zone <> ? ORDER BY id LIMIT 1`, s.zone).id;
    const g = await get(t, `/partner/v1/shipments/${s.id}`);
    expect(
      (
        await post(
          t,
          `/partner/v1/shipments/${s.id}/assignment`,
          { courier_id: other },
          { ifMatch: g.headers.etag },
        )
      ).body.error.code,
    ).toBe('wrong_zone');
    const low = p.one(
      `SELECT id FROM couriers WHERE zone = ? AND rating < 4 ORDER BY id LIMIT 1`,
      s.zone,
    ).id;
    expect(
      (
        await post(
          t,
          `/partner/v1/shipments/${s.id}/assignment`,
          { courier_id: low },
          { ifMatch: g.headers.etag },
        )
      ).status,
    ).toBe(200);
  });
  it('faults carry Retry-After', async () => {
    st.faults.push({ path: '/shipments\\?', status: 503, retryAfter: 2, times: 1 });
    const r = await get(t, '/partner/v1/shipments?limit=1');
    expect(r.status).toBe(503);
    expect(r.headers['retry-after']).toBe('2');
    expect((await get(t, '/partner/v1/shipments?limit=1')).status).toBe(200);
  });
});

describe('partner API: jobs, couriers, COD', () => {
  let t;
  beforeAll(async () => {
    t = (await token()).access_token;
  });
  it('a job processes at most 20 items and reports results page by page', async () => {
    const pool = p.all(
      `SELECT id, zone FROM shipments WHERE status = 'booked' AND courier_id IS NULL ORDER BY id LIMIT 22`,
    );
    const ships = Array.from({ length: 22 }, (_, i) => pool[i % pool.length]);
    const items = ships.map((s) => ({
      shipment_id: s.id,
      courier_id: p.one(`SELECT id FROM couriers WHERE zone = ? ORDER BY id LIMIT 1`, s.zone).id,
    }));
    st.failJobItems.set(items[0].shipment_id, 1);
    const j = await post(t, '/partner/v1/jobs', { type: 'assign', items });
    expect(j.status).toBe(202);
    expect(j.body.ignored).toBe(items.length - 20);
    let job;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 1050));
      job = await get(t, `/partner/v1/jobs/${j.body.id}`);
      if (!['queued', 'running'].includes(job.body.status)) break;
    }
    expect(['done', 'partial']).toContain(job.body.status);
    const res = [];
    let cursor = null;
    do {
      const r = await get(
        t,
        `/partner/v1/jobs/${j.body.id}/results?limit=7${cursor ? `&cursor=${cursor}` : ''}`,
      );
      res.push(...r.body.items);
      cursor = r.body.next_cursor;
    } while (cursor);
    expect(res.length).toBe(20);
    expect(res[0]).toMatchObject({ outcome: 'failed', code: 'busy', retryable: true });
  }, 60000);
  it('polling a running job faster than Retry-After is refused', async () => {
    st.jobStepMs = 500;
    const s = p.one(`SELECT id, zone FROM shipments ORDER BY id DESC LIMIT 1`);
    const c = p.one(`SELECT id FROM couriers WHERE zone = ? ORDER BY id LIMIT 1`, s.zone).id;
    const j = await post(t, '/partner/v1/jobs', {
      type: 'assign',
      items: [
        { shipment_id: s.id, courier_id: c },
        { shipment_id: s.id, courier_id: c },
      ],
    });
    expect((await get(t, `/partner/v1/jobs/${j.body.id}`)).status).toBe(200);
    const fast = await get(t, `/partner/v1/jobs/${j.body.id}`);
    expect(fast.status).toBe(429);
    expect(Number(fast.headers['retry-after'])).toBeGreaterThan(0);
    st.jobStepMs = 5;
  });
  it('courier detail has shifts, leave and vehicle; day plan has ETAs', async () => {
    const c = p.one(
      `SELECT courier_id FROM shipments WHERE status = 'assigned' ORDER BY id LIMIT 1`,
    );
    const d = await get(t, `/partner/v1/couriers/${c.courier_id}`);
    expect(d.body.shifts.length).toBeGreaterThan(0);
    expect(d.body.vehicle).toHaveProperty('max_volume_cm3');
    const date = p.one(
      `SELECT COALESCE(next_attempt_date, promised_date) d FROM shipments WHERE courier_id = ? AND status = 'assigned' LIMIT 1`,
      c.courier_id,
    ).d;
    const day = await get(t, `/partner/v1/couriers/${c.courier_id}/day?date=${date}`);
    expect(day.body.stops.length).toBeGreaterThan(0);
  });
  it('COD collections are paged and handovers listed', async () => {
    const date = p.one('SELECT date FROM cod_collections ORDER BY date DESC LIMIT 1').date;
    const r = await get(t, `/partner/v1/cod/collections?date=${date}&limit=50`);
    expect(r.status).toBe(200);
    expect((await get(t, `/partner/v1/cod/handovers?date=${date}`)).status).toBe(200);
  });
});

describe('partner API: client rules', () => {
  it('serves the limits of the client and a version header on every response', async () => {
    const t = (await token()).access_token;
    const r = await get(t, '/partner/v1/rules');
    expect(r.status).toBe(200);
    expect([24, 28, 32, 40]).toContain(r.body.max_stops_per_day);
    expect(r.body.priority_min_rating).toBe(4);
    expect(r.headers['x-lm-rules-version']).toBe(String(r.body.version));
  });
});
