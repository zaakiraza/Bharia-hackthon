ALTER TABLE sessions ADD COLUMN last_used_at TEXT;
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;

CREATE TABLE document_reminders (
  document_id INTEGER NOT NULL,
  week TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (document_id, week)
);

INSERT INTO notification_templates VALUES
 ('pickup_assigned', 'email', 'Pickup {{id}} on {{date}}', 'Your {{slot}} pickup {{id}} on {{date}} is assigned to {{courier}}.'),
 ('pickup_missed', 'email', 'Pickup {{id}} missed', 'Our courier could not collect pickup {{id}} on {{date}}: {{reason}}. You can reschedule it once.'),
 ('claim_decided', 'email', 'Claim {{id}} {{decision}}', 'Your claim {{id}} for {{shipment}} was {{decision}}. {{note}}'),
 ('settlement_paid', 'email', 'Settlement {{id}} paid', 'We paid {{amount}} PKR for the week of {{week}}. Bank reference {{reference}}.'),
 ('exception_high', 'email', 'Urgent exception {{id}}', 'High priority {{kind}} on {{shipment}} ({{zone}}): {{description}}. Due {{due}}.'),
 ('document_expiring', 'email', 'Document expiring: {{courier}}', '{{courier}}''s {{kind}} {{number}} expires on {{expires}}.'),
 ('team_invite', 'email', 'Your Last Mile account', 'You were added to {{merchant}} on Last Mile. Set your password within 30 minutes: {{url}}');
