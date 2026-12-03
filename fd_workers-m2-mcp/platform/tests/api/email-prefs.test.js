import { describe, it, expect, beforeAll } from 'vitest';
import { platform, PKT, NOW } from '../helpers.js';

let p, madmin, admin, fin;
beforeAll(async () => {
  p = await platform();
  madmin = await p.as('admin.khaadi01@merchant.pk');
  admin = await p.as('admin');
  fin = await p.as('finance');
});

describe('merchant email preferences', () => {
  it('defaults to the main email for every kind', async () => {
    const r = await madmin.get('/api/email-prefs/MER-0001');
    expect(r.body).toHaveLength(6);
    expect(r.body.every((x) => x.enabled && x.recipients === null)).toBe(true);
  });
  it('validates and stores recipients; only own merchant', async () => {
    expect(
      (
        await madmin
          .put('/api/email-prefs/MER-0001/claims')
          .send({ enabled: true, recipients: 'a@x.pk, not-an-email' })
      ).status,
    ).toBe(400);
    expect(
      (
        await madmin
          .put('/api/email-prefs/MER-0001/claims')
          .send({ enabled: true, recipients: 'a@x.pk,b@x.pk,c@x.pk,d@x.pk,e@x.pk,f@x.pk' })
      ).status,
    ).toBe(400);
    expect(
      (await madmin.put('/api/email-prefs/MER-0001/nope').send({ enabled: true })).status,
    ).toBe(400);
    const ok = await madmin
      .put('/api/email-prefs/MER-0001/claims')
      .send({ enabled: true, recipients: 'Claims@Shop.pk, owner@shop.pk' });
    expect(ok.body.find((x) => x.kind === 'claims').recipients).toBe(
      'claims@shop.pk,owner@shop.pk',
    );
    expect((await madmin.get('/api/email-prefs/MER-0002')).status).toBe(403);
    expect((await fin.get('/api/email-prefs/MER-0001')).status).toBe(403);
  });
  it('claim decisions go to the chosen addresses; a kind turned off sends nothing', async () => {
    const c = p.one(
      `SELECT id FROM claims WHERE merchant_id = 'MER-0001' AND status IN ('submitted', 'under_review') LIMIT 1`,
    );
    if (c) {
      await fin.post(`/api/claims/${c.id}/decide`).send({ approve: false, note: 'Not covered' });
      expect(
        p
          .all(
            `SELECT to_addr FROM outbox WHERE template = 'claim_decided' ORDER BY id DESC LIMIT 2`,
          )
          .map((x) => x.to_addr)
          .sort(),
      ).toEqual(['claims@shop.pk', 'owner@shop.pk']);
    }
    await admin.put('/api/email-prefs/MER-0001/invoices').send({ enabled: false });
    const before = p.one(`SELECT COUNT(*) n FROM outbox WHERE template = 'invoice_issued'`).n;
    p.setNow(PKT('2026-12-14', '09:00'));
    await fin.post('/api/invoices/run').send({ week_start: '2026-12-07' });
    const sentTo = p
      .all(`SELECT to_addr FROM outbox WHERE template = 'invoice_issued' ORDER BY id`)
      .slice(before)
      .map((x) => x.to_addr);
    const email = p.one(`SELECT email FROM merchants WHERE id = 'MER-0001'`).email;
    expect(sentTo).not.toContain(email);
    expect(sentTo.length).toBeGreaterThan(0);
    p.setNow(NOW);
  });
  it('weekly summaries go to active merchants with shipments', async () => {
    const { weeklySummaries } = await import('../../server/modules/jobs/service.js');
    p.setNow(PKT('2026-12-14', '08:30'));
    const r = weeklySummaries(p.ctx);
    expect(r.merchants).toBeGreaterThan(0);
    const m = p.one(
      `SELECT payload_json FROM outbox WHERE template = 'weekly_summary' ORDER BY id DESC LIMIT 1`,
    );
    expect(JSON.parse(m.payload_json).week).toBe('2026-12-07');
    p.setNow(NOW);
  });
});
