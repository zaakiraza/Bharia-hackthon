CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE feature_flags (key TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, description TEXT);

INSERT INTO feature_flags VALUES
 ('auto_dispatch', 1, 'Show the auto-dispatch button on the dispatch board'),
 ('express_service', 1, 'Allow same-day express bookings'),
 ('net_settlement', 1, 'Let merchants net COD against invoices'),
 ('urdu_names', 1, 'Show Urdu recipient names'),
 ('new_reports', 0, 'Beta report screens');

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_id TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  ip TEXT
);

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
