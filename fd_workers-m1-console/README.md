# Last Mile Logistics Platform

The operations platform of Last Mile Logistics, a same-city parcel courier. Merchants book shipments, the depot sorts them, dispatchers plan courier routes, couriers deliver and collect cash, finance invoices merchants and pays couriers, and support handles tickets.

- **Server:** Node.js 20+, Express 5, SQLite (better-sqlite3). No build step.
- **Web app:** React 18 with React Router 6, built with Vite.
- **Tests:** Vitest and Supertest.

The business rules live in [`docs/OPERATIONS.md`](docs/OPERATIONS.md). When the code and the handbook disagree, the handbook is right.

## Run it

```bash
npm install
npm run seed        # builds data/lastmile.db with 90 days of history (about 10 seconds)
npm run build       # builds the web app into web/dist
npm start           # http://localhost:3000
```

For development with hot reload of the web app:

```bash
npm run dev         # API on :3000, web app on http://localhost:5173
```

Run the tests:

```bash
npm test
```

The first test run builds a small seeded database snapshot in `tests/.snapshot/`; later runs reuse it. Delete that folder after changing the seed or migrations.

## Accounts

Every seeded account has the password `Password123!`.

| Email | Role | Notes |
| --- | --- | --- |
| admin@lastmile.pk | admin | Everything |
| security@lastmile.pk | admin | Needs an authenticator code (secret `JBSWY3DPEHPK3PXP`) |
| dispatch@lastmile.pk, dispatch2@lastmile.pk | dispatcher | Dispatch board, routes, depot, couriers |
| finance@lastmile.pk, finance2@lastmile.pk | finance | Invoices, COD, payouts, settlements |
| support@lastmile.pk, support2@lastmile.pk | support | Tickets, exceptions, notifications |
| khaadi01@merchant.pk (and other `<code>@merchant.pk`) | merchant | One merchant's own data |
| admin.khaadi01@merchant.pk | merchant_admin | Merchant plus API keys and webhooks |
| courier.north@lastmile.pk (north, south, east, west, central) | courier | The courier app ("My day") |

Public pages without sign-in: `/track/<token>` (parcel tracking) and `/apply` (merchant sign-up).

## Screens

| Area | Screens |
| --- | --- |
| Everyone | Dashboard, profile and security, global search |
| Shipments | List with saved views and bulk actions, detail (overview, timeline, proof, billing, tickets, team comments), new shipment wizard, bulk import, address book, price calculator |
| Operations | Dispatch board, depot scanning, routes with map, pickups (day board, weekly plans), returns, customer returns, exceptions |
| Fleet | Couriers (profile, shifts and leave, shipments, documents, pay), vehicles, fleet maintenance, shifts and leave calendar, courier quality (scorecards, feedback, attendance) |
| Money | Merchants (details, contract, rate card, invoices, API keys, webhooks, emails), invoices and disputes, COD reconciliation, depot cash, COD settlements, claims, courier payouts, reports, analytics |
| Service | Support tickets with canned replies and attachments, calls, notifications |
| Admin | Users and roles, merchant applications, zones and depots, settings (business rules, holidays, flags, jobs, system health, dispatch rules), audit log |
| Couriers | My day (route, deliveries, cash, check-in, vehicle, pay) |
| Public | Tracking (move the day, instructions, rating, returns), merchant sign-up, price list |

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | 3000 | HTTP port |
| `LM_DB` | `data/lastmile.db` | SQLite file |
| `LM_SECRET` | `dev-secret-change-me` | Signs access tokens. Set it in production |
| `LM_PUBLIC_URL` | `http://localhost:5173` | Base URL used in emails and SMS |
| `LM_SCHEDULER` | on | `off` stops the background jobs (outbox, webhooks, re-attempts, invoices, settlements) |
| `LM_SEED_SIZE` | `full` | Size of the automatic seed on an empty database: `full` or `test` |
| `LM_TEST_HOOKS` | off | `1` enables `/__test/clock` to move the clock (tests only) |

## Where things are

| Path | What |
| --- | --- |
| `server/index.js` | Start-up: open the database, migrate, seed when empty, start the scheduler |
| `server/app.js` | Express app: security headers, JSON parsing, modules, error handler |
| `server/context.js` | The context every module receives: db, clock, cache, settings, calendar, transport, fetch |
| `server/lib/` | Shared helpers: money (paisa), time (PKT and working days), validation, CSV, crypto, paging |
| `server/middleware/` | Authentication, role checks, rate limiting, errors |
| `server/migrations/` | SQL migrations, applied in file-name order |
| `server/modules/<name>/` | One folder per business module: `routes.js` (HTTP), `service.js` (rules) |
| `seed/` | Deterministic seed generator |
| `web/src/pages/` | One file per screen |
| `web/src/components/` | Shared UI pieces |
| `web/src/lib/` | API client, auth, hooks, formatting |
| `tests/` | Unit and API tests |
| `docs/` | Operations handbook, architecture, module guide, API reference, OpenAPI |

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for how a request flows through the system and [`docs/MODULES.md`](docs/MODULES.md) for what each module owns.

## API

- Reference: [`docs/API.md`](docs/API.md) (generated) and [`docs/openapi.yaml`](docs/openapi.yaml) (OpenAPI 3). Roles per API group: [`docs/ROLES.md`](docs/ROLES.md). Error codes: [`docs/ERRORS.md`](docs/ERRORS.md).
- Regenerate both after adding or changing a route: `node scripts/build-openapi.mjs && node scripts/build-api-md.mjs && node scripts/build-roles-md.mjs && node scripts/build-errors-md.mjs`. A test fails when a route is not documented.

## Useful scripts

| Command | What |
| --- | --- |
| `node seed/build.js --size test --today 2026-12-09 --out /tmp/x.db` | Seed a small database for a fixed day |
| `node scripts/list-routes.mjs` | Every route the app registers |
| `node scripts/smoke-ui.mjs http://localhost:3000` | Opens every screen as several roles and reports console errors |
| `node scripts/lm-admin.mjs` | Admin command line: users, passwords, lockouts, jobs, backups |
| `npm run e2e` | Browser journeys with Playwright |

More: [`docs/TESTING.md`](docs/TESTING.md), [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md), [`docs/USER-GUIDE.md`](docs/USER-GUIDE.md), [`examples/`](examples/) (booking with an API key, a webhook receiver).
