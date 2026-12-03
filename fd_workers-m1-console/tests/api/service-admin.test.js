import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, PKT, NOW } from '../helpers.js';

let p, sup, admin, fin, merchant, disp;
beforeAll(async () => {
  p = await platform();
  sup = await p.as('support');
  admin = await p.as('admin');
  fin = await p.as('finance');
  merchant = await p.as('khaadi01@merchant.pk');
  disp = await p.as('dispatch');
});

describe('call log', () => {
  it('logs calls and requires callbacks in business hours', async () => {
    const s = p.one(`SELECT id, recipient_phone FROM shipments ORDER BY id LIMIT 1`);
    const ok = await sup.post('/api/calls').send({
      direction: 'in',
      phone: s.recipient_phone,
      shipment_id: s.id,
      outcome: 'resolved',
      notes: 'Told the date',
    });
    expect(ok.status).toBe(201);
    expect(
      (
        await sup
          .post('/api/calls')
          .send({ direction: 'out', phone: s.recipient_phone, outcome: 'callback' })
      ).status,
    ).toBe(400);
    expect(
      (
        await sup.post('/api/calls').send({
          direction: 'out',
          phone: s.recipient_phone,
          outcome: 'callback',
          callback_at: PKT('2026-12-09', '19:00'),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await sup.post('/api/calls').send({
          direction: 'out',
          phone: s.recipient_phone,
          outcome: 'callback',
          callback_at: PKT('2026-12-13', '11:00'),
        })
      ).status,
    ).toBe(400);
    const cb = await sup.post('/api/calls').send({
      direction: 'out',
      phone: s.recipient_phone,
      outcome: 'callback',
      callback_at: PKT('2026-12-09', '11:00'),
    });
    expect(cb.status).toBe(201);
    p.setNow(PKT('2026-12-09', '11:05'));
    const due = await sup.get('/api/calls?callbacks=due');
    expect(due.body.items.some((x) => x.id === cb.body.id)).toBe(true);
    await sup.post(`/api/calls/${cb.body.id}/callback-done`);
    expect(
      (await sup.get('/api/calls?callbacks=due')).body.items.some((x) => x.id === cb.body.id),
    ).toBe(false);
    expect((await sup.post(`/api/calls/${cb.body.id}/callback-done`)).status).toBe(409);
    p.setNow(NOW);
  });
  it('phone lookup shows shipments and calls', async () => {
    const s = p.one(`SELECT recipient_phone FROM shipments ORDER BY id LIMIT 1`);
    const r = await sup.get(`/api/calls/lookup?phone=${s.recipient_phone}`);
    expect(r.body.shipments.length).toBeGreaterThan(0);
    expect(r.body.calls.length).toBeGreaterThan(0);
    expect((await sup.get('/api/calls/lookup?phone=123')).status).toBe(400);
    expect((await disp.get('/api/calls')).status).toBe(403);
  });
});

describe('canned replies', () => {
  it('fills placeholders from the ticket', async () => {
    const t = p.one(
      `SELECT t.id, t.shipment_id FROM tickets t WHERE t.shipment_id IS NOT NULL LIMIT 1`,
    );
    const reply = p.one(`SELECT id FROM canned_replies WHERE title = 'Delay apology'`);
    const r = await sup.get(`/api/canned-replies/${reply.id}/render?ticket_id=${t.id}`);
    expect(r.body.body).toContain(t.shipment_id);
    expect(r.body.body).not.toContain('{{');
  });
  it('manage replies; titles are unique', async () => {
    const c = await sup
      .post('/api/canned-replies')
      .send({ title: 'Weekend', body: 'We deliver Monday to Saturday.' });
    expect(c.status).toBe(201);
    expect(
      (await sup.post('/api/canned-replies').send({ title: 'Weekend', body: 'x y' })).status,
    ).toBe(409);
    expect(
      (
        await sup
          .put(`/api/canned-replies/${c.body.id}`)
          .send({ body: 'We deliver Monday to Saturday, except holidays.' })
      ).body.body,
    ).toContain('holidays');
    expect((await sup.delete(`/api/canned-replies/${c.body.id}`)).status).toBe(204);
    expect((await merchant.get('/api/canned-replies')).status).toBe(403);
  });
});

describe('zones administration', () => {
  it('changes depot details and speed', async () => {
    const r = await admin.put('/api/zones/north').send({ avg_speed_kmh: 16 });
    expect(r.body.avg_speed_kmh).toBe(16);
    expect((await disp.put('/api/zones/north').send({ avg_speed_kmh: 30 })).status).toBe(403);
  });
  it('ranges must cover everything with no gaps or overlaps; new bookings follow', async () => {
    const base = [
      { code: 'north', from: 54000, to: 54199 },
      { code: 'south', from: 54200, to: 54399 },
      { code: 'east', from: 54400, to: 54599 },
      { code: 'west', from: 54600, to: 54799 },
      { code: 'central', from: 54800, to: 54999 },
    ];
    const gap = base.map((x) => (x.code === 'south' ? { ...x, from: 54201 } : x));
    expect((await admin.post('/api/zones/ranges').send({ ranges: gap })).status).toBe(400);
    const overlap = base.map((x) => (x.code === 'south' ? { ...x, from: 54150 } : x));
    expect((await admin.post('/api/zones/ranges').send({ ranges: overlap })).status).toBe(400);
    const old = (await merchant.post('/api/shipments').send(newShipment({ postcode: '54150' })))
      .body;
    const moved = base.map((x) =>
      x.code === 'north' ? { ...x, to: 54099 } : x.code === 'south' ? { ...x, from: 54100 } : x,
    );
    expect((await admin.post('/api/zones/ranges').send({ ranges: moved })).status).toBe(200);
    const fresh = (await merchant.post('/api/shipments').send(newShipment({ postcode: '54150' })))
      .body;
    expect(fresh.zone).toBe('south');
    expect(p.one('SELECT zone FROM shipments WHERE id = ?', old.id).zone).toBe('north');
    await admin.post('/api/zones/ranges').send({ ranges: base });
  });
});

describe('exports and retention', () => {
  it('invoices CSV; merchants get only theirs', async () => {
    const r = await fin.get('/api/exports/invoices.csv?from=2026-09-01&to=2026-12-31');
    expect(r.headers['content-type']).toMatch(/csv/);
    const lines = r.text.trim().split('\r\n');
    expect(lines[0]).toContain('number,merchant');
    expect(lines.length - 1).toBe(
      p.one(
        `SELECT COUNT(*) n FROM invoices WHERE issue_date BETWEEN '2026-09-01' AND '2026-12-31'`,
      ).n,
    );
    const m = await merchant.get('/api/exports/invoices.csv?from=2026-09-01&to=2026-12-31');
    const code = p.one(`SELECT code FROM merchants WHERE id = 'MER-0001'`).code;
    for (const l of m.text.trim().split('\r\n').slice(1)) expect(l.split(',')[1]).toBe(code);
  });
  it('audit CSV is admin only', async () => {
    expect((await admin.get('/api/exports/audit.csv')).status).toBe(200);
    expect((await fin.get('/api/exports/audit.csv')).status).toBe(403);
    expect((await fin.get('/api/exports/settlements.csv')).status).toBe(200);
  });
  it('retention deletes old sign-ins and finished messages only', async () => {
    const { retention } = await import('../../server/modules/jobs/service.js');
    p.db
      .prepare(
        `INSERT INTO login_attempts (email, ok, at) VALUES ('x@y.pk', 0, '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    p.db
      .prepare(
        `INSERT INTO outbox (channel, to_addr, template, payload_json, status, attempts, next_attempt_at, created_at) VALUES ('sms', '03000000000', 'booked', '{}', 'sent', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    p.db
      .prepare(
        `INSERT INTO outbox (channel, to_addr, template, payload_json, status, attempts, next_attempt_at, created_at) VALUES ('sms', '03000000001', 'booked', '{}', 'pending', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    const r = retention(p.ctx);
    expect(r.logins).toBeGreaterThanOrEqual(1);
    expect(r.messages).toBeGreaterThanOrEqual(1);
    expect(p.one(`SELECT COUNT(*) n FROM outbox WHERE to_addr = '03000000001'`).n).toBe(1);
  });
});

describe('holiday import', () => {
  it('imports CSV lines and refuses bad ones', async () => {
    const r = await admin
      .post('/api/holidays/import')
      .set('Content-Type', 'text/csv')
      .send('date,name\r\n2027-08-14,Independence Day\r\n2027-12-25,Quaid-e-Azam Day\r\n');
    expect(r.body.imported).toBe(2);
    const bad = await admin
      .post('/api/holidays/import')
      .set('Content-Type', 'text/csv')
      .send('2027-13-40,Nope\r\n');
    expect(bad.status).toBe(400);
    expect(
      (await fin.post('/api/holidays/import').set('Content-Type', 'text/csv').send('2027-01-01,x'))
        .status,
    ).toBe(403);
  });
});
