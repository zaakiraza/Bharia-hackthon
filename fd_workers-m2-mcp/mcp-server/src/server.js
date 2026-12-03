// MCP server for the Last Mile partner API (Mission 2). Started with `npm start` on stdio.
// Reads LM_URL, LM_USER, LM_PASSWORD. Tool contract: SuperComp docs m2-tool-contract.
// Never writes to stdout except MCP messages; diagnostics go to stderr.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { PartnerApi, newKey } from './api.js';
import { ToolError } from './errors.js';
import {
  rupees,
  toPaisa,
  toGrams,
  toCm,
  pktDateTime,
  pktTime,
  requireDate,
  workDate,
  bool,
} from './units.js';
import { RuleContext, ruleProblem, shipmentProblem, availabilityProblem, better } from './rules.js';

const api = new PartnerApi({
  baseUrl: process.env.LM_URL ?? 'http://localhost:3000',
  user: process.env.LM_USER,
  password: process.env.LM_PASSWORD,
});

const server = new McpServer({ name: 'lastmile-partner-mcp', version: '1.0.0' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const anyNum = z.union([z.number(), z.string()]);
const anyBool = z.union([z.boolean(), z.string(), z.number()]);
const ok = (v) => ({ content: [{ type: 'text', text: JSON.stringify(v) }] });
const fail = (code, message) => ({
  isError: true,
  content: [{ type: 'text', text: `${code}: ${message ?? code}` }],
});

/** Register a tool whose handler can throw; every failure becomes an MCP tool error starting with its code. */
function tool(name, description, inputSchema, handler) {
  server.registerTool(name, { description, inputSchema }, async (args) => {
    try {
      return ok(await handler(args ?? {}));
    } catch (e) {
      if (e instanceof ToolError) return fail(e.code, e.message);
      process.stderr.write(`[${name}] ${e?.stack ?? e}\n`);
      return fail('internal_error', e?.message ?? String(e));
    }
  });
}

const str = (v) => (v === undefined || v === null || v === '' ? undefined : String(v));
const need = (v, name) => {
  if (v === undefined || v === null || String(v).trim() === '')
    throw new ToolError('validation_failed', `${name} is required`);
  return String(v).trim();
};
const statusList = (v) => (Array.isArray(v) ? v.join(',') : str(v));

async function readShipment(id) {
  const { data, headers } = await api.get(`/shipments/${encodeURIComponent(id)}`);
  const etag = headers.get('etag') ?? (data?.version !== undefined ? `"v${data.version}"` : null);
  return { s: data ?? {}, etag };
}

function shipmentRow(s) {
  return {
    id: s.id,
    status: s.status,
    zone: s.zone,
    merchant_id: s.merchant_id,
    merchant_ref: s.merchant_ref ?? null,
    work_date: workDate(s),
    courier_id: s.courier_id ?? null,
    priority: s.priority === true,
    on_hold: s.on_hold === true,
    cod: rupees(s.cod_paisa ?? 0),
  };
}

/** Every courier of a zone (all pages, deduplicated). */
async function zoneCouriers(zone) {
  const list = await api.all('/couriers', { zone });
  const byId = new Map();
  for (const c of list) if (c?.id && (!zone || c.zone === zone)) byId.set(c.id, c);
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// ---------------------------------------------------------------------------------------------
tool(
  'search_shipments',
  'Find shipments. Returns every matching shipment (all pages, no duplicates).',
  {
    zone: z.string().optional(),
    status: z.union([z.string(), z.array(z.string())]).optional(),
    merchant_id: z.string().optional(),
    work_date: z.string().optional(),
    unassigned: anyBool.optional(),
  },
  async (a) => {
    if (a.work_date !== undefined && a.work_date !== '') requireDate(a.work_date, 'work_date');
    const items = await api.all('/shipments', {
      zone: str(a.zone),
      status: statusList(a.status),
      merchant_id: str(a.merchant_id),
      work_date: str(a.work_date),
      unassigned: bool(a.unassigned) ? 'true' : undefined,
    });
    const byId = new Map();
    for (const s of items) if (s?.id && !byId.has(s.id)) byId.set(s.id, s);
    let rows = [...byId.values()];
    if (bool(a.unassigned)) rows = rows.filter((s) => !s.courier_id);
    return rows.map(shipmentRow);
  },
);

tool(
  'get_shipment',
  'One shipment with its timeline (times in PKT, oldest first).',
  { shipment_id: z.string() },
  async (a) => {
    const id = need(a.shipment_id, 'shipment_id');
    const { s } = await readShipment(id);
    const { data } = await api.get(`/shipments/${encodeURIComponent(id)}/events`);
    const events = (Array.isArray(data?.items) ? data.items : [])
      .map((e, i) => ({ e, i }))
      .sort((x, y) => {
        const tx = Date.parse(x.e?.at);
        const ty = Date.parse(y.e?.at);
        return tx !== ty && !Number.isNaN(tx) && !Number.isNaN(ty) ? tx - ty : x.i - y.i;
      })
      .map(({ e }) => ({ at: pktDateTime(e?.at), status: e?.status ?? null, note: e?.note ?? null }));
    return {
      id: s.id,
      status: s.status,
      zone: s.zone,
      merchant_id: s.merchant_id,
      merchant_ref: s.merchant_ref ?? null,
      priority: s.priority === true,
      on_hold: s.on_hold === true,
      open_exception: s.open_exception === true,
      courier_id: s.courier_id ?? null,
      promised_date: s.promised_date ?? null,
      work_date: workDate(s),
      attempts: s.attempts ?? 0,
      cod: rupees(s.cod_paisa ?? 0),
      total: rupees(s.total_paisa),
      version: s.version,
      events,
    };
  },
);

tool(
  'quote_price',
  'Price a parcel for a merchant. Money in rupees ("2027.50"), weight in kg.',
  {
    merchant_id: z.string(),
    postcode: z.union([z.string(), z.number()]),
    weight_kg: anyNum,
    length_cm: anyNum,
    width_cm: anyNum,
    height_cm: anyNum,
    cod: anyNum.optional(),
    fragile: anyBool.optional(),
    service: z.string().optional(),
  },
  async (a) => {
    const body = {
      merchant_id: need(a.merchant_id, 'merchant_id'),
      postcode: need(a.postcode, 'postcode'),
      weight_g: toGrams(a.weight_kg),
      length_cm: toCm(a.length_cm, 'length_cm'),
      width_cm: toCm(a.width_cm, 'width_cm'),
      height_cm: toCm(a.height_cm, 'height_cm'),
      cod_paisa: a.cod === undefined || a.cod === null || a.cod === '' ? 0 : toPaisa(a.cod),
      fragile: bool(a.fragile),
      service: str(a.service) ?? 'standard',
    };
    // Quotes change nothing, so a retry after a dropped connection is safe.
    const { data } = await api.request('POST', '/quotes', { body, safeRetry: true });
    const sc = data?.surcharges_paisa ?? {};
    return {
      zone: data?.zone ?? null,
      base: rupees(data?.base_paisa),
      fuel: rupees(sc.fuel ?? 0),
      cod_fee: rupees(sc.cod ?? 0),
      fragile: rupees(sc.fragile ?? 0),
      same_day: rupees(sc.same_day ?? 0),
      discount: rupees(data?.discount_paisa ?? 0),
      tax: rupees(data?.tax_paisa),
      total: rupees(data?.total_paisa),
    };
  },
);

tool(
  'book_shipment',
  'Book a parcel. Never books twice for the same merchant reference (returns the existing one with duplicate: true).',
  {
    merchant_id: z.string(),
    merchant_ref: z.string(),
    recipient_name: z.string(),
    recipient_phone: z.string(),
    address: z.string(),
    postcode: z.union([z.string(), z.number()]),
    weight_kg: anyNum,
    length_cm: anyNum,
    width_cm: anyNum,
    height_cm: anyNum,
    cod: anyNum.optional(),
    priority: anyBool.optional(),
    fragile: anyBool.optional(),
    service: z.string().optional(),
  },
  async (a) => {
    const merchantId = need(a.merchant_id, 'merchant_id');
    const ref = need(a.merchant_ref, 'merchant_ref');
    const body = {
      merchant_id: merchantId,
      merchant_ref: ref,
      recipient_name: need(a.recipient_name, 'recipient_name'),
      recipient_phone: need(a.recipient_phone, 'recipient_phone'),
      line1: need(a.address, 'address'),
      postcode: need(a.postcode, 'postcode'),
      weight_g: toGrams(a.weight_kg),
      length_cm: toCm(a.length_cm, 'length_cm'),
      width_cm: toCm(a.width_cm, 'width_cm'),
      height_cm: toCm(a.height_cm, 'height_cm'),
      cod_paisa: a.cod === undefined || a.cod === null || a.cod === '' ? 0 : toPaisa(a.cod),
      priority: bool(a.priority),
      fragile: bool(a.fragile),
      service: str(a.service) ?? 'standard',
    };
    // Any earlier shipment with this reference (any age, cancelled ones excepted) means: book nothing.
    const existing = (await api.all('/shipments', { merchant_id: merchantId, merchant_ref: ref }))
      .filter((s) => s?.merchant_ref === ref && s?.merchant_id === merchantId && s?.status !== 'cancelled')
      .sort((x, y) => (x.id < y.id ? -1 : 1));
    if (existing.length) {
      const s = existing[0];
      return {
        id: s.id,
        status: s.status,
        promised_date: s.promised_date ?? null,
        total: rupees(s.total_paisa),
        duplicate: true,
      };
    }
    // One Idempotency-Key for this booking; every retry (503, 429, dropped answer) reuses it.
    const { data } = await api.request('POST', '/shipments', { body, idempotencyKey: newKey() });
    return {
      id: data?.id,
      status: data?.status,
      promised_date: data?.promised_date ?? null,
      total: rupees(data?.total_paisa),
      duplicate: false,
    };
  },
);

tool(
  'list_couriers',
  'Couriers, optionally of one zone. With available_on: only couriers who can work that day, with stops already planned.',
  { zone: z.string().optional(), available_on: z.string().optional() },
  async (a) => {
    const zone = str(a.zone);
    const day = str(a.available_on);
    if (day) requireDate(day, 'available_on');
    const list = zone ? await zoneCouriers(zone) : await zoneCouriers(undefined);
    const base = (c) => ({
      id: c.id,
      name: c.name ?? null,
      zone: c.zone ?? null,
      rating: c.rating ?? null,
      status: c.status ?? null,
    });
    if (!day) return list.map(base);
    const rc = new RuleContext(api);
    const holidays = await rc.holidaySet();
    const out = [];
    for (const c of list) {
      const d = await rc.courier(c.id);
      if (availabilityProblem({ ...c, ...d }, day, holidays)) continue;
      const l = await rc.load(c.id, day);
      out.push({ ...base({ ...c, ...d }), stops: l.stops });
    }
    return out;
  },
);

tool(
  'assign_shipment',
  'Assign a shipment to a courier after checking every dispatch rule. Handles concurrent changes safely.',
  { shipment_id: z.string(), courier_id: z.string() },
  async (a) => {
    const id = need(a.shipment_id, 'shipment_id');
    const courierId = need(a.courier_id, 'courier_id');
    const key = newKey(); // one logical action -> one key, reused on retries
    for (let attempt = 1; attempt <= 3; attempt++) {
      const rc = new RuleContext(api);
      const { s, etag } = await readShipment(id);
      const problem = await ruleProblem(rc, s, courierId);
      if (problem) throw problem;
      try {
        const { data } = await api.request('POST', `/shipments/${encodeURIComponent(id)}/assignment`, {
          body: { courier_id: courierId },
          idempotencyKey: key,
          ifMatch: etag,
        });
        return {
          id: data?.id ?? id,
          status: data?.status,
          courier_id: data?.courier_id ?? courierId,
          version: data?.version,
        };
      } catch (e) {
        // Someone changed the shipment: re-read, re-check every rule, retry (at most 3 attempts).
        if (e instanceof ToolError && e.status === 412 && attempt < 3) continue;
        throw e;
      }
    }
    throw new ToolError('version_mismatch', `shipment ${id} kept changing; gave up after 3 attempts`);
  },
);

/** Couriers of the shipment's zone that pass every rule, given what is already planned. */
async function pickCourier(rc, s, couriers, planned) {
  let best = null;
  for (const c of couriers) {
    const extra = planned.get(c.id) ?? { stops: 0, weight_g: 0, volume_cm3: 0 };
    if (await ruleProblem(rc, s, c.id, extra)) continue;
    const d = await rc.courier(c.id);
    const l = await rc.load(c.id, workDate(s));
    const cand = { id: c.id, stops: l.stops + extra.stops, rating: d.rating ?? c.rating ?? null };
    if (!best || better(cand, best)) best = cand;
  }
  return best;
}

tool(
  'suggest_courier',
  'The courier the choosing rule picks for a shipment: fewest stops, then higher rating, then lower id.',
  { shipment_id: z.string() },
  async (a) => {
    const id = need(a.shipment_id, 'shipment_id');
    const rc = new RuleContext(api);
    const { s } = await readShipment(id);
    // If the shipment itself breaks a rule, nobody qualifies (contract: no_courier).
    const p = shipmentProblem(s);
    if (p) throw new ToolError('no_courier', `no courier can take ${id}: ${p.code} (${p.message})`);
    const best = await pickCourier(rc, s, await zoneCouriers(s.zone), new Map());
    if (!best) throw new ToolError('no_courier', `no courier can take ${id}`);
    return { courier_id: best.id, stops: best.stops, rating: best.rating };
  },
);

/** Run assignment jobs (max 20 items each), honour Retry-After, resend retryable failures. */
async function runJobs(items) {
  const outcome = new Map(); // shipment_id -> { outcome, code, message }
  let pending = items;
  for (let round = 0; round < 4 && pending.length; round++) {
    const retry = [];
    for (let i = 0; i < pending.length; i += 20) {
      const chunk = pending.slice(i, i + 20);
      const { data, headers } = await api.request('POST', '/jobs', {
        body: { type: 'assign', items: chunk },
        idempotencyKey: newKey(),
      });
      const jobId = data?.id;
      if (!jobId) throw new ToolError('job_failed', 'The API did not return a job id');
      let wait = retryAfterSeconds(headers) ?? 1;
      let status = data?.status;
      const deadline = Date.now() + 5 * 60 * 1000;
      while (!['done', 'partial', 'failed'].includes(status)) {
        if (Date.now() > deadline) throw new ToolError('job_timeout', `Job ${jobId} did not finish`);
        await sleep(Math.ceil(wait * 1000) + 250);
        const r = await api.get(`/jobs/${encodeURIComponent(jobId)}`);
        status = r.data?.status;
        wait = retryAfterSeconds(r.headers) ?? 1;
      }
      const results = await api.all(`/jobs/${encodeURIComponent(jobId)}/results`);
      for (const x of results) {
        if (!x?.shipment_id) continue;
        if (x.outcome === 'assigned') outcome.set(x.shipment_id, { outcome: 'assigned' });
        else if (x.retryable === true) {
          const item = chunk.find((it) => it.shipment_id === x.shipment_id);
          if (item) retry.push(item);
          outcome.set(x.shipment_id, { outcome: 'failed', code: x.code ?? 'busy', message: x.message });
        } else outcome.set(x.shipment_id, { outcome: 'failed', code: x.code ?? 'failed', message: x.message });
      }
    }
    pending = retry;
  }
  return outcome;
}

function retryAfterSeconds(headers) {
  const h = headers?.get?.('retry-after');
  const n = h === null || h === undefined ? NaN : Number(h);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

tool(
  'dispatch_zone',
  'Plan and assign every unassigned booked/attempted shipment of a zone for a work date. Needs confirm: true (or dry_run: true to only plan).',
  { zone: z.string(), date: z.string(), confirm: anyBool.optional(), dry_run: anyBool.optional() },
  async (a) => {
    const zone = need(a.zone, 'zone');
    const date = requireDate(a.date, 'date');
    const dry = bool(a.dry_run);
    if (!dry && !bool(a.confirm))
      throw new ToolError(
        'confirmation_required',
        'dispatch_zone changes the platform: call again with confirm: true, or dry_run: true to see the plan',
      );
    const rc = new RuleContext(api);
    const found = await api.all('/shipments', {
      zone,
      status: 'booked,attempted',
      work_date: date,
      unassigned: 'true',
    });
    const byId = new Map();
    for (const s of found)
      if (
        s?.id &&
        s.zone === zone &&
        ['booked', 'attempted'].includes(s.status) &&
        !s.courier_id &&
        workDate(s) === date
      )
        byId.set(s.id, s);
    const ships = [...byId.values()].sort((x, y) => {
      if (!!x.priority !== !!y.priority) return x.priority ? -1 : 1;
      const bx = Date.parse(x.booked_at);
      const by = Date.parse(y.booked_at);
      if (bx !== by && !Number.isNaN(bx) && !Number.isNaN(by)) return bx - by;
      return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
    });
    const couriers = await zoneCouriers(zone);
    const planned = new Map();
    const plan = [];
    const skipped = [];
    for (const s of ships) {
      if (s.on_hold === true) {
        skipped.push({ shipment_id: s.id, reason: 'on_hold' });
        continue;
      }
      if (s.open_exception === true) {
        skipped.push({ shipment_id: s.id, reason: 'open_exception' });
        continue;
      }
      const best = await pickCourier(rc, s, couriers, planned);
      if (!best) {
        skipped.push({ shipment_id: s.id, reason: 'no_courier' });
        continue;
      }
      const dims = Array.isArray(s.dims_cm) ? s.dims_cm : [];
      const vol = dims.length === 3 ? dims.reduce((p, d) => p * Number(d ?? 0), 1) : 0;
      const e = planned.get(best.id) ?? { stops: 0, weight_g: 0, volume_cm3: 0 };
      planned.set(best.id, {
        stops: e.stops + 1,
        weight_g: e.weight_g + Number(s.weight_g ?? 0),
        volume_cm3: e.volume_cm3 + vol,
      });
      plan.push({ shipment_id: s.id, courier_id: best.id });
    }
    if (dry || !plan.length) return { assigned: 0, skipped, plan };
    const results = await runJobs(plan.map((p) => ({ shipment_id: p.shipment_id, courier_id: p.courier_id })));
    let assigned = 0;
    for (const p of plan) {
      const r = results.get(p.shipment_id);
      if (r?.outcome === 'assigned') assigned++;
      else skipped.push({ shipment_id: p.shipment_id, reason: r?.code ?? 'failed' });
    }
    return { assigned, skipped, plan };
  },
);

tool(
  'courier_day',
  "A courier's day: shift, stops in visiting order with PKT ETAs, and the cash still to collect.",
  { courier_id: z.string(), date: z.string() },
  async (a) => {
    const id = need(a.courier_id, 'courier_id');
    const date = requireDate(a.date, 'date');
    const { data } = await api.get(`/couriers/${encodeURIComponent(id)}/day`, { date });
    const stops = (Array.isArray(data?.stops) ? data.stops : [])
      .filter(Boolean)
      .map((st, i) => ({ st, i }))
      .sort((x, y) => (Number(x.st.seq ?? x.i) - Number(y.st.seq ?? y.i)) || x.i - y.i)
      .map(({ st }) => ({
        seq: st.seq,
        shipment_id: st.shipment_id,
        status: st.status,
        eta: st.eta ? pktTime(st.eta) : null,
        cod: rupees(st.cod_paisa ?? 0),
      }));
    const due = (Array.isArray(data?.stops) ? data.stops : [])
      .filter((st) => st && ['assigned', 'out_for_delivery'].includes(st.status))
      .reduce((t, st) => t + Number(st.cod_paisa ?? 0), 0);
    const shift = data?.shift && data.shift.start ? { start: data.shift.start, end: data.shift.end } : null;
    return { courier_id: data?.courier_id ?? id, date: data?.date ?? date, shift, stops, cod_to_collect: rupees(due) };
  },
);

tool(
  'cod_summary',
  'Cash on delivery for a day: per courier collected vs handed over (matched, short or over).',
  { date: z.string(), zone: z.string().optional() },
  async (a) => {
    const date = requireDate(a.date, 'date');
    const zone = str(a.zone);
    const collections = await api.all('/cod/collections', { date });
    const { data } = await api.get('/cod/handovers', { date });
    const handovers = Array.isArray(data?.items) ? data.items : [];
    const rows = new Map();
    const row = (id) => {
      if (!rows.has(id)) rows.set(id, { courier_id: id, collected: 0, handed: 0 });
      return rows.get(id);
    };
    const seen = new Set();
    for (const c of collections) {
      if (!c?.courier_id) continue;
      const k = c.id ?? `${c.shipment_id}|${c.courier_id}|${c.collected_at}`;
      if (seen.has(k)) continue;
      seen.add(k);
      row(c.courier_id).collected += Number(c.amount_paisa ?? 0);
    }
    for (const h of handovers) if (h?.courier_id) row(h.courier_id).handed += Number(h.amount_paisa ?? 0);
    let ids = [...rows.keys()];
    if (zone) {
      const inZone = new Set((await zoneCouriers(zone)).map((c) => c.id));
      ids = ids.filter((id) => inZone.has(id));
    }
    ids.sort();
    let tc = 0;
    let th = 0;
    const couriers = ids.map((id) => {
      const r = rows.get(id);
      tc += r.collected;
      th += r.handed;
      const diff = r.handed - r.collected;
      return {
        courier_id: id,
        collected: rupees(r.collected),
        handed_over: rupees(r.handed),
        difference: rupees(diff),
        status: diff === 0 ? 'matched' : diff < 0 ? 'short' : 'over',
      };
    });
    return { date, couriers, total_collected: rupees(tc), total_handed_over: rupees(th) };
  },
);

process.on('unhandledRejection', (e) => process.stderr.write(`[unhandled] ${e?.stack ?? e}\n`));
process.on('uncaughtException', (e) => process.stderr.write(`[uncaught] ${e?.stack ?? e}\n`));

await server.connect(new StdioServerTransport());
