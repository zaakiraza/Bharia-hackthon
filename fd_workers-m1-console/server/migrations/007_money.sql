CREATE TABLE cod_collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT NOT NULL UNIQUE REFERENCES shipments(id),
  courier_id TEXT NOT NULL,
  date TEXT NOT NULL,
  amount_paisa INTEGER NOT NULL,
  collected_at TEXT NOT NULL
);

CREATE TABLE cash_handovers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  courier_id TEXT NOT NULL,
  date TEXT NOT NULL,
  amount_paisa INTEGER NOT NULL,
  received_by TEXT,
  at TEXT NOT NULL
);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  subtotal_paisa INTEGER NOT NULL,
  tax_paisa INTEGER NOT NULL,
  total_paisa INTEGER NOT NULL,
  credited_paisa INTEGER NOT NULL DEFAULT 0,
  paid_paisa INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','paid','void')),
  created_at TEXT NOT NULL,
  UNIQUE (merchant_id, period_start)
);

CREATE TABLE invoice_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  shipment_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('delivery','return_fee')),
  description TEXT NOT NULL,
  amount_paisa INTEGER NOT NULL,
  tax_paisa INTEGER NOT NULL,
  total_paisa INTEGER NOT NULL
);

CREATE TABLE credit_notes (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  amount_paisa INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  amount_paisa INTEGER NOT NULL,
  paid_on TEXT NOT NULL,
  method TEXT NOT NULL,
  reference TEXT
);

CREATE TABLE payout_runs (
  id TEXT PRIMARY KEY,
  week_start TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
  created_by TEXT,
  approved_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE payout_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES payout_runs(id),
  courier_id TEXT NOT NULL,
  delivered INTEGER NOT NULL,
  failed INTEGER NOT NULL,
  on_time_bp INTEGER NOT NULL,
  late_count INTEGER NOT NULL,
  stop_pay_paisa INTEGER NOT NULL,
  bonus_paisa INTEGER NOT NULL,
  penalty_paisa INTEGER NOT NULL,
  total_paisa INTEGER NOT NULL
);
