CREATE TABLE shipment_tags (
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  tag TEXT NOT NULL,
  PRIMARY KEY (shipment_id, tag)
);
CREATE INDEX idx_tags_tag ON shipment_tags(tag);

CREATE TABLE pickup_plans (
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 6),
  slot TEXT NOT NULL CHECK (slot IN ('morning', 'afternoon')),
  expected_parcels INTEGER NOT NULL,
  PRIMARY KEY (merchant_id, weekday, slot)
);

CREATE TABLE message_attachments (
  message_id INTEGER NOT NULL REFERENCES ticket_messages(id),
  file_id TEXT NOT NULL REFERENCES files(id),
  PRIMARY KEY (message_id, file_id)
);

INSERT INTO notification_templates VALUES
 ('booked_ur', 'sms', NULL, 'آپ کا پارسل {{id}} ({{merchant}}) بک ہو گیا ہے۔ ٹریک کریں: {{track_url}}'),
 ('out_for_delivery_ur', 'sms', NULL, 'آپ کا پارسل {{id}} آج ڈیلیوری کے لیے روانہ ہے۔ او ٹی پی: {{otp}}'),
 ('delivered_ur', 'sms', NULL, 'آپ کا پارسل {{id}} پہنچا دیا گیا۔ شکریہ۔'),
 ('attempted_ur', 'sms', NULL, 'ہم آج پارسل {{id}} نہیں پہنچا سکے ({{reason}})۔ دوبارہ کوشش {{next_date}} کو ہوگی۔');
