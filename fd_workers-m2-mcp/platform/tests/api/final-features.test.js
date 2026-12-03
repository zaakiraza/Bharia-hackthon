import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, PKT, NOW } from '../helpers.js';

let p, admin, fin, merchant, madmin;
const calls = [];
beforeAll(async () => {
  p = await platform({
    dnsLookup: async () => [{ address: '203.0.113.7' }],
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { status: 200 };
    },
  });
  admin = await p.as('admin');
  fin = await p.as('finance');
  merchant = await p.as('khaadi01@merchant.pk');
  madmin = await p.as('admin.khaadi01@merchant.pk');
});

describe('dashboard trend', () => {
  it('14 days, merchants see their own numbers', async () => {
    const all = await admin.get('/api/dashboard/trend');
    expect(all.body.to).toBe('2026-12-09');
    expect(all.body.days.length).toBeLessThanOrEqual(14);
    const mine = await merchant.get('/api/dashboard/trend');
    const total = (r) => r.body.days.reduce((t, d) => t + d.shipments, 0);
    expect(total(mine)).toBeLessThan(total(all));
    for (const d of all.body.days) expect(d.on_time).toBeLessThanOrEqual(d.delivered);
  });
});

describe('public prices', () => {
  it('standard card without signing in', async () => {
    const r = await p.anon().get('/api/public/prices');
    expect(r.status).toBe(200);
    expect(r.body.bands.length).toBe(35);
    expect(r.body.tax_bp).toBe(1600);
  });
});

describe('merchant shipment export', () => {
  it('own shipments only', async () => {
    const r = await merchant.get('/api/exports/shipments.csv?from=2026-11-01&to=2026-12-31');
    const lines = r.text.trim().split('\r\n').slice(1);
    const n = p.one(
      `SELECT COUNT(*) n FROM shipments WHERE merchant_id = 'MER-0001' AND promised_date BETWEEN '2026-11-01' AND '2026-12-31'`,
    ).n;
    expect(lines).toHaveLength(n);
    expect((await fin.get('/api/exports/shipments.csv')).status).toBe(403);
  });
});

describe('scheduled reports', () => {
  it('sends each schedule once per week', async () => {
    const { scheduledReports } = await import('../../server/modules/jobs/service.js');
    expect(
      (await fin.post('/api/exports/schedules').send({ report: 'revenue', recipients: 'bad' }))
        .status,
    ).toBe(400);
    const s = await fin
      .post('/api/exports/schedules')
      .send({ report: 'revenue', recipients: 'cfo@lastmile.pk, finance@lastmile.pk' });
    expect(s.status).toBe(201);
    p.setNow(PKT('2026-12-14', '07:45'));
    expect(scheduledReports(p.ctx).schedules).toBe(1);
    expect(scheduledReports(p.ctx).schedules).toBe(0);
    expect(p.one(`SELECT COUNT(*) n FROM outbox WHERE template = 'scheduled_report'`).n).toBe(2);
    p.setNow(NOW);
    await fin.delete(`/api/exports/schedules/${s.body.id}`);
    expect(
      (await fin.get('/api/exports/schedules')).body.find((x) => x.id === s.body.id).active,
    ).toBe(0);
  });
});

describe('webhook replay', () => {
  it('resends the same body as a new delivery', async () => {
    const h = (
      await madmin
        .post('/api/webhooks')
        .send({ url: 'https://hooks.example.com/x', events: ['shipment.booked'] })
    ).body;
    await merchant.post('/api/shipments').send(newShipment());
    await admin.post('/api/webhooks/deliveries/run');
    const d = p.one(
      'SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY id DESC LIMIT 1',
      h.id,
    );
    expect(d.status).toBe('delivered');
    const r = await madmin.post(`/api/webhooks/deliveries/${d.id}/replay`);
    expect(r.status).toBe(201);
    expect(p.one('SELECT body FROM webhook_deliveries WHERE id = ?', r.body.id).body).toBe(d.body);
    const other = await p.as(
      p.one(
        `SELECT email FROM users WHERE role = 'merchant_admin' AND merchant_id != 'MER-0001' LIMIT 1`,
      ).email,
    );
    expect((await other.post(`/api/webhooks/deliveries/${d.id}/replay`)).status).toBe(403);
  });
});
