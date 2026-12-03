// Lists every route the app registers (method and full path): node scripts/list-routes.mjs
import express from 'express';
import { openDb, migrate } from '../server/lib/db.js';

const mounts = new Map();
const origUse = express.application.use;
express.application.use = function patchedUse(path, ...handlers) {
  if (typeof path === 'string')
    for (const h of handlers) if (h?.stack) mounts.set(h, (mounts.get(h) ?? []).concat(path));
  return origUse.call(this, path, ...handlers);
};

export async function listRoutes() {
  const { createApp } = await import('../server/app.js');
  const db = openDb(':memory:');
  migrate(db);
  const app = createApp({ db, config: { storageDir: '/tmp/lm-routes', log: { error() {} } } });
  const out = [];
  const routeOf = (stack, prefix) => {
    for (const layer of stack) {
      if (layer.route)
        for (const m of Object.keys(layer.route.methods))
          out.push({
            method: m.toUpperCase(),
            path: prefix + (layer.route.path === '/' ? '' : layer.route.path),
          });
    }
  };
  for (const layer of app.router.stack) {
    if (layer.route) routeOf([layer], '');
    else if (mounts.has(layer.handle))
      for (const p of mounts.get(layer.handle)) routeOf(layer.handle.stack, p);
  }
  const seen = new Set();
  return out
    .filter(
      (r) =>
        (r.path.startsWith('/api') || r.path === '/health') &&
        !seen.has(`${r.method} ${r.path}`) &&
        seen.add(`${r.method} ${r.path}`),
    )
    .map((r) => ({ ...r, path: r.path || '/' }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = await listRoutes();
  for (const x of r) console.log(x.method.padEnd(7), x.path);
  console.log(r.length, 'routes');
}
