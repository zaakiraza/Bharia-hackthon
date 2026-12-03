import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import { platform, newShipment, PKT, NOW } from '../helpers.js';
import { totp } from '../../server/lib/crypto.js';

let p, admin, disp, fin, sup, merchant, madmin, courier;
const calls = [];
beforeAll(async () => {
  p = await platform({
    dnsLookup: async (h) => [
      {
        address: h.startsWith('private')
          ? '192.168.1.10'
          : h.startsWith('v6')
            ? '::1'
            : '203.0.113.10',
      },
    ],
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { status: url.includes('/500') ? 500 : 204 };
    },
  });
  admin = await p.as('admin');
  disp = await p.as('dispatch');
  fin = await p.as('finance');
  sup = await p.as('support');
  merchant = await p.as('khaadi01@merchant.pk');
  madmin = await p.as('admin.khaadi01@merchant.pk');
  courier = await p.as('courier.north@lastmile.pk');
});

describe('couriers and vehicles', () => {
  it('creates a courier with a free vehicle only', async () => {
    const v = await disp
      .post('/api/vehicles')
      .send({ plate: 'lex-9001', type: 'van', max_weight_g: 900000, max_volume_cm3: 4000000 });
    expect(v.status).toBe(201);
    expect(v.body.plate).toBe('LEX-9001');
    const c = await disp
      .post('/api/couriers')
      .send({ name: 'New Rider', phone: '03331234567', zone: 'east', vehicle_id: v.body.id });
    expect(c.status).toBe(201);
    expect(c.body.leave_allowance_days).toBe(14);
    const c2 = await disp
      .post('/api/couriers')
      .send({ name: 'Second Rider', phone: '03331234568', zone: 'east', vehicle_id: v.body.id });
    expect(c2.status).toBe(409);
  });
  it('zone change is refused while the courier has open work', async () => {
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    const c = p.one(
      `SELECT c.id FROM couriers c JOIN shifts sh ON sh.courier_id = c.id AND sh.weekday = 3 WHERE c.zone = 'north' LIMIT 1`,
    ).id;
    await disp.post('/api/dispatch/assign').send({ shipment_id: s.id, courier_id: c });
    expect((await disp.patch(`/api/couriers/${c}`).send({ zone: 'south' })).status).toBe(409);
  });
  it('vehicle limits are editable; list shows the courier', async () => {
    const v = p.one('SELECT vehicle_id FROM couriers WHERE id = ?', 'CR-0002').vehicle_id;
    const r = await disp.patch(`/api/vehicles/${v}`).send({ max_volume_cm3: 150000 });
    expect(r.body.max_volume_cm3).toBe(150000);
    const list = await disp.get('/api/vehicles?per_page=100');
    expect(list.body.items.find((x) => x.id === v).courier_id).toBe('CR-0002');
  });
  it('courier detail shows load, shifts, leave; couriers read only themselves', async () => {
    const me = p.one(
      `SELECT courier_id FROM users WHERE email = 'courier.north@lastmile.pk'`,
    ).courier_id;
    const r = await courier.get(`/api/couriers/${me}`);
    expect(r.status).toBe(200);
    expect(r.body.shifts.length).toBeGreaterThan(0);
    expect((await courier.get('/api/couriers/CR-0099')).status).toBe(403);
    expect((await courier.get('/api/couriers')).status).toBe(403);
  });
  it('documents', async () => {
    const r = await disp
      .post('/api/couriers/CR-0002/documents')
      .send({ kind: 'licence', number: 'LHR-12345', expires_on: '2028-01-01' });
    expect(r.status).toBe(201);
    expect(
      (await disp.get('/api/couriers/CR-0002/documents')).body.some(
        (d) => d.number === 'LHR-12345',
      ),
    ).toBe(true);
    expect(
      (await disp.post('/api/couriers/CR-0002/documents').send({ kind: 'passport', number: 'X' }))
        .status,
    ).toBe(422);
  });
});

describe('shifts and leave rules', () => {
  it('overlapping shifts on a day are refused', async () => {
    const r = await disp.put('/api/couriers/CR-0004/shifts').send({
      shifts: [
        { weekday: 2, start_time: '09:00', end_time: '14:00' },
        { weekday: 2, start_time: '13:00', end_time: '18:00' },
      ],
    });
    expect(r.status).toBe(422);
  });
  it('split shifts are fine', async () => {
    const r = await disp.put('/api/couriers/CR-0004/shifts').send({
      shifts: [
        { weekday: 2, start_time: '08:00', end_time: '12:00' },
        { weekday: 2, start_time: '16:00', end_time: '00:00' },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(2);
  });
  it('approved leave takes the courier off shift', async () => {
    const { isOnShift } = await import('../../server/modules/shifts/service.js');
    const lv = (
      await disp
        .post('/api/leave')
        .send({ courier_id: 'CR-0005', from_date: '2026-12-21', to_date: '2026-12-21' })
    ).body;
    expect(lv.days).toBe(1);
    const before = isOnShift(p.ctx, 'CR-0005', PKT('2026-12-21', '11:00'));
    await disp.post(`/api/leave/${lv.id}/approve`);
    expect(isOnShift(p.ctx, 'CR-0005', PKT('2026-12-21', '11:00'))).toBe(false);
    expect(before).toBe(true);
  });
  it('overlapping requests and over-allowance are refused; cancelling gives days back', async () => {
    expect(
      (
        await disp
          .post('/api/leave')
          .send({ courier_id: 'CR-0005', from_date: '2026-12-21', to_date: '2026-12-22' })
      ).status,
    ).toBe(409);
    p.db.prepare('UPDATE couriers SET leave_used_days = 13 WHERE id = ?').run('CR-0006');
    const lv = (
      await disp
        .post('/api/leave')
        .send({ courier_id: 'CR-0006', from_date: '2026-12-28', to_date: '2026-12-29' })
    ).body;
    expect((await disp.post(`/api/leave/${lv.id}/approve`)).status).toBe(409);
    expect(p.one('SELECT status FROM leave_requests WHERE id = ?', lv.id).status).toBe('pending');
    const one = (
      await disp
        .post('/api/leave')
        .send({ courier_id: 'CR-0007', from_date: '2027-01-04', to_date: '2027-01-05' })
    ).body;
    const before = p.one(
      'SELECT leave_used_days FROM couriers WHERE id = ?',
      'CR-0007',
    ).leave_used_days;
    await disp.post(`/api/leave/${one.id}/approve`);
    await disp.post(`/api/leave/${one.id}/cancel`);
    expect(
      p.one('SELECT leave_used_days FROM couriers WHERE id = ?', 'CR-0007').leave_used_days,
    ).toBe(before);
  });
  it('a range of only Sundays and holidays is refused', async () => {
    expect(
      (
        await disp
          .post('/api/leave')
          .send({ courier_id: 'CR-0008', from_date: '2026-12-27', to_date: '2026-12-27' })
      ).status,
    ).toBe(422);
  });
  it('couriers request their own leave', async () => {
    const r = await courier
      .post('/api/leave')
      .send({ courier_id: 'CR-0010', from_date: '2027-01-11', to_date: '2027-01-11' });
    const me = p.one(
      `SELECT courier_id FROM users WHERE email = 'courier.north@lastmile.pk'`,
    ).courier_id;
    expect(r.body.courier_id).toBe(me);
    expect((await courier.post(`/api/leave/${r.body.id}/approve`)).status).toBe(403);
  });
});

describe('geo and holidays', () => {
  it('zone lookup by postcode', async () => {
    expect((await merchant.get('/api/zones/lookup?postcode=54650')).body.code).toBe('west');
    expect((await merchant.get('/api/zones/lookup?postcode=99999')).status).toBe(404);
    expect((await merchant.get('/api/zones')).body).toHaveLength(5);
  });
  it('address book is per merchant', async () => {
    const a = await merchant
      .post('/api/addresses')
      .send({ label: 'Shop', name: 'Ali', line1: 'Plot 1', postcode: '54420' });
    expect(a.status).toBe(201);
    expect(a.body.lat).toBeTypeOf('number');
    expect(
      (
        await merchant
          .post('/api/addresses')
          .send({ label: 'X', name: 'Y', line1: 'Z', postcode: '12345' })
      ).status,
    ).toBe(400);
    const theirs = p.one(`SELECT id FROM addresses WHERE merchant_id != 'MER-0001' LIMIT 1`);
    expect((await merchant.delete(`/api/addresses/${theirs.id}`)).status).toBe(403);
    expect(
      (await merchant.get('/api/addresses')).body.every((x) => x.merchant_id === 'MER-0001'),
    ).toBe(true);
  });
  it('a new holiday changes promised days at once', async () => {
    await admin.post('/api/holidays').send({ date: '2026-12-10', name: 'Test holiday' });
    p.setNow(PKT('2026-12-09', '13:00'));
    expect((await merchant.post('/api/shipments').send(newShipment())).body.promised_date).toBe(
      '2026-12-11',
    );
    await admin.delete('/api/holidays/2026-12-10');
    expect((await merchant.post('/api/shipments').send(newShipment())).body.promised_date).toBe(
      '2026-12-10',
    );
    expect((await disp.post('/api/holidays').send({ date: '2026-12-31', name: 'x' })).status).toBe(
      403,
    );
    p.setNow(NOW);
  });
});

describe('rate cards', () => {
  it('validates bands', async () => {
    const bands = [{ zone: 'north', max_weight_g: 500, price_paisa: 100 }];
    const r = await fin.post('/api/rate-cards/merchant/MER-0003/versions').send({
      effective_from: '2026-12-20',
      bands: [...bands, ...bands, ...bands, ...bands, ...bands],
    });
    expect(r.status).toBe(422);
    const bad = await fin.post('/api/rate-cards/merchant/MER-0003/versions').send({
      effective_from: '2026-12-20',
      bands: [{ zone: 'north', max_weight_g: 700, price_paisa: 1 }],
    });
    expect(bad.status).toBe(422);
  });
  it('a future version applies only from its date', async () => {
    const v = (await fin.get('/api/rate-cards/merchant/MER-0003')).body.versions[0];
    const detail = (await fin.get(`/api/rate-cards/versions/${v.id}`)).body;
    await fin.post('/api/rate-cards/merchant/MER-0003/versions').send({
      effective_from: '2026-12-20',
      fuel_bp: detail.fuel_bp,
      bands: detail.bands.map((b) => ({ ...b, price_paisa: b.price_paisa * 2 })),
    });
    const today = await fin.post('/api/rate-cards/quote').send({
      merchant_id: 'MER-0003',
      zone: 'east',
      weight_g: 400,
      length_cm: 10,
      width_cm: 10,
      height_cm: 10,
    });
    const later = await fin.post('/api/rate-cards/quote').send({
      merchant_id: 'MER-0003',
      date: '2026-12-21',
      zone: 'east',
      weight_g: 400,
      length_cm: 10,
      width_cm: 10,
      height_cm: 10,
    });
    expect(later.body.base).toBe(today.body.base * 2);
  });
  it('COD handling has a minimum; fragile adds a fixed fee', async () => {
    const q = (o) =>
      merchant
        .post('/api/rate-cards/quote')
        .send({ zone: 'north', weight_g: 400, length_cm: 10, width_cm: 10, height_cm: 10, ...o });
    const plain = (await q({})).body;
    const cod = (await q({ cod_paisa: 100 })).body;
    expect(cod.surcharges.cod).toBe(3000);
    const fr = (await q({ fragile: true })).body;
    expect(fr.surcharges.fragile).toBeGreaterThan(0);
    expect(plain.surcharges.cod).toBe(0);
  });
  it('merchants read only their card', async () => {
    expect((await merchant.get('/api/rate-cards/merchant/MER-0002')).status).toBe(403);
    expect(
      (await merchant.post('/api/rate-cards/merchant/MER-0001/versions').send({})).status,
    ).toBe(403);
  });
});

describe('imports', () => {
  const head =
    'merchant_ref,recipient_name,recipient_phone,line1,postcode,weight_kg,length_cm,width_cm,height_cm,cod,priority,fragile\r\n';
  it('dry run books nothing', async () => {
    const before = p.one('SELECT COUNT(*) n FROM shipments').n;
    const r = await merchant
      .post('/api/imports?dry_run=1')
      .set('Content-Type', 'text/csv')
      .send(`${head}D-1,Ali,03001234567,House 1,54010,1,10,10,10,0,no,no\r\n`);
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(1);
    expect(p.one('SELECT COUNT(*) n FROM shipments').n).toBe(before);
  });
  it('missing columns and empty files are refused', async () => {
    expect(
      (await merchant.post('/api/imports').set('Content-Type', 'text/csv').send('a,b\r\n1,2\r\n'))
        .status,
    ).toBe(400);
    expect(
      (await merchant.post('/api/imports').set('Content-Type', 'text/csv').send('')).status,
    ).toBe(400);
  });
  it('parses quoted fields, Urdu, BOM and decimal kg', async () => {
    const csv = `﻿${head.replace('\r\n', ',recipient_name_ur\r\n')}Q-1,"Raza, ""Bhai""",03001234567,"Flat 2, Block C",54810,0.75,10,10,10,"2,000",y,yes,رضا بھائی\r\n`;
    const r = await merchant.post('/api/imports').set('Content-Type', 'text/csv').send(csv);
    const s = p.one('SELECT * FROM shipments WHERE id = ?', r.body.report[0].shipment_id);
    expect(s.recipient_name).toBe('Raza, "Bhai"');
    expect(s.recipient_name_ur).toBe('رضا بھائی');
    expect(s.weight_g).toBe(750);
    expect(s.cod_paisa).toBe(200000);
    expect(s.fragile).toBe(1);
  });
  it('re-importing the same refs within 10 minutes marks duplicates', async () => {
    const csv = `${head}DUPX-1,Ali,03001234567,House 1,54010,1,10,10,10,0,no,no\r\n`;
    await merchant.post('/api/imports').set('Content-Type', 'text/csv').send(csv);
    const r = await merchant.post('/api/imports').set('Content-Type', 'text/csv').send(csv);
    expect(r.body.report[0].duplicate).toBe(true);
  });
  it('template and history', async () => {
    const t = await merchant.get('/api/imports/template.csv');
    expect(t.text.split('\r\n')[0]).toContain('recipient_name');
    const list = await merchant.get('/api/imports');
    expect(list.body.total).toBeGreaterThan(0);
    const job = await merchant.get(`/api/imports/${list.body.items[0].id}`);
    expect(Array.isArray(job.body.report)).toBe(true);
  });
});

describe('webhooks', () => {
  it('IPv6 loopback and private DNS answers are refused', async () => {
    expect(
      (await madmin.post('/api/webhooks').send({ url: 'https://v6.example.com/x', events: ['*'] }))
        .status,
    ).toBe(422);
    expect(
      (
        await madmin
          .post('/api/webhooks')
          .send({ url: 'https://private.example.com/x', events: ['*'] })
      ).status,
    ).toBe(422);
    expect(
      (
        await madmin
          .post('/api/webhooks')
          .send({ url: 'https://user:pw@example.com/x', events: ['*'] })
      ).status,
    ).toBe(422);
    expect(
      (
        await madmin
          .post('/api/webhooks')
          .send({ url: 'https://[::ffff:127.0.0.1]/x', events: ['*'] })
      ).status,
    ).toBe(422);
  });
  it('failed deliveries retry with backoff then fail after 5 tries', async () => {
    const h = (
      await madmin
        .post('/api/webhooks')
        .send({ url: 'https://hooks.example.com/500', events: ['shipment.booked'] })
    ).body;
    await merchant.post('/api/shipments').send(newShipment());
    for (let i = 0; i < 7; i++) {
      await admin.post('/api/webhooks/deliveries/run');
      p.clock.advance(20 * 60000);
    }
    const d = p.one(
      'SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY id DESC LIMIT 1',
      h.id,
    );
    expect(d.status).toBe('failed');
    expect(d.attempts).toBe(5);
    expect(d.response_code).toBe(500);
    p.setNow(NOW);
  });
  it('only subscribed events are queued; disabled hooks get nothing', async () => {
    const h = (
      await madmin
        .post('/api/webhooks')
        .send({ url: 'https://hooks.example.com/ok', events: ['shipment.delivered'] })
    ).body;
    await merchant.post('/api/shipments').send(newShipment());
    expect(p.one('SELECT COUNT(*) n FROM webhook_deliveries WHERE webhook_id = ?', h.id).n).toBe(0);
    await madmin.delete(`/api/webhooks/${h.id}`);
    expect((await madmin.get('/api/webhooks')).body.find((x) => x.id === h.id).active).toBe(false);
  });
  it('test event is signed and reports the status', async () => {
    const h = (
      await madmin
        .post('/api/webhooks')
        .send({ url: 'https://hooks.example.com/test', events: ['*'] })
    ).body;
    calls.length = 0;
    const r = await madmin.post(`/api/webhooks/${h.id}/test`);
    expect(r.body).toEqual({ ok: true, status: 204 });
    const sig =
      'sha256=' + crypto.createHmac('sha256', h.secret).update(calls[0].init.body).digest('hex');
    expect(calls[0].init.headers['X-LM-Signature']).toBe(sig);
    expect(calls[0].init.redirect).toBe('manual');
  });
});

describe('admin', () => {
  it('settings validate types and unknown keys', async () => {
    expect((await admin.put('/api/settings').send({ cutoff_standard: '25:00' })).status).toBe(400);
    expect((await admin.put('/api/settings').send({ tax_bp: 'lots' })).status).toBe(400);
    expect((await admin.put('/api/settings').send({ secret_sauce: 1 })).status).toBe(400);
    expect((await fin.put('/api/settings').send({ tax_bp: 1700 })).status).toBe(403);
  });
  it('tax change applies to new bookings immediately', async () => {
    await admin.put('/api/settings').send({ tax_bp: 1700 });
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    expect(s.tax_paisa).toBe(Math.floor(((s.total_paisa - s.tax_paisa) * 1700 + 5000) / 10000));
    await admin.put('/api/settings').send({ tax_bp: 1600 });
  });
  it('feature flags', async () => {
    const r = await admin.put('/api/flags/new_reports').send({ enabled: true });
    expect(r.body.enabled).toBe(true);
    expect((await sup.get('/api/flags')).body.find((f) => f.key === 'new_reports').enabled).toBe(
      true,
    );
    expect((await admin.put('/api/flags/nope').send({ enabled: true })).status).toBe(404);
  });
  it('audit filters and shape', async () => {
    const r = await admin.get('/api/audit?entity=settings');
    expect(r.body.items[0].after).toBeTypeOf('object');
    expect(r.body.items[0].before_json).toBeUndefined();
  });
  it('dashboard by role', async () => {
    const a = (await admin.get('/api/dashboard')).body;
    expect(a).toHaveProperty('open_tickets');
    const m = (await merchant.get('/api/dashboard')).body;
    expect(m).not.toHaveProperty('open_tickets');
    expect(m.date).toBe('2026-12-09');
  });
  it('search is scoped by role', async () => {
    const s = p.one(`SELECT recipient_name FROM shipments WHERE merchant_id = 'MER-0002' LIMIT 1`);
    const staff = await sup.get(`/api/search?q=${encodeURIComponent(s.recipient_name)}`);
    expect(staff.body.shipments.length).toBeGreaterThan(0);
    const m = await merchant.get(`/api/search?q=${encodeURIComponent(s.recipient_name)}`);
    expect(m.body.merchants).toHaveLength(0);
    expect(m.body.couriers).toHaveLength(0);
    expect((await admin.get('/api/search?q=a')).body.shipments).toHaveLength(0);
  });
});

describe('sign-in extras', () => {
  it('TOTP code lets the admin in and trusts the device', async () => {
    const code = totp('JBSWY3DPEHPK3PXP', p.clock.now().getTime());
    const r = await p.anon().post('/api/auth/login').send({
      email: 'security@lastmile.pk',
      password: 'Password123!',
      otp: code,
      device: 'dev-1',
    });
    expect(r.status).toBe(200);
    const again = await p
      .anon()
      .post('/api/auth/login')
      .send({ email: 'security@lastmile.pk', password: 'Password123!', device: 'dev-1' });
    expect(again.status).toBe(200);
    const wrong = await p.anon().post('/api/auth/login').send({
      email: 'security@lastmile.pk',
      password: 'Password123!',
      otp: '000000',
      device: 'dev-2',
    });
    expect(wrong.status).toBe(401);
  });
  it('logout ends the session', async () => {
    const l = await p.login('finance2@lastmile.pk');
    expect(
      (await p.anon().post('/api/auth/logout').set('Authorization', `Bearer ${l.access_token}`))
        .status,
    ).toBe(204);
    expect(
      (await p.anon().get('/api/auth/me').set('Authorization', `Bearer ${l.access_token}`)).status,
    ).toBe(401);
    expect(
      (await p.anon().post('/api/auth/refresh').send({ refresh_token: l.refresh_token })).status,
    ).toBe(401);
  });
  it('access tokens expire after 15 minutes', async () => {
    const l = await p.login('finance2@lastmile.pk');
    p.clock.advance(15 * 60000 + 1000);
    expect(
      (await p.anon().get('/api/auth/me').set('Authorization', `Bearer ${l.access_token}`)).status,
    ).toBe(401);
    p.setNow(NOW);
  });
  it('a tampered token is refused', async () => {
    const l = await p.login('finance2@lastmile.pk');
    const [body, sig] = l.access_token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), role: 'admin' }),
    ).toString('base64url');
    expect(
      (await p.anon().get('/api/users').set('Authorization', `Bearer ${forged}.${sig}`)).status,
    ).toBe(401);
  });
  it('reset tokens expire after 30 minutes and older links stop working', async () => {
    await p.anon().post('/api/auth/password/forgot').send({ email: 'dispatch2@lastmile.pk' });
    const first = JSON.parse(
      p.one(`SELECT payload_json FROM outbox WHERE template = 'password_reset' ORDER BY id DESC`)
        .payload_json,
    ).url.split('token=')[1];
    await p.anon().post('/api/auth/password/forgot').send({ email: 'dispatch2@lastmile.pk' });
    const second = JSON.parse(
      p.one(`SELECT payload_json FROM outbox WHERE template = 'password_reset' ORDER BY id DESC`)
        .payload_json,
    ).url.split('token=')[1];
    expect(
      (
        await p
          .anon()
          .post('/api/auth/password/reset')
          .send({ token: first, password: 'Brand-new-pass1' })
      ).status,
    ).toBe(400);
    p.clock.advance(31 * 60000);
    expect(
      (
        await p
          .anon()
          .post('/api/auth/password/reset')
          .send({ token: second, password: 'Brand-new-pass1' })
      ).status,
    ).toBe(400);
    p.setNow(NOW);
  });
  it('forgot password does not reveal whether an email exists', async () => {
    const a = await p.anon().post('/api/auth/password/forgot').send({ email: 'nobody@nowhere.pk' });
    const b = await p
      .anon()
      .post('/api/auth/password/forgot')
      .send({ email: 'support2@lastmile.pk' });
    expect(a.status).toBe(b.status);
    expect(a.body).toEqual(b.body);
  });
  it('saved filters belong to their user', async () => {
    const f = await disp
      .post('/api/auth/me/filters')
      .send({ screen: 'shipments', name: 'North COD', query: '?zone=north&cod=true' });
    expect(f.status).toBe(201);
    expect(
      (await disp.get('/api/auth/me/filters?screen=shipments')).body.some(
        (x) => x.name === 'North COD',
      ),
    ).toBe(true);
    expect(
      (await sup.get('/api/auth/me/filters?screen=shipments')).body.some(
        (x) => x.name === 'North COD',
      ),
    ).toBe(false);
    await sup.delete(`/api/auth/me/filters/${f.body.id}`);
    expect(
      (await disp.get('/api/auth/me/filters?screen=shipments')).body.some(
        (x) => x.name === 'North COD',
      ),
    ).toBe(true);
  });
});
