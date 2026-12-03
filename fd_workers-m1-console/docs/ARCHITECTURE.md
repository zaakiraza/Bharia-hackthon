# Architecture

## Shape

One Node.js process serves the JSON API under `/api` and the built web app for every other path. All data is in one SQLite file. Background jobs run inside the same process on a one-minute timer.

```
Browser (React)  ──HTTP──▶  Express app ──▶ module routes ──▶ module services ──▶ SQLite
                                 │                                  │
                                 └── middleware: auth, roles,       └── context: clock, cache, settings,
                                     rate limits, errors                calendar, outbox transport, fetch
Scheduler (setInterval 60 s) ──▶ jobs/service.js ──▶ the same services
```

## Request flow

1. `express.json()` parses the body (1 MB limit). Upload routes use `express.raw` or `express.text` instead.
2. `requireAuth` reads `Authorization: Bearer <access token>` or `X-Api-Key`. Access tokens are HMAC-signed JSON (`server/lib/crypto.js`) with the session id; the session must not be revoked and the user must be active.
3. `requireRole(...)` checks the role by exact match.
4. The route validates input with `server/lib/validate.js` (every error is collected, then a 422 lists them all).
5. Ownership checks: `assertMerchantAccess` (merchant users see only their merchant) and `assertCourierAccess`.
6. The service applies the business rules, writes to the database, writes the audit log, queues notifications and webhooks.
7. Errors are `HttpError`s and become `{ error: { code, message, details } }` in `middleware/errors.js`. Anything else is a 500 with a generic message.

## The context

`server/context.js` builds one object per app and passes it to every module:

| Member | Use |
| --- | --- |
| `db` | better-sqlite3 database (synchronous) |
| `clock` | `now()`; tests freeze and move it |
| `cache` | In-memory cache with tags. Rate card versions, settings, holidays and zones are cached |
| `settings()` | Typed business settings with defaults (`server/lib/settings.js`) |
| `calendar()` | Working days and business hours, with the holiday list |
| `transport` | Sends SMS and email for the outbox; tests replace it |
| `fetch`, `dnsLookup` | Outbound HTTP for webhooks; tests replace them |

## Money and time

- Money is always an integer number of paisa. `server/lib/money.js` has `pct` (basis points, half-up), `parseRupees` (text in, paisa out) and `formatRupees`. Never use floating point for money.
- Instants are stored as UTC ISO strings. Business days are PKT dates (`YYYY-MM-DD`). `server/lib/time.js` converts (`pktParts`, `pktDate`, `pktInstant`) and the `Calendar` class knows working days, holidays and business hours.

## Data

The schema is in `server/migrations/`, described in [`DATA-MODEL.md`](DATA-MODEL.md). Ids are prefixed sequences (`SHP-000123`) from the `sequences` table. The audit log is append-only (database triggers refuse updates and deletes).

## Web app

- `web/src/main.jsx` defines the routes. `RequireAuth` sends signed-out users to `/login`; `RoleRoute` hides screens a role does not have (the server still checks every request).
- `web/src/lib/api.js` adds the access token, refreshes it once on a 401 and retries.
- List screens keep their filters in the URL (`useQueryState`), so a filtered list can be bookmarked and survives a reload. Saved views store that query string per user.
- Forms with unsaved changes warn before leaving (`useUnsavedGuard`).

## Background jobs

`server/modules/jobs/service.js` lists the jobs and when they are due. Every run is logged in `job_runs`. A job never runs twice at the same time. Admins can run a job by hand from Settings → Jobs.

## Tests

`tests/helpers.js` seeds a small database once (`tests/.snapshot/`), and every test file opens its own in-memory copy with the clock frozen at 10:30 PKT on Wednesday 9 December 2026. `p.as('dispatch')` returns a request helper signed in as that user.
