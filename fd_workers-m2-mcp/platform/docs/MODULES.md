# Module guide

Each folder in `server/modules/` owns one part of the business. `routes.js` is the HTTP layer (validation, roles, ownership); `service.js` holds the rules other modules call. The handbook section that defines each module's rules is in brackets.

## Identity

**auth** [4] Sign-in, refresh-token rotation and theft detection, lockout after repeated failures, password reset links, authenticator codes for admins, self-service profile, saved list filters.
Calls: notifications (reset email).

**users** [3] Admin user management. Changing a user's role or deactivating them ends all their sessions.

## Customers and prices

**merchants** [5] Merchants, contracts (terms, credit limit, discount, net settlement), contacts, API keys (shown once, at most five).
Calls: rate-cards (a new merchant gets the standard card).

**rate-cards** [6] Versioned rate cards and pricing. `pricing.js` computes chargeable weight and the price of a shipment step by step in paisa. The version in force on the booking day is cached per merchant and day; saving a version invalidates that merchant's cache.

**onboarding** [33] Public merchant applications with documents, admin review, approval that creates the merchant, contract, rate card and a merchant_admin user.

## Shipments

**shipments** [7, 8] Booking (zone from postcode, promised day from the cut-off rules, duplicate references, COD hold), editing and re-pricing, cancelling, labels, the list with filters. `state.js` is the state machine: every status change goes through `move()`, which writes the event.

**imports** [7] CSV bulk import with a dry run and a line-by-line report.

**geo** [2] Zones and postcodes, the address book, public holidays, travel time estimates.

**tracking** [19] The public tracking page by random token.

**feedback** [29, 30] Recipient actions on the tracking page (move the day, leave instructions, rate the delivery), courier ratings and weekly scorecards.

## Fleet and operations

**couriers** [9] Couriers, vehicles and documents. `service.js` computes a courier's load for a day (weight and volume).

**shifts** [10] Weekly shifts (they may cross midnight), leave requests counted in working days, "is on shift" and "works on" checks.

**fleet** [32] Vehicle services, odometer readings, fuel, defects; grounded vehicles.

**dispatch** [9] The dispatch board, short locks while a dispatcher assigns, assignment checks (zone, shift, rating for priority parcels, capacity, holds, exceptions, grounded vehicles) and auto-dispatch.

**routes** [11] Route building (nearest stop first, priority first), ETAs, reordering, starting a route.

**depot** [27] Inbound, sorted and outbound scans at the depot; misroutes; bagging out a route.

**pickups** [23] Merchant pickup requests by slot, assignment, completion, missed pickups and one reschedule.

**exceptions** [28] Problems that need a person, with SLA due times; an open exception blocks dispatch.

**pod** [12] File uploads (stored by id) and delivery with proof (OTP, signature or photo). Records COD collected.

**returns** [8] Failed attempts, the re-attempt scheduler, returns to the sender.

## Money

**cod** [13] Cash collected per courier per day, cash handovers, reconciliation to the paisa.

**cash** [31] Depot safes, bank deposits of reconciled handovers, bank statement matching.

**billing** [14] Weekly invoices from delivered and returned shipments, credit notes, payments, ageing.

**settlements** [25] Weekly COD remittance statements to merchants (COD plus approved claims, minus netted invoices).

**claims** [24] Damage and loss claims with limits and a review flow.

**payouts** [15] Weekly courier pay: per stop, failed attempts, on-time bonus, late penalties. Approved by a second person.

## Service and admin

**support** [16] Tickets with business-hours SLAs, internal notes, escalation.

**notifications** [17] Message templates and the SMS/email outbox with retries; SMS opt-outs.

**webhooks** [18] Merchant webhooks: signed with HMAC-SHA256, retried, only to public https addresses.

**reports** [20] Zone performance, on-time by day, COD ageing, revenue, CSV exports.

**admin** [21, 22] Settings, feature flags, audit log, global search, the dashboard.

**jobs** [26] The scheduler and its run log.

## Added in 7.x

**depot** [27] Scans and bags (see Fleet and operations above).

**exceptions** [28], **feedback** [29, 30], **cash** [31], **fleet** [32], **onboarding** [33] are described above.

**team** [35] Merchant admins manage their merchant's users.

**prefs** [44] Merchant email preferences; `emailMerchant()` is how every module emails a merchant.

**customer-returns** [37] Return requests from recipients and reverse shipments.

**calls** [38] Call log and canned replies for support.

**exports** [40, 52] CSV exports and scheduled weekly report emails.

**bulk** Bulk cancel, assign, unassign and labels; each shipment succeeds or fails on its own.

**analytics** Merchant analytics, failure reasons, courier performance, pickups report, route manifests, cash handover sheets.

**disputes** [49] Invoice line disputes and their credit notes.

**attendance** [50, 51] Courier check-in and check-out, the weekly attendance report, and route handover between couriers.
