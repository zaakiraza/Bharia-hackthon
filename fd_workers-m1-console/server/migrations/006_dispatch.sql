CREATE TABLE dispatch_locks (
  shipment_id TEXT PRIMARY KEY REFERENCES shipments(id),
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE dispatch_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  zone TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  priority_first INTEGER NOT NULL DEFAULT 1,
  max_per_courier INTEGER NOT NULL DEFAULT 40
);

CREATE TABLE routes (
  id TEXT PRIMARY KEY,
  courier_id TEXT NOT NULL REFERENCES couriers(id),
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','started','done')),
  created_at TEXT NOT NULL,
  UNIQUE (courier_id, date)
);

CREATE TABLE route_stops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  route_id TEXT NOT NULL REFERENCES routes(id),
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  seq INTEGER NOT NULL,
  eta TEXT,
  arrived_at TEXT,
  done_at TEXT
);

CREATE TABLE delivery_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  courier_id TEXT,
  at TEXT NOT NULL,
  reason TEXT NOT NULL,
  next_attempt_date TEXT
);

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  owner_type TEXT,
  owner_id TEXT,
  original_name TEXT,
  mime TEXT,
  size INTEGER NOT NULL,
  storage_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE pod (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  kind TEXT NOT NULL CHECK (kind IN ('otp','signature','photo')),
  file_id TEXT REFERENCES files(id),
  otp_ok INTEGER,
  courier_id TEXT,
  captured_at TEXT NOT NULL
);

CREATE TABLE returns (
  id TEXT PRIMARY KEY,
  shipment_id TEXT NOT NULL UNIQUE REFERENCES shipments(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','received')),
  created_at TEXT NOT NULL,
  closed_at TEXT
);
