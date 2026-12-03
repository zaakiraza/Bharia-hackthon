CREATE TABLE merchant_email_prefs (
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  kind TEXT NOT NULL CHECK (kind IN ('pickups', 'claims', 'settlements', 'invoices', 'returns', 'weekly_summary')),
  enabled INTEGER NOT NULL DEFAULT 1,
  recipients TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (merchant_id, kind)
);

INSERT INTO notification_templates VALUES
 ('weekly_summary', 'email', 'Your week with Last Mile ({{week}})', '{{merchant}}: {{shipments}} shipments, {{delivered_pct}}% delivered, {{on_time_pct}}% on time, COD collected {{cod}} PKR. Invoice: {{invoice}} PKR.');
