CREATE TABLE report_schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report TEXT NOT NULL CHECK (report IN ('revenue', 'zones')),
  recipients TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  last_sent_week TEXT
);

INSERT INTO notification_templates VALUES
 ('scheduled_report', 'email', '{{report}} report, week of {{week}}', 'The {{report}} report for the week of {{week}} is attached as CSV ({{rows}} rows).');
