// Builds one route on a running server so the route screens have data: node scripts/demo-route.mjs <base>
const BASE = process.argv[2] ?? 'http://localhost:3000';
const j = async (path, opts = {}, token) => {
  const r = await fetch(BASE + path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  return r.json();
};
const login = await j('/api/auth/login', {
  method: 'POST',
  body: JSON.stringify({ email: 'dispatch@lastmile.pk', password: 'Password123!' }),
});
const t = login.access_token;
const board = await j('/api/dispatch/board?zone=north', {}, t);
const courier =
  board.couriers.find((c) => c.works_today && c.load.stops > 0) ??
  board.couriers.find((c) => c.works_today);
for (const s of board.unassigned.filter((x) => !x.on_hold).slice(0, 6))
  await j(
    '/api/dispatch/assign',
    { method: 'POST', body: JSON.stringify({ shipment_id: s.id, courier_id: courier.id }) },
    t,
  );
const route = await j(
  '/api/routes/build',
  { method: 'POST', body: JSON.stringify({ courier_id: courier.id, date: board.date }) },
  t,
);
console.log(route.id ?? JSON.stringify(route));
