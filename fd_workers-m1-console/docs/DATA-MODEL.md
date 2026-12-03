# Data model

SQLite, one file (`data/lastmile.db`). Migrations in `server/migrations/` run in file-name order at start-up.

Conventions:

- Money columns end in `_paisa` and hold whole paisa (integers).
- Weights are grams (`_g`), sizes centimetres (`_cm`), volumes cubic centimetres (`_cm3`).
- Timestamps are UTC ISO-8601 strings (`2026-12-01T07:15:00.000Z`). Calendar dates (`_date`, `_on`) are PKT dates `YYYY-MM-DD`.
- Percentages are basis points (`_bp`): 1600 = 16%.
- Ids are text with a prefix (`SHP-000123`, `MER-0042`, `CR-0107`).

## Identity and access

| Table | Columns |
| --- | --- |
| `users` | id, email, name, phone, password_hash, role, merchant_id, courier_id, zone, totp_secret, active, created_at, updated_at |
| `sessions` | id, user_id, refresh_hash, prev_refresh_hash, rotated_at, expires_at, revoked_at, user_agent, created_at |
| `login_attempts` | id, email, ip, ok, at |
| `password_resets` | id, user_id, token_hash, expires_at, used_at, created_at |
| `trusted_devices` | user_id, device_hash, created_at |
| `saved_filters` | id, user_id, screen, name, query, created_at |

## Merchants and pricing

| Table | Columns |
| --- | --- |
| `merchants` | id, code, name, legal_name, ntn, email, phone, address, zone, status, created_at |
| `contracts` | id, merchant_id, terms_days, credit_limit_paisa, discount_bp, net_settlement, starts_on, ends_on, status |
| `merchant_contacts` | id, merchant_id, name, email, phone, role |
| `api_keys` | id, merchant_id, name, key_hash, last4, created_at, last_used_at, revoked_at |
| `rate_cards` | id, merchant_id, name |
| `rate_card_versions` | id, rate_card_id, version, effective_from, fuel_bp, cod_bp, cod_min_paisa, fragile_paisa, same_day_paisa, created_by, created_at |
| `rate_bands` | id, version_id, zone, max_weight_g, price_paisa |

## Geography

| Table | Columns |
| --- | --- |
| `zones` | code, name, depot_name, depot_address, depot_lat, depot_lng, postcode_from, postcode_to, avg_speed_kmh |
| `addresses` | id, merchant_id, label, name, phone, line1, line2, postcode, lat, lng |
| `holidays` | date, name |

## Shipments

| Table | Columns |
| --- | --- |
| `shipments` | id, merchant_id, merchant_ref, tracking_token, service, status, priority, fragile, recipient_name, recipient_name_ur, recipient_phone, line1, line2, postcode, zone, lat, lng, weight_g, length_cm, width_cm, height_cm, cod_paisa, items_count, booked_at, promised_date, window_start, window_end, courier_id, route_id, attempts, otp, hold_reason, rate_version_id, base_paisa, surcharge_paisa, discount_paisa, tax_paisa, total_paisa, delivered_at, created_by, created_at, updated_at |
| `shipment_items` | id, shipment_id, sku, description, qty, unit_value_paisa |
| `shipment_events` | id, shipment_id, at, status, actor_id, note |
| `import_jobs` | id, merchant_id, filename, dry_run, status, total, ok, failed, report_json, created_by, created_at |

## Fleet

| Table | Columns |
| --- | --- |
| `couriers` | id, name, phone, zone, rating, status, vehicle_id, hired_on, leave_allowance_days, leave_used_days |
| `vehicles` | id, plate, type, max_weight_g, max_volume_cm3, status |
| `courier_documents` | id, courier_id, kind, number, expires_on, file_id |
| `shifts` | id, courier_id, weekday (0 = Sunday), start_time, end_time |
| `leave_requests` | id, courier_id, from_date, to_date, days, reason, status, decided_by, decided_at, created_at |

## Dispatch, routes, delivery

| Table | Columns |
| --- | --- |
| `dispatch_locks` | shipment_id, user_id, expires_at |
| `dispatch_rules` | id, name, zone, enabled, priority_first, max_per_courier |
| `routes` | id, courier_id, date, start_time, status, created_at |
| `route_stops` | id, route_id, shipment_id, seq, eta, arrived_at, done_at |
| `delivery_attempts` | id, shipment_id, courier_id, at, reason, next_attempt_date |
| `pod` | id, shipment_id, kind, file_id, otp_ok, courier_id, captured_at |
| `files` | id, owner_type, owner_id, original_name, mime, size, storage_name, created_at |
| `returns` | id, shipment_id, reason, status, created_at, closed_at |

## Money

| Table | Columns |
| --- | --- |
| `cod_collections` | id, shipment_id, courier_id, date, amount_paisa, collected_at |
| `cash_handovers` | id, courier_id, date, amount_paisa, received_by, at |
| `invoices` | id, number, merchant_id, period_start, period_end, issue_date, due_date, subtotal_paisa, tax_paisa, total_paisa, credited_paisa, paid_paisa, status, created_at |
| `invoice_lines` | id, invoice_id, shipment_id, kind, description, amount_paisa, tax_paisa, total_paisa |
| `credit_notes` | id, number, invoice_id, amount_paisa, reason, created_by, created_at |
| `payments` | id, invoice_id, amount_paisa, paid_on, method, reference |
| `payout_runs` | id, week_start, status, created_by, approved_by, created_at |
| `payout_lines` | id, run_id, courier_id, delivered, failed, on_time_bp, stop_pay_paisa, bonus_paisa, penalty_paisa, total_paisa |

## Support and messaging

| Table | Columns |
| --- | --- |
| `tickets` | id, number, merchant_id, shipment_id, subject, category, status, priority, assignee_id, created_by, created_at, first_response_due, first_response_at, resolution_due, resolved_at |
| `ticket_messages` | id, ticket_id, author_id, body, internal, created_at |
| `notification_templates` | code, channel, subject, body |
| `outbox` | id, channel, to_addr, template, payload_json, status, attempts, next_attempt_at, last_error, created_at, sent_at |
| `sms_optouts` | phone, at |
| `webhooks` | id, merchant_id, url, secret, events, active, created_at |
| `webhook_deliveries` | id, webhook_id, event, body, status, attempts, next_attempt_at, response_code, created_at |

## Administration

| Table | Columns |
| --- | --- |
| `settings` | key, value |
| `feature_flags` | key, enabled, description |
| `audit_log` | id, at, actor_id, action, entity, entity_id, before_json, after_json, ip |

## Pickups, claims, settlements, jobs

| Table | Columns |
| --- | --- |
| `pickups` | id, merchant_id, date, slot, address, zone, expected_parcels, collected_parcels, status, courier_id, rescheduled_from, notes, created_by, created_at, updated_at |
| `claims` | id, shipment_id, merchant_id, kind, description, amount_claimed_paisa, amount_approved_paisa, status, decision_note, decided_by, decided_at, settlement_id, evidence_file_id, created_by, created_at |
| `settlements` | id, merchant_id, week_start, cod_paisa, claims_paisa, netted_paisa, total_paisa, status, bank_reference, paid_at, created_at |
| `settlement_lines` | id, settlement_id, kind, reference, description, amount_paisa |
| `job_runs` | id, job, started_at, finished_at, status, result_json, error, trigger |

`shipments.pickup_id` links a shipment to the pickup that collected it.

## Depot, exceptions, recipients, feedback

| Table | Columns |
| --- | --- |
| `scans` | id, shipment_id, kind (inbound, sorted, outbound), depot, route_id, scanned_by, at |
| `exceptions` | id, shipment_id, kind, priority, status, description, due_at, opened_by, opened_at, resolution, resolved_by, resolved_at |
| `recipient_changes` | id, shipment_id, new_date, instructions, at |
| `feedback` | id, shipment_id, courier_id, stars, comment, at |

`shipments.delivery_instructions` holds the recipient's note; `couriers.base_rating` is the starting rating used until a courier has 10 ratings.

## Cash, fleet, onboarding

| Table | Columns |
| --- | --- |
| `deposits` | id, depot, slip_number, amount_paisa, deposited_on, status, bank_line_id, created_by, created_at |
| `bank_lines` | id, statement_id, date, reference, amount_paisa, deposit_id, uploaded_at |
| `vehicle_services` | id, vehicle_id, serviced_on, odometer_km, workshop, cost_paisa, notes, created_by, created_at |
| `odometer_readings` | id, vehicle_id, km, at, courier_id |
| `fuel_logs` | id, vehicle_id, date, litres_ml, amount_paisa, odometer_km, courier_id, created_at |
| `vehicle_defects` | id, vehicle_id, description, severity, status, reported_by, reported_at, fixed_at |
| `merchant_applications` | id, business_name, contact_name, email, phone, ntn, owner_cnic, address, postcode, expected_monthly_parcels, status, reviewer_id, note, merchant_id, more_info_at, created_at, updated_at |
| `application_documents` | id, application_id, kind, file_id, created_at |

`cash_handovers.deposit_id` records which deposit took the cash.

## Security, teams, messages

| Table | Columns |
| --- | --- |
| `document_reminders` | document_id, week, sent_at |
| `merchant_email_prefs` | merchant_id, kind, enabled, recipients, updated_at |
| `report_schedules` | id, report, recipients, active, created_by, created_at, last_sent_week |

`sessions.last_used_at` is updated on every refresh; `users.must_change_password` is set by a forced reset and cleared by a new password.

## Customer returns, comments, calls

| Table | Columns |
| --- | --- |
| `return_requests` | id, shipment_id, merchant_id, reason, comment, status, decided_by, decided_at, auto_decided, reverse_shipment_id, created_at |
| `shipment_comments` | id, shipment_id, author_id, body, created_at, edited_at |
| `calls` | id, direction, phone, shipment_id, ticket_id, outcome, callback_at, callback_done_at, notes, agent_id, at |
| `canned_replies` | id, title, body, category, created_by, updated_at |

`shipments.direction` is `forward` or `reverse`; a reverse shipment has `original_shipment_id`. `contracts.customer_returns` decides unanswered return requests.

## Tags, plans, attachments, disputes, attendance

| Table | Columns |
| --- | --- |
| `shipment_tags` | shipment_id, tag |
| `pickup_plans` | merchant_id, weekday, slot, expected_parcels |
| `message_attachments` | message_id, file_id |
| `invoice_disputes` | id, invoice_id, line_id, reason, status, ticket_id, credit_note_id, decision_note, decided_by, decided_at, created_by, created_at |
| `attendance` | id, courier_id, date, shift_start, check_in_at, check_out_at, late_minutes |
