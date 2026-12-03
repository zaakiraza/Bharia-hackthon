CREATE TABLE scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  kind TEXT NOT NULL CHECK (kind IN ('inbound', 'sorted', 'outbound')),
  depot TEXT NOT NULL REFERENCES zones(code),
  route_id TEXT,
  scanned_by TEXT,
  at TEXT NOT NULL
);
CREATE INDEX idx_scans_shipment ON scans(shipment_id, id);
CREATE INDEX idx_scans_depot_day ON scans(depot, at);

CREATE TABLE exceptions (
  id TEXT PRIMARY KEY,
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  kind TEXT NOT NULL CHECK (kind IN ('address_problem', 'damaged_in_depot', 'misroute', 'missing', 'customs_hold', 'other')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'high')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  description TEXT NOT NULL,
  due_at TEXT NOT NULL,
  opened_by TEXT,
  opened_at TEXT NOT NULL,
  resolution TEXT,
  resolved_by TEXT,
  resolved_at TEXT
);
CREATE INDEX idx_exceptions_open ON exceptions(status, due_at);
CREATE INDEX idx_exceptions_shipment ON exceptions(shipment_id);

CREATE TABLE recipient_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT NOT NULL UNIQUE REFERENCES shipments(id),
  new_date TEXT,
  instructions TEXT,
  at TEXT NOT NULL
);

ALTER TABLE shipments ADD COLUMN delivery_instructions TEXT;

CREATE TABLE feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT NOT NULL UNIQUE REFERENCES shipments(id),
  courier_id TEXT,
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment TEXT,
  at TEXT NOT NULL
);
CREATE INDEX idx_feedback_courier ON feedback(courier_id, at);

ALTER TABLE couriers ADD COLUMN base_rating REAL;
UPDATE couriers SET base_rating = rating;
