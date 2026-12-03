# User guide

How to do each job in the Last Mile platform, screen by screen. The rules behind every screen are in [OPERATIONS.md](OPERATIONS.md); section numbers in brackets point there.

Sign in at `/login`. The menu on the left shows only the screens your role can use. Press `/` anywhere to jump to the search box. The language switch (English / اردو) is next to your name.

---

## For merchants

### Book one shipment
1. **New shipment** opens a four-step wizard.
2. **Recipient:** name (and Urdu name if you have it), mobile `03xxxxxxxxx`, address and postcode. The zone appears under the postcode; a postcode outside 54000 to 54999 cannot be booked [2]. You can fill the recipient from your **address book**.
3. **Parcel:** weight in kg and size in cm. The price uses the greater of actual and volumetric weight [6.1].
4. **Service and payment:** standard or same-day express, priority, cash on delivery amount, optional time window. COD over 50,000 PKR is held for a finance check before it can leave [13].
5. **Review:** the price breakdown (base, surcharges, discount, tax). Press **Book shipment**.
- Booked before 12:00 on a working day: promised today. After 12:00, or on Sunday or a holiday: the next working day [7].
- Sending the same order reference twice within 10 minutes books one shipment [7].

### Book many shipments
**Bulk import** takes a CSV (download the template). Press **Check file** first: nothing is booked and each line shows its problems. Then **Import**.

### Follow your shipments
- **Shipments** lists everything with filters (status, zone, service, priority, COD, dates). Filters stay in the address bar, so you can bookmark a list; **Save view** keeps it in your saved views.
- Tick shipments to **print labels** or **cancel** many at once.
- A shipment page has tabs: **Overview**, **Timeline**, **Proof of delivery**, **Billing**, **Tickets**.
- You can edit a shipment until it is assigned to a courier, and cancel it until it is out for delivery [7].

### Pickups
**Pickups → Request pickup**: morning (09:00 to 13:00) or afternoon (13:00 to 18:00). Book a same-day morning pickup before 11:00 and a same-day afternoon pickup before 15:00 [23]. Asking again for the same slot updates the parcel count.

### Money
- **Invoices**: one per week, issued on Monday for deliveries and returns of the week before [14]. **Download CSV** exports them.
- **COD settlements**: what we pay you each week: COD collected plus approved claims, minus open invoices if your contract nets them [25].
- **Claims**: report a damaged parcel within 7 days of delivery, or a lost parcel 14 days after its promised day [24].
- **Price calculator** shows the price of any parcel on any booking day.
- **Analytics** shows your volumes, delivery success, on-time rate and COD by day.

### Customer returns
Recipients can ask to return a delivered parcel from the tracking page within 7 days. **Customer returns** lists their requests; **Approve** books a pickup from the customer back to you [37].

### Merchant admins only
- **API and webhooks**: create API keys (shown once) and webhooks (public https only, signed with `X-LM-Signature`) [5, 18].
- **My team**: add colleagues as merchant users (up to 20) and resend their set-password link [35].

---

## For dispatchers

### Morning
1. **Depot scanning**: scan every parcel **inbound** as it arrives. A parcel for another zone is refused and a misroute exception opens [27].
2. **Dispatch board**: choose the zone and day. Click a waiting parcel (it is locked for you for 2 minutes), then **Assign** on a courier card. Hovering a courier shows why they cannot take the parcel: zone, shift, rating for priority parcels, weight or volume, holds, open exceptions, grounded vehicle [9, 28, 32]. **Auto-dispatch** assigns everything it can.
3. **Routes → Build route** for each courier. On a route, **Improve order** shortens travel while keeping priority stops first and time windows in order [42]. **Print manifest** for the courier.
4. Scan parcels **sorted** into their route bag, then **Bag out**: the route starts and recipients get their OTP [27].

### During the day
- **Exceptions** need a person: address problems, damage, misroutes, missing parcels. High priority: 4 business hours; normal: 1 business day [28].
- Failed attempts come back the next working day: the re-attempt job puts them back on their courier or on the board [8].
- **Returns** shows parcels going back to merchants; mark them **Received by merchant**.

### Fleet and people
- **Couriers**, **Vehicles**, **Shifts and leave** (leave counts working days only) [10].
- **Fleet maintenance** lists vehicles due for service or grounded [32].
- **Courier quality** shows weekly scorecards and recipient ratings [30].

---

## For finance

- **COD reconciliation**: each courier's collected cash against the handovers you record, to the paisa. **Print sheet** gives the depot's handover sheet for signatures [13].
- **Depot cash**: safe balances; record bank deposits of reconciled handovers; upload the bank statement CSV to confirm them [31].
- **Invoices**: run the weekly invoices, issue credit notes, record payments; **Ageing** shows open balances by days overdue [14].
- **COD settlements**: create the weekly statements and mark them paid with the bank reference [25].
- **Claims**: review and approve (possibly a lower amount) or reject [24].
- **Courier payouts**: create the weekly run; a second person approves it [15].
- **Reports**: revenue (with today's rates for comparison), COD ageing, courier performance.

---

## For support

- **Support tickets**: replies to the merchant start the first-response clock's "met"; internal notes are for staff only. **Insert a canned reply** fills in the shipment, merchant and promised day [16, 38].
- **Calls**: look up a caller by phone, log the call; a callback must be in business hours [38].
- **Notifications**: the SMS and email outbox; retry failed messages; manage opt-outs [17].
- **Exceptions** and **Customer returns** are shared with dispatch and merchants.

---

## For couriers

**My day** is built for the phone:
1. Enter the odometer reading.
2. When the dispatcher has built your route, press **Leave the depot: start route**.
3. At each stop: **Delivered** with the recipient's OTP (always for cash on delivery) or a photo, or **Failed** with the reason.
4. The top shows cash to hand over; at the end of the day hand it to finance.
5. Report a vehicle problem; mark it **unsafe** if the vehicle should not be driven.

Your pay this week so far is at the bottom.

---

## For admins

- **Users and roles**: create users, change roles (this signs them out everywhere), force a password reset [3, 34].
- **Merchant applications**: review sign-ups from `/apply`, ask for more documents, approve to create the merchant [33].
- **Zones and depots**: depot details, average speeds, postcode ranges [39].
- **Settings**: business rules (cut-offs, tax, SLAs, pay rates), holidays, feature flags, and **Jobs** (the scheduled jobs and their last runs) [26].
- **Audit log**: every change to money, roles, rate cards, settings and shipment states; **Download CSV** [22].

---

## For recipients (public)

The tracking link in the SMS opens `/track/<token>`: status and timeline only, never the phone number, address or COD amount. Before the parcel is out for delivery the recipient can move the day once (within 5 working days) and leave instructions; after delivery they can rate it and, within 7 days, ask to return it [19, 29, 30, 37].
