CREATE TABLE deposits (
  id TEXT PRIMARY KEY,
  depot TEXT NOT NULL REFERENCES zones(code),
  slip_number TEXT NOT NULL UNIQUE,
  amount_paisa INTEGER NOT NULL,
  deposited_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'missing')),
  bank_line_id INTEGER,
  created_by TEXT,
  created_at TEXT NOT NULL
);

ALTER TABLE cash_handovers ADD COLUMN deposit_id TEXT REFERENCES deposits(id);

CREATE TABLE bank_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  statement_id TEXT NOT NULL,
  date TEXT NOT NULL,
  reference TEXT NOT NULL,
  amount_paisa INTEGER NOT NULL,
  deposit_id TEXT,
  uploaded_at TEXT NOT NULL
);
CREATE INDEX idx_bank_lines_ref ON bank_lines(reference);

CREATE TABLE vehicle_services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
  serviced_on TEXT NOT NULL,
  odometer_km INTEGER NOT NULL,
  workshop TEXT,
  cost_paisa INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE odometer_readings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
  km INTEGER NOT NULL,
  at TEXT NOT NULL,
  courier_id TEXT
);
CREATE INDEX idx_odo_vehicle ON odometer_readings(vehicle_id, at);

CREATE TABLE fuel_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
  date TEXT NOT NULL,
  litres_ml INTEGER NOT NULL,
  amount_paisa INTEGER NOT NULL,
  odometer_km INTEGER NOT NULL,
  courier_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE vehicle_defects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
  description TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('minor', 'unsafe')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'fixed')),
  reported_by TEXT,
  reported_at TEXT NOT NULL,
  fixed_at TEXT
);

CREATE TABLE merchant_applications (
  id TEXT PRIMARY KEY,
  business_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  ntn TEXT NOT NULL,
  owner_cnic TEXT NOT NULL,
  address TEXT NOT NULL,
  postcode TEXT NOT NULL,
  expected_monthly_parcels INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'in_review', 'more_info', 'approved', 'rejected', 'expired')),
  reviewer_id TEXT,
  note TEXT,
  merchant_id TEXT,
  more_info_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE application_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id TEXT NOT NULL REFERENCES merchant_applications(id),
  kind TEXT NOT NULL CHECK (kind IN ('business_registration', 'utility_bill', 'cnic_copy', 'other')),
  file_id TEXT NOT NULL REFERENCES files(id),
  created_at TEXT NOT NULL
);
