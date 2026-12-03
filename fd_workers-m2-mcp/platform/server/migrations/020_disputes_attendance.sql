CREATE TABLE invoice_disputes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  line_id INTEGER NOT NULL UNIQUE REFERENCES invoice_lines(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'declined')),
  ticket_id TEXT REFERENCES tickets(id),
  credit_note_id TEXT,
  decision_note TEXT,
  decided_by TEXT,
  decided_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_disputes_invoice ON invoice_disputes(invoice_id, status);

CREATE TABLE attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  courier_id TEXT NOT NULL REFERENCES couriers(id),
  date TEXT NOT NULL,
  shift_start TEXT NOT NULL,
  check_in_at TEXT NOT NULL,
  check_out_at TEXT,
  late_minutes INTEGER NOT NULL DEFAULT 0,
  UNIQUE (courier_id, date, shift_start)
);
