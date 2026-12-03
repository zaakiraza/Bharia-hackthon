CREATE TABLE tickets (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  merchant_id TEXT REFERENCES merchants(id),
  shipment_id TEXT REFERENCES shipments(id),
  subject TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','resolved','closed')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  assignee_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  first_response_due TEXT NOT NULL,
  first_response_at TEXT,
  resolution_due TEXT NOT NULL,
  resolved_at TEXT,
  escalated INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE ticket_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT NOT NULL REFERENCES tickets(id),
  author_id TEXT,
  body TEXT NOT NULL,
  internal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE notification_templates (
  code TEXT PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('sms','email')),
  subject TEXT,
  body TEXT NOT NULL
);

INSERT INTO notification_templates VALUES
 ('booked','sms',NULL,'Your parcel {{id}} from {{merchant}} is booked. Track: {{track_url}}'),
 ('out_for_delivery','sms',NULL,'Your parcel {{id}} is out for delivery today. OTP: {{otp}}'),
 ('delivered','sms',NULL,'Your parcel {{id}} was delivered. Thank you.'),
 ('attempted','sms',NULL,'We could not deliver {{id}} today ({{reason}}). We will try again on {{next_date}}.'),
 ('invoice_issued','email','Invoice {{number}}','Dear {{merchant}}, invoice {{number}} for {{total}} PKR is due on {{due}}.'),
 ('password_reset','email','Reset your password','Use this link within 30 minutes: {{url}}');

CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  to_addr TEXT NOT NULL,
  template TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);

CREATE TABLE sms_optouts (phone TEXT PRIMARY KEY, at TEXT NOT NULL);

CREATE TABLE webhooks (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  url TEXT NOT NULL,
  secret TEXT NOT NULL,
  events TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE webhook_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  webhook_id TEXT NOT NULL REFERENCES webhooks(id),
  event TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  response_code INTEGER,
  created_at TEXT NOT NULL
);
