// Screenshots of key screens: node scripts/screens.mjs <base> <outdir> [email]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [BASE, OUT, EMAIL = 'admin@lastmile.pk'] = process.argv.slice(2);
const shots = (process.env.SHOTS ?? '/,/shipments,/dispatch,/shipments/SHP-000010').split(',');
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1360, height: 860 } });
await p.goto(`${BASE}/login`);
await p.fill('input[type=email]', EMAIL);
await p.fill('input[type=password]', 'Password123!');
await p.click('button.primary');
await p.waitForURL((u) => !u.pathname.startsWith('/login'));
for (const s of shots) {
  await p.goto(BASE + s);
  await p.waitForLoadState('networkidle');
  await p.screenshot({ path: `${OUT}/${s.replace(/\W+/g, '_') || 'home'}.png` });
}
await b.close();
