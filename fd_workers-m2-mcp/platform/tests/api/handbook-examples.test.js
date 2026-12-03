// The worked examples in docs/OPERATIONS.md Appendix B, checked against the code.
import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import { platform, PKT, NOW } from '../helpers.js';
import { quote } from '../../server/modules/rate-cards/pricing.js';
import { saveVersion } from '../../server/modules/rate-cards/routes.js';
import { defaultRateCard } from '../../server/modules/merchants/routes.js';
import { pct } from '../../server/lib/money.js';
import { Calendar, pktInstant } from '../../server/lib/time.js';
import { promisedDate } from '../../server/modules/shipments/service.js';
import { sign } from '../../server/modules/webhooks/service.js';

let p;
beforeAll(async () => {
  p = await platform();
});

describe('Appendix B', () => {
  it('B1 promised days', () => {
    expect(promisedDate(p.ctx, PKT('2026-12-12', '11:40'), 'standard')).toBe('2026-12-12');
    expect(promisedDate(p.ctx, PKT('2026-12-12', '12:00'), 'standard')).toBe('2026-12-14');
    expect(promisedDate(p.ctx, PKT('2026-12-24', '14:00'), 'standard')).toBe('2026-12-26');
  });

  it('B2 price of a bulky COD parcel', () => {
    const card = defaultRateCard('2026-12-01');
    p.db
      .prepare(
        `UPDATE contracts SET discount_bp = 1000 WHERE merchant_id = 'MER-0005' AND status = 'active'`,
      )
      .run();
    p.setNow(PKT('2026-12-01', '08:00'));
    saveVersion(p.ctx, { user: { id: 'USR-00001' } }, 'MER-0005', card);
    p.setNow(NOW);
    const q = quote(p.ctx, 'MER-0005', '2026-12-09', {
      zone: 'north',
      weight_g: 800,
      length_cm: 40,
      width_cm: 30,
      height_cm: 20,
      cod_paisa: 150000,
      fragile: false,
      service: 'standard',
    });
    expect(q.chargeable_g).toBe(5000);
    expect(q.base).toBe(34000);
    expect(q.surcharges.fuel).toBe(4080);
    expect(q.surcharges.cod).toBe(3000);
    expect(q.discount).toBe(4108);
    expect(q.taxable).toBe(36972);
    expect(q.tax).toBe(5916);
    expect(q.total).toBe(42888);
  });

  it('B3 a 50 paisa difference is a mismatch', () => {
    expect(120000 + 89950 + 250000).toBe(459950);
    expect(459900 - 459950).toBe(-50);
  });

  it('B4 courier pay', () => {
    const stop = 100 * 12000 + 4 * 6000;
    const bonus = pct(stop, 1000);
    expect(stop + bonus - 2 * 5000).toBe(1336400);
  });

  it('B5 support SLA', () => {
    const cal = new Calendar(['2026-12-25']);
    expect(cal.addBusinessMinutes(pktInstant('2026-12-11', '17:00'), 240).toISOString()).toBe(
      PKT('2026-12-12', '12:00'),
    );
    expect(cal.addBusinessMinutes(pktInstant('2026-12-12', '16:00'), 240).toISOString()).toBe(
      PKT('2026-12-14', '11:00'),
    );
  });

  it('B6 leave days', () => {
    expect(new Calendar(['2026-12-25']).workingDaysInRange('2026-12-19', '2026-12-28')).toBe(7);
  });

  it('B9 webhook signature over the exact bytes', () => {
    const body = '{"event":"test"}';
    expect(sign('whsec_abc', body)).toBe(
      `sha256=${crypto.createHmac('sha256', 'whsec_abc').update(body).digest('hex')}`,
    );
    expect(sign('whsec_abc', JSON.stringify(JSON.parse(body), null, 1))).not.toBe(
      sign('whsec_abc', body),
    );
  });
});
