import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, PKT, NOW } from '../helpers.js';

let p, merchant, fin, disp, courier, admin;
beforeAll(async () => {
  p = await platform();
  merchant = await p.as('khaadi01@merchant.pk');
  fin = await p.as('finance');
  disp = await p.as('dispatch');
  admin = await p.as('admin');
  courier = await p.as('courier.north@lastmile.pk');
});

describe('invoice disputes', () => {
  const recentLine = () =>
    p.one(`SELECT l.* FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.merchant_id = 'MER-0001' AND i.status = 'issued'
      AND i.paid_paisa = 0 AND i.issue_date >= '2026-11-30' AND l.id NOT IN (SELECT line_id FROM invoice_disputes) ORDER BY l.id LIMIT 1`);
  it('dispute opens a billing ticket; once per line; within 15 days', async () => {
    const line = recentLine();
    const d = await merchant
      .post('/api/disputes')
      .send({ line_id: line.id, reason: 'This parcel was returned, not delivered' });
    expect(d.status).toBe(201);
    expect(p.one('SELECT category FROM tickets WHERE id = ?', d.body.ticket_id).category).toBe(
      'billing',
    );
    expect(
      (
        await merchant
          .post('/api/disputes')
          .send({ line_id: line.id, reason: 'Second time trying this' })
      ).status,
    ).toBe(409);
    const old = p.one(
      `SELECT l.id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.merchant_id = 'MER-0001' AND i.issue_date < '2026-11-20' LIMIT 1`,
    );
    if (old)
      expect(
        (
          await merchant
            .post('/api/disputes')
            .send({ line_id: old.id, reason: 'Too late to dispute this' })
        ).status,
      ).toBe(409);
    const theirs = p.one(
      `SELECT l.id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.merchant_id != 'MER-0001' LIMIT 1`,
    );
    expect(
      (
        await merchant
          .post('/api/disputes')
          .send({ line_id: theirs.id, reason: 'Not my invoice at all' })
      ).status,
    ).toBe(403);
  });
  it('an open dispute stops the invoice from being overdue', async () => {
    const d = p.one(`SELECT * FROM invoice_disputes WHERE status = 'open' LIMIT 1`);
    const inv = p.one('SELECT * FROM invoices WHERE id = ?', d.invoice_id);
    p.setNow(PKT(inv.due_date, '12:00').replace(/T.*/, 'T19:30:00.000Z'));
    const r = await fin.get(`/api/invoices/${inv.id}`);
    expect(r.body.disputed).toBe(true);
    expect(r.body.overdue).toBe(false);
    p.setNow(NOW);
  });
  it('accept issues a credit note up to the line; decline needs a reason', async () => {
    const d = p.one(
      `SELECT d.*, l.total_paisa FROM invoice_disputes d JOIN invoice_lines l ON l.id = d.line_id WHERE d.status = 'open' LIMIT 1`,
    );
    expect(
      (
        await fin
          .post(`/api/disputes/${d.id}/decide`)
          .send({ accept: true, amount_paisa: d.total_paisa + 1 })
      ).status,
    ).toBe(400);
    const before = p.one(
      'SELECT credited_paisa FROM invoices WHERE id = ?',
      d.invoice_id,
    ).credited_paisa;
    const ok = await fin
      .post(`/api/disputes/${d.id}/decide`)
      .send({ accept: true, note: 'Returned parcel' });
    expect(ok.body.status).toBe('accepted');
    expect(
      p.one('SELECT credited_paisa FROM invoices WHERE id = ?', d.invoice_id).credited_paisa,
    ).toBe(before + d.total_paisa);
    expect(p.one('SELECT status FROM tickets WHERE id = ?', d.ticket_id).status).toBe('resolved');
    expect(
      (await fin.post(`/api/disputes/${d.id}/decide`).send({ accept: false, note: 'x' })).status,
    ).toBe(409);
    const line = recentLine();
    if (line) {
      const d2 = (
        await merchant
          .post('/api/disputes')
          .send({ line_id: line.id, reason: 'Weight looks wrong to us' })
      ).body;
      expect((await fin.post(`/api/disputes/${d2.id}/decide`).send({ accept: false })).status).toBe(
        400,
      );
      expect(
        (
          await fin
            .post(`/api/disputes/${d2.id}/decide`)
            .send({ accept: false, note: 'Weight confirmed at the depot' })
        ).body.status,
      ).toBe('declined');
    }
    expect(
      (await merchant.get('/api/disputes')).body.every((x) => x.merchant_id === 'MER-0001'),
    ).toBe(true);
  });
});

describe('attendance', () => {
  it('check-in on time, late, once per shift; absences count', async () => {
    const me = p.one(
      `SELECT courier_id FROM users WHERE email = 'courier.north@lastmile.pk'`,
    ).courier_id;
    const shift = p.one('SELECT * FROM shifts WHERE courier_id = ? AND weekday = 4', me);
    if (!shift) return;
    p.setNow(PKT('2026-12-10', shift.start_time));
    p.clock.advance(20 * 60000);
    const r = await courier.post('/api/attendance/check-in');
    expect(r.status).toBe(201);
    expect(r.body.late).toBe(true);
    expect(r.body.late_minutes).toBe(20);
    expect((await courier.post('/api/attendance/check-in')).status).toBe(409);
    expect((await courier.post('/api/attendance/check-out')).body.check_out_at).toBeTruthy();
    p.setNow(PKT('2026-12-13', '10:00'));
    expect((await courier.post('/api/attendance/check-in')).status).toBe(422);
    const rep = await disp.get('/api/attendance/report?week_start=2026-12-07&zone=north');
    const row = rep.body.couriers.find((c) => c.courier_id === me);
    expect(row.late).toBe(1);
    expect(row.absent).toBeGreaterThan(0);
    p.setNow(NOW);
  });
});

describe('route handover', () => {
  it('moves only stops still out for delivery to another courier', async () => {
    const north = p
      .all(
        `SELECT c.id FROM couriers c JOIN shifts s ON s.courier_id = c.id AND s.weekday = 3 WHERE c.zone = 'north' AND c.status = 'active' ORDER BY c.rating DESC, c.id`,
      )
      .map((x) => x.id);
    const [from, to] = north;
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const s = (await merchant.post('/api/shipments').send(newShipment())).body;
      await disp.post('/api/dispatch/assign').send({ shipment_id: s.id, courier_id: from });
      ids.push(s.id);
    }
    const route = (
      await disp.post('/api/routes/build').send({ courier_id: from, date: '2026-12-09' })
    ).body;
    await disp.post(`/api/routes/${route.id}/start`);
    const otp = p.one('SELECT otp FROM shipments WHERE id = ?', ids[0]).otp;
    await disp.post(`/api/pod/${ids[0]}/deliver`).send({ otp });
    const r = await disp
      .post(`/api/routes/${route.id}/handover`)
      .send({ courier_id: to, reason: 'Bike broke down' });
    expect(r.status).toBe(200);
    expect(r.body.moved).toContain(ids[1]);
    expect(r.body.moved).not.toContain(ids[0]);
    expect(p.one('SELECT courier_id FROM shipments WHERE id = ?', ids[1]).courier_id).toBe(to);
    expect(p.one('SELECT courier_id FROM shipments WHERE id = ?', ids[0]).courier_id).toBe(from);
    expect(
      (
        await disp
          .post(`/api/routes/${route.id}/handover`)
          .send({ courier_id: to, reason: 'Again' })
      ).status,
    ).toBe(409);
    const south = p.one(`SELECT id FROM couriers WHERE zone = 'south' LIMIT 1`).id;
    expect(south).toBeTruthy();
  });
});
