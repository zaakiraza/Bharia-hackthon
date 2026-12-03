# Testing

| Command | What | Time |
| --- | --- | --- |
| `npm test` | Unit and API tests (Vitest) | about 30 seconds |
| `npm run e2e` | Browser journeys (Playwright) against a fresh server | about 1 minute |
| `node scripts/smoke-ui.mjs <url>` | Every screen as several roles, console errors | about 1 minute |

## How API tests work

`tests/helpers.js` seeds a small database once (8 merchants, 20 couriers, three weeks of shipments) into `tests/.snapshot/`. Each test file gets its own in-memory copy, so files do not affect each other. The clock is frozen at **10:30 PKT on Wednesday 9 December 2026**.

```js
import { platform, newShipment, PKT, NOW } from '../helpers.js';

const p = await platform();                 // fresh platform on a copy of the snapshot
const merchant = await p.as('khaadi01@merchant.pk');
const r = await merchant.post('/api/shipments').send(newShipment({ postcode: '54810' }));
p.setNow(PKT('2026-12-12', '13:00'));       // move the clock (Saturday 13:00 PKT)
p.one('SELECT * FROM shipments WHERE id = ?', r.body.id);  // read the database directly
p.setNow(NOW);
```

`p.as()` signs in once and refreshes the token when the clock moves. `platform({ fetchImpl, dnsLookup, transport })` replaces outbound HTTP, DNS and the SMS/email gateway.

## Writing a test

1. Find the handbook rule (`docs/OPERATIONS.md`) and test the rule, not the code.
2. Test both sides: what must work, and what must be refused.
3. Reset the clock (`p.setNow(NOW)`) at the end of any test that moves it.
4. Use `ORDER BY` in fixture queries; without it SQLite may return a different row after other tests add data.

## After changing the seed or migrations

Delete `tests/.snapshot/`; the next run rebuilds it.
