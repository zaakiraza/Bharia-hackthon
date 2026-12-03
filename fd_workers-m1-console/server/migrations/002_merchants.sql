CREATE TABLE merchants (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  legal_name TEXT,
  ntn TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  zone TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  created_at TEXT NOT NULL
);

CREATE TABLE contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  terms_days INTEGER NOT NULL CHECK (terms_days IN (7,15,30)),
  credit_limit_paisa INTEGER NOT NULL DEFAULT 0,
  discount_bp INTEGER NOT NULL DEFAULT 0,
  net_settlement INTEGER NOT NULL DEFAULT 0,
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE merchant_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  role TEXT
);

CREATE TABLE api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  last4 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);

CREATE TABLE rate_cards (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL UNIQUE REFERENCES merchants(id),
  name TEXT NOT NULL
);

CREATE TABLE rate_card_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rate_card_id TEXT NOT NULL REFERENCES rate_cards(id),
  version INTEGER NOT NULL,
  effective_from TEXT NOT NULL,
  fuel_bp INTEGER NOT NULL DEFAULT 0,
  cod_bp INTEGER NOT NULL DEFAULT 0,
  cod_min_paisa INTEGER NOT NULL DEFAULT 3000,
  fragile_paisa INTEGER NOT NULL DEFAULT 0,
  same_day_paisa INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (rate_card_id, version)
);

CREATE TABLE rate_bands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_id INTEGER NOT NULL REFERENCES rate_card_versions(id),
  zone TEXT NOT NULL,
  max_weight_g INTEGER NOT NULL,
  price_paisa INTEGER NOT NULL
);
