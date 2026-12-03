# Contributing

1. Read the handbook section for the rule you are changing (`docs/OPERATIONS.md`). If the handbook says the current behaviour is right, do not change it.
2. Put business rules in the module's `service.js`, not in `routes.js` and not in the web app.
3. Money in integer paisa; percentages with `pct()`; days as PKT dates from `server/lib/time.js`.
4. Every status change of a shipment goes through `move()` in `shipments/state.js`.
5. New routes: validate input, check the role with `requireRole`, check ownership with `assertMerchantAccess` or `assertCourierAccess`, write the audit log for money, roles, rate cards, settings and states.
6. Add tests in `tests/api/` next to the module's other tests. `npm test` must pass.
7. After adding or changing a route, regenerate the API docs (`node scripts/build-openapi.mjs && node scripts/build-api-md.mjs`).
8. Format with Prettier (`npx prettier --write .`).
