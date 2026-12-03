// Support tickets and SLAs. Handbook section 16.
import { timeToMinutes } from '../../lib/time.js';

export function slaDue(ctx, createdAt) {
  const st = ctx.settings();
  const cal = ctx.calendar();
  const open = timeToMinutes(st.business_open),
    close = timeToMinutes(st.business_close);
  return {
    first_response_due: cal
      .addBusinessMinutes(createdAt, st.sla_first_response_min, open, close)
      .toISOString(),
    resolution_due: cal
      .addBusinessMinutes(createdAt, st.sla_resolution_days * (close - open), open, close)
      .toISOString(),
  };
}

/** SLA state of a ticket now: ok, due_soon (under 1 business hour left), breached, met. */
export function slaState(ctx, t) {
  const st = ctx.settings();
  const cal = ctx.calendar();
  const open = timeToMinutes(st.business_open),
    close = timeToMinutes(st.business_close);
  const now = ctx.now();
  const one = (due, doneAt) => {
    if (doneAt) return doneAt <= due ? 'met' : 'breached';
    if (now.toISOString() > due) return 'breached';
    return cal.businessMinutesBetween(now, due, open, close) <= 60 ? 'due_soon' : 'ok';
  };
  return {
    first_response: one(t.first_response_due, t.first_response_at),
    resolution: one(t.resolution_due, t.resolved_at),
  };
}
