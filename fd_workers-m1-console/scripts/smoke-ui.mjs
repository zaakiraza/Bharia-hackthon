// Visits every screen as several roles and reports console errors and failed API calls.
// node scripts/smoke-ui.mjs http://localhost:3000
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.argv[2] ?? 'http://localhost:3000';
const PAGES = {
  'admin@lastmile.pk': [
    '/',
    '/shipments',
    '/shipments?status=delivered&zone=north',
    '/shipments/new',
    '/imports',
    '/dispatch',
    '/routes',
    '/returns',
    '/couriers',
    '/couriers/CR-0001',
    '/couriers/CR-0001/shifts',
    '/couriers/CR-0001/pay',
    '/vehicles',
    '/shifts',
    '/merchants',
    '/merchants/MER-0001',
    '/merchants/MER-0001/rates',
    '/merchants/MER-0001/invoices',
    '/merchants/MER-0001/api',
    '/merchants/MER-0001/webhooks',
    '/merchants/MER-0001/emails',
    '/invoices',
    '/invoices?view=ageing',
    '/cod',
    '/payouts',
    '/reports',
    '/reports/on-time',
    '/reports/revenue',
    '/reports/cod',
    '/tickets',
    '/notifications',
    '/notifications?view=templates',
    '/users',
    '/users/USR-00003',
    '/settings',
    '/settings/holidays',
    '/settings/flags',
    '/audit',
    '/pickups',
    '/pickups?view=list',
    '/claims',
    '/settlements',
    '/addresses',
    '/zones',
    '/settings/jobs',
    '/settings/health',
    '/settings/dispatch',
    '/quality?view=attendance', '/reports/revenue',
    '/routes/RT-00001',
    '/couriers/CR-0001/documents',
    '/shipments?tag=vip',
    '/depot',
    '/exceptions',
    '/exceptions?status=resolved',
    '/quality',
    '/quality?view=feedback',
    '/cash',
    '/cash?view=deposits',
    '/fleet',
    '/fleet?view=fuel',
    '/applications',
    '/applications/APP-00001',
    '/analytics',
    '/reports/failures',
    '/reports/couriers',
    '/reports/pickups',
    '/return-requests',
    '/calls',
    '/calls?view=callbacks',
    '/price-calculator',
    '/shipments/SHP-000010/comments',
    '/tickets/TCK-00001',
    '/profile',
    '/shipments/SHP-000010',
    '/shipments/SHP-000010/timeline',
    '/shipments/SHP-000010/billing',
  ],
  'khaadi01@merchant.pk': [
    '/',
    '/shipments',
    '/invoices',
    '/tickets',
    '/returns',
    '/shipments/new',
  ],
  'admin.khaadi01@merchant.pk': ['/developers', '/analytics', '/team', '/profile'],
  'courier.north@lastmile.pk': ['/', '/my-day', '/routes', '/shifts', '/pickups'],
};
const browser = await chromium.launch();
let problems = 0;
for (const [email, pages] of Object.entries(PAGES)) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errs = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('response', (r) => {
    if (r.url().includes('/api/') && r.status() >= 500) errs.push(`${r.status()} ${r.url()}`);
  });
  await page.goto(`${BASE}/login`);
  await page.fill('input[type=email]', email);
  await page.fill('input[type=password]', 'Password123!');
  await page.click('button.primary');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  for (const p of pages) {
    errs.length = 0;
    await page.goto(`${BASE}${p}`);
    await page.waitForLoadState('networkidle');
    const h1 = await page
      .locator('h1')
      .first()
      .textContent()
      .catch(() => '(no h1)');
    const errBox = await page.locator('.error').allTextContents();
    const bad = errs.length || errBox.length;
    if (bad) problems++;
    console.log(
      `${bad ? 'FAIL' : 'ok  '} ${email.padEnd(28)} ${p.padEnd(40)} ${h1}${bad ? `\n      ${[...errs, ...errBox].join('\n      ')}` : ''}`,
    );
  }
  await ctx.close();
}
await browser.close();
console.log(problems ? `${problems} pages with problems` : 'all pages clean');
process.exit(problems ? 1 : 0);
