CREATE TABLE vehicles (
  id TEXT PRIMARY KEY,
  plate TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('bike','car','van','truck')),
  max_weight_g INTEGER NOT NULL,
  max_volume_cm3 INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE couriers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  zone TEXT NOT NULL REFERENCES zones(code),
  rating REAL NOT NULL DEFAULT 4.0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','left')),
  vehicle_id TEXT REFERENCES vehicles(id),
  hired_on TEXT NOT NULL,
  leave_allowance_days INTEGER NOT NULL DEFAULT 14,
  leave_used_days INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE courier_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  courier_id TEXT NOT NULL REFERENCES couriers(id),
  kind TEXT NOT NULL,
  number TEXT NOT NULL,
  expires_on TEXT,
  file_id TEXT
);

CREATE TABLE shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  courier_id TEXT NOT NULL REFERENCES couriers(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL
);

CREATE TABLE leave_requests (
  id TEXT PRIMARY KEY,
  courier_id TEXT NOT NULL REFERENCES couriers(id),
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL,
  days INTEGER NOT NULL,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL
);
