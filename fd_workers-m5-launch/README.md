# Rider Ledger

**The cash book for cash-on-delivery riders.** Record each delivery and the cash you collected, record each handover at the depot, and know *before you reach the counter* whether your cash matches to the last rupee, and what you earned today.

## Who it is for

Delivery riders in cities where most parcels are paid in cash (COD). At the end of a shift a rider must hand over exactly what they collected; a mismatch of even one rupee means an argument at the depot, a deduction from pay, or both. Riders track this today on paper or in their head. Rider Ledger does the running total for them.

## Run it (under a minute)

Open **`index.html`** in any modern browser (double-click it). That's it: no install, no server, no account, no internet needed.

Optional, if you prefer a local server: `npx serve .` or `python -m http.server`, then open the address it prints.

**First run:** press **Load sample week** to see a realistic week (closed days, one day short, today still open), or start adding your own entries. Press **اردو** in the header for Urdu.

## What works

| Feature | How |
| --- | --- |
| **Record the day** | Four entry types: delivery (order no., COD collected, optional tip), failed stop (reason), expense (fuel, food, repair...), handover (cash given to the depot) |
| **Cash status, live** | *Owed to depot* = COD collected − handed over. Green **matches**, red **short** ("Hand over Rs 2,500.50 more"), amber **over** |
| **Earnings** | Pay per delivered stop and per failed stop (editable in Settings) + tips − expenses |
| **No double counting** | The same order number cannot be recorded twice on a day |
| **Exact money** | All amounts are stored as whole paisa (integers): Rs 2,500.50 + Rs 1,499.50 is exactly Rs 4,000, never 3,999.99. Inputs accept `2500`, `2,500.50`; anything else gets a clear message |
| **History** | Every day with deliveries, COD, handed over, matched/short and earnings; click a day to open and correct it. Last-7-days earnings chart |
| **Undo** | Every add and delete can be undone from the toast; "Delete all data" asks twice and can also be undone |
| **End shift** | Once the cash matches, **End shift** locks the day so nothing changes by accident (no adding or deleting). While cash is short the button is disabled and says how much to hand over first. **Reopen day** undoes it |
| **اردو / English** | One tap switches the whole app to Urdu, right to left (most riders in Pakistan read Urdu first). Amounts stay left to right. The choice is remembered |
| **Share the day slip** | One tap copies (or, on phones, shares) the day's slip: delivered, COD, handed over, matched/short, earnings. Paste it into WhatsApp for the depot supervisor. **Print** gives a clean till-style receipt |
| **Export** | All entries as a CSV (opens in Excel / Sheets) |
| **Keyboard** | `D` delivery, `F` failed stop, `E` expense, `H` handover, `Enter` to add, `?` help |
| **Works anywhere** | Phone-width layout, works offline; data stays on the device (browser storage). Two open tabs stay in sync |

## How it is built

Plain HTML, CSS and JavaScript (`index.html`, `styles.css`, `app.js`). No framework, no build step, no dependencies, so nothing can fail to install. State lives in `localStorage` under `riderLedger.v1`.

## Known limits

- Data is per browser: clearing site data deletes it (use **Export all as CSV** to keep a copy).
- One rider per device; there is no sync between phones.
