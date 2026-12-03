# Runbook

Day-to-day operations and what to do when something looks wrong.

## Daily timeline (PKT)

| Time | What happens | Who |
| --- | --- | --- |
| 02:00 | Stale merchant applications expire | Job |
| 07:00 | Re-attempt scheduler moves yesterday's failed parcels back to their courier or to dispatch | Job |
| 07:00 to 09:00 | Inbound scanning at the depots; dispatchers build routes | Dispatch |
| 08:00 | Deposits missing from the bank statement are flagged | Job |
| 09:00 | Routes start; recipients get their OTP by SMS | Dispatch, couriers |
| 11:00 | Cut-off for same-day morning pickups | |
| 12:00 | Cut-off for same-day standard delivery | |
| 15:00 | Cut-off for same-day express and afternoon pickups | |
| 18:00 | Support business hours end; SLA clocks pause | |
| 21:00 to 22:00 | Couriers hand over cash; finance records handovers | Finance |
| Monday 09:00 | Weekly invoices for the week before | Job |
| Tuesday 09:00 | Weekly COD settlements for the week before | Job |

## Checks

**Cash does not reconcile.** COD reconciliation shows each courier's collected and handed-over totals. A 1 paisa difference is a mismatch. Check the courier's delivered COD shipments for the day (Shipments → filter COD, courier, day), then the handovers. Record a correcting handover; never edit a collection.

**A parcel cannot be assigned.** Use the dispatch board's check (hover a courier after picking a parcel). The reason is one of: wrong zone, not on shift that day, rating too low for a priority parcel, over weight or volume, COD hold, open exception, grounded vehicle.

**Messages are not going out.** Notifications → Outbox, filter `failed`. After five failed tries a message stops; use Retry once the gateway works.

**Webhooks fail for a merchant.** Merchant → Webhooks → Deliveries. Private or non-https URLs are refused by design.

**A job did not run.** Settings → Jobs shows the last run and its error; run it by hand.

## Restoring from a backup

The database is one SQLite file. Stop the server, replace `data/lastmile.db`, delete `data/lastmile.db-wal` and `-shm`, start again. Migrations run at start-up.

## Starting from scratch

```bash
rm -rf data && npm run seed && npm start
```
