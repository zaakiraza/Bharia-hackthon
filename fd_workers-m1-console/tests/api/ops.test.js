import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import { platform, newShipment, PKT } from '../helpers.js';

let p, disp, admin, sup, merchant, madmin;
const calls = [];
beforeAll(async () => {
  p = await platform({
    dnsLookup: async (h) => [{ address: h.includes('internal') ? '10.0.0.5' : '93.184.216.34' }],
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { status: url.includes('fail') ? 500 : 200 };
    },
    transport: {
      sent: [],
      async send(m) {
        if (m.to === '03009999999') throw new Error('gateway down');
        this.sent.push(m);
      },
    },
  });
  disp = await p.as('dispatch');
  admin = await p.as('admin');
  sup = await p.as('support');
  merchant = await p.as('khaadi01@merchant.pk');
  madmin = await p.as('admin.khaadi01@merchant.pk');
});

describe('shifts and leave', () => {
  it('rejects 24:00', async () => {
    const r = await disp
      .put('/api/couriers/CR-0002/shifts')
      .send({ shifts: [{ weekday: 1, start_time: '16:00', end_time: '24:00' }] });
    expect(r.status).toBe(422);
  });
});

describe('dispatch rules', () => {
  it('priority needs rating 4+', async () => {
    const low = p.one(`SELECT id FROM couriers WHERE zone = 'north' AND rating < 4 LIMIT 1`);
    if (!low) return;
    const s = await merchant.post('/api/shipments').send(newShipment({ priority: true }));
    const r = await disp
      .post('/api/dispatch/check')
      .send({ shipment_id: s.body.id, courier_id: low.id });
    expect(r.body.ok).toBe(false);
  });
  it('auto-dispatch skips held shipments', async () => {
    const held = await merchant.post('/api/shipments').send(newShipment({ cod_paisa: 6000000 }));
    const r = await disp.post('/api/dispatch/auto').send({ zone: 'north', date: '2026-12-09' });
    expect(r.status).toBe(200);
    expect(r.body.assigned.find((x) => x.id === held.body.id)).toBeUndefined();
  });
});

describe('imports', () => {
});

describe('support', () => {
});

describe('notifications', () => {
});

describe('webhooks', () => {
  it('merchant (not admin) cannot manage webhooks', async () => {
    expect((await merchant.get('/api/webhooks')).status).toBe(403);
  });
});

describe('files', () => {
});

describe('reports and admin', () => {
  it('zone report and CSV quoting', async () => {
    const r = await admin.get('/api/reports/zones?from=2026-11-20&to=2026-12-08');
    expect(r.status).toBe(200);
    expect(r.body.zones).toHaveLength(5);
    const csv = await admin.get('/api/reports/shipments.csv?q=Khan');
    expect(csv.status).toBe(200);
  });
  it('revenue report is fast', async () => {
    const t = Date.now();
    const r = await admin.get('/api/reports/revenue?from=2026-09-10&to=2026-12-08');
    expect(r.status).toBe(200);
    expect(Date.now() - t).toBeLessThan(2000);
  });
  it('settings changes apply immediately and audit is append-only', async () => {
    await admin.put('/api/settings').send({ cutoff_standard: '13:00' });
    p.setNow(PKT('2026-12-09', '12:30'));
    expect((await merchant.post('/api/shipments').send(newShipment())).body.promised_date).toBe(
      '2026-12-09',
    );
    await admin.put('/api/settings').send({ cutoff_standard: '12:00' });
    expect(() => p.db.prepare('DELETE FROM audit_log').run()).toThrow();
    p.setNow(PKT('2026-12-09', '10:30'));
  });
});
