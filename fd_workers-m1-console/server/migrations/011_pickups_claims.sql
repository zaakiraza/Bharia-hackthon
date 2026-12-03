CREATE TABLE pickups (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  date TEXT NOT NULL,
  slot TEXT NOT NULL CHECK (slot IN ('morning', 'afternoon')),
  address TEXT NOT NULL,
  zone TEXT NOT NULL REFERENCES zones(code),
  expected_parcels INTEGER NOT NULL,
  collected_parcels INTEGER,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'assigned', 'picked_up', 'missed', 'cancelled')),
  courier_id TEXT REFERENCES couriers(id),
  rescheduled_from TEXT,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_pickups_day ON pickups(date, zone, status);
CREATE INDEX idx_pickups_merchant ON pickups(merchant_id, date);

ALTER TABLE shipments ADD COLUMN pickup_id TEXT;

CREATE TABLE claims (
  id TEXT PRIMARY KEY,
  shipment_id TEXT NOT NULL UNIQUE REFERENCES shipments(id),
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  kind TEXT NOT NULL CHECK (kind IN ('damage', 'loss')),
  description TEXT NOT NULL,
  amount_claimed_paisa INTEGER NOT NULL,
  amount_approved_paisa INTEGER,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'under_review', 'approved', 'rejected', 'settled')),
  decision_note TEXT,
  decided_by TEXT,
  decided_at TEXT,
  settlement_id TEXT,
  evidence_file_id TEXT REFERENCES files(id),
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_claims_status ON claims(status, merchant_id);

CREATE TABLE settlements (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  week_start TEXT NOT NULL,
  cod_paisa INTEGER NOT NULL,
  claims_paisa INTEGER NOT NULL,
  netted_paisa INTEGER NOT NULL,
  total_paisa INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'paid')),
  bank_reference TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (merchant_id, week_start)
);

CREATE TABLE settlement_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  settlement_id TEXT NOT NULL REFERENCES settlements(id),
  kind TEXT NOT NULL CHECK (kind IN ('cod', 'claim', 'invoice_netting')),
  reference TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_paisa INTEGER NOT NULL
);
CREATE INDEX idx_settlement_lines ON settlement_lines(settlement_id);

CREATE TABLE job_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'failed')),
  result_json TEXT,
  error TEXT,
  trigger TEXT NOT NULL DEFAULT 'schedule'
);
CREATE INDEX idx_job_runs ON job_runs(job, id);

CREATE INDEX IF NOT EXISTS idx_shipments_pickup ON shipments(pickup_id);
