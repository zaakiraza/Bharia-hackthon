import { describe, it, expect, beforeAll } from 'vitest';
import { platform, newShipment, PKT, NOW } from '../helpers.js';

let p, admin, fin, disp, merchant, courier;
beforeAll(async () => {
  p = await platform();
  admin = await p.as('admin');
  fin = await p.as('finance');
  disp = await p.as('dispatch');
  merchant = await p.as('khaadi01@merchant.pk');
  courier = await p.as('courier.north@lastmile.pk');
});

describe('depot cash', () => {
  it('safe balance = handovers - deposits', async () => {
    const r = await fin.get('/api/cash/safes');
    for (const s of r.body) expect(s.balance_paisa).toBe(s.handed_paisa - s.deposited_paisa);
    expect((await disp.get('/api/cash/safes')).status).toBe(403);
  });
  it('deposits only reconciled handovers of one depot, once', async () => {
    const hs = (await fin.get('/api/cash/safes/north/handovers')).body;
    const ok = hs.find((h) => {
      const col = p.one(
        'SELECT COALESCE(SUM(amount_paisa), 0) v FROM cod_collections WHERE courier_id = ? AND date = ?',
        h.courier_id,
        h.date,
      ).v;
      return col === h.amount_paisa;
    });
    const bad = hs.find(
      (h) =>
        h !== ok &&
        p.one(
          'SELECT COALESCE(SUM(amount_paisa), 0) v FROM cod_collections WHERE courier_id = ? AND date = ?',
          h.courier_id,
          h.date,
        ).v !== h.amount_paisa,
    );
    if (bad) {
      const r = await fin
        .post('/api/cash/deposits')
        .send({ depot: 'north', slip_number: 'HBL-T1', handover_ids: [bad.id] });
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('not_reconciled');
    }
    if (!ok) return;
    const south = (await fin.get('/api/cash/safes/south/handovers')).body[0];
    if (south)
      expect(
        (
          await fin
            .post('/api/cash/deposits')
            .send({ depot: 'north', slip_number: 'HBL-T2', handover_ids: [south.id] })
        ).status,
      ).toBe(422);
    const d = await fin
      .post('/api/cash/deposits')
      .send({ depot: 'north', slip_number: 'HBL-T3', handover_ids: [ok.id] });
    expect(d.status).toBe(201);
    expect(d.body.amount_paisa).toBe(ok.amount_paisa);
    expect(
      (
        await fin
          .post('/api/cash/deposits')
          .send({ depot: 'north', slip_number: 'HBL-T4', handover_ids: [ok.id] })
      ).status,
    ).toBe(409);
    expect(
      (
        await fin
          .post('/api/cash/deposits')
          .send({ depot: 'north', slip_number: 'HBL-T3', handover_ids: [ok.id] })
      ).status,
    ).toBe(409);
  });
  it('bank statement matches by slip and exact amount', async () => {
    const dep = p.one(`SELECT * FROM deposits WHERE slip_number = 'HBL-T3'`);
    if (!dep) return;
    const csv = `date,reference,amount\r\n2026-12-09,HBL-T3,${(dep.amount_paisa / 100).toFixed(2)}\r\n2026-12-09,HBL-NOPE,100.00\r\n2026-12-09,X,abc\r\n`;
    const r = await fin.post('/api/cash/statements').set('Content-Type', 'text/csv').send(csv);
    expect(r.status).toBe(201);
    expect(r.body.matched.map((m) => m.deposit_id)).toEqual([dep.id]);
    expect(r.body.unmatched).toHaveLength(1);
    expect(r.body.errors).toHaveLength(1);
    expect(p.one('SELECT status FROM deposits WHERE id = ?', dep.id).status).toBe('confirmed');
  });
  it('an amount off by one paisa does not match', async () => {
    const dep = p.one(`SELECT * FROM deposits WHERE status = 'pending' LIMIT 1`);
    if (!dep) return;
    const r = await fin
      .post('/api/cash/statements')
      .set('Content-Type', 'text/csv')
      .send(
        `date,reference,amount\r\n2026-12-09,${dep.slip_number},${((dep.amount_paisa + 1) / 100).toFixed(2)}\r\n`,
      );
    expect(r.body.unmatched[0].reason).toBe('amount differs');
  });
  it('pending deposits go missing after 3 working days', async () => {
    const { flagMissing } = await import('../../server/modules/cash/service.js');
    const dep = p.one(`SELECT * FROM deposits WHERE status = 'pending' LIMIT 1`);
    if (!dep) return;
    let d = dep.deposited_on;
    for (let i = 0; i < 3; i++) d = p.ctx.calendar().nextWorkingDay(d);
    p.setNow(PKT(d, '23:00'));
    flagMissing(p.ctx);
    expect(p.one('SELECT status FROM deposits WHERE id = ?', dep.id).status).toBe('pending');
    p.setNow(PKT(p.ctx.calendar().nextWorkingDay(d), '09:00'));
    flagMissing(p.ctx);
    expect(p.one('SELECT status FROM deposits WHERE id = ?', dep.id).status).toBe('missing');
    p.setNow(NOW);
  });
});

describe('fleet', () => {
  it('odometer cannot go backwards; couriers record only their vehicle', async () => {
    const me = p.one(
      `SELECT c.vehicle_id FROM couriers c JOIN users u ON u.courier_id = c.id WHERE u.email = 'courier.north@lastmile.pk'`,
    ).vehicle_id;
    const last = p.one(
      'SELECT km FROM odometer_readings WHERE vehicle_id = ? ORDER BY at DESC, id DESC LIMIT 1',
      me,
    ).km;
    expect(
      (await courier.post(`/api/fleet/vehicles/${me}/odometer`).send({ km: last - 1 })).status,
    ).toBe(400);
    expect(
      (await courier.post(`/api/fleet/vehicles/${me}/odometer`).send({ km: last + 50 })).status,
    ).toBe(201);
    const other = p.one('SELECT id FROM vehicles WHERE id != ? LIMIT 1', me).id;
    expect(
      (await courier.post(`/api/fleet/vehicles/${other}/odometer`).send({ km: 1 })).status,
    ).toBe(403);
  });
  it('service due by km makes the vehicle grounded and blocks dispatch', async () => {
    const c = p.one(
      `SELECT c.id, c.vehicle_id, v.type FROM couriers c JOIN vehicles v ON v.id = c.vehicle_id JOIN shifts s ON s.courier_id = c.id AND s.weekday = 3 WHERE c.zone = 'north' AND v.type = 'bike' LIMIT 1`,
    );
    const st = (await disp.get(`/api/fleet/vehicles/${c.vehicle_id}`)).body;
    expect(st.grounded).toBe(false);
    await disp.post(`/api/fleet/vehicles/${c.vehicle_id}/odometer`).send({ km: st.service.due_km });
    expect((await disp.get(`/api/fleet/vehicles/${c.vehicle_id}`)).body.grounded).toBe(true);
    const s = (await merchant.post('/api/shipments').send(newShipment())).body;
    const chk = await disp
      .post('/api/dispatch/check')
      .send({ shipment_id: s.id, courier_id: c.id });
    expect(chk.body.reason).toMatch(/grounded/);
    await disp
      .post(`/api/fleet/vehicles/${c.vehicle_id}/services`)
      .send({ odometer_km: st.service.due_km + 10, workshop: 'Depot' });
    expect((await disp.get(`/api/fleet/vehicles/${c.vehicle_id}`)).body.grounded).toBe(false);
  });
  it('six months since service also grounds', async () => {
    const v = p.one(`SELECT id FROM vehicles WHERE type = 'car' LIMIT 1`).id;
    const last = p.one(
      'SELECT serviced_on FROM vehicle_services WHERE vehicle_id = ? ORDER BY serviced_on DESC LIMIT 1',
      v,
    ).serviced_on;
    const d = new Date(`${last}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + 6);
    const due = d.toISOString().slice(0, 10);
    p.setNow(PKT(due, '12:00'));
    expect((await disp.get(`/api/fleet/vehicles/${v}`)).body.service.overdue).toBe(false);
    const next = new Date(d.getTime() + 864e5).toISOString().slice(0, 10);
    p.setNow(PKT(next, '12:00'));
    expect((await disp.get(`/api/fleet/vehicles/${v}`)).body.service.overdue).toBe(true);
    p.setNow(NOW);
  });
  it('unsafe defects ground until fixed; minor ones do not', async () => {
    const v = p.one(
      `SELECT id FROM vehicles WHERE id NOT IN (SELECT vehicle_id FROM vehicle_defects) LIMIT 1`,
    ).id;
    const minor = await disp
      .post(`/api/fleet/vehicles/${v}/defects`)
      .send({ description: 'Seat torn', severity: 'minor' });
    expect((await disp.get(`/api/fleet/vehicles/${v}`)).body.grounded).toBe(false);
    const unsafe = await disp
      .post(`/api/fleet/vehicles/${v}/defects`)
      .send({ description: 'Brakes failing', severity: 'unsafe' });
    expect((await disp.get(`/api/fleet/vehicles/${v}`)).body.grounded).toBe(true);
    await disp.post(`/api/fleet/defects/${unsafe.body.id}/fix`);
    expect((await disp.get(`/api/fleet/vehicles/${v}`)).body.grounded).toBe(false);
    expect((await disp.post(`/api/fleet/defects/${unsafe.body.id}/fix`)).status).toBe(409);
    expect(minor.status).toBe(201);
  });
  it('fuel report gives km per litre', async () => {
    const r = await disp.get('/api/fleet/fuel-report?month=2026-12');
    expect(r.status).toBe(200);
    for (const x of r.body)
      if (x.km_per_litre !== null)
        expect(x.km_per_litre).toBe(Math.round((x.km / (x.ml / 1000)) * 10) / 10);
    expect((await disp.get('/api/fleet/fuel-report?month=Dec')).status).toBe(422);
  });
  it('due list includes grounded vehicles', async () => {
    const r = await disp.get('/api/fleet/due');
    expect(r.body.some((v) => v.unsafe_defects > 0 || v.service.overdue)).toBe(true);
  });
});

describe('merchant onboarding', () => {
  const app = (o = {}) => ({
    business_name: 'Test Traders',
    contact_name: 'Ali Raza',
    email: 'ali@testtraders.pk',
    phone: '03001234567',
    ntn: '7654321-0',
    owner_cnic: '35202-1234567-1',
    address: '12 Main Boulevard',
    postcode: '54810',
    expected_monthly_parcels: 400,
    ...o,
  });
  let created;
  it('validates NTN, CNIC, area and duplicates', async () => {
    expect(
      (
        await p
          .anon()
          .post('/api/onboarding/applications')
          .send(app({ ntn: '123' }))
      ).status,
    ).toBe(422);
    expect(
      (
        await p
          .anon()
          .post('/api/onboarding/applications')
          .send(app({ owner_cnic: '3520212345671' }))
      ).status,
    ).toBe(422);
    expect(
      (
        await p
          .anon()
          .post('/api/onboarding/applications')
          .send(app({ postcode: '75500' }))
      ).status,
    ).toBe(422);
    const ntn = p.one(`SELECT ntn FROM merchants WHERE ntn IS NOT NULL LIMIT 1`).ntn;
    expect((await p.anon().post('/api/onboarding/applications').send(app({ ntn }))).status).toBe(
      409,
    );
    created = await p.anon().post('/api/onboarding/applications').send(app());
    expect(created.status).toBe(201);
    expect(created.body.access_key).toBeTruthy();
    expect((await p.anon().post('/api/onboarding/applications').send(app())).status).toBe(409);
  });
  it('applicant uploads documents with the access key only', async () => {
    const id = created.body.application.id;
    expect((await p.anon().get(`/api/onboarding/applications/${id}`)).status).toBe(403);
    const up = await p
      .anon()
      .post(`/api/onboarding/applications/${id}/documents?kind=utility_bill`)
      .set('X-Application-Key', created.body.access_key)
      .set('Content-Type', 'application/pdf')
      .send(Buffer.from('%PDF-1.4 test'));
    expect(up.status).toBe(201);
    expect(up.body.documents).toHaveLength(1);
    const view = await p
      .anon()
      .get(`/api/onboarding/applications/${id}`)
      .set('X-Application-Key', created.body.access_key);
    expect(view.body.status).toBe('submitted');
    expect(JSON.stringify(view.body)).not.toContain('key:');
  });
  it('review, ask for more, resume on upload, approve creates merchant and admin user', async () => {
    const id = created.body.application.id;
    expect(
      (await admin.post(`/api/applications/${id}/approve`).send({ code: 'TESTTR' })).status,
    ).toBe(409);
    await admin.post(`/api/applications/${id}/review`);
    await admin.post(`/api/applications/${id}/more-info`).send({ note: 'Need CNIC copy' });
    const view = await p
      .anon()
      .get(`/api/onboarding/applications/${id}`)
      .set('X-Application-Key', created.body.access_key);
    expect(view.body.message).toBe('Need CNIC copy');
    await p
      .anon()
      .post(`/api/onboarding/applications/${id}/documents?kind=cnic_copy`)
      .set('X-Application-Key', created.body.access_key)
      .set('Content-Type', 'image/png')
      .send(Buffer.from('89504e47', 'hex'));
    expect((await admin.get(`/api/applications/${id}`)).body.status).toBe('in_review');
    const ok = await admin
      .post(`/api/applications/${id}/approve`)
      .send({ code: 'TESTTR', terms_days: 7 });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('approved');
    const m = p.one('SELECT * FROM merchants WHERE id = ?', ok.body.merchant_id);
    expect(m.zone).toBe('central');
    expect(p.one(`SELECT role FROM users WHERE email = 'ali@testtraders.pk'`).role).toBe(
      'merchant_admin',
    );
    expect(
      p.one(
        `SELECT COUNT(*) n FROM rate_card_versions v JOIN rate_cards c ON c.id = v.rate_card_id WHERE c.merchant_id = ?`,
        m.id,
      ).n,
    ).toBe(1);
    expect(
      p.one(
        `SELECT COUNT(*) n FROM outbox WHERE to_addr = 'ali@testtraders.pk' AND template = 'password_reset'`,
      ).n,
    ).toBeGreaterThan(0);
  });
  it('approval needs a registration or utility bill', async () => {
    const r = await p
      .anon()
      .post('/api/onboarding/applications')
      .send(app({ ntn: '1111111-1', email: 'x@y.pk' }));
    const id = r.body.application.id;
    await admin.post(`/api/applications/${id}/review`);
    expect(
      (await admin.post(`/api/applications/${id}/approve`).send({ code: 'NODOCS' })).status,
    ).toBe(422);
    expect((await admin.post(`/api/applications/${id}/reject`).send({})).status).toBe(400);
    expect(
      (await admin.post(`/api/applications/${id}/reject`).send({ note: 'No documents' })).body
        .status,
    ).toBe('rejected');
  });
  it('more_info older than 30 days expires', async () => {
    const { expireStale } = await import('../../server/modules/onboarding/service.js');
    const a = p.one(`SELECT * FROM merchant_applications WHERE status = 'more_info' LIMIT 1`);
    p.setNow(new Date(Date.parse(a.more_info_at) + 31 * 864e5).toISOString());
    expireStale(p.ctx);
    expect(p.one('SELECT status FROM merchant_applications WHERE id = ?', a.id).status).toBe(
      'expired',
    );
    p.setNow(NOW);
  });
  it('only admins see applications', async () => {
    expect((await fin.get('/api/applications')).status).toBe(403);
    const r = await admin.get('/api/applications');
    expect(r.body.items.every((x) => !String(x.note ?? '').includes('key:'))).toBe(true);
  });
});
