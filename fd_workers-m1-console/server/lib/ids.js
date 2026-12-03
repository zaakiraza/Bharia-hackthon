import crypto from 'node:crypto';

const PREFIX = {
  shipments: 'SHP',
  merchants: 'MER',
  couriers: 'CR',
  vehicles: 'VH',
  users: 'USR',
  invoices: 'INV',
  credit_notes: 'CN',
  tickets: 'TCK',
  routes: 'RT',
  returns: 'RTN',
  payout_runs: 'PR',
  import_jobs: 'IMP',
  webhooks: 'WH',
  files: 'FIL',
  leave_requests: 'LV',
  rate_cards: 'RC',
  pickups: 'PU',
  claims: 'CLM',
  settlements: 'STL',
  exceptions: 'EXC',
  deposits: 'DEP',
  return_requests: 'RR',
  merchant_applications: 'APP',
  addresses: 'ADR',
};
const WIDTH = { shipments: 6, merchants: 4, couriers: 4, vehicles: 4, users: 5, tickets: 5 };

/** Next sequential id for a table, e.g. SHP-000124. Uses the `sequences` table so ids never repeat. */
export function nextId(db, table) {
  const prefix = PREFIX[table];
  if (!prefix) throw new Error(`no id prefix for ${table}`);
  const row = db
    .prepare(
      'INSERT INTO sequences (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1 RETURNING value',
    )
    .get(table);
  return `${prefix}-${String(row.value).padStart(WIDTH[table] ?? 5, '0')}`;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
/** Random token from an unambiguous alphabet. */
export function randomToken(len = 16) {
  const bytes = crypto.randomBytes(len * 2);
  let out = '';
  for (let i = 0; out.length < len && i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 256 - (256 % ALPHABET.length)) out += ALPHABET[b % ALPHABET.length];
  }
  return out.length === len ? out : randomToken(len);
}

export function randomOtp() {
  return String(crypto.randomInt(0, 10000)).padStart(4, '0');
}
