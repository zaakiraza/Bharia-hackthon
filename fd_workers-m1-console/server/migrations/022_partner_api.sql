-- Partner API (Mission 2): versions for optimistic concurrency, tokens, idempotency and jobs.
ALTER TABLE shipments ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
CREATE TRIGGER shipments_version AFTER UPDATE ON shipments
WHEN NEW.version = OLD.version
BEGIN
  UPDATE shipments SET version = OLD.version + 1 WHERE id = NEW.id;
END;

CREATE TABLE partner_tokens (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  client_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  family TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_partner_tokens_family ON partner_tokens(family);

CREATE TABLE partner_idempotency (
  client_id TEXT NOT NULL,
  key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  headers_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  PRIMARY KEY (client_id, key)
);

CREATE TABLE partner_jobs (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'partial', 'failed')),
  items_json TEXT NOT NULL,
  ignored_json TEXT NOT NULL DEFAULT '[]',
  processed INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE partner_job_results (
  job_id TEXT NOT NULL REFERENCES partner_jobs(id),
  seq INTEGER NOT NULL,
  shipment_id TEXT NOT NULL,
  courier_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('assigned', 'failed')),
  code TEXT,
  message TEXT,
  retryable INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (job_id, seq)
);
