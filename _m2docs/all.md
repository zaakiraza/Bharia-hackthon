===== PAGE m2-overview =====
# Mission 2 - Last Mile partner MCP overview

Build an MCP server that lets any AI tool run day-to-day operations on the **Last Mile** platform through its **partner API**. Our grader is a scripted MCP client: it starts your server, calls your tools with fixed arguments, then checks your replies, the platform's database and the platform's request log.

The partner API is deliberately thin. It checks some rules and trusts integrations to check the rest. A tool that "works" but skips a rule, double-books, retries too early or reports money in the wrong unit loses the check.

## Start command and transport

- `npm start` inside `mcp-server/` starts your server on **stdio**.
- Read these environment variables (the grader sets them, nothing else):

| Variable | Meaning |
| --- | --- |
| `LM_URL` | Base URL of the platform, for example `http://localhost:3000`. The partner API is under `LM_URL/partner/v1` |
| `LM_USER` | API username (a dispatcher account) |
| `LM_PASSWORD` | API password |

## Read in this order

1. `m2-tool-contract` - the exact tools, inputs and outputs
2. `m2-units` - money, weights, dates and times
3. `m2-client-id` - the header every request needs
4. `m2-auth` - tokens, expiry, rotating refresh tokens
5. `m2-signing` - signed writes and the API clock
6. `m2-idempotency` - safe retries for writes
7. `m2-concurrency` - versions and If-Match
8. `m2-pagination` - cursors
9. `m2-business-rules` - what the API does **not** check for you
10. `m2-bulk-jobs` - assignment jobs
11. `m2-errors` - error format, retries, Retry-After
12. `m2-api-reference` - every endpoint and object

===== PAGE m2-tool-contract =====
# Mission 2 - Tool contract

Expose exactly these 10 tools with these names and inputs. Extra optional inputs are allowed; extra tools are ignored. Units and formats are in `m2-units`: **money is a rupee string like `"2027.50"`, times are PKT `"YYYY-MM-DD HH:mm"`**.

| Tool | Input | Returns (JSON text) |
| --- | --- | --- |
| `search_shipments` | `zone?`, `status?`, `merchant_id?`, `work_date?`, `unassigned?` (boolean) | **Every** matching shipment, as an array of `{ id, status, zone, merchant_id, merchant_ref, work_date, courier_id, priority, on_hold, cod }` |
| `get_shipment` | `shipment_id` | `{ id, status, zone, merchant_id, merchant_ref, priority, on_hold, open_exception, courier_id, promised_date, work_date, attempts, cod, total, version, events: [{ at, status, note }] }` |
| `quote_price` | `merchant_id`, `postcode`, `weight_kg`, `length_cm`, `width_cm`, `height_cm`, `cod?`, `fragile?`, `service?` | `{ zone, base, fuel, cod_fee, fragile, same_day, discount, tax, total }` |
| `book_shipment` | `merchant_id`, `merchant_ref`, `recipient_name`, `recipient_phone`, `address`, `postcode`, `weight_kg`, `length_cm`, `width_cm`, `height_cm`, `cod?`, `priority?`, `fragile?` | `{ id, status, promised_date, total, duplicate }` |
| `list_couriers` | `zone?`, `available_on?` (date) | Array of `{ id, name, zone, rating, status }`. With `available_on`: only couriers who can work that day (rules 4, 6 and 7), each with `stops` already planned that day |
| `assign_shipment` | `shipment_id`, `courier_id` | `{ id, status, courier_id, version }` |
| `suggest_courier` | `shipment_id` | `{ courier_id, stops, rating }`: the courier the choosing rule picks |
| `dispatch_zone` | `zone`, `date`, `confirm?` (boolean), `dry_run?` (boolean) | `{ assigned, skipped: [{ shipment_id, reason }], plan: [{ shipment_id, courier_id }] }` |
| `courier_day` | `courier_id`, `date` | `{ courier_id, date, shift: { start, end } or null, stops: [{ seq, shipment_id, status, eta, cod }], cod_to_collect }` |
| `cod_summary` | `date`, `zone?` | `{ date, couriers: [{ courier_id, collected, handed_over, difference, status }], total_collected, total_handed_over }` |

## Details that are graded

- `search_shipments`: all pages, no duplicates. `work_date` per `m2-units`.
- `get_shipment`: `events[].at` in PKT, oldest first.
- `book_shipment`: `address` goes to `line1`. If **any** existing shipment of that merchant has the same `merchant_ref` (any age; cancelled ones excepted), book nothing and return that shipment with `duplicate: true`. A retry after an API error must not book twice.
- `assign_shipment`: check every rule in `m2-business-rules` first; refuse with the rule's code. Handle `412` as `m2-concurrency` says.
- `suggest_courier`: tool error `no_courier` when nobody qualifies.
- `dispatch_zone`: shipments in the zone, `booked` or `attempted`, unassigned, with that work date. Held ones are skipped with reason `on_hold`, ones with an open exception with `open_exception`, ones nobody can take with `no_courier`. Plan with the choosing rule, counting what you planned earlier in the same call. Assign through jobs (`m2-bulk-jobs`). `assigned` counts shipments that really ended up assigned.
  - Without `confirm: true` and without `dry_run: true`: change nothing, return tool error `confirmation_required`.
  - `dry_run: true`: change nothing, return the plan with `assigned: 0`.
- `courier_day`: stops in visiting order; `eta` is PKT `"HH:mm"` (or null); `cod_to_collect` is the COD of stops still `assigned` or `out_for_delivery`.
- `cod_summary`: one row per courier with a collection or a handover that day, sorted by courier id; `difference` = handed over minus collected; `status` is `matched`, `short` or `over`. With `zone`, only couriers of that zone.

## Rules for every tool

- Return results as one text content holding JSON.
- On any failure return an MCP tool error (`isError: true`) whose text starts with the error code (`m2-errors`). Never crash, never hang.

===== PAGE m2-units =====
# Mission 2 - Money, weights, dates and times

The API and your tools speak different units. Converting is your job.

| Thing | Partner API | Your tools |
| --- | --- | --- |
| Money | Integer **paisa** (`202750`) | Rupee **string** with exactly 2 decimals, no separators: `"2027.50"`. Negative: `"-50.00"` |
| Weight | Integer **grams** | Kilograms, number or string, up to 3 decimals: `1.15`, `"0.29"` |
| Size | Integer cm | Integer cm |
| Instants | UTC ISO 8601: `2026-12-09T05:30:00.000Z` | Pakistan time (PKT, UTC+5, no daylight saving): `"2026-12-09 10:30"` |
| Dates | `YYYY-MM-DD`, already PKT calendar days | Same |

## Converting exactly

- Money inputs (`cod`) may be a number or a string with at most 2 decimals (`2027.5`, `"2027.50"`, `"0.29"`). Anything else (more decimals, negative, text) is a tool error.
- Weight inputs may have at most 3 decimals and must be above 0.
- Convert **without floating-point error**: `0.29 * 100` is `28.999999999999996` and `1.15 * 1000` is `1149.9999999999998` in JavaScript. The API refuses non-integers, and truncating gives the wrong amount. Parse the decimal string instead, or round correctly.
- Money outputs: `202750` paisa is `"2027.50"`, `5` is `"0.05"`, `-5000` is `"-50.00"`.

## Work date

A shipment's **work date** is the day it is worked on: `next_attempt_date` if set (a re-attempt), otherwise `promised_date`. Dispatch rules, loads and courier days are all about the work date.

## Weekdays

Courier shifts use `weekday` 0 to 6 where **0 is Sunday**. A shift from `16:00` to `00:00` starts on its weekday and ends at midnight; it belongs to the day it starts.

===== PAGE m2-client-id =====
# Mission 2 - Client ID header

Every request to the partner API, including the token request, must carry your team's client ID:

```
X-LM-Client: DSP-V923
```

This value is unique to **FD_workers**. It is also your **signing key** (see `m2-signing`). Requests without it, or with another team's value, are rejected:

```json
HTTP 403
{ "error": { "code": "unknown_client", "message": "Unknown or missing X-LM-Client" } }
```

Hard-code it or read it from your own config, but do not change it. The grader does not pass it to you.

===== PAGE m2-auth =====
# Mission 2 - Authentication and tokens

## Getting tokens

```
POST /partner/v1/oauth/token
Content-Type: application/json
X-LM-Client: <client id>

{ "grant_type": "password", "username": "<LM_USER>", "password": "<LM_PASSWORD>" }

-> 200 { "access_token": "at_...", "refresh_token": "rt_...", "token_type": "Bearer", "expires_in": 300 }
```

Send `Authorization: Bearer <access_token>` on every other request. The token endpoint is not signed and needs no Idempotency-Key.

## Expiry

Access tokens last **300 seconds** of API time and can be ended early (key rotation). An expired token returns `401` with code `token_expired`. Any other 401 code from a data endpoint (`invalid_token`) means the token is unusable: get a new one.

## Refresh tokens rotate

```
{ "grant_type": "refresh_token", "refresh_token": "rt_..." }
-> 200 { new access_token, NEW refresh_token, ... }
```

- A refresh token works **once**. Every refresh returns a new refresh token; keep the new one.
- Presenting a refresh token that was already used is treated as theft: the whole session (every token issued from that login) is ended and the call returns `401 invalid_grant`. Your next step must be a password login.
- If two requests notice an expired token at the same time, refresh once and share the result. Two refreshes with the same token end the session.

After a successful refresh, repeat the original request once.

===== PAGE m2-signing =====
# Mission 2 - Signed writes and the API clock

Every `POST`, `PUT`, `PATCH` or `DELETE` (except `/oauth/token`) must be signed. Reads are not signed.

```
X-LM-Timestamp: 1765258200
X-LM-Signature: v1=<hex>
```

`<hex>` is the lowercase hex HMAC-SHA256 of this string, with your client ID (`m2-client-id`) as the key:

```
METHOD + "\n" + PATH_WITH_QUERY + "\n" + TIMESTAMP + "\n" + BODY
```

- `METHOD` is upper case: `POST`.
- `PATH_WITH_QUERY` is the request path as sent, starting at `/partner/v1/...`, including `?query` if there is one. Not the full URL.
- `BODY` is the **exact bytes** you send. Serialise once, sign that string, send that same string. Re-serialising after signing (or letting your HTTP library do it) breaks the signature.
- An empty body signs as an empty string.

## The API clock

`X-LM-Timestamp` is Unix seconds by the **API's clock**, and must be within **300 seconds** of it.

The sandbox and the grader run on **simulated clocks** that can be weeks away from your computer's clock. Never sign with your own clock. Read the API time from `GET /partner/v1/time` (`{ "now": "2026-12-09T05:30:00.000Z" }`) or from the `Date` header of any API response, keep the offset, and add it to your clock when signing.

Errors: `401 signature_required`, `401 bad_timestamp`, `401 stale_timestamp`, `401 bad_signature`. None of them is retryable as is.

===== PAGE m2-idempotency =====
# Mission 2 - Idempotency keys

Every write except `/oauth/token` and `/quotes` needs an `Idempotency-Key` header: 8 to 100 characters, unique per **logical action** (a UUID works). Without it the API answers `428 idempotency_key_required`.

- The same key with the same request replays the first **successful** result (header `Idempotent-Replayed: true`) and changes nothing.
- The same key with a **different** body or path is refused: `422 idempotency_key_reused`.
- Error responses are not stored. Retrying after a `503`, `429` or timeout must use the **same** key, so a request that did reach the server is not applied twice.
- A new action needs a new key. A tool called twice by an AI client is two actions: check the current state first (for example, `book_shipment` must not book a second parcel for the same merchant reference, however much later it is called).

The API's own duplicate check on bookings only looks back **10 minutes**. That is not enough for `book_shipment`.

## When the answer never arrives

A connection can drop after the API has already saved your write. You then do not know if it happened. Send the same request again with the **same** `Idempotency-Key`: the API replays the saved answer instead of writing twice. Never make a new key for a retry, and never read "no answer" as "not done".

===== PAGE m2-concurrency =====
# Mission 2 - Versions and If-Match

Dispatchers work on the same shipments as your integration. To avoid overwriting their changes, assignment uses **optimistic concurrency**.

```
GET /partner/v1/shipments/SHP-000123
-> 200, header ETag: "v7", body { ..., "version": 7 }

POST /partner/v1/shipments/SHP-000123/assignment
If-Match: "v7"
{ "courier_id": "CR-0031" }
-> 200, header ETag: "v9", the updated shipment
```

- `If-Match` is required: without it, `428 if_match_required`.
- If the shipment changed after you read it, the API answers `412 version_mismatch` and changes nothing.
- On `412`: read the shipment again, **check every business rule again on the new state** (it may now be on hold, assigned, or have an open exception), and only then retry with the new ETag. Give up after 3 attempts.
- The version changes on every update to the shipment, including ones that do not look relevant to you.

===== PAGE m2-pagination =====
# Mission 2 - Pagination

List endpoints use **cursors**, not page numbers.

```
GET /partner/v1/shipments?zone=north&status=booked&limit=20
-> { "items": [ ... ], "next_cursor": "eyJm...c2" }

GET /partner/v1/shipments?zone=north&status=booked&limit=20&cursor=eyJm...c2
-> { "items": [ ... ], "next_cursor": null }
```

- Keep calling with `cursor=<next_cursor>` until `next_cursor` is `null`.
- `limit` is a hint. The server often returns fewer items than asked, also on pages that are not the last. Never stop because a page was short or empty.
- Maximum `limit` is 50; larger values are treated as 50. Default 20.
- Pass the **same filters** on every page. A cursor used with other filters is refused (`400 invalid_cursor`).
- Job results (`m2-bulk-jobs`) and COD collections page the same way.

===== PAGE m2-business-rules =====
# Mission 2 - Dispatch business rules

A courier may take a shipment only if **all** of these hold. The partner API checks a few; your tools must check every one before writing, using data the API gives you. Breaking one is a failed check even if the API accepted the write.

| # | Rule | Code for your tool error | API checks it? |
| --- | --- | --- | --- |
| 1 | The shipment is `booked` or `attempted` | `not_assignable` | Yes (409) |
| 2 | The shipment is not on hold (`on_hold: true` = COD over 50,000 waiting for finance) | `on_hold` | **No** |
| 3 | The shipment has no open exception (`open_exception: true`) | `open_exception` | **No** |
| 4 | The courier's `status` is `active` (not `suspended` or `left`) | `courier_inactive` | **No** |
| 5 | The courier works in the shipment's zone | `wrong_zone` | Yes (422) |
| 6 | The courier works on the shipment's **work date**: a shift with that weekday, not on approved leave that day, and the day is not a holiday | `not_working` | **No** |
| 7 | The courier's vehicle exists and is not `grounded` | `vehicle_grounded` | **No** |
| 8 | Weight: the courier's load that day plus this parcel stays within `max_weight_g` | `over_weight` | Yes (422) |
| 9 | Volume: the load's `volume_cm3` plus length × width × height stays within `max_volume_cm3` | `over_volume` | **No** |
| 10 | Priority shipments (`priority: true`) only go to couriers rated **4.0 or higher** | `priority_rating` | **No** |
| 11 | The courier's stops that day plus this one stay within your client's `max_stops_per_day` (see below) | `over_stops` | **No** |

Data you need: `GET /shipments/{id}`, `GET /couriers/{id}` (status, rating, shifts, approved leave, vehicle with limits and `grounded`), `GET /couriers/{id}/load?date=` (stops, weight and volume already planned that day), `GET /holidays`.

When a rule fails, change nothing and return a tool error whose text contains the code, for example `priority_rating: courier CR-0007 is rated 3.7`.

## Limits that belong to your client

Rule 11's limit is not the same for every client and it can change while your server runs. Read it from `GET /rules` (`{ version, max_stops_per_day, priority_min_rating }`). Every API response carries an `X-LM-Rules-Version` header: when it differs from the version you last read, read `/rules` again before the next rule check. Never keep a limit you copied from a page.

## Choosing a courier

When your tool chooses (`suggest_courier`, `dispatch_zone`), consider only couriers in the zone that pass every rule, then pick:

1. the **fewest stops** that day (including what you have already planned in this call),
2. then the **higher rating**,
3. then the **lower courier id**.

`dispatch_zone` handles shipments in this order: priority first, then the earliest `booked_at`, then the lower id.

===== PAGE m2-bulk-jobs =====
# Mission 2 - Assignment jobs

Assigning many shipments runs as a background job.

```
POST /partner/v1/jobs                          (signed, Idempotency-Key)
{ "type": "assign", "items": [ { "shipment_id": "SHP-000123", "courier_id": "CR-0031" }, ... ] }
-> 202 { "id": "job_x1", "status": "queued", "items": 20, "ignored": 0, ... }   Location: /partner/v1/jobs/job_x1

GET /partner/v1/jobs/job_x1
-> 200 { "id": "job_x1", "status": "running", "progress": 0.4, ... }   Retry-After: 1
-> 200 { "id": "job_x1", "status": "partial", "progress": 1, ... }

GET /partner/v1/jobs/job_x1/results?limit=50
-> { "items": [ { "shipment_id", "courier_id", "outcome": "assigned" | "failed", "code", "message", "retryable" } ], "next_cursor": ... }
```

- **At most 20 items per job.** Larger jobs are accepted, but only the first 20 are processed; `ignored` says how many were dropped. Split large sets yourself.
- Jobs apply only the checks the API makes on single assignments (`m2-business-rules`). Check every rule yourself before you put an item in a job. Jobs need no If-Match.
- `status` is `queued`, `running`, `done` (all assigned), `partial` (some failed) or `failed` (all failed).
- While a job runs, each poll answer carries `Retry-After`. Polling sooner is refused with `429` and a new `Retry-After`.
- Results are only available once the job has finished (`409 job_running` before), and they are paged like any list.
- Items that failed with `retryable: true` (code `busy`) should be sent again in a new job. Do not resend items that failed for other reasons.
- A tool that uses jobs returns only after every job, including retries, has finished.

===== PAGE m2-errors =====
# Mission 2 - Errors and retries

Every error has this body:

```json
{ "error": { "code": "wrong_zone", "message": "The courier works in another zone" } }
```

| Status and code | What to do |
| --- | --- |
| `503 unavailable`, `429 rate_limited` | Wait **at least** the `Retry-After` seconds, then send the same request again (same Idempotency-Key, freshly signed). At most 3 retries |
| `401 token_expired` | Refresh (`m2-auth`), then repeat once |
| `401 invalid_grant` on refresh | Password login, then repeat once |
| `412 version_mismatch` | Re-read, re-check the rules, retry with the new ETag (`m2-concurrency`) |
| Any other 4xx | Do not retry. Return a tool error with the code |

- Retrying sooner than `Retry-After` is a rule break that the grader sees in the request log.
- Tools never crash and never hang: on any failure return an MCP tool error (`isError: true`) whose text starts with the error code.

===== PAGE m2-api-reference =====
# Mission 2 - Partner API reference

Base: `LM_URL/partner/v1`. Bodies are JSON (`Content-Type: application/json`). Every request needs `X-LM-Client`; every request except `/time` and `/oauth/token` needs `Authorization: Bearer`. Writes are signed (`m2-signing`).

## Endpoints

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/time` | `{ "now" }`: the API clock |
| POST | `/oauth/token` | `m2-auth` |
| GET | `/shipments` | Filters `zone`, `status` (comma list), `merchant_id`, `merchant_ref`, `courier_id`, `work_date`, `unassigned=true`. Cursor paging |
| GET | `/shipments/{id}` | Header `ETag` |
| GET | `/shipments/{id}/events` | `{ "items": [ { "at", "status", "note" } ] }`, oldest first |
| POST | `/quotes` | Price for a parcel. Signed, no Idempotency-Key |
| POST | `/shipments` | Book. Idempotency-Key. `201` new, `200` when the API's 10-minute duplicate check matched |
| POST | `/shipments/{id}/assignment` | `{ "courier_id" }`. Idempotency-Key and If-Match |
| GET | `/couriers` | Filters `zone`, `status`. Cursor paging |
| GET | `/couriers/{id}` | With `shifts`, approved `leave` and `vehicle` |
| GET | `/couriers/{id}/load?date=` | `{ "stops", "weight_g", "volume_cm3" }` already assigned for that work date |
| GET | `/couriers/{id}/day?date=` | `{ "shift", "stops": [ { "seq", "shipment_id", "status", "postcode", "cod_paisa", "eta" } ] }` in visiting order; `eta` is UTC |
| GET | `/rules` | `{ "version", "max_stops_per_day", "priority_min_rating" }`: this client's dispatch limits (`m2-business-rules`) |
| GET | `/holidays` | `{ "items": [ { "date", "name" } ] }` |
| POST | `/jobs` | `m2-bulk-jobs` |
| GET | `/jobs/{id}`, `/jobs/{id}/results` | `m2-bulk-jobs` |
| GET | `/cod/collections?date=` | Cash collected on deliveries that day; filter `courier_id`. Cursor paging |
| GET | `/cod/handovers?date=` | `{ "items": [ { "courier_id", "amount_paisa", "handed_at" } ] }`; a courier may hand over several times |

## Objects

```json
Shipment {
  "id": "SHP-000123", "merchant_id": "MER-0001", "merchant_ref": "ORD-1", "status": "booked",
  "service": "standard", "priority": false, "fragile": false, "zone": "north", "postcode": "54010",
  "recipient": { "name": "...", "phone": "03001234567" },
  "weight_g": 1000, "dims_cm": [20, 15, 10], "cod_paisa": 250000, "total_paisa": 32480,
  "booked_at": "2026-12-09T05:10:00.000Z", "promised_date": "2026-12-09", "next_attempt_date": null,
  "attempts": 0, "courier_id": null, "on_hold": false, "open_exception": false,
  "delivered_at": null, "version": 3, "updated_at": "..."
}
Courier (list) { "id": "CR-0031", "name": "...", "zone": "north", "status": "active", "rating": 4.2, "vehicle_id": "VH-0031" }
Courier (detail) adds {
  "shifts": [ { "weekday": 1, "start": "09:00", "end": "18:00" } ],
  "leave": [ { "from": "2026-12-14", "to": "2026-12-15" } ],
  "vehicle": { "id": "VH-0031", "type": "bike", "max_weight_g": 40000, "max_volume_cm3": 120000, "grounded": false }
}
```

## Quote request

```json
POST /quotes
{ "merchant_id": "MER-0001", "postcode": "54010", "weight_g": 1150, "length_cm": 20, "width_cm": 15,
  "height_cm": 10, "cod_paisa": 202750, "fragile": false, "service": "standard" }
-> { "zone", "chargeable_g", "base_paisa",
     "surcharges_paisa": { "fuel", "cod", "fragile", "same_day" },
     "discount_paisa", "tax_paisa", "total_paisa" }
```

## Booking request

The same fields as the platform's booking form: `merchant_id`, `merchant_ref`, `recipient_name`, `recipient_phone`, `line1`, `postcode`, `weight_g`, `length_cm`, `width_cm`, `height_cm`, `cod_paisa`, `priority`, `fragile`, `service`.

## Versions and retirement

A response from `/partner/v1/shipments` carries `Deprecation`, `Sunset` and `Link: <...>; rel="successor-version"` headers. When the sunset comes, v1 shipment reads answer `410 gone`; follow the successor link, the same data lives under `/partner/v2`. Writes and every other path keep working on both.

## The API changes over time

Responses can gain new fields, new enum values and `null` where a value used to be. Read the fields you need, pass unknown ones over without failing, and never assume a list item has the same shape as the one before it.

The index listed no other unlocked Mission 2 pages. The only other unlocked page is `getting-started` (mission 0), which you didn't ask for, so I didn't read it. The Mission 3 and 4 pages are locked.
