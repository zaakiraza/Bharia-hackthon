// Time helpers. The business runs on Pakistan Standard Time (UTC+5, no DST). Handbook section 1.
// Dates are 'YYYY-MM-DD' strings in PKT; instants are JS Dates or UTC ISO strings.

export const PKT_OFFSET_MIN = 5 * 60;
const DAY_MS = 86400000;

function toDate(x) {
  return x instanceof Date ? x : new Date(x);
}

/** Wall-clock parts of an instant in PKT. weekday: 0 = Sunday. */
export function pktParts(instant) {
  const d = new Date(toDate(instant).getTime() + PKT_OFFSET_MIN * 60000);
  return {
    date: d.toISOString().slice(0, 10),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
    weekday: d.getUTCDay(),
  };
}

export function pktDate(instant) {
  return pktParts(instant).date;
}

/** Instant for a PKT date and 'HH:MM'. */
export function pktInstant(date, hhmm = '00:00') {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.parse(`${date}T00:00:00Z`) + (h * 60 + m - PKT_OFFSET_MIN) * 60000);
}

export function addDays(date, n) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export function weekday(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** Monday of the PKT week containing `date`. */
export function weekStart(date) {
  const wd = weekday(date);
  return addDays(date, wd === 0 ? -6 : 1 - wd);
}

export function isValidDate(s) {
  return (
    typeof s === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) &&
    new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s
  );
}

export function isValidTime(s) {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

export function timeToMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
export function minutesToTime(min) {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** A calendar of working days: Monday to Saturday, minus holidays. */
export class Calendar {
  constructor(holidays = []) {
    this.holidays = new Set(holidays);
  }
  isHoliday(date) {
    return this.holidays.has(date);
  }
  isWorkingDay(date) {
    return weekday(date) !== 0 && !this.isHoliday(date);
  }
  nextWorkingDay(date) {
    let d = addDays(date, 1);
    while (!this.isWorkingDay(d)) d = addDays(d, 1);
    return d;
  }
  /** `date` itself if it is a working day, else the next one. */
  sameOrNextWorkingDay(date) {
    return this.isWorkingDay(date) ? date : this.nextWorkingDay(date);
  }
  workingDaysInRange(from, to) {
    let n = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) if (this.isWorkingDay(d)) n++;
    return n;
  }

  /**
   * Add business minutes (09:00-18:00 PKT on working days) to an instant. Handbook section 16.
   * Returns a Date.
   */
  addBusinessMinutes(start, minutes, open = 9 * 60, close = 18 * 60) {
    let { date, minutes: m } = pktParts(start);
    let left = minutes;
    // Business days are working days: Monday to Saturday, minus holidays (handbook 1 and 16).
    const businessDay = (d) => this.isWorkingDay(d);
    const nextBusinessDay = (d) => {
      let x = addDays(d, 1);
      while (!businessDay(x)) x = addDays(x, 1);
      return x;
    };
    if (!businessDay(date) || m >= close) {
      date = nextBusinessDay(date);
      m = open;
    }
    if (m < open) m = open;
    for (;;) {
      const room = close - m;
      if (left <= room) return pktInstant(date, minutesToTime(m + left));
      left -= room;
      date = nextBusinessDay(date);
      m = open;
    }
  }

  /** Business minutes between two instants (0 if b <= a). */
  businessMinutesBetween(a, b, open = 9 * 60, close = 18 * 60) {
    const A = toDate(a).getTime(),
      B = toDate(b).getTime();
    if (B <= A) return 0;
    let total = 0;
    for (let d = pktDate(a); d <= pktDate(b); d = addDays(d, 1)) {
      if (!this.isWorkingDay(d)) continue;
      const s = Math.max(A, pktInstant(d, minutesToTime(open)).getTime());
      const e = Math.min(B, pktInstant(d, minutesToTime(close)).getTime());
      if (e > s) total += (e - s) / 60000;
    }
    return Math.round(total);
  }
}
