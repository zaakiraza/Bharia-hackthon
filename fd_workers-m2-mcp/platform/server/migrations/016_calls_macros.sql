CREATE TABLE calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  phone TEXT NOT NULL,
  shipment_id TEXT REFERENCES shipments(id),
  ticket_id TEXT REFERENCES tickets(id),
  outcome TEXT NOT NULL CHECK (outcome IN ('resolved', 'callback', 'no_answer', 'escalated')),
  callback_at TEXT,
  callback_done_at TEXT,
  notes TEXT,
  agent_id TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX idx_calls_phone ON calls(phone, at);
CREATE INDEX idx_calls_callback ON calls(outcome, callback_done_at, callback_at);

CREATE TABLE canned_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL UNIQUE,
  body TEXT NOT NULL,
  category TEXT,
  created_by TEXT,
  updated_at TEXT NOT NULL
);

INSERT INTO canned_replies (title, body, category, updated_at) VALUES
 ('Delay apology', 'We are sorry that {{shipment}} is late. It is now promised for {{promised_date}} and we will keep you updated.', 'delivery', '2026-01-01T00:00:00.000Z'),
 ('COD hold explained', 'Cash on delivery above 50,000 PKR is verified by our finance team before dispatch. {{shipment}} will move as soon as the check is done.', 'cod', '2026-01-01T00:00:00.000Z'),
 ('Address check', 'Our courier could not find the address for {{shipment}}. Please confirm the full address and a landmark.', 'delivery', '2026-01-01T00:00:00.000Z'),
 ('Invoice question', 'Thank you, {{merchant}}. Each invoice line is the shipment price on its booking day; we have attached the breakdown.', 'billing', '2026-01-01T00:00:00.000Z');
