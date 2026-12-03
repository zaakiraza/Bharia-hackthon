CREATE TABLE shipments (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  merchant_ref TEXT,
  tracking_token TEXT NOT NULL UNIQUE,
  service TEXT NOT NULL DEFAULT 'standard' CHECK (service IN ('standard','express')),
  status TEXT NOT NULL CHECK (status IN ('draft','booked','assigned','out_for_delivery','attempted','delivered','return_to_origin','returned','cancelled')),
  priority INTEGER NOT NULL DEFAULT 0,
  fragile INTEGER NOT NULL DEFAULT 0,
  recipient_name TEXT NOT NULL,
  recipient_name_ur TEXT,
  recipient_phone TEXT NOT NULL,
  line1 TEXT NOT NULL,
  line2 TEXT,
  postcode TEXT NOT NULL,
  zone TEXT NOT NULL REFERENCES zones(code),
  lat REAL,
  lng REAL,
  weight_g INTEGER NOT NULL,
  length_cm INTEGER NOT NULL,
  width_cm INTEGER NOT NULL,
  height_cm INTEGER NOT NULL,
  cod_paisa INTEGER NOT NULL DEFAULT 0,
  items_count INTEGER NOT NULL DEFAULT 1,
  booked_at TEXT,
  promised_date TEXT,
  window_start TEXT,
  window_end TEXT,
  courier_id TEXT,
  route_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_date TEXT,
  otp TEXT,
  hold_reason TEXT,
  rate_version_id INTEGER,
  base_paisa INTEGER NOT NULL DEFAULT 0,
  surcharge_paisa INTEGER NOT NULL DEFAULT 0,
  discount_paisa INTEGER NOT NULL DEFAULT 0,
  tax_paisa INTEGER NOT NULL DEFAULT 0,
  total_paisa INTEGER NOT NULL DEFAULT 0,
  delivered_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE shipment_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  sku TEXT,
  description TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1,
  unit_value_paisa INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE shipment_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  actor_id TEXT,
  note TEXT
);

CREATE TABLE import_jobs (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  filename TEXT,
  dry_run INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  report_json TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);
