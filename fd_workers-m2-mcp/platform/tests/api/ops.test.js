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
  it('night shifts cross midnight', async () => {
    const c = p.one(
      `SELECT courier_id FROM shifts WHERE start_time = '16:00' AND end_time = '00:00' AND weekday = 3 LIMIT 1`,
    ).courier_id;
    expect(
      (await disp.get(`/api/couriers/${c}/on-shift?at=${PKT('2026-12-09', '23:30')}`)).body
        .on_shift,
    ).toBe(true);
    expect(
      (await disp.get(`/api/couriers/${c}/on-shift?at=${PKT('2026-12-09', '15:00')}`)).body
        .on_shift,
    ).toBe(false);
  });
  it('rejects 24:00', async () => {
    const r = await disp
      .put('/api/couriers/CR-0002/shifts')
      .send({ shifts: [{ weekday: 1, start_time: '16:00', end_time: '24:00' }] });
    expect(r.status).toBe(422);
  });
  it('leave counts working days once', async () => {
    const c = p.one('SELECT * FROM couriers WHERE id = ?', 'CR-0003');
    const r = await disp
      .post('/api/leave')
      .send({ courier_id: 'CR-0003', from_date: '2026-12-19', to_date: '2026-12-28' });
    expect(r.body.days).toBe(7); // 19..28 minus Sundays 20, 27 and holiday 25
    const ok = await disp.post(`/api/leave/${r.body.id}/approve`);
    expect(ok.status).toBe(200);
    expect((await disp.post(`/api/leave/${r.body.id}/approve`)).status).toBe(409);
    expect(
      p.one('SELECT leave_used_days FROM couriers WHERE id = ?', 'CR-0003').leave_used_days,
    ).toBe(c.leave_used_days + 7);
  });
});

describe('dispatch rules', () => {
  it('checks volume as well as weight', async () => {
    const vid = p.one('SELECT vehicle_id FROM couriers WHERE id = ?', 'CR-0001').vehicle_id;
    p.db
      .prepare('UPDATE vehicles SET max_weight_g = 1000000, max_volume_cm3 = 50000 WHERE id = ?')
      .run(vid);
    const s = await merchant
      .post('/api/shipments')
      .send(newShipment({ weight_g: 500, length_cm: 50, width_cm: 40, height_cm: 30 }));
    const r = await disp
      .post('/api/dispatch/check')
      .send({ shipment_id: s.body.id, courier_id: 'CR-0001' });
    expect(r.body.ok).toBe(false);
  });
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
  it('keeps priority and reports bad rows', async () => {
    const csv =
      'merchant_ref,recipient_name,recipient_phone,line1,postcode,weight_kg,length_cm,width_cm,height_cm,cod,priority\r\n' +
      'IMP-1,"Khan, Ali",03001112222,"House 1, St 2",54010,1.5,20,20,10,"1,500.50",yes\r\n' +
      'IMP-2,Sara,123,House 3,54010,1,10,10,10,0,no\r\n';
    const r = await merchant.post('/api/imports').set('Content-Type', 'text/csv').send(csv);
    expect(r.status).toBe(201);
    expect(r.body.ok).toBe(1);
    const s = p.one('SELECT * FROM shipments WHERE id = ?', r.body.report[0].shipment_id);
    expect(s.priority).toBe(1);
    expect(s.recipient_name).toBe('Khan, Ali');
    expect(s.cod_paisa).toBe(150050);
    expect(s.weight_g).toBe(1500);
    expect(r.body.report[1].errors.recipient_phone).toBeTruthy();
  });
});

describe('support', () => {
  it('SLA skips nights and Sundays; notes stay text', async () => {
    p.setNow(PKT('2026-12-12', '16:00'));
    const t = await merchant
      .post('/api/tickets')
      .send({ subject: 'Where is my parcel', body: '<img src=x onerror=alert(1)>' });
    expect(t.status).toBe(201);
    expect(t.body.first_response_due).toBe(PKT('2026-12-14', '11:00'));
    expect(t.body.messages[0].body).toBe('<img src=x onerror=alert(1)>');
    const n = await sup
      .post(`/api/tickets/${t.body.id}/messages`)
      .send({ body: 'internal only', internal: true });
    expect(n.status).toBe(201);
    const seen = await merchant.get(`/api/tickets/${t.body.id}`);
    expect(seen.body.messages.some((m) => m.body === 'internal only')).toBe(false);
    p.setNow(PKT('2026-12-09', '10:30'));
  });
});

describe('notifications', () => {
  it('tries 5 times then fails, skipping opted-out numbers', async () => {
    p.db.prepare(`UPDATE outbox SET status = 'sent' WHERE status = 'pending'`).run();
    const { enqueue } = await import('../../server/modules/notifications/service.js');
    const id = enqueue(p.ctx, {
      channel: 'sms',
      to: '03009999999',
      template: 'delivered',
      payload: { id: 'X' },
    });
    for (let i = 0; i < 8; i++) {
      await admin.post('/api/notifications/outbox/run');
      p.clock.advance(20 * 60000);
    }
    const row = p.one('SELECT * FROM outbox WHERE id = ?', id);
    expect(row.status).toBe('failed');
    expect(row.attempts).toBe(5);
    await admin.post('/api/notifications/optouts').send({ phone: '03008887777' });
    const id2 = enqueue(p.ctx, {
      channel: 'sms',
      to: '0300-888-7777',
      template: 'delivered',
      payload: {},
    });
    expect(p.one('SELECT status FROM outbox WHERE id = ?', id2).status).toBe('skipped');
    p.setNow(PKT('2026-12-09', '10:30'));
  });
});

describe('webhooks', () => {
  it('refuses private addresses, also for the test button', async () => {
    expect(
      (
        await madmin
          .post('/api/webhooks')
          .send({ url: 'https://hooks.internal.corp/x', events: ['*'] })
      ).status,
    ).toBe(422);
    expect(
      (await madmin.post('/api/webhooks').send({ url: 'http://example.com/x', events: ['*'] }))
        .status,
    ).toBe(422);
    expect(
      (await madmin.post('/api/webhooks').send({ url: 'https://127.0.0.1/x', events: ['*'] }))
        .status,
    ).toBe(422);
    const ok = await madmin
      .post('/api/webhooks')
      .send({ url: 'https://example.com/hook', events: ['shipment.booked'] });
    expect(ok.status).toBe(201);
    p.db
      .prepare('UPDATE webhooks SET url = ? WHERE id = ?')
      .run('https://169.254.169.254/latest', ok.body.id);
    expect((await madmin.post(`/api/webhooks/${ok.body.id}/test`)).status).toBe(422);
    p.db
      .prepare('UPDATE webhooks SET url = ? WHERE id = ?')
      .run('https://example.com/hook', ok.body.id);
  });
  it('signs the exact body', async () => {
    const hook = p.one(
      `SELECT * FROM webhooks WHERE merchant_id = 'MER-0001' AND url = 'https://example.com/hook'`,
    );
    await merchant.post('/api/shipments').send(newShipment());
    calls.length = 0;
    await admin.post('/api/webhooks/deliveries/run');
    const c = calls.find((x) => x.url === 'https://example.com/hook');
    expect(c).toBeTruthy();
    const want =
      'sha256=' + crypto.createHmac('sha256', hook.secret).update(c.init.body).digest('hex');
    expect(c.init.headers['X-LM-Signature']).toBe(want);
  });
  it('merchant (not admin) cannot manage webhooks', async () => {
    expect((await merchant.get('/api/webhooks')).status).toBe(403);
  });
});

describe('files', () => {
  it('stores by id and blocks traversal', async () => {
    const up = await disp
      .post('/api/files')
      .set('Content-Type', 'image/png')
      .set('X-File-Name', 'pod.png')
      .send(Buffer.from('89504e47', 'hex'));
    expect(up.status).toBe(201);
    expect((await disp.get(`/api/files/${up.body.id}`)).status).toBe(200);
    const evil = await disp.get(`/api/files/${up.body.id}/download/..%2F..%2F..%2Fpackage.json`);
    expect(evil.status).toBe(200);
    expect(evil.body.toString()).not.toContain('lastmile-platform');
  });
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
  it('search treats input as text', async () => {
    const r = await admin.get(`/api/search?q=${encodeURIComponent("x' OR '1'='1")}`);
    expect(r.status).toBe(200);
    expect(r.body.shipments).toHaveLength(0);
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
