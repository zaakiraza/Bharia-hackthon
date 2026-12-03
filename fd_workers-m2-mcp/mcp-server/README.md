# Last Mile partner MCP server

An MCP server (stdio) that lets any AI tool find, price, book and dispatch parcels on Last Mile through the **partner API**, safely. The partner API checks only some rules; this server checks the rest before anything is written.

```bash
npm install
LM_URL=http://localhost:3000 LM_USER=dispatch@lastmile.pk LM_PASSWORD='Password123!' npm start
```

## Tools

| Tool | What it does |
| --- | --- |
| `search_shipments` | Every matching shipment: follows all cursor pages, deduplicates |
| `get_shipment` | One shipment plus its timeline in PKT, oldest first |
| `quote_price` | Price breakdown in rupees |
| `book_shipment` | Books once per merchant reference, ever: an existing non-cancelled shipment is returned with `duplicate: true` |
| `list_couriers` | Couriers; with `available_on`, only those who can work that day, with planned stops |
| `assign_shipment` | Checks all 11 dispatch rules, then assigns with `If-Match` |
| `suggest_courier` | The courier the choosing rule picks (fewest stops, higher rating, lower id) |
| `dispatch_zone` | Plans a whole zone and assigns it through jobs; needs `confirm: true` or `dry_run: true` |
| `courier_day` | Shift, stops in visiting order with PKT ETAs, cash still to collect |
| `cod_summary` | Per courier: collected vs handed over (`matched` / `short` / `over`) |

Every failure is an MCP tool error (`isError: true`) whose text starts with the error code, for example `priority_rating: courier CR-0007 is rated 3.7`. Tools never crash or hang.

## How each partner-API rule is handled

| Docs page | Where | How |
| --- | --- | --- |
| Units (`m2-units`) | `src/units.js` | Money and weight are parsed as **decimal text**, never multiplied as floats (`0.29` → 29 paisa, `1.15` kg → 1150 g). Paisa → `"2027.50"`. UTC → PKT `YYYY-MM-DD HH:mm`. Work date = `next_attempt_date ?? promised_date`. |
| Client ID | `src/api.js` | `X-LM-Client` on every request, including `/time` and `/oauth/token`. |
| Auth | `src/api.js` | Lazy password login. On `token_expired` / `invalid_token`: **one shared refresh** (single-flight, so two tools never spend the same refresh token), then the request is repeated once. A refused refresh falls back to a password login. |
| Signing | `src/api.js` | The body is serialised **once**; those exact bytes are signed and sent. The timestamp comes from the **API clock** (offset taken from `/time` and every `Date` header), never the local clock. A `stale_timestamp` re-syncs the clock once. |
| Idempotency | `src/api.js`, tools | One `Idempotency-Key` per logical action, reused on every retry (503, 429, dropped connection, 412). A dropped answer is never read as "not done". |
| Concurrency | `assign_shipment` | On `412`, re-read the shipment, **re-check every rule on the new state**, retry with the new ETag; give up after 3 attempts. |
| Pagination | `PartnerApi.all` | Follows `next_cursor` until `null` with the same filters; never stops on a short or empty page. |
| Business rules | `src/rules.js` | All 11 rules in the documented order, using `/shipments/{id}`, `/couriers/{id}`, `/couriers/{id}/load`, `/holidays` and `/rules`. The rules version is tracked from `X-LM-Rules-Version`; when it changes, `/rules` is re-read before the next check. |
| Jobs | `dispatch_zone` | At most 20 items per job; polls only after `Retry-After`; results read across all pages; `retryable` (`busy`) items resent in a new job; returns only when every job has finished. |
| Errors | `src/api.js` | `503` / `429`: wait **at least** `Retry-After` (plus a margin), same key, freshly signed, at most 3 retries. Other 4xx: no retry, tool error with the API code. |
| Versions | `src/api.js` | When v1 shipment reads answer `410 gone`, reads switch to the successor version (`/partner/v2`); writes stay on v1. Unknown fields, new enum values and `null`s are tolerated. |

## Testing

```bash
npm test               # sample tests (platform running on :3000)
node tests/smoke.mjs   # calls every tool against a local platform
node tests/chaos.mjs   # in-process platform with injected faults: expired tokens, 503/429,
                       # dropped answers, concurrent edits, rule changes, sunset, clock jump, drift
```

`tests/chaos.mjs` checks the platform's own request log: one refresh for concurrent expiries, gaps of at least `Retry-After`, the same Idempotency-Key on retries, exactly one shipment after a dropped booking, and a new `If-Match` after a `412`.
