// Dispatch business rules (docs: m2-business-rules). The partner API checks only a few of them;
// every rule is checked here, in the documented order, before anything is written.
import { ToolError } from './errors.js';
import { weekdayOf, workDate } from './units.js';

/** Loads what the rules need, with small per-call caches so a dispatch run does not refetch. */
export class RuleContext {
  constructor(api) {
    this.api = api;
    this.couriers = new Map(); // id -> courier detail
    this.loads = new Map(); // `${id}|${date}` -> { stops, weight_g, volume_cm3 }
    this.holidays = null;
  }

  async courier(id) {
    if (!this.couriers.has(id)) {
      const { data } = await this.api.get(`/couriers/${encodeURIComponent(id)}`);
      this.couriers.set(id, data ?? {});
    }
    return this.couriers.get(id);
  }

  async load(id, date) {
    const k = `${id}|${date}`;
    if (!this.loads.has(k)) {
      const { data } = await this.api.get(`/couriers/${encodeURIComponent(id)}/load`, { date });
      this.loads.set(k, {
        stops: Number(data?.stops ?? 0),
        weight_g: Number(data?.weight_g ?? 0),
        volume_cm3: Number(data?.volume_cm3 ?? 0),
      });
    }
    return this.loads.get(k);
  }

  async holidaySet() {
    if (!this.holidays) {
      const { data } = await this.api.get('/holidays');
      this.holidays = new Set(
        (Array.isArray(data?.items) ? data.items : []).map((h) => h?.date).filter(Boolean),
      );
    }
    return this.holidays;
  }
}

/** Rules 1-3: about the shipment alone. Returns a ToolError or null. */
export function shipmentProblem(s) {
  if (!['booked', 'attempted'].includes(s?.status))
    return new ToolError('not_assignable', `shipment ${s?.id} is ${s?.status ?? 'unknown'}`);
  if (s.on_hold === true)
    return new ToolError('on_hold', `shipment ${s.id} is held for COD verification`);
  if (s.open_exception === true)
    return new ToolError('open_exception', `shipment ${s.id} has an open exception`);
  return null;
}

/** Rules 4, 6 and 7: can the courier work on this date at all? Returns a ToolError or null. */
export function availabilityProblem(c, date, holidays) {
  if (c?.status !== 'active')
    return new ToolError('courier_inactive', `courier ${c?.id} is ${c?.status ?? 'not active'}`);
  const wd = weekdayOf(date);
  const shifts = Array.isArray(c.shifts) ? c.shifts : [];
  const onLeave = (Array.isArray(c.leave) ? c.leave : []).some(
    (l) => l && l.from && l.to && l.from <= date && date <= l.to,
  );
  if (!shifts.some((sh) => Number(sh?.weekday) === wd) || onLeave || holidays.has(date))
    return new ToolError('not_working', `courier ${c.id} does not work on ${date}`);
  if (!c.vehicle || c.vehicle.grounded === true)
    return new ToolError(
      'vehicle_grounded',
      `courier ${c.id} has ${c.vehicle ? 'a grounded vehicle' : 'no vehicle'}`,
    );
  return null;
}

/**
 * Every rule (1-11) for one shipment and courier. `extra` is what this call has already planned for the
 * courier that day ({ stops, weight_g, volume_cm3 }). Returns a ToolError or null.
 */
export async function ruleProblem(rc, s, courierId, extra = { stops: 0, weight_g: 0, volume_cm3: 0 }) {
  const p = shipmentProblem(s);
  if (p) return p;
  const date = workDate(s);
  const c = await rc.courier(courierId);
  if (c?.status !== 'active')
    return new ToolError('courier_inactive', `courier ${courierId} is ${c?.status ?? 'not active'}`);
  if (c.zone !== s.zone)
    return new ToolError('wrong_zone', `courier ${courierId} works in ${c.zone}, not ${s.zone}`);
  const avail = availabilityProblem(c, date, await rc.holidaySet());
  if (avail) return avail;
  const l = await rc.load(courierId, date);
  const v = c.vehicle;
  const weight = Number(s.weight_g ?? 0);
  if (l.weight_g + extra.weight_g + weight > Number(v.max_weight_g))
    return new ToolError('over_weight', `courier ${courierId} cannot carry another ${weight} g on ${date}`);
  const dims = Array.isArray(s.dims_cm) ? s.dims_cm : [];
  const vol = dims.length === 3 ? dims.reduce((a, b) => a * Number(b ?? 0), 1) : 0;
  if (l.volume_cm3 + extra.volume_cm3 + vol > Number(v.max_volume_cm3))
    return new ToolError('over_volume', `courier ${courierId} has no room for ${vol} cm3 on ${date}`);
  const rules = await rc.api.getRules();
  const rating = Number(c.rating ?? 0);
  if (s.priority === true && !(rating >= rules.priority_min_rating))
    return new ToolError('priority_rating', `courier ${courierId} is rated ${c.rating}`);
  if (l.stops + extra.stops + 1 > rules.max_stops_per_day)
    return new ToolError(
      'over_stops',
      `courier ${courierId} already has ${l.stops + extra.stops} stops on ${date} (limit ${rules.max_stops_per_day})`,
    );
  return null;
}

/** The choosing rule: fewest stops (incl. planned), then higher rating, then lower id. */
export function better(a, b) {
  if (a.stops !== b.stops) return a.stops < b.stops;
  const ra = Number(a.rating ?? 0);
  const rb = Number(b.rating ?? 0);
  if (ra !== rb) return ra > rb;
  return String(a.id) < String(b.id);
}
