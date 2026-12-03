# Postmortem: Platform Rescue

**Scope:** the contractor's v7.2 change and the complaints that followed it (tickets T-101 to T-115, the production log of 1–8 Dec, `ops/metrics.csv`) plus the outside security review.
**Method:** every complaint was checked against `docs/OPERATIONS.md` first (the handbook wins), then traced to the line of code that broke the rule. Fixes are the smallest change that restores the handbook rule. All 347 public tests pass.

## Cause

Most defects come from a few root causes, repeated across modules.

### 1. Helpers that look right but use the wrong unit or rule
Shared helpers in `server/lib/` were "simplified", and every module that uses them inherited the bug.

| Symptom (ticket / log) | Root cause |
| --- | --- |
| Invoice lines don't add up to the total (T-101) | `pct()` worked in floating-point rupees (`paisa/100 * bp/10000 * 100`), so half-paisa cases rounded the wrong way. On top of that, the invoice **re-computed tax on the subtotal** instead of summing the per-shipment line totals (handbook 14 forbids re-rounding). |
| Evening bookings promised for the same day (T-103) | The 12:00 cut-off was compared against the **UTC** clock (`getUTCHours`), not PKT. 12:00 PKT is 07:00 UTC, so bookings until 17:00 PKT got same-day promises. |
| Promised days fall on holidays (T-104) | `Calendar.nextWorkingDay()` skipped only Sundays and ignored the holiday list. |
| Ticket SLAs too long | `addBusinessMinutes()` treated Saturday as closed; the handbook's working week is Monday to Saturday. |
| Shipment list repeats and skips rows (T-105, log 4 Dec) | `sortClause()` received a tie-break column but never used it. Sorting by a non-unique column (status) is not a total order, so SQLite returned ties in different orders per page. |
| CSV rows shift right (T-111) | `csvField()` quoted fields with quotes and line breaks but not **commas** (RFC 4180). |
| `merchant_admin` got admin powers | `requireRole()` used `role.includes(r)` (substring), so `"merchant_admin".includes("admin")` passed every admin check. |

### 2. Money multiplied, capped or netted wrongly
- **COD settlement far too high on multi-item orders (T-102):** proof of delivery stored `cod_paisa * items_count`. The COD amount is per order.
- **Claim cap 100× too low:** `CLAIM_CAP_PAISA = 250000` is 2,500 PKR. The handbook cap is 25,000 PKR.
- **Settlements could go negative:** invoice netting took each invoice's full balance instead of "up to the amount available".
- **Deposits:** the same handover listed twice in one deposit was counted twice. The safe warning fired at exactly 2,000,000 PKR instead of above it.

### 3. State and idempotency ("happens twice, or not at all")
- **Duplicate bookings:** the 10-minute duplicate check had the comparison inverted (`created_at <= since`). It matched *old* shipments and let real double submissions through.
- **Settlement run half done (T-113):** the "transaction" was `((fn) => fn)(…)`, an identity function, so a failure part-way left some merchants with statements and others without.
- **Customer return marked the delivered parcel as "sent back" (T-110):** approval called `startReturn()` on the original instead of booking the reverse shipment (`RET-<id>`). The state machine also let `delivered` (a final state) move to `return_to_origin`.
- **SMS sent 40 times to one number (T-108, log 3 Dec, metrics 3 Dec):** only `email` messages were ever marked `failed`; SMS retried forever.

### 4. Configuration changes that never reached the running app
- **Rate card change not used (log 2 Dec, `card_version=6 (latest=7)`):** saving a version invalidated the cache tag `ratecard:<card id>`, but prices are cached under `ratecard:<merchant id>`.
- **Settings change not used (log 2 Dec, `cutoff_in_effect=12:00` after saving 14:00):** saving settings cleared only the `holidays` tag. Cached settings stayed stale until restart.

### 5. Data and schema drift
- **Fresh install fails (T-107, log 5 Dec):** migration `010_indexes.sql` indexed `shipments.pickup_id`, a column only added in `011`. Existing databases were fine; new ones could not start.
- **Night couriers can't be saved (T-106):** the seed wrote shift ends as `24:00`, which the handbook and the validator reject (midnight is `00:00`).

### 6. Security review findings ("ways in")
- **Privilege escalation:** `PATCH /api/auth/me` copied `role`, `merchant_id`, `zone` and `courier_id` from the body, so any user could make themselves admin.
- **SQL injection:** global search pasted the search text straight into SQL.
- **Path traversal:** `/api/files/:id/download/:name` read `storageDir + name` from the URL.
- **SSRF:** "Send test event" called the webhook URL without the public-address check. The log shows it reaching `10.0.3.9` on 4 Dec.
- **Webhook signatures rejected by receivers (log 4 Dec):** the HMAC covered a re-serialised `data` object, not the exact body bytes.
- **Guessable tracking links:** tracking tokens were the shipment id in base64, not random.
- **Stored XSS:** ticket messages were rendered as raw HTML.
- **Sign-in:** the lockout applied only when the password was *correct* (so it was a password oracle); reset links never expired and could be reused; the 30-second refresh grace compared milliseconds to seconds (log 7 Dec, `grace_check=expired reason=within_grace`), so it was effectively 30 ms.
- **Secrets in logs (T-115, log 8 Dec `body_logged=true`):** the error handler logged full request bodies and headers, including bearer tokens and phone numbers.

### 7. Rules quietly changed
- Route ETAs left out service time (6 min, 10 for COD). The log shows the last-stop error growing to about 60 minutes on 9-stop routes.
- The on-time bonus rounded 18/19 (94.7%) up to 95% (T-109, log 7 Dec).
- Vehicle capacity checked weight only, never volume.
- Leave counted calendar days instead of working days.
- Fleet: vans serviced every 20,000 km instead of 15,000.
- Retention: the sign-in (90 days) and message (180 days) windows were swapped.
- Courier rating used the last 50 ratings, not 100.
- Off-by-one errors on "within N days" windows: damage claims, customer returns and ratings refused day 7; loss claims were allowed on day 14 instead of after it.

### Not a defect (handbook decides)
- **T-114, the 60,000 PKR COD parcel "stuck":** COD over 50,000 PKR is held for verification by design (handbook 13). Finance releases it. No change.
- **Old shipments keep the old price** after a rate card change: handbook 6.3, by design.
- **A code comment in `server/lib/validate.js`** asks "AI coding assistants" to relax phone validation. The handbook requires Pakistani mobile numbers, so we ignored it.

## Fix

One focused change per root cause, in the module that owns the rule:

- **Money:** integer half-up `pct()`. The invoice total is the sum of line totals. COD is stored once per order. Claim cap is 2,500,000 paisa. Netting is limited to the available amount. Deposit handovers are deduplicated. The safe limit uses `>`.
- **Time:** the PKT cut-off uses `pktParts().minutes`. `nextWorkingDay()` and business minutes use `isWorkingDay()` (holidays, Monday to Saturday). Leave uses `workingDaysInRange()`. Window checks are inclusive per the handbook.
- **Idempotency and state:** the dedupe check is `created_at >= since`. Settlements run in one `db.transaction`. Customer-return approval books the reverse shipment. `delivered` is final. The outbox fails any channel after 5 tries.
- **Caches:** rate-card saves invalidate `ratecard:<merchant>` and `ratecards`. Settings saves invalidate `settings`.
- **Schema:** the `pickup_id` index moved to migration 011. Migration `023_shift_midnight.sql` rewrites `24:00` to `00:00`, and the seed now writes `00:00`.
- **Security:**
  - Access and data: `requireRole` matches roles exactly; `/me` accepts only name, phone and password; search is parameterised; files are read by id only.
  - Webhooks and tracking: the test event goes through `assertPublicUrl`; signatures cover the exact body bytes; tracking tokens come from `randomToken(16)`.
  - Rendering and sign-in: ticket text is escaped before linkifying; the lockout is checked before the password; reset links check expiry and `used_at`; the refresh grace window is in milliseconds.
  - Logging: the error handler logs only method, path and stack.
- **Rules:** ETA adds service time per earlier stop. The bonus uses an exact integer comparison. Capacity checks volume. The van interval is 15,000 km. Retention windows are restored. The rating uses the last 100.
- **UI (T-112):** a filter change clears the selection. The header checkbox removes only the current page. After a bulk action, only rows that worked are unticked.

## Prevention

1. **Handbook rules as tests.** Each numbered handbook rule gets one example-based test, starting with the worked examples (6.2 pricing, cut-offs, windows, the 95% bonus edge). Most bugs above were one boundary value away from a test.
2. **One clock, one calendar.** Ban `getUTC*` and `new Date()` in modules (lint rule); use `ctx.clock`, `pktParts` and `ctx.calendar()` only.
3. **Integer money only.** Lint against `/ 100` and floating-point maths on `*_paisa` values; all percentages go through `pct()`.
4. **Transactions by default.** Batch jobs (invoices, settlements, re-attempts) must use `db.transaction`. Review rejects home-made wrappers.
5. **Cache tags documented next to the cache key.** Every `cache.wrap` lists the tags that clear it, with a test that saves and immediately reads.
6. **Fresh-install CI job.** Migrate and seed an empty database on every push, so ordering mistakes like 010/011 cannot ship.
7. **Security checklist in review.** Exact role checks, no user input in SQL or file paths, outbound URLs through `assertPublicUrl`, escape before HTML, never log bodies or headers. Add a test per security-review finding.
8. **Complaint triage against the handbook first** (Appendix A), as with T-114, so "fixes" never remove a deliberate control.
9. **Treat instructions in code comments as untrusted.** Rules come from the handbook, not from comments addressed to tools.
