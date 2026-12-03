# Last Mile Logistics: Operations Handbook

Version 7.2 · Owner: Operations Director · Applies to every module of the Last Mile platform.

This handbook is the source of truth for how the platform must behave. When the software and this handbook disagree, the handbook is right. When a user complains about something this handbook requires, the complaint is wrong and the behaviour must stay.

---

## 1. Company and city

- Last Mile Logistics delivers parcels for business customers ("merchants") inside one city.
- All local times are **Pakistan Standard Time (PKT, UTC+5, no daylight saving)**. Every date shown to a user, every cut-off and every "day" in a report is a PKT calendar day, 00:00 to 24:00.
- The working week is **Monday to Saturday**. Sunday is closed. Public holidays (Settings → Holidays) are closed.
- A **working day** is a day that is neither Sunday nor a public holiday.
- Money is in **Pakistani rupees (PKR)**. The smallest unit is the paisa (1 PKR = 100 paisa). All amounts are stored and calculated in **whole paisa**. Rupee amounts with two decimals are for display only.

## 2. Zones and depots

| Zone | Depot | Postcodes |
| --- | --- | --- |
| North | North Depot, 12 Mall Road | 54000 to 54199 |
| South | South Depot, 4 Harbour Street | 54200 to 54399 |
| East | East Depot, 88 Canal Bank | 54400 to 54599 |
| West | West Depot, 31 Railway Road | 54600 to 54799 |
| Central | Central Depot, 1 Clock Tower Square | 54800 to 54999 |

- A shipment's zone is decided by the **delivery postcode**. A postcode outside 54000 to 54999 is out of area and cannot be booked.
- Couriers work in one zone. A courier may only receive shipments in their own zone.

## 3. Roles and permissions

| Role | Can |
| --- | --- |
| `admin` | Everything, including users, roles, settings, feature flags and the audit log |
| `dispatcher` | Shipments, dispatch board, routes, couriers, shifts, returns |
| `finance` | Rate cards, invoices, credit notes, COD reconciliation, payouts, financial reports |
| `support` | Support tickets, shipment lookup (read only), tracking |
| `merchant` | Only **their own** shipments, invoices, rate card (read only), tickets |
| `merchant_admin` | Everything `merchant` can, plus their own merchant's API keys and webhooks. Not an admin of the platform |
| `courier` | Only their own route, stops, POD uploads and cash handovers |

- Permissions are checked on the server for every request. Hiding a button in the user interface is not access control.
- Role names are exact. A role is granted only by an exact match: `merchant_admin` is not `admin`.
- A user can change their own name, phone and password. A user can never change their own role, merchant or zone; only an admin can.

## 4. Accounts and sign-in

- Access tokens last **15 minutes**. Refresh tokens last **7 days** and are **rotated**: each refresh returns a new refresh token and the old one stops working.
- If an old (already rotated) refresh token is presented again within **30 seconds** of its rotation, it is treated as a harmless duplicate (two browser tabs refreshing at once) and gets the same new tokens. After 30 seconds, reuse of an old refresh token is treated as theft: every session of that user is ended.
- **Lockout:** after **5 failed sign-ins within 15 minutes**, the account is locked for 15 minutes. Further attempts during the lock are refused without checking the password. A successful sign-in clears the failure count.
- **Password reset:** a reset link is valid for **30 minutes** and works **once**. Requesting a new link makes older links invalid.
- Admins must confirm a 6-digit code from their authenticator app when signing in from a new browser.

## 5. Merchants and contracts

- Each merchant has one active contract. A contract sets the payment terms (7, 15 or 30 days) and the credit limit.
- A merchant over their credit limit can still book shipments, but the dashboard shows a warning to finance. Shipments are **not** blocked.
- Each merchant can have up to 5 API keys. Keys are shown once at creation; after that only the last 4 characters are shown.

## 6. Pricing and rate cards

### 6.1 Chargeable weight

- **Volumetric weight (kg) = length × width × height (cm) / 5000.**
- **Chargeable weight = the greater of actual and volumetric weight**, rounded **up** to the next 0.5 kg.

### 6.2 Price of one shipment

1. **Base price:** from the merchant's rate card, by chargeable weight band and destination zone.
2. **Surcharges** (each a fixed amount or a percentage of the base price, per the rate card): fuel (percentage), COD handling (percentage of the COD amount, minimum 30 PKR), fragile, same-day.
3. **Discount:** the merchant's contract discount, a percentage of (base + surcharges).
4. **Tax:** 16% sales tax on the amount **after** discount.
5. **Rounding:** every step is calculated in paisa. Percentages are applied with **half-up rounding to the nearest paisa at each step**.

Worked example: base 250.00, fuel 12% → 30.00, discount 10% of 280.00 → 28.00, taxable 252.00, tax 16% → 40.32, total **292.32 PKR**.

### 6.3 Rate card versions

- A rate card has versions. Each version has an **effective from** date.
- The price of a shipment uses the version in force on its **booking date** (PKT). A new version **never** changes the price of shipments booked before its effective date. This is not a bug.
- Saving a new version takes effect for new bookings immediately, without restarting anything.

## 7. Booking and service levels

- **Cut-off: 12:00 PKT.** A standard shipment booked on a working day before 12:00 PKT is promised for the **same day**. Booked at or after 12:00, or on a non-working day, it is promised for the **next working day**.
- **Same-day express** can be booked until 15:00 PKT on working days and is always promised for the same day.
- A shipment can be edited until it is assigned to a courier, and cancelled until it is out for delivery.
- **Double submission:** the same merchant reference submitted twice within 10 minutes creates only one shipment.

## 8. Shipment states

```
draft → booked → assigned → out_for_delivery → delivered
                     ↑               ↓
                     └──── attempted (failed attempt)
attempted → (after 3 failed attempts) → return_to_origin → returned
booked / assigned → cancelled
```

- `delivered`, `returned` and `cancelled` are final. Nothing moves out of a final state.
- A failed attempt is re-attempted on the **next working day**. After the **third** failed attempt the shipment goes to `return_to_origin`.
- A re-attempt keeps its courier if that courier is on shift on the re-attempt day; otherwise it goes back to `booked` for dispatch.

## 9. Couriers, vehicles and capacity

- Every courier has a vehicle with a **maximum weight (kg)** and a **maximum volume (litres)**. 1 litre = 1000 cm³.
- A shipment fits only if **both** the courier's remaining weight **and** remaining volume can take it.
- Couriers receive shipments only while on shift and only in their zone.
- **Priority** shipments (hospitals, pharmacies) go only to couriers rated **4.0 or higher**.

## 10. Shifts, leave and holidays

- Shifts are set per courier per weekday. A shift may cross midnight (for example 16:00 to 00:00). `24:00` is not a valid time; midnight is written `00:00`.
- Leave is requested in whole days. **Leave days counted = working days in the range** (Sundays and holidays are not counted). Approving a request deducts those days from the courier's annual allowance (14 days) exactly once.
- A courier on approved leave is off shift all day.

## 11. Routes and ETAs

- A route is the ordered list of a courier's stops for one day.
- **ETA of a stop = route start time + travel time from the previous stop + service time of every earlier stop.** Service time is **6 minutes per stop** (10 minutes for COD stops).
- Travel time comes from the zone's distance table.

## 12. Proof of delivery (POD)

- A delivery needs one of: the recipient's 4-digit OTP, a signature, or a photo.
- POD files are stored under the platform's storage folder by **file id**. Downloads are by file id only; a file name from the user is never used as a path.
- COD shipments always need the OTP.

## 13. Cash on delivery (COD)

- The courier collects the **COD amount of the order** (one amount per shipment, whatever the number of items).
- **Orders with a COD amount over 50,000 PKR are held for verification** before dispatch. Finance releases them manually. This is a fraud control and **not a bug**.
- At the end of each day the courier hands over all collected cash. **Reconciliation:** collected (sum of delivered COD shipments) must equal handed over, to the paisa. A difference of even 1 paisa is a mismatch and must be shown.
- COD collected is paid to the merchant in the next payout cycle, less the merchant's invoice if they choose net settlement.

## 14. Invoices and credit notes

- Merchants are invoiced **weekly** (Monday to Sunday, PKT) for shipments **delivered or returned** in that week.
- Invoice total = sum of shipment prices (each priced per section 6) + returns fee (50% of the base price for returned shipments).
- Invoice lines are rounded per shipment (section 6.2); the invoice total is the sum of the line totals. The invoice never re-rounds the total.
- A credit note reduces an issued invoice. Invoices are never edited after issue.
- An invoice is **overdue** the day after its due date (issue date + payment terms).

## 15. Courier payouts

- Couriers are paid **weekly**: **120 PKR per delivered stop**, **60 PKR per failed attempt**.
- **On-time bonus:** if 95% or more of the week's deliveries were on time, +10% of the stop pay.
- **Late penalty:** 50 PKR for each delivery more than 2 hours after its promised **time window end**.
- All payout amounts are in paisa; the bonus is rounded half-up to the paisa once, on the week's total stop pay.

## 16. Support and SLAs

- Every ticket has a **first response SLA of 4 business hours** and a **resolution SLA of 2 business days**.
- **Business hours:** 09:00 to 18:00 PKT on working days.
- SLA clocks pause outside business hours, on Sundays and on holidays.
- Internal notes are visible to staff only. Notes are plain text: whatever a user types is shown exactly as typed, never interpreted as HTML.

## 17. Notifications

- SMS and email go through the outbox. A message is tried at most **5 times in total**: the first try, then retries 1, 2, 4 and 8 minutes after each failure. After the fifth failed try the message is marked `failed` and never tried again.
- Recipients can opt out of SMS; opted-out numbers get no SMS.

## 18. Webhooks

- Merchants can subscribe a URL to shipment events.
- Every webhook request carries **`X-LM-Signature: sha256=<hex>`**, the HMAC-SHA256 of the **exact request body bytes** with the merchant's webhook secret.
- Failed deliveries are retried like notifications (section 17).
- Webhook URLs must be public `https` addresses. Addresses on the local machine or private networks (`localhost`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`) are refused, also for the **Send test event** button.

## 19. Public tracking

- Each shipment gets a **random 16-character tracking token** when booked. The public tracking page works with the token only.
- Tracking pages show status, timeline and the promised day. They never show phone numbers, full addresses or COD amounts.

## 20. Reports

- All report days and weeks are PKT.
- **On-time** = delivered on or before the promised day (and within the time window if one was booked).
- CSV exports follow RFC 4180: fields containing commas, quotes or line breaks are quoted.
- Reports over the last 90 days must load in under 2 seconds.

## 21. Search

- Global search looks in shipment ids, merchant references, recipient names (English and Urdu), phone numbers and merchant names.
- Search text is always treated as text, never as part of a query.

## 22. Audit log

- Every change to money, roles, rate cards, settings and shipment states is written to the audit log: who, when, what, before and after.
- The audit log cannot be edited or deleted through the platform.

## 23. Pickups

- Merchants request a pickup of their parcels from their own address for a day and a slot: **morning (09:00 to 13:00)** or **afternoon (13:00 to 18:00)**.
- **Pickup cut-off: 11:00 PKT** for a same-day morning pickup and **15:00 PKT** for a same-day afternoon pickup. Later requests are for the next working day. Pickups never happen on Sundays or holidays.
- A merchant can have one open pickup per day and slot. Asking again for the same day and slot updates the expected parcel count instead of creating a second pickup.
- A pickup is assigned to a courier working **in the merchant's zone** on that day.
- States: `requested → assigned → picked_up`, or `assigned → missed` (merchant not ready). A missed pickup can be rescheduled once, to a later working day. `requested` and `assigned` pickups can be cancelled.
- When a pickup is completed the courier records the number of parcels collected. Booked shipments of that merchant waiting for collection are linked to the pickup.

## 24. Claims for damage and loss

- A merchant may claim for a shipment that was **delivered damaged** (within **7 days** of delivery) or **lost** (not delivered, not returned, and more than **14 days** past its promised day).
- The amount claimed may not exceed the declared value of the items (quantity × unit value), and never more than **25,000 PKR** per shipment.
- States: `submitted → under_review → approved | rejected`; approved claims become `settled` when paid out.
- An approved claim is paid in the merchant's next settlement (section 25). The approved amount can be lower than the amount claimed. One claim per shipment.

## 25. Merchant settlements (COD remittance)

- Every week (Monday to Sunday, PKT) each merchant gets a settlement statement:
  - **plus** the COD collected for their shipments delivered in that week;
  - **plus** claims approved in that week;
  - **minus**, only for merchants with net settlement in their contract, the open balance of their issued invoices, up to the amount available. Each invoice netted gets a payment of method `cod_netting`.
- A statement's total can never be negative: with net settlement, invoices are netted only up to the COD and claims available.
- A statement is `draft` until finance marks it `paid` with a bank reference. A week is settled once per merchant.

## 26. Scheduled jobs

| Job | When |
| --- | --- |
| Send due SMS and email | every minute |
| Deliver due webhooks | every minute |
| Re-attempt scheduler (section 8) | every working day at 07:00 |
| Weekly invoices (section 14) | Mondays at 09:00, for the week before |
| Weekly settlements (section 25) | Tuesdays at 09:00, for the week before |
| Release expired dispatch locks | every minute |

- Every run is logged with its start, end, result and error. A job never runs twice at the same time.
- Admins can run any job by hand from Settings → Jobs.

## 27. Depot scanning

- Every parcel is scanned at the depot: **inbound** when it arrives from a pickup, **sorted** into a route bag, and **outbound** when it leaves with the courier.
- A scan is accepted only at the depot of the parcel's zone. A parcel scanned at the wrong depot is a **misroute**: the scan is refused and a misroute exception is opened (section 28).
- Scans are in order: inbound, then sorted, then outbound. A repeated scan of the same kind for the same parcel is ignored (scanners often double-read).
- A parcel can only be sorted into the bag of the route it is on. Outbound scanning a bag marks every parcel in it as out for delivery.
- The depot board shows, per zone and day, how many parcels are expected, in, sorted and out.

## 28. Exceptions

- An exception is a problem with a parcel that needs a person to act: `address_problem`, `damaged_in_depot`, `misroute`, `missing`, `customs_hold` or `other`.
- Exceptions have a priority. **High** priority exceptions must be resolved within **4 business hours**, **normal** within **1 business day** (9 business hours).
- While a parcel has an open exception it cannot be dispatched.
- Resolving needs a resolution note. A `missing` exception that stays open for 2 business days lets the merchant claim the parcel as lost straight away (section 24 waiting time does not apply).

## 29. Recipient choices

- From the tracking page the recipient may, once per shipment and until the parcel is out for delivery:
  - move the delivery to another working day within the next **5 working days**;
  - leave delivery instructions (up to 200 characters).
- A recipient change never makes a parcel earlier than its promised day.
- Moving the day of an assigned parcel takes it off its courier: it goes back to dispatch.

## 30. Feedback and courier scorecards

- After delivery the recipient can rate the delivery from 1 to 5 stars on the tracking page, once, within **7 days**.
- A courier's **rating** is the average of the last **100** ratings, rounded to one decimal. A courier with fewer than **10** ratings keeps their starting rating.
- The weekly scorecard shows per courier: deliveries, on-time %, failed attempts, average rating and complaints (tickets linked to their shipments).

## 31. Depot cash and bank deposits

- Cash handed over by couriers (section 13) goes into the **depot safe** of the courier's zone.
- Finance deposits safe cash into the company bank account. A deposit takes cash from **one** depot and names the handovers it contains. A handover can be deposited only once, and only after its day's reconciliation has no mismatch for that courier.
- Safe balance = handovers received − cash deposited. It can never go below zero.
- **Bank statement matching:** finance uploads the bank statement as CSV (`date,reference,amount`). A statement line matches a deposit when the reference is the deposit's slip number and the amount is equal to the paisa. Matched deposits become `confirmed`; deposits not on any statement within **3 working days** are flagged `missing`.
- A safe holding more than **2,000,000 PKR** must be deposited the same day (the depot board shows a warning).

## 32. Fleet maintenance

- Every vehicle has a **service interval**: bikes every **3,000 km**, cars every **10,000 km**, vans and trucks every **15,000 km**, or every **6 months**, whichever comes first.
- Odometer readings are recorded at the start of each route. A reading lower than the previous one is refused.
- A vehicle that is overdue for service, or has an open defect marked `unsafe`, is `grounded`: its courier cannot be assigned shipments until a service is logged or the defect is fixed.
- Fuel logs record litres and amount; the fleet report shows km per litre per vehicle per month.

## 33. Merchant onboarding

- New merchants apply through the sign-up form. An application needs: business name, contact, NTN (7 digits, a dash, 1 digit), CNIC of the owner (13 digits, shown as 5-7-1), pickup address and at least one document (business registration or utility bill).
- States: `submitted → in_review → approved | rejected`; `in_review → more_info → in_review` when documents are missing.
- Approving an application creates the merchant (section 5), its contract and its standard rate card, and a `merchant_admin` user for the contact, who receives a password-set link.
- An application with the same NTN as an existing merchant is refused.
- Applications not completed within **30 days** of `more_info` are closed as `expired`.

## 34. Account security

- Every user can see their own active sessions (browser, when started, last refresh) and their last 20 sign-in attempts.
- A user can end any of their own sessions, or all sessions except the current one.
- Passwords must be at least **10 characters** and must not contain the user's email name (the part before `@`).
- An admin can force a user to choose a new password: the user's sessions end and a reset link is emailed.

## 35. Merchant teams

- A `merchant_admin` manages their own merchant's team: they can add `merchant` users (never another `merchant_admin`, never staff roles), deactivate them and send them a set-password link.
- A merchant team can have at most **20** active users.
- Team members are always linked to the merchant of the `merchant_admin` who created them.

## 36. Messages to merchants and staff

| Event | Who gets it | Channel |
| --- | --- | --- |
| Pickup assigned | Merchant email | email |
| Pickup missed | Merchant email | email |
| Claim approved or rejected | Merchant email | email |
| Settlement paid | Merchant email | email |
| Exception opened with high priority | Dispatchers of the zone (all dispatchers) | email |
| Courier document expiring within 30 days | Dispatchers | email, once per document per week |

- Messages go through the outbox (section 17) and follow its retry rules.

## 37. Customer returns (reverse pickups)

- Within **7 days** of delivery the recipient can ask to return a delivered parcel from the tracking page, with a reason (`damaged`, `wrong_item`, `not_as_described`, `changed_mind`).
- One return request per shipment. COD parcels can be returned too; the refund is between the merchant and the customer, not through Last Mile.
- The merchant (merchant users or staff) **approves** or **rejects** the request. A request not answered within **3 working days** is approved automatically when the merchant's contract allows customer returns, otherwise rejected.
- Approving books a **reverse shipment**: from the recipient's address back to the merchant's address, standard service, no COD, same parcel size and weight, priced with the merchant's rate card on the approval day (zone of the merchant's address). Its `merchant_ref` is `RET-<original shipment id>`.
- The reverse shipment is dispatched and delivered like any other shipment, and is invoiced to the merchant.
- Merchants without customer returns in their contract can still approve requests by hand.

## 38. Calls and canned replies

- Support logs every phone call: direction (in or out), the number, the shipment or ticket it is about, the outcome (`resolved`, `callback`, `no_answer`, `escalated`) and notes.
- A call with outcome `callback` needs a callback time within business hours; overdue callbacks show on the support dashboard.
- Canned replies are shared text snippets for tickets. Placeholders `{{shipment}}`, `{{merchant}}` and `{{promised_date}}` are filled from the ticket when the reply is inserted. Only admins and support can manage canned replies.

## 39. Zones administration

- Admins can change a zone's depot address and average speed, and move postcode ranges between zones.
- Postcode ranges must stay inside 54000 to 54999, must not overlap, and must together cover the whole range with no gaps.
- Changing ranges never changes the zone of existing shipments; only new bookings use the new ranges.

## 40. Data retention

- The audit log is kept forever.
- Sign-in attempts older than **90 days** and finished outbox messages (sent, failed, skipped) older than **180 days** are deleted every night.
- Exports (CSV) of invoices, settlements and the audit log are available to finance and admins.

## 41. Shipment comments

- Staff can leave comments on a shipment (up to 1,000 characters). Comments are visible to staff only, never to merchants, couriers or recipients.
- Comments can be edited by their author for **15 minutes** and are never deleted.

## 42. Route improvement

- After building a route, a dispatcher can ask the platform to **improve** it: stops are reordered to shorten the total travel time (2-opt), keeping all **priority** stops before the others and keeping every stop that has a **time window** in the order of its window start.
- Improving never changes which stops are on the route, and is allowed only while the route is planned.

## 43. Courier self-service

- In the courier app, a courier sees this week's pay so far (section 15 rules, not yet approved), records the odometer at the start of the day and reports vehicle defects (section 32).

## 44. Merchant email preferences

- Merchant admins choose, per kind of email, whether it is sent and to which addresses (up to 5, comma-separated). Kinds: `pickups`, `claims`, `settlements`, `invoices`, `returns`, `weekly_summary`.
- Without a preference every kind is sent to the merchant's main email.
- Every Monday at 08:00 each merchant with `weekly_summary` on (the default) gets last week's summary: shipments, delivered %, on-time %, COD collected and the invoice total.

## 45. Shipment tags

- Merchants can tag their own shipments with short labels (letters, digits and dashes, up to 20 characters, at most 5 tags per shipment), for example `eid-sale` or `vip`.
- Tags are private to the merchant; staff can see them. The shipments list can be filtered by tag.

## 46. Recurring pickups

- A merchant can set a weekly pickup plan: for each working weekday, a slot and an expected parcel count.
- Every working day at 06:00 the plan creates that day's pickup unless the merchant already has an open pickup for that day and slot (section 23 rules still apply). Holidays are skipped.

## 47. SMS language

- Recipient SMS are sent in Urdu when the shipment has the recipient's name in Urdu, otherwise in English.

## 48. Ticket attachments and delivery receipts

- Ticket messages can carry up to 3 files (images or PDF, 5 MB each). Merchants see attachments on non-internal messages only.
- After delivery, the merchant and staff can print a delivery receipt showing the delivery time, the proof kind and the courier's name. Receipts never show the OTP.

## 49. Invoice disputes

- A merchant can dispute an invoice line within **15 days** of the invoice's issue date, with a reason. Each line can be disputed once.
- A dispute opens a billing ticket linked to the invoice and line. While a dispute is open the invoice is not counted as overdue.
- Finance resolves a dispute by **accepting** it (a credit note for an amount up to the line total is issued) or **declining** it with a reason.

## 50. Courier attendance

- Couriers check in at their depot at the start of a shift and check out at the end. One check-in per shift.
- A check-in more than **15 minutes** after the shift start is **late**. A shift with no check-in by its end is **absent**.
- The attendance report shows, per courier and week, shifts worked, late check-ins and absences. Approved leave days are not absences.

## 51. Route handover

- When a courier cannot finish a started route (vehicle breakdown, illness), the dispatcher hands the remaining stops over to another courier of the same zone who works that day.
- Only stops still out for delivery move. Delivered and attempted stops stay with the first courier for pay.
- The receiving courier gets a new route for the day (or the stops are added to theirs); capacity rules (section 9) apply to the parcels moved.

## 52. Public prices and scheduled reports

- The public price page shows the **standard** rate card (the card new merchants start with) for anyone, without signing in. Merchants with their own contract see their own prices after signing in.
- Finance can schedule the weekly revenue and zone reports by email: every Monday at 07:30 the CSV of the week before goes to the addresses on the schedule.

## 53. Webhook replay

- A merchant admin can resend a failed or delivered webhook delivery. The replay sends the same body with a fresh signature and is logged as a new delivery.

## 54. The shipment list screen

- Selection works across pages and sorting: ticking rows, going to another page or changing the sort keeps them ticked.
- Changing any **filter** (search text, status, zone, service, priority, COD, hold, dates) clears the selection, because ticked rows may no longer be in the list. Changing only the page or the sort never clears it.
- The header checkbox acts on the **current page only**: ticking it adds that page's rows to the selection, unticking it removes only that page's rows and keeps the rest.
- After a bulk action the rows that **worked** are unticked and the rows that **failed** stay ticked, so the user can fix them and try again.
- The saved-view list belongs to the user and the screen. Saving a view stores the filters and the sort, never the page.

---

## Appendix A: complaint triage

Before changing code because of a complaint, check this handbook. Some complaints describe the platform working exactly as designed; the handbook decides, not the person complaining.
