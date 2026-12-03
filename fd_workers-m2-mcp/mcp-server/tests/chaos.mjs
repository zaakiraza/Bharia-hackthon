// Fault-injection run: starts the platform in-process (so its partner test state can be poked),
// then drives the MCP server through expired tokens, 503/429, dropped answers, concurrent edits,
// rule changes, job busy items and the v1 sunset. Run: node tests/chaos.mjs
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PLAT = path.resolve('../platform');
process.chdir(PLAT);
process.env.LM_PARTNER_CLIENTS = 'DSP-V923';
const imp = (p) => import(pathToFileURL(path.join(PLAT, p)).href);
const { openDb, migrate } = await imp('server/lib/db.js');
const { createApp } = await imp('server/app.js');
const { Clock } = await imp('server/lib/clock.js');
const { seed } = await imp('seed/build.js');
const P = await imp('server/modules/partner/service.js');

const file = path.join(PLAT, 'data', 'chaos.db');
for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
const db = openDb(file);
migrate(db);
await seed(db, { size: 'test', today: '2026-12-09' });
const clock = new Clock();
clock.set('2026-12-09T05:30:00Z');
const app = createApp({ db, clock, config: { partnerClients: ['DSP-V923'], partnerJobStepMs: 50 } });
const ctx = app.locals.ctx;
const st = P.partnerState(ctx);
const srv = app.listen(3101);
process.chdir(path.resolve(PLAT, '../mcp-server'));

const client = new Client({ name: 'chaos', version: '1' });
await client.connect(
  new StdioClientTransport({
    command: 'node',
    args: ['src/server.js'],
    env: { ...process.env, LM_URL: 'http://localhost:3101', LM_USER: 'dispatch@lastmile.pk', LM_PASSWORD: 'Password123!' },
    stderr: 'pipe',
  }),
);
let pass = 0, failN = 0;
const check = (name, cond, extra = '') => {
  cond ? pass++ : failN++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  -- ${extra}` : ''}`);
};
const call = async (name, args) => {
  const r = await client.callTool({ name, arguments: args });
  const t = r.content?.[0]?.text ?? '';
  let j = t;
  try { j = JSON.parse(t); } catch {}
  return { err: !!r.isError, text: t, j };
};
const reqs = () => st.requests;
const mark = () => st.requests.length;

// 1. expired tokens
await call('get_shipment', { shipment_id: 'SHP-000001' });
P.expireAccessTokens(ctx);
let m = mark();
let r = await call('get_shipment', { shipment_id: 'SHP-000002' });
check('token expiry: refresh and repeat', !r.err && r.j.id === 'SHP-000002', r.text.slice(0, 80));
const refreshes = reqs().slice(m).filter((x) => x.path.includes('/oauth/token'));
check('token expiry: exactly one token request', refreshes.length === 1, `${refreshes.length}`);

// 2. concurrent expiry: two tools at once share one refresh
P.expireAccessTokens(ctx);
m = mark();
const [a1, a2] = await Promise.all([
  call('get_shipment', { shipment_id: 'SHP-000003' }),
  call('search_shipments', { zone: 'north', status: 'booked' }),
]);
const tok2 = reqs().slice(m).filter((x) => x.path.includes('/oauth/token'));
check('concurrent expiry: both succeed', !a1.err && !a2.err);
check('concurrent expiry: one refresh', tok2.length === 1, `${tok2.length}`);

// 3. 503 with Retry-After on a read: waits at least Retry-After
st.faults.push({ method: 'GET', path: '/partner/v1/shipments/SHP-000004', status: 503, retryAfter: 1, times: 2 });
m = mark();
r = await call('get_shipment', { shipment_id: 'SHP-000004' });
const tries = reqs().slice(m).filter((x) => x.path.endsWith('/shipments/SHP-000004'));
const gaps = tries.slice(1).map((x, i) => x.at - tries[i].at);
check('503: succeeds after retries', !r.err, r.text.slice(0, 60));
check('503: waits >= Retry-After', gaps.every((g) => g >= 1000), JSON.stringify(gaps));

// 4. dropped answer on booking: retried with same key, booked once
st.faults.push({ method: 'POST', path: '/partner/v1/shipments$', drop: true, times: 1 });
m = mark();
r = await call('book_shipment', { merchant_id: 'MER-0001', merchant_ref: 'CHAOS-DROP-1', recipient_name: 'A', recipient_phone: '03001234567', address: 'x', postcode: '54010', weight_kg: '1', length_cm: 10, width_cm: 10, height_cm: 10 });
const posts = reqs().slice(m).filter((x) => x.method === 'POST' && /\/shipments$/.test(x.path));
const n = db.prepare(`SELECT COUNT(*) n FROM shipments WHERE merchant_ref = 'CHAOS-DROP-1'`).get().n;
check('drop: tool succeeds', !r.err, r.text.slice(0, 80));
check('drop: same Idempotency-Key reused', posts.length >= 2 && posts.every((p) => p.idempotency_key === posts[0].idempotency_key), `${posts.length} posts`);
check('drop: exactly one shipment', n === 1, `${n}`);

// 5. duplicate ref, older than 10 minutes
clock.advance(60 * 60 * 1000);
r = await call('book_shipment', { merchant_id: 'MER-0001', merchant_ref: 'CHAOS-DROP-1', recipient_name: 'A', recipient_phone: '03001234567', address: 'x', postcode: '54010', weight_kg: 1, length_cm: 10, width_cm: 10, height_cm: 10 });
check('duplicate after 1 h: duplicate true', r.j?.duplicate === true, r.text.slice(0, 80));

// 6. concurrent change before assignment (412) -> re-read, re-check, retry
const cand = db.prepare(`SELECT id FROM shipments WHERE zone='north' AND status='booked' AND courier_id IS NULL AND hold_reason IS NULL ORDER BY id`).all();
const sh = cand[0]?.id;
const sug = await call('suggest_courier', { shipment_id: sh });
st.bumpBeforeWrite.set(sh, true);
m = mark();
r = await call('assign_shipment', { shipment_id: sh, courier_id: sug.j.courier_id });
const asg = reqs().slice(m).filter((x) => x.path.includes('/assignment'));
check('412: assigned after re-read', !r.err && r.j.status === 'assigned', r.text.slice(0, 100));
check('412: second attempt used new If-Match', asg.length === 2 && asg[0].if_match !== asg[1].if_match, asg.map((x) => `${x.status}:${x.if_match}`).join(' '));

// 7. concurrent change puts the shipment on hold -> refused with on_hold
const sh2 = cand[1]?.id;
const sug2 = await call('suggest_courier', { shipment_id: sh2 });
st.bumpBeforeWrite.set(sh2, `hold_reason = 'cod_verification'`);
r = await call('assign_shipment', { shipment_id: sh2, courier_id: sug2.j.courier_id });
check('412 then hold: on_hold error, not assigned', r.err && r.text.startsWith('on_hold'), r.text.slice(0, 80));

// 8. rule change mid-run: max_stops lowered
P.setClientRules(ctx, 'DSP-V923', { max_stops_per_day: 1 });
const sh3 = cand[2]?.id;
r = await call('assign_shipment', { shipment_id: sh3, courier_id: sug.j.courier_id });
check('rules version change: over_stops', r.err && r.text.startsWith('over_stops'), r.text.slice(0, 80));
P.setClientRules(ctx, 'DSP-V923', { max_stops_per_day: 40 });

// 9. jobs: busy items retried, Retry-After honoured on polls
const south = db.prepare(`SELECT id FROM shipments WHERE zone='south' AND status IN ('booked','attempted') AND courier_id IS NULL`).all().map((x) => x.id);
if (south[0]) st.failJobItems.set(south[0], 1);
m = mark();
r = await call('dispatch_zone', { zone: 'south', date: '2026-12-09', confirm: true });
const polls = reqs().slice(m).filter((x) => /\/jobs\/[^/]+$/.test(x.path) && x.method === 'GET');
const pollGaps = polls.slice(1).map((x, i) => x.at - polls[i].at);
const s429 = polls.filter((x) => x.status === 429).length;
check('dispatch: ok', !r.err, r.text.slice(0, 160));
check('dispatch: no 429 from polling too fast', s429 === 0, `${s429} of ${polls.length}`);
const dbAssigned = r.j?.plan ? r.j.plan.filter((p) => db.prepare('SELECT courier_id FROM shipments WHERE id = ?').get(p.shipment_id).courier_id === p.courier_id).length : -1;
check('dispatch: assigned matches database', r.j?.assigned === dbAssigned, `${r.j?.assigned} vs ${dbAssigned}`);

// 10. sunset: v1 shipment reads answer 410 -> follow v2
st.sunset = true;
r = await call('get_shipment', { shipment_id: 'SHP-000005' });
check('sunset: get_shipment via v2', !r.err && r.j.id === 'SHP-000005', r.text.slice(0, 80));
r = await call('search_shipments', { zone: 'east' });
check('sunset: search via v2', !r.err && Array.isArray(r.j), r.text.slice(0, 80));
st.sunset = false;

// 11. API clock far from local clock: signatures still accepted
clock.set('2027-03-01T05:30:00Z');
r = await call('quote_price', { merchant_id: 'MER-0001', postcode: '54010', weight_kg: 1, length_cm: 10, width_cm: 10, height_cm: 10 });
check('clock jump: signed write still accepted', !r.err, r.text.slice(0, 80));

// 12. drift: new fields and nulls in GET bodies
st.drift = (body) => {
  if (body && Array.isArray(body.items)) return { ...body, items: body.items.map((x) => ({ ...x, extra_field: { nested: true } })) };
  if (body && typeof body === 'object') return { ...body, new_field: 'x', next_attempt_date: body.next_attempt_date ?? null };
  return body;
};
r = await call('search_shipments', { zone: 'west' });
check('drift: still works', !r.err && Array.isArray(r.j));
st.drift = null;

console.log(`\n${pass} passed, ${failN} failed`);
await client.close();
srv.close();
for (const t of st.timers) clearTimeout(t);
process.exit(0);
