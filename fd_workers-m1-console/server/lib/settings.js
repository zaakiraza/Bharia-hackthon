// Typed access to the settings table with defaults. Handbook values live here.
export const DEFAULTS = {
  cutoff_standard: '12:00',
  cutoff_express: '15:00',
  tax_bp: 1600,
  cod_hold_paisa: 5000000,
  max_attempts: 3,
  service_min_stop: 6,
  service_min_cod: 10,
  sla_first_response_min: 240,
  sla_resolution_days: 2,
  business_open: '09:00',
  business_close: '18:00',
  payout_stop_paisa: 12000,
  payout_failed_paisa: 6000,
  payout_bonus_bp: 1000,
  payout_bonus_threshold_bp: 9500,
  payout_late_penalty_paisa: 5000,
  payout_late_minutes: 120,
  returns_fee_bp: 5000,
  lockout_attempts: 5,
  lockout_window_min: 15,
  reset_ttl_min: 30,
  access_ttl_min: 15,
  refresh_ttl_days: 7,
  refresh_grace_s: 30,
  outbox_max_attempts: 5,
  dedupe_window_min: 10,
  leave_allowance_days: 14,
  priority_min_rating: 4,
};

export function getSettings(db) {
  const out = { ...DEFAULTS };
  for (const { key, value } of db.prepare('SELECT key, value FROM settings').all()) {
    if (!(key in DEFAULTS)) continue;
    out[key] = typeof DEFAULTS[key] === 'number' ? Number(value) : value;
  }
  return out;
}

export function holidays(db) {
  return db
    .prepare('SELECT date FROM holidays ORDER BY date')
    .all()
    .map((r) => r.date);
}
