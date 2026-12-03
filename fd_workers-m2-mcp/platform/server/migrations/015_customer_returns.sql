ALTER TABLE contracts ADD COLUMN customer_returns INTEGER NOT NULL DEFAULT 0;

CREATE TABLE return_requests (
  id TEXT PRIMARY KEY,
  shipment_id TEXT NOT NULL UNIQUE REFERENCES shipments(id),
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  reason TEXT NOT NULL CHECK (reason IN ('damaged', 'wrong_item', 'not_as_described', 'changed_mind')),
  comment TEXT,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected')),
  decided_by TEXT,
  decided_at TEXT,
  auto_decided INTEGER NOT NULL DEFAULT 0,
  reverse_shipment_id TEXT REFERENCES shipments(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_return_requests ON return_requests(merchant_id, status);

ALTER TABLE shipments ADD COLUMN direction TEXT NOT NULL DEFAULT 'forward';
ALTER TABLE shipments ADD COLUMN original_shipment_id TEXT;

INSERT INTO notification_templates VALUES
 ('return_requested', 'email', 'Return request for {{shipment}}', 'Your customer asked to return {{shipment}} ({{reason}}). Approve or reject it within 3 working days.'),
 ('return_decided', 'sms', NULL, 'Your return of parcel {{shipment}} was {{decision}}. {{next}}');
