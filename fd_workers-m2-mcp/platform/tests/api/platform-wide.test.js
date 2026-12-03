// Checks that apply across the whole platform: every job runs, every list pages stably,
// caches follow the data, CSV exports quote awkward fields.
import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, PKT, NOW } from '../helpers.js';
import { JOBS, runJob } from '../../server/modules/jobs/service.js';

let p, admin, fin, disp, sup, merchant;
beforeAll(async () => {
  p = await platform();
  admin = await p.as('admin');
  fin = await p.as('finance');
  disp = await p.as('dispatch');
  sup = await p.as('support');
  merchant = await p.as('khaadi01@merchant.pk');
});

describe('scheduled jobs', () => {
  it.each(Object.keys(JOBS))('%s runs without failing', async (name) => {
    p.setNow(PKT('2026-12-14', '10:00'));
    const r = await runJob(p.ctx, name, 'manual');
    expect(r.status, r.error).toBe('ok');
    p.setNow(NOW);
  });
  it('a job cannot run twice at the same time', async () => {
    const slow = {
      label: 'slow',
      every: 'minute',
      run: () => new Promise((ok) => setTimeout(() => ok({}), 50)),
    };
    JOBS.__slow = slow;
    const first = runJob(p.ctx, '__slow');
    await expect(runJob(p.ctx, '__slow')).rejects.toThrow(/already running/);
    await first;
    delete JOBS.__slow;
  });
});

describe('every list pages without repeats', () => {
  const lists = [
    ['admin', '/api/shipments?sort=status'],
    ['admin', '/api/shipments?sort=-cod_paisa'],
    ['admin', '/api/shipments?sort=zone'],
    ['admin', '/api/merchants'],
    ['dispatch', '/api/couriers?sort=-rating'],
    ['finance', '/api/invoices?sort=total_paisa'],
    ['support', '/api/tickets?status=open,pending,resolved,closed&sort=priority'],
    ['admin', '/api/audit'],
    ['dispatch', '/api/pickups?sort=zone'],
    ['admin', '/api/notifications/outbox'],
  ];
  it.each(lists)('%s %s', async (who, url) => {
    const a = { admin, dispatch: disp, finance: fin, support: sup }[who];
    const seen = new Set();
    let total = 0;
    for (let page = 1; page <= 5; page++) {
      const r = await a.get(`${url}${url.includes('?') ? '&' : '?'}per_page=20&page=${page}`);
      expect(r.status).toBe(200);
      total = r.body.total;
      for (const x of r.body.items) {
        const key = x.id ?? `${x.at}-${x.action}`;
        expect(seen.has(key), `${key} repeated on page ${page}`).toBe(false);
        seen.add(key);
      }
    }
    expect(seen.size).toBe(Math.min(100, total));
  });
});

describe('caches follow the data', () => {
  it('a new rate card version reprices new bookings at once', async () => {
    const before = (
      await merchant
        .post('/api/rate-cards/quote')
        .send({ zone: 'south', weight_g: 400, length_cm: 10, width_cm: 10, height_cm: 10 })
    ).body;
    const card = (await fin.get('/api/rate-cards/merchant/MER-0001')).body;
    const v = (await fin.get(`/api/rate-cards/versions/${card.versions[0].id}`)).body;
    await fin
      .post('/api/rate-cards/merchant/MER-0001/versions')
      .send({
        ...v,
        id: undefined,
        version: undefined,
        rate_card_id: undefined,
        merchant_id: undefined,
        created_by: undefined,
        created_at: undefined,
        effective_from: '2026-12-09',
        bands: v.bands.map((b) => ({ ...b, price_paisa: b.price_paisa + 777 })),
      });
    const after = (
      await merchant
        .post('/api/rate-cards/quote')
        .send({ zone: 'south', weight_g: 400, length_cm: 10, width_cm: 10, height_cm: 10 })
    ).body;
    expect(after.base).toBe(before.base + 777);
  });
  it('settings and holidays take effect without a restart', async () => {
    await admin.post('/api/holidays').send({ date: '2026-12-11', name: 'Test' });
    p.setNow(PKT('2026-12-10', '13:00'));
    expect((await merchant.post('/api/shipments').send(newShipment())).body.promised_date).toBe(
      '2026-12-12',
    );
    await admin.delete('/api/holidays/2026-12-11');
    expect((await merchant.post('/api/shipments').send(newShipment())).body.promised_date).toBe(
      '2026-12-11',
    );
    p.setNow(NOW);
  });
});

describe('CSV exports quote awkward fields', () => {
  it('commas, quotes and line breaks survive a round trip', async () => {
    const { parseCsv } = await import('../../server/lib/csv.js');
    const s = (
      await merchant
        .post('/api/shipments')
        .send(newShipment({ recipient_name: 'Khan, "Junior"', line1: 'Flat 1,\nBlock 2' }))
    ).body;
    const r = await disp.get(`/api/reports/shipments.csv?q=${s.id}`);
    const rows = parseCsv(r.text);
    const header = rows[0];
    const row = rows.find((x) => x[0] === s.id);
    expect(row[header.indexOf('recipient_name')]).toBe('Khan, "Junior"');
    expect(row[header.indexOf('line1')]).toBe('Flat 1,\nBlock 2');
    expect(row).toHaveLength(header.length);
  });
});

describe('public endpoints stay public and small', () => {
  it.each(['/health', '/api/public/prices', '/api/track/AAAAAAAAAAAAAAAA'])(
    '%s needs no sign-in',
    async (url) => {
      const r = await p.anon().get(url);
      expect([200, 404]).toContain(r.status);
      expect(r.status).not.toBe(401);
    },
  );
  it.each([
    '/api/shipments',
    '/api/merchants',
    '/api/invoices',
    '/api/users',
    '/api/audit',
    '/api/dashboard',
  ])('%s needs sign-in', async (url) => {
    expect((await p.anon().get(url)).status).toBe(401);
  });
});
