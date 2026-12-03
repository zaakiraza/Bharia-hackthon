# Changelog

## 7.3.0
- Invoice disputes with billing tickets; disputed invoices are not overdue.
- Courier attendance (check-in, lateness, absences) and route handover between couriers.
- Public price list, scheduled weekly report emails, webhook replay.
- Shipment tags, weekly pickup plans, Urdu SMS, ticket attachments, delivery receipts.
- Merchant email preferences and weekly summaries.
- Customer returns with reverse shipments.
- Call log and canned replies; zone administration; CSV exports; nightly retention job.
- Shipment comments for staff; route improvement with a stop map; courier pay and vehicle self-service; price calculator.
- Account security page (sessions, sign-in history), forced password resets, merchant teams.
- System health page; admin command line (`scripts/lm-admin.mjs`).
- English and Urdu for the courier app, tracking and navigation.

## 7.2.0
- Merchant onboarding with document upload and review.
- Depot cash: safes, bank deposits, statement matching.
- Fleet maintenance: services, odometer, fuel, defects; grounded vehicles cannot be dispatched.

## 7.1.0
- Depot scanning (inbound, sorted, outbound) with misroute detection.
- Exceptions with SLA due times; open exceptions block dispatch.
- Recipients can move the delivery day, leave instructions and rate deliveries from the tracking page.
- Weekly courier scorecards; courier rating from recipient feedback.

## 7.0.0
- Pickups by slot with cut-offs, reschedule once.
- Damage and loss claims.
- Weekly COD settlements with optional invoice netting.
- Scheduled jobs with a run log and manual runs.
- Courier app ("My day"), merchant address book, zones screen.

## 6.4.0
- Merchant webhooks signed with HMAC-SHA256, retried with back-off; public https only.
- Merchant API keys.

## 6.0.0
- Courier payouts with on-time bonus and late penalties; approval by a second person.
- Weekly merchant invoices, credit notes, payments, ageing.

## 5.2.0
- Support tickets with business-hours SLAs and internal notes.
- SMS and email outbox with retries; SMS opt-outs.

## 5.0.0
- Routes with ETAs; dispatch board with locks and auto-dispatch.
- Vehicle volume capacity alongside weight.

## 4.0.0
- Rate card versions; prices in whole paisa.
- Holidays calendar; leave counted in working days.

## 3.0.0
- Public tracking page with random tokens.
- CSV bulk import.

## 2.0.0
- Merchant portal and roles.

## 1.0.0
- Dispatch console for one depot.
