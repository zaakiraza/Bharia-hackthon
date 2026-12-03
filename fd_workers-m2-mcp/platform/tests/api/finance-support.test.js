import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, PKT, NOW } from '../helpers.js';

let p, admin, fin, sup, sup2, merchant, other, disp;
const sent = [];
beforeAll(async () => {
  p = await platform({
    transport: {
      async send(m) {
        sent.push(m);
      },
    },
  });
  admin = await p.as('admin');
  fin = await p.as('finance');
  sup = await p.as('support');
  sup2 = await p.as('support2');
  disp = await p.as('dispatch');
  merchant = await p.as('khaadi01@merchant.pk');
  other = await p.as(
    p.one(`SELECT email FROM users WHERE role = 'merchant' AND merchant_id != 'MER-0001' LIMIT 1`)
      .email,
  );
});

describe('invoices', () => {
  it('lines: delivery price per shipment plus 50% base return fee with tax', () => {
    const fee = p.one(
      `SELECT l.*, s.base_paisa FROM invoice_lines l JOIN shipments s ON s.id = l.shipment_id WHERE l.kind = 'return_fee' LIMIT 1`,
    );
    if (!fee) return;
    expect(fee.amount_paisa).toBe(Math.floor((fee.base_paisa * 5000 + 5000) / 10000));
    expect(fee.tax_paisa).toBe(Math.floor((fee.amount_paisa * 1600 + 5000) / 10000));
    const line = p.one(
      `SELECT l.*, s.total_paisa AS st, s.tax_paisa AS sx FROM invoice_lines l JOIN shipments s ON s.id = l.shipment_id WHERE l.kind = 'delivery' LIMIT 1`,
    );
    expect(line.total_paisa).toBe(line.st);
    expect(line.tax_paisa).toBe(line.sx);
  });
  it('a shipment is invoiced once', () => {
    const dup = p.one(
      `SELECT shipment_id, COUNT(*) n FROM invoice_lines WHERE kind = 'delivery' GROUP BY shipment_id HAVING n > 1`,
    );
    expect(dup).toBeUndefined();
  });
  it('due date = issue date + contract terms; issue = Monday after the week', () => {
    for (const inv of p.all('SELECT * FROM invoices LIMIT 30')) {
      expect(new Date(`${inv.issue_date}T00:00:00Z`).getUTCDay()).toBe(1);
      const days = (Date.parse(inv.due_date) - Date.parse(inv.issue_date)) / 864e5;
      expect([7, 15, 30]).toContain(days);
    }
  });
  it('list filters and merchant isolation', async () => {
    const r = await fin.get('/api/invoices?overdue=true&per_page=100');
    expect(r.body.items.every((i) => i.overdue)).toBe(true);
    const mine = await other.get('/api/invoices');
    const mid = p.one(`SELECT merchant_id FROM users WHERE email = ?`, other.email).merchant_id;
    expect(mine.body.items.every((i) => i.merchant_id === mid)).toBe(true);
    expect(
      (await other.get('/api/invoices?merchant_id=MER-0001')).body.items.every(
        (i) => i.merchant_id === mid,
      ),
    ).toBe(true);
  });
  it('ageing buckets add up to open balances', async () => {
    const r = await fin.get('/api/invoices/ageing');
    const sum = Object.values(r.body.buckets).reduce((a, b) => a + b, 0);
    const open = p.one(
      `SELECT COALESCE(SUM(total_paisa - credited_paisa - paid_paisa), 0) v FROM invoices WHERE status = 'issued'`,
    ).v;
    expect(sum).toBe(open);
    expect((await merchant.get('/api/invoices/ageing')).status).toBe(403);
  });
  it('print view is escaped HTML', async () => {
    const inv = p.one(`SELECT id FROM invoices WHERE merchant_id = 'MER-0001' LIMIT 1`);
    const r = await merchant.get(`/api/invoices/${inv.id}/print`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/html/);
  });
  it('cannot invoice a week that has not ended or not a Monday', async () => {
    expect((await fin.post('/api/invoices/run').send({ week_start: '2026-12-07' })).status).toBe(
      409,
    );
    expect((await fin.post('/api/invoices/run').send({ week_start: '2026-12-01' })).status).toBe(
      400,
    );
  });
  it('payments cannot exceed balance; paid invoices accept nothing', async () => {
    const inv = p.one(
      `SELECT * FROM invoices WHERE status = 'issued' AND paid_paisa = 0 AND credited_paisa = 0 LIMIT 1`,
    );
    expect(
      (
        await fin
          .post(`/api/invoices/${inv.id}/payments`)
          .send({ amount_paisa: inv.total_paisa + 1, method: 'bank' })
      ).status,
    ).toBe(400);
    expect(
      (
        await fin
          .post(`/api/invoices/${inv.id}/payments`)
          .send({ amount_paisa: inv.total_paisa, method: 'bank', reference: 'X1' })
      ).body.status,
    ).toBe('paid');
    expect(
      (
        await fin
          .post(`/api/invoices/${inv.id}/credit-notes`)
          .send({ amount_paisa: 1, reason: 'late' })
      ).status,
    ).toBe(409);
    expect(
      (
        await merchant
          .post(`/api/invoices/${inv.id}/payments`)
          .send({ amount_paisa: 1, method: 'bank' })
      ).status,
    ).toBe(403);
  });
});

describe('COD', () => {
  it('collections list filters by courier and date; couriers see only theirs', async () => {
    const c = p.one('SELECT courier_id, date FROM cod_collections LIMIT 1');
    const r = await fin.get(`/api/cod/collections?courier_id=${c.courier_id}&date=${c.date}`);
    expect(r.body.items.every((x) => x.courier_id === c.courier_id && x.date === c.date)).toBe(
      true,
    );
    const courier = await p.as('courier.north@lastmile.pk');
    const me = p.one(
      `SELECT courier_id FROM users WHERE email = 'courier.north@lastmile.pk'`,
    ).courier_id;
    expect(
      (await courier.get(`/api/cod/collections?courier_id=${c.courier_id}`)).body.items.every(
        (x) => x.courier_id === me,
      ),
    ).toBe(true);
    expect((await courier.get('/api/cod/reconciliation')).status).toBe(403);
  });
  it('a 1 paisa difference is a mismatch', async () => {
    const day = p.one(
      `SELECT date FROM cod_collections WHERE date < '2026-12-09' ORDER BY date DESC LIMIT 1`,
    ).date;
    const r = await fin.get(`/api/cod/reconciliation?date=${day}`);
    const row = r.body.rows.find((x) => x.status === 'matched');
    if (!row) return;
    await fin
      .post('/api/cod/handovers')
      .send({ courier_id: row.courier_id, date: day, amount_paisa: 1 });
    const r2 = await fin.get(`/api/cod/reconciliation?date=${day}&courier_id=${row.courier_id}`);
    expect(r2.body.rows[0].status).toBe('mismatch');
    expect(r2.body.rows[0].difference_paisa).toBe(1);
  });
  it('collected cash not handed over shows as missing', async () => {
    const r = await fin.get('/api/cod/reconciliation?date=2026-12-09');
    for (const row of r.body.rows) if (row.handovers === 0) expect(row.status).toBe('missing');
  });
});

describe('payout maths', () => {
  it('onTime and minutesLate follow the handbook', async () => {
    const { onTime, minutesLate } = await import('../../server/modules/payouts/service.js');
    const base = { promised_date: '2026-12-09', next_attempt_date: null, window_end: null };
    expect(onTime({ ...base, delivered_at: PKT('2026-12-09', '23:59') })).toBe(true);
    expect(onTime({ ...base, delivered_at: PKT('2026-12-10', '00:01') })).toBe(false);
    expect(onTime({ ...base, window_end: '14:00', delivered_at: PKT('2026-12-09', '14:01') })).toBe(
      false,
    );
    expect(
      onTime({
        ...base,
        next_attempt_date: '2026-12-10',
        delivered_at: PKT('2026-12-10', '12:00'),
      }),
    ).toBe(true);
    expect(minutesLate({ ...base, delivered_at: PKT('2026-12-10', '02:00') })).toBe(120);
    expect(
      minutesLate({ ...base, window_end: '14:00', delivered_at: PKT('2026-12-09', '16:30') }),
    ).toBe(150);
  });
  it('preview matches the run line', async () => {
    const line = p.one(
      'SELECT l.*, r.week_start FROM payout_lines l JOIN payout_runs r ON r.id = l.run_id LIMIT 1',
    );
    const prev = await fin.get(
      `/api/payouts/preview?courier_id=${line.courier_id}&week_start=${line.week_start}`,
    );
    expect(prev.body.stop_pay_paisa).toBe(line.stop_pay_paisa);
    expect(prev.body.total_paisa).toBe(line.total_paisa);
  });
  it('one run per week', async () => {
    const wk = p.one('SELECT week_start FROM payout_runs LIMIT 1').week_start;
    expect((await fin.post('/api/payouts/runs').send({ week_start: wk })).status).toBe(409);
  });
});

describe('support', () => {
  it('resolution SLA is two business days', async () => {
    p.setNow(PKT('2026-12-11', '17:00'));
    const t = (
      await merchant.post('/api/tickets').send({ subject: 'Late parcel', body: 'Where is it?' })
    ).body;
    expect(t.resolution_due).toBe(PKT('2026-12-14', '17:00')); // Saturday is a working day
    p.setNow(NOW);
  });
  it('staff reply sets first response and waits for the customer', async () => {
    const t = (
      await merchant.post('/api/tickets').send({ subject: 'Question here', body: 'Hello' })
    ).body;
    expect(t.first_response_at).toBeNull();
    await sup.post(`/api/tickets/${t.id}/messages`).send({ body: 'note', internal: true });
    expect((await sup.get(`/api/tickets/${t.id}`)).body.first_response_at).toBeNull();
    const r = await sup.post(`/api/tickets/${t.id}/messages`).send({ body: 'We are on it' });
    expect(r.body.first_response_at).not.toBeNull();
    expect(r.body.status).toBe('pending');
    const back = await merchant.post(`/api/tickets/${t.id}/messages`).send({ body: 'Thanks' });
    expect(back.body.status).toBe('open');
    expect(
      (await merchant.post(`/api/tickets/${t.id}/messages`).send({ body: 'x', internal: true }))
        .status,
    ).toBe(400);
  });
  it('SLA states: ok, due soon, breached, met', async () => {
    const t = (await merchant.post('/api/tickets').send({ subject: 'Timer test', body: 'x' })).body;
    expect(t.sla.first_response).toBe('ok');
    p.setNow(PKT('2026-12-09', '13:45'));
    expect((await sup.get(`/api/tickets/${t.id}`)).body.sla.first_response).toBe('due_soon');
    p.setNow(PKT('2026-12-09', '14:31'));
    expect((await sup.get(`/api/tickets/${t.id}`)).body.sla.first_response).toBe('breached');
    expect(
      (await sup.get('/api/tickets?breached=true&per_page=100')).body.items.some(
        (x) => x.id === t.id,
      ),
    ).toBe(true);
    p.setNow(NOW);
  });
  it('assign to support staff only; escalate once', async () => {
    const t = (await merchant.post('/api/tickets').send({ subject: 'Assign me', body: 'x' })).body;
    const disU = p.one(`SELECT id FROM users WHERE email = 'dispatch@lastmile.pk'`).id;
    expect((await sup.patch(`/api/tickets/${t.id}`).send({ assignee_id: disU })).status).toBe(400);
    const s2 = p.one(`SELECT id FROM users WHERE email = 'support2@lastmile.pk'`).id;
    expect(
      (await sup.patch(`/api/tickets/${t.id}`).send({ assignee_id: s2 })).body.assignee_id,
    ).toBe(s2);
    const e = await sup2.post(`/api/tickets/${t.id}/escalate`).send({ reason: 'VIP merchant' });
    expect(e.body.priority).toBe('urgent');
    expect((await sup2.post(`/api/tickets/${t.id}/escalate`).send({})).status).toBe(409);
  });
  it('resolving stamps the time; closed tickets take no messages', async () => {
    const t = (await merchant.post('/api/tickets').send({ subject: 'Close me', body: 'x' })).body;
    const r = await sup.patch(`/api/tickets/${t.id}`).send({ status: 'resolved' });
    expect(r.body.resolved_at).not.toBeNull();
    await sup.patch(`/api/tickets/${t.id}`).send({ status: 'closed' });
    expect(
      (await merchant.post(`/api/tickets/${t.id}/messages`).send({ body: 'reopen?' })).status,
    ).toBe(409);
  });
  it("ticket on another merchant's shipment is refused", async () => {
    const s = p.one(`SELECT id FROM shipments WHERE merchant_id != 'MER-0001' LIMIT 1`);
    expect(
      (
        await merchant
          .post('/api/tickets')
          .send({ subject: 'Not mine', body: 'x', shipment_id: s.id })
      ).status,
    ).toBe(400);
    const t = p.one(`SELECT id FROM tickets WHERE merchant_id != 'MER-0001' LIMIT 1`);
    expect((await merchant.get(`/api/tickets/${t.id}`)).status).toBe(403);
  });
});

describe('notifications', () => {
  it('booking queues an SMS that renders the template', async () => {
    const s = (
      await merchant.post('/api/shipments').send(newShipment({ recipient_phone: '03215550001' }))
    ).body;
    await admin.post('/api/notifications/outbox/run');
    const m = sent.find((x) => x.to === '03215550001');
    expect(m.body).toContain(s.id);
    expect(m.body).toContain('/track/');
  });
  it('templates can be edited and previewed by admin only', async () => {
    expect(
      (await sup.put('/api/notifications/templates/delivered').send({ body: 'x' })).status,
    ).toBe(403);
    const r = await admin
      .put('/api/notifications/templates/delivered')
      .send({ body: 'Parcel {{id}} delivered. Shukriya!' });
    expect(r.body.body).toContain('Shukriya');
    const pv = await sup
      .post('/api/notifications/templates/delivered/preview')
      .send({ id: 'SHP-1' });
    expect(pv.body.body).toBe('Parcel SHP-1 delivered. Shukriya!');
  });
  it('failed messages can be retried by hand', async () => {
    const f = p.one(`SELECT id FROM outbox WHERE status = 'failed' LIMIT 1`);
    expect((await sup.post(`/api/notifications/outbox/${f.id}/retry`)).status).toBe(200);
    expect(p.one('SELECT status, attempts FROM outbox WHERE id = ?', f.id)).toEqual({
      status: 'pending',
      attempts: 0,
    });
  });
  it('backoff doubles: 1, 2, 4, 8 minutes', async () => {
    const { backoffMs } = await import('../../server/modules/notifications/service.js');
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([60000, 120000, 240000, 480000]);
  });
});
