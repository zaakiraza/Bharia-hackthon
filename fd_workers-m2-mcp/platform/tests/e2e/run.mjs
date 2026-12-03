// End-to-end browser tests. Starts the platform on a fresh seeded database, runs every journey in
// tests/e2e/*.e2e.mjs with Playwright and prints a summary. Usage: npm run e2e [-- --headed]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..', '..');
const tokens = new Map();
const PORT = 3950 + Math.floor(Math.random() * 40);
const BASE = `http://localhost:${PORT}`;

async function waitFor(url, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${url} did not come up`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-e2e-'));
const db = path.join(dir, 'e2e.db');
const env = {
  ...process.env,
  PORT: String(PORT),
  LM_DB: db,
  LM_SEED_SIZE: 'test',
  LM_SCHEDULER: 'off',
};
if (!fs.existsSync(path.join(ROOT, 'web', 'dist', 'index.html'))) {
  console.log('Building the web app first…');
  await new Promise((ok, bad) =>
    spawn('npx', ['vite', 'build'], { cwd: ROOT, stdio: 'inherit' }).on('exit', (c) =>
      c ? bad(new Error('build failed')) : ok(),
    ),
  );
}
const server = spawn('node', ['server/index.js'], {
  cwd: ROOT,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));

const results = [];
try {
  await waitFor(`${BASE}/health`);
  const browser = await chromium.launch({ headless: !process.argv.includes('--headed') });
  const files = fs
    .readdirSync(HERE)
    .filter((f) => f.endsWith('.e2e.mjs'))
    .sort();
  for (const f of files) {
    const mod = await import(path.join(HERE, f));
    for (const [name, fn] of Object.entries(mod.tests)) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const t = Date.now();
      try {
        await fn({
          page,
          base: BASE,
          login: (email) => login(page, BASE, email),
          api: (p, o) => api(BASE, p, o),
        });
        if (errors.length) throw new Error(`page errors: ${errors.join('; ')}`);
        results.push({ name: `${f}: ${name}`, ok: true, ms: Date.now() - t });
      } catch (e) {
        results.push({
          name: `${f}: ${name}`,
          ok: false,
          ms: Date.now() - t,
          error: e.message.split('\n')[0],
        });
      }
      await context.close();
    }
  }
  await browser.close();
} finally {
  server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}

for (const r of results)
  console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name} (${r.ms} ms)${r.ok ? '' : `\n     ${r.error}`}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
if (failed && process.env.E2E_SHOW_SERVER_LOG) console.log(serverLog);
process.exit(failed ? 1 : 0);

export async function login(page, base, email) {
  await page.goto(`${base}/login`);
  await page.fill('input[type=email]', email);
  await page.fill('input[type=password]', 'Password123!');
  await page.click('button.primary');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

export async function api(base, p, { method = 'GET', body, as = 'admin@lastmile.pk' } = {}) {
  if (!tokens.has(as)) {
    const l = await (
      await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: as, password: 'Password123!' }),
      })
    ).json();
    tokens.set(as, l.access_token);
  }
  const r = await fetch(`${base}/api${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.get(as)}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return r.status === 204 ? null : r.json();
}
