// Deterministic seed generator. `node seed/build.js [--size full|test] [--today YYYY-MM-DD] [--out data/lastmile.db]`
// Builds merchants, couriers, 90 days of shipment history, invoices, payouts, tickets and messages.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../server/lib/db.js';
import { createContext } from '../server/context.js';
import { Clock } from '../server/lib/clock.js';
import { hashPassword } from '../server/lib/crypto.js';
import { nextId, randomToken } from '../server/lib/ids.js';
import {
  pktDate,
  pktInstant,
  addDays,
  weekday,
  weekStart,
  Calendar,
  pktParts,
  minutesToTime,
  timeToMinutes,
  daysBetween,
} from '../server/lib/time.js';
import { quote } from '../server/modules/rate-cards/pricing.js';
import { saveVersion } from '../server/modules/rate-cards/routes.js';
import { defaultRateCard } from '../server/modules/merchants/routes.js';
import { pointForPostcode } from '../server/modules/geo/service.js';
import { runWeek } from '../server/modules/billing/service.js';
import { createRun } from '../server/modules/payouts/service.js';
import { slaDue } from '../server/modules/support/service.js';
import { runWeek as runSettlements } from '../server/modules/settlements/service.js';
import {
  FIRST,
  LAST,
  AREAS,
  STREET_KINDS,
  PRODUCTS,
  MERCHANT_NAMES,
  HOLIDAYS,
  TICKET_SUBJECTS,
} from './data.js';

export const PASSWORD = 'Password123!';
export const SIZES = {
  full: { merchants: 60, couriersPerZone: 24, days: 90, perDay: 190 },
  test: { merchants: 8, couriersPerZone: 4, days: 21, perDay: 24 },
};
const ZONES = ['north', 'south', 'east', 'west', 'central'];
const ZONE_PC = { north: 54000, south: 54200, east: 54400, west: 54600, central: 54800 };

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function seed(db, { size = 'full', today = pktDate(new Date()), seedNo = 7 } = {}) {
  const S = SIZES[size] ?? SIZES.full;
  db.pragma('foreign_keys = OFF');
  const rnd = mulberry32(seedNo);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  const chance = (p) => rnd() < p;

  const clock = new Clock();
  const nowInstant = pktInstant(today, '10:30');
  clock.set(nowInstant.toISOString());
  const ctx = createContext({
    db,
    clock,
    config: {
      storageDir: path.join(path.dirname(db.name === ':memory:' ? 'data/x' : db.name), 'files'),
    },
  });
  const sys = { user: { id: 'USR-00001', role: 'admin' }, ip: '127.0.0.1' };
  const iso = (d) => d.toISOString();
  const start = addDays(today, -S.days);
  const pw = hashPassword(PASSWORD);

  db.transaction(() => {
    for (const [d, n] of HOLIDAYS)
      db.prepare('INSERT OR IGNORE INTO holidays (date, name) VALUES (?, ?)').run(d, n);
    db.prepare(
      `INSERT INTO dispatch_rules (name, zone, enabled, priority_first, max_per_courier) VALUES ('Default', NULL, 1, 1, 40)`,
    ).run();
    db.prepare(
      `INSERT INTO dispatch_rules (name, zone, enabled, priority_first, max_per_courier) VALUES ('Central rush', 'central', 1, 1, 30)`,
    ).run();
  })();
  ctx.cache.clear();
  const cal = new Calendar(HOLIDAYS.map((h) => h[0]));

  // Staff users
  const mkUser = (email, name, role, extra = {}) => {
    const id = nextId(db, 'users');
    db.prepare(
      `INSERT INTO users (id, email, name, phone, password_hash, role, merchant_id, courier_id, zone, totp_secret, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      id,
      email,
      name,
      extra.phone ?? `0300${String(int(1000000, 9999999))}`,
      pw,
      role,
      extra.merchant_id ?? null,
      extra.courier_id ?? null,
      extra.zone ?? null,
      extra.totp ?? null,
      iso(pktInstant(start, '09:00')),
      iso(pktInstant(start, '09:00')),
    );
    return id;
  };
  db.transaction(() => {
    mkUser('admin@lastmile.pk', 'Sara Admin', 'admin');
    mkUser('security@lastmile.pk', 'Kashif Security', 'admin', { totp: 'JBSWY3DPEHPK3PXP' });
    mkUser('dispatch@lastmile.pk', 'Nadia Dispatcher', 'dispatcher');
    mkUser('dispatch2@lastmile.pk', 'Farhan Dispatcher', 'dispatcher');
    mkUser('finance@lastmile.pk', 'Omer Finance', 'finance');
    mkUser('finance2@lastmile.pk', 'Rida Finance', 'finance');
    mkUser('support@lastmile.pk', 'Hina Support', 'support');
    mkUser('support2@lastmile.pk', 'Zeeshan Support', 'support');
  })();

  // Vehicles and couriers
  const couriers = [];
  db.transaction(() => {
    for (const zone of ZONES) {
      for (let i = 0; i < S.couriersPerZone; i++) {
        const type = i % 6 === 5 ? 'van' : i % 3 === 2 ? 'car' : 'bike';
        const cap = { bike: [40000, 120000], car: [250000, 600000], van: [900000, 4000000] }[type];
        const vid = nextId(db, 'vehicles');
        db.prepare(
          `INSERT INTO vehicles (id, plate, type, max_weight_g, max_volume_cm3, status) VALUES (?, ?, ?, ?, ?, 'active')`,
        ).run(
          vid,
          `LE${type[0].toUpperCase()}-${String(1000 + couriers.length)}`,
          type,
          cap[0],
          cap[1] * 1000,
        );
        const [fn] = pick(FIRST),
          [ln] = pick(LAST);
        const id = nextId(db, 'couriers');
        const rating = Math.round((3.2 + rnd() * 1.8) * 10) / 10;
        db.prepare(
          `INSERT INTO couriers (id, name, phone, zone, rating, base_rating, status, vehicle_id, hired_on, leave_allowance_days, leave_used_days) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, 14, 0)`,
        ).run(
          id,
          `${fn} ${ln}`,
          `03${int(10, 49)}${int(1000000, 9999999)}`,
          zone,
          rating,
          rating,
          vid,
          addDays(start, -int(30, 900)),
        );
        const night = i % 8 === 7 || (S.couriersPerZone < 8 && i === S.couriersPerZone - 1);
        for (let wd = 1; wd <= 6; wd++) {
          if (!night && i % 5 === 4 && wd === 3) continue;
          db.prepare(
            'INSERT INTO shifts (courier_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)',
          ).run(
            id,
            wd,
            night ? '16:00' : i % 2 ? '08:00' : '09:00',
            night ? '00:00' : i % 2 ? '17:00' : '18:00',
          );
        }
        couriers.push({ id, zone, rating, night });
      }
    }
    // Courier app users for the first courier of each zone.
    for (const zone of ZONES) {
      const c = couriers.find((x) => x.zone === zone);
      mkUser(`courier.${zone}@lastmile.pk`, `Courier ${zone}`, 'courier', {
        courier_id: c.id,
        zone,
      });
    }
  })();

  // Leave: a few approved and pending requests.
  db.transaction(() => {
    for (let i = 0; i < Math.ceil(couriers.length / 6); i++) {
      const c = couriers[(i * 7) % couriers.length];
      const from = addDays(start, int(5, S.days + 10));
      const to = addDays(from, int(0, 3));
      const days = cal.workingDaysInRange(from, to);
      if (!days) continue;
      const status = from < today ? 'approved' : pick(['approved', 'pending']);
      const id = nextId(db, 'leave_requests');
      db.prepare(
        `INSERT INTO leave_requests (id, courier_id, from_date, to_date, days, reason, status, decided_by, decided_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        c.id,
        from,
        to,
        days,
        pick(['Family wedding', 'Medical', 'Travel', 'Personal']),
        status,
        status === 'approved' ? 'USR-00003' : null,
        status === 'approved' ? iso(pktInstant(addDays(from, -5), '11:00')) : null,
        iso(pktInstant(addDays(from, -6), '10:00')),
      );
      if (status === 'approved')
        db.prepare('UPDATE couriers SET leave_used_days = leave_used_days + ? WHERE id = ?').run(
          days,
          c.id,
        );
    }
  })();

  // Merchants, contracts, rate cards
  const merchants = [];
  const firstRate = addDays(start, -30);
  for (let i = 0; i < S.merchants; i++) {
    const name =
      MERCHANT_NAMES[i % MERCHANT_NAMES.length] +
      (i >= MERCHANT_NAMES.length ? ` ${Math.floor(i / MERCHANT_NAMES.length) + 1}` : '');
    const id = nextId(db, 'merchants');
    const code =
      name
        .replace(/[^A-Za-z]/g, '')
        .slice(0, 6)
        .toUpperCase() + String(i + 1).padStart(2, '0');
    const zone = ZONES[i % 5];
    const discount = [0, 0, 500, 750, 1000, 1250][i % 6];
    db.transaction(() => {
      db.prepare(
        `INSERT INTO merchants (id, code, name, legal_name, ntn, email, phone, address, zone, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
      ).run(
        id,
        code,
        name,
        `${name} (Pvt) Ltd`,
        `${int(1000000, 9999999)}-${int(1, 9)}`,
        `ops@${code.toLowerCase()}.pk`,
        `042${int(30000000, 39999999)}`,
        `${int(1, 200)} ${pick(AREAS[zone])} ${pick(STREET_KINDS)}`,
        zone,
        iso(pktInstant(firstRate, '10:00')),
      );
      db.prepare(
        `INSERT INTO contracts (merchant_id, terms_days, credit_limit_paisa, discount_bp, net_settlement, starts_on, status) VALUES (?, ?, ?, ?, ?, ?, 'active')`,
      ).run(
        id,
        [7, 15, 30][i % 3],
        [0, 50000000, 100000000, 250000000][i % 4],
        discount,
        i % 4 === 1 ? 1 : 0,
        firstRate,
      );
      db.prepare('INSERT INTO rate_cards (id, merchant_id, name) VALUES (?, ?, ?)').run(
        nextId(db, 'rate_cards'),
        id,
        `${name} standard`,
      );
    })();
    const card = defaultRateCard(firstRate);
    card.fuel_bp = [1200, 1150, 1275, 1000][i % 4];
    for (const b of card.bands) b.price_paisa += (i % 7) * 500 + (i % 3 ? 25 : 0);
    clock.set(pktInstant(firstRate, '09:00').toISOString());
    saveVersion(ctx, sys, id, card);
    if (i % 3 === 0) {
      const v2 = {
        ...card,
        effective_from: addDays(today, -int(10, 40)),
        fuel_bp: card.fuel_bp + 150,
        bands: card.bands.map((b) => ({ ...b, price_paisa: b.price_paisa + 1000 })),
      };
      clock.set(pktInstant(addDays(v2.effective_from, -3), '09:00').toISOString());
      saveVersion(ctx, sys, id, v2);
    }
    merchants.push({ id, code, name, zone, weight: 1 + (i % 5 === 0 ? 4 : i % 2) });
  }
  clock.set(nowInstant.toISOString());
  db.transaction(() => {
    for (const [i, m] of merchants.slice(0, Math.min(6, merchants.length)).entries()) {
      mkUser(`${m.code.toLowerCase()}@merchant.pk`, `${m.name} Ops`, 'merchant', {
        merchant_id: m.id,
      });
      if (i < 3)
        mkUser(`admin.${m.code.toLowerCase()}@merchant.pk`, `${m.name} Admin`, 'merchant_admin', {
          merchant_id: m.id,
        });
      db.prepare(
        'INSERT INTO merchant_contacts (merchant_id, name, email, phone, role) VALUES (?, ?, ?, ?, ?)',
      ).run(
        m.id,
        `${pick(FIRST)[0]} ${pick(LAST)[0]}`,
        `finance@${m.code.toLowerCase()}.pk`,
        `0321${int(1000000, 9999999)}`,
        'Finance',
      );
    }
  })();

  // Shipments: day by day
  const weighted = merchants.flatMap((m) => Array(m.weight).fill(m));
  const byZone = Object.fromEntries(ZONES.map((z) => [z, couriers.filter((c) => c.zone === z)]));
  const zoneRows = Object.fromEntries(
    db
      .prepare('SELECT * FROM zones')
      .all()
      .map((z) => [z.code, z]),
  );
  const ins = {
    s: db.prepare(`INSERT INTO shipments (id, merchant_id, merchant_ref, tracking_token, service, status, priority, fragile, recipient_name, recipient_name_ur, recipient_phone,
      line1, line2, postcode, zone, lat, lng, weight_g, length_cm, width_cm, height_cm, cod_paisa, items_count, booked_at, promised_date, window_start, window_end, courier_id,
      attempts, next_attempt_date, otp, hold_reason, rate_version_id, base_paisa, surcharge_paisa, discount_paisa, tax_paisa, total_paisa, delivered_at, created_by, created_at, updated_at)
      VALUES (@id, @merchant_id, @merchant_ref, @tracking_token, @service, @status, @priority, @fragile, @recipient_name, @recipient_name_ur, @recipient_phone, @line1, @line2,
      @postcode, @zone, @lat, @lng, @weight_g, @length_cm, @width_cm, @height_cm, @cod_paisa, @items_count, @booked_at, @promised_date, @window_start, @window_end, @courier_id,
      @attempts, @next_attempt_date, @otp, @hold_reason, @rate_version_id, @base_paisa, @surcharge_paisa, @discount_paisa, @tax_paisa, @total_paisa, @delivered_at, 'USR-00001', @booked_at, @updated_at)`),
    item: db.prepare(
      'INSERT INTO shipment_items (shipment_id, sku, description, qty, unit_value_paisa) VALUES (?, ?, ?, ?, ?)',
    ),
    ev: db.prepare(
      'INSERT INTO shipment_events (shipment_id, at, status, actor_id, note) VALUES (?, ?, ?, ?, ?)',
    ),
    att: db.prepare(
      'INSERT INTO delivery_attempts (shipment_id, courier_id, at, reason, next_attempt_date) VALUES (?, ?, ?, ?, ?)',
    ),
    pod: db.prepare(
      `INSERT INTO pod (shipment_id, kind, otp_ok, courier_id, captured_at) VALUES (?, 'otp', 1, ?, ?)`,
    ),
    cod: db.prepare(
      'INSERT INTO cod_collections (shipment_id, courier_id, date, amount_paisa, collected_at) VALUES (?, ?, ?, ?, ?)',
    ),
    ret: db.prepare(
      `INSERT INTO returns (id, shipment_id, reason, status, created_at, closed_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ),
  };
  const worksOn = (c, d) =>
    cal.isWorkingDay(d) &&
    (weekday(d) !== 3 || c.night || (couriers.indexOf(c) % S.couriersPerZone) % 5 !== 4);
  const pickCourier = (zone, d, priority) => {
    const list = byZone[zone].filter((c) => worksOn(c, d) && (!priority || c.rating >= 4));
    return list.length ? pick(list) : null;
  };
  const refs = new Map();
  let made = 0;
  for (let d = start; d <= today; d = addDays(d, 1)) {
    const n = cal.isWorkingDay(d)
      ? S.perDay + int(-S.perDay / 5, S.perDay / 5)
      : Math.floor(S.perDay / 6);
    db.transaction(() => {
      for (let k = 0; k < n; k++) {
        const m = pick(weighted);
        const zone = chance(0.3) ? m.zone : pick(ZONES);
        const bookMin = d === today ? int(7 * 60, 10 * 60) : int(7 * 60, 21 * 60);
        const booked = pktInstant(d, minutesToTime(bookMin));
        const service =
          chance(0.08) && cal.isWorkingDay(d) && bookMin < 15 * 60 ? 'express' : 'standard';
        const promised =
          service === 'express' || (cal.isWorkingDay(d) && bookMin < 12 * 60)
            ? d
            : cal.nextWorkingDay(d);
        const [fn, fnu] = pick(FIRST),
          [ln, lnu] = pick(LAST);
        const postcode = String(ZONE_PC[zone] + int(0, 199));
        const pt = pointForPostcode(zoneRows[zone], postcode);
        const [prod, value] = pick(PRODUCTS);
        const qty = chance(0.2) ? int(2, 4) : 1;
        const cod = chance(0.55)
          ? Math.round((value * qty) / 100) * 100 * (chance(0.01) ? 12 : 1)
          : 0;
        const priority = prod === 'Prescription medicine' || chance(0.03);
        const s = {
          merchant_id: m.id,
          merchant_ref: `${m.code}-${100000 + made}`,
          tracking_token: randomToken(16),
          service,
          status: 'booked',
          priority: priority ? 1 : 0,
          fragile: chance(0.07) ? 1 : 0,
          recipient_name: `${fn} ${ln}`,
          recipient_name_ur: `${fnu} ${lnu}`,
          recipient_phone: `03${int(0, 49).toString().padStart(2, '0')}${int(1000000, 9999999)}`,
          line1: `House ${int(1, 450)}, ${pick(STREET_KINDS)} ${int(1, 40)}`,
          line2: pick(AREAS[zone]),
          postcode,
          zone,
          lat: pt.lat,
          lng: pt.lng,
          weight_g: int(150, 6000),
          length_cm: int(10, 50),
          width_cm: int(8, 40),
          height_cm: int(2, 30),
          cod_paisa: cod,
          items_count: qty,
          booked_at: iso(booked),
          promised_date: promised,
          window_start: null,
          window_end: null,
          courier_id: null,
          attempts: 0,
          next_attempt_date: null,
          otp: String(int(0, 9999)).padStart(4, '0'),
          hold_reason: cod > 5000000 ? 'cod_verification' : null,
          delivered_at: null,
        };
        if (chance(0.06)) {
          const ws = int(10, 16);
          s.window_start = `${ws}:00`;
          s.window_end = `${ws + 2}:00`;
        }
        const q = quote(ctx, m.id, d, s);
        Object.assign(s, {
          rate_version_id: q.version_id,
          base_paisa: q.base,
          surcharge_paisa: q.surcharge,
          discount_paisa: q.discount,
          tax_paisa: q.tax,
          total_paisa: q.total,
        });
        s.id = nextId(db, 'shipments');
        made++;
        const events = [
          [iso(booked), 'booked', s.hold_reason ? 'Held for COD verification' : null],
        ];
        const work = (day, t) => iso(pktInstant(day, minutesToTime(t)));
        let day = promised;
        const outcome = rnd();
        if (s.hold_reason && promised <= today && chance(0.7)) {
          s.hold_reason = 'released';
          events.push([
            work(d, Math.min(bookMin + 90, 23 * 60)),
            'booked',
            'COD verified; hold released',
          ]);
        }
        if (outcome < 0.025) {
          s.status = 'cancelled';
          events.push([
            iso(new Date(booked.getTime() + 3600000)),
            'cancelled',
            'Customer cancelled',
          ]);
        } else if (s.hold_reason === 'cod_verification') {
          // stays booked and held
        } else if (day > today || (day === today && chance(0.6))) {
          if (day === today && chance(0.5)) {
            const c = pickCourier(zone, day, priority);
            if (c) {
              s.status = chance(0.5) ? 'out_for_delivery' : 'assigned';
              s.courier_id = c.id;
              events.push([work(day, 8 * 60 + 10), 'assigned', null]);
              if (s.status === 'out_for_delivery')
                events.push([work(day, 9 * 60 + 5), 'out_for_delivery', null]);
            }
          }
        } else {
          let attempts = 0;
          const fails = outcome < 0.78 ? 0 : outcome < 0.9 ? 1 : outcome < 0.95 ? 2 : 3;
          let c = null;
          for (;;) {
            if (day > today) {
              s.status = 'attempted';
              s.next_attempt_date = day;
              break;
            }
            c = pickCourier(zone, day, priority) ?? c ?? byZone[zone][0];
            s.courier_id = c.id;
            events.push([work(day, 8 * 60 + 10), 'assigned', null]);
            events.push([work(day, c.night ? 16 * 60 + 20 : 9 * 60 + 5), 'out_for_delivery', null]);
            const t =
              (c.night ? 17 * 60 : 10 * 60) + int(0, 7 * 60) + (chance(0.04) ? int(300, 600) : 0);
            const at = iso(new Date(pktInstant(day, '00:00').getTime() + t * 60000));
            if (day === today && pktParts(at).minutes > pktParts(nowInstant).minutes) {
              s.status = 'out_for_delivery';
              break;
            }
            if (attempts < fails) {
              attempts++;
              const reason = pick([
                'recipient_absent',
                'wrong_address',
                'refused',
                'no_cash',
                'premises_closed',
              ]);
              const next = attempts >= 3 ? null : cal.nextWorkingDay(day);
              ins.att.run(s.id, c.id, at, reason, next);
              events.push([at, 'attempted', reason]);
              s.attempts = attempts;
              if (attempts >= 3) {
                s.status = 'return_to_origin';
                s.courier_id = null;
                events.push([at, 'return_to_origin', 'No delivery after 3 attempts']);
                const received = addDays(day, 2) <= today;
                if (received) {
                  s.status = 'returned';
                  s.delivered_at = work(addDays(day, 2), 14 * 60);
                  events.push([s.delivered_at, 'returned', 'Received back at the merchant']);
                }
                ins.ret.run(
                  nextId(db, 'returns'),
                  s.id,
                  'No delivery after 3 attempts',
                  received ? 'received' : 'open',
                  at,
                  received ? s.delivered_at : null,
                );
                break;
              }
              s.next_attempt_date = next;
              day = next;
              continue;
            }
            s.status = 'delivered';
            s.delivered_at = at;
            events.push([at, 'delivered', null]);
            break;
          }
        }
        s.updated_at = events[events.length - 1][0];
        ins.s.run(s);
        ins.item.run(s.id, `SKU-${int(10000, 99999)}`, prod, qty, value);
        for (const [at, st, note] of events)
          ins.ev.run(s.id, at, st, st === 'booked' ? 'USR-00001' : 'USR-00003', note);
        if (s.status === 'delivered') {
          ins.pod.run(s.id, s.courier_id, s.delivered_at);
          if (s.cod_paisa > 0)
            ins.cod.run(s.id, s.courier_id, pktDate(s.delivered_at), s.cod_paisa, s.delivered_at);
        }
        refs.set(s.id, s);
      }
    })();
  }

  // Cash handovers: matched for past days, a few short.
  db.transaction(() => {
    const days = db
      .prepare(
        'SELECT courier_id, date, SUM(amount_paisa) AS amt FROM cod_collections WHERE date < ? GROUP BY courier_id, date',
      )
      .all(today);
    for (const r of days) {
      const short = chance(0.015) ? int(1, 3) * 10000 : 0;
      db.prepare(
        'INSERT INTO cash_handovers (courier_id, date, amount_paisa, received_by, at) VALUES (?, ?, ?, ?, ?)',
      ).run(r.courier_id, r.date, r.amt - short, 'USR-00005', iso(pktInstant(r.date, '21:30')));
    }
  })();

  // Weekly invoices and payouts for completed weeks.
  let ws;
  ws = weekStart(addDays(start, 7));
  while (addDays(ws, 6) < today) {
    clock.set(pktInstant(addDays(ws, 7), '09:00').toISOString());
    runWeek(ctx, sys, ws);
    createRun(ctx, { user: { id: 'USR-00005' } }, ws);
    db.prepare(
      `UPDATE payout_runs SET status = 'approved', approved_by = 'USR-00006' WHERE week_start = ? AND ? < ?`,
    ).run(ws, addDays(ws, 13), today);
    ws = addDays(ws, 7);
  }
  clock.set(nowInstant.toISOString());

  // Pickups: most merchants every working day; today's still open.
  db.transaction(() => {
    const zoneCouriers = (zone, d) => byZone[zone].filter((c) => worksOn(c, d));
    for (let d = start; d <= today; d = addDays(d, 1)) {
      if (!cal.isWorkingDay(d)) continue;
      for (const m of merchants) {
        if (!chance(0.6)) continue;
        const slot = chance(0.6) ? 'morning' : 'afternoon';
        const cs = zoneCouriers(m.zone, d);
        const c = cs.length ? pick(cs) : null;
        const past = d < today;
        const missed = past && chance(0.04);
        const status = past
          ? missed
            ? 'missed'
            : 'picked_up'
          : c && chance(0.6)
            ? 'assigned'
            : 'requested';
        const expected = int(3, 25) * m.weight;
        const id = nextId(db, 'pickups');
        const at = iso(pktInstant(addDays(d, -1), '17:00'));
        const addr = db.prepare('SELECT address FROM merchants WHERE id = ?').get(m.id).address;
        db.prepare(
          `INSERT INTO pickups (id, merchant_id, date, slot, address, zone, expected_parcels, collected_parcels, status, courier_id, notes, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USR-00001', ?, ?)`,
        ).run(
          id,
          m.id,
          d,
          slot,
          addr,
          m.zone,
          expected,
          status === 'picked_up' ? Math.max(0, expected + int(-3, 2)) : null,
          status,
          status === 'requested' ? null : (c?.id ?? null),
          missed ? 'Merchant not ready' : null,
          at,
          at,
        );
      }
    }
  })();

  // Address book: a few saved recipients per merchant.
  db.transaction(() => {
    for (const m of merchants) {
      for (let k = 0; k < 4; k++) {
        const zone = pick(ZONES);
        const postcode = String(ZONE_PC[zone] + int(0, 199));
        const pt = pointForPostcode(zoneRows[zone], postcode);
        const [fn] = pick(FIRST),
          [ln] = pick(LAST);
        db.prepare(
          'INSERT INTO addresses (id, merchant_id, label, name, phone, line1, line2, postcode, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).run(
          nextId(db, 'addresses'),
          m.id,
          pick(['Warehouse', 'Regular customer', 'Retail partner', 'Head office']) + ` ${k + 1}`,
          `${fn} ${ln}`,
          `03${int(10, 49)}${int(1000000, 9999999)}`,
          `Plot ${int(1, 300)}, ${pick(STREET_KINDS)} ${int(1, 30)}`,
          pick(AREAS[zone]),
          postcode,
          pt.lat,
          pt.lng,
        );
      }
    }
  })();

  // Claims on a few delivered and lost shipments.
  db.transaction(() => {
    const delivered = db
      .prepare(
        `SELECT s.id, s.merchant_id, s.delivered_at FROM shipments s WHERE s.status = 'delivered' ORDER BY s.id`,
      )
      .all();
    const n = Math.max(6, Math.floor(delivered.length / 400));
    for (let i = 0; i < n; i++) {
      const s = delivered[Math.floor(rnd() * delivered.length)];
      if (db.prepare('SELECT 1 FROM claims WHERE shipment_id = ?').get(s.id)) continue;
      const value = db
        .prepare(
          'SELECT COALESCE(SUM(qty * unit_value_paisa), 0) AS v FROM shipment_items WHERE shipment_id = ?',
        )
        .get(s.id).v;
      const amount = Math.min(value, 2500000, int(500, 8000) * 100);
      const created = new Date(Date.parse(s.delivered_at) + int(2, 100) * 3600000);
      if (created > nowInstant) continue;
      const status = pick(['submitted', 'under_review', 'approved', 'rejected']);
      const decided = ['approved', 'rejected'].includes(status)
        ? iso(new Date(created.getTime() + int(1, 3) * 86400000))
        : null;
      if (decided && decided > iso(nowInstant)) continue;
      db.prepare(
        `INSERT INTO claims (id, shipment_id, merchant_id, kind, description, amount_claimed_paisa, amount_approved_paisa, status, decision_note, decided_by, decided_at, created_by, created_at)
        VALUES (?, ?, ?, 'damage', ?, ?, ?, ?, ?, ?, ?, 'USR-00001', ?)`,
      ).run(
        nextId(db, 'claims'),
        s.id,
        s.merchant_id,
        'Box crushed, item broken on arrival. Photos attached by customer.',
        amount,
        status === 'approved' ? amount : null,
        status,
        status === 'rejected' ? 'Packaging was not suitable for fragile goods' : null,
        decided ? 'USR-00005' : null,
        decided,
        iso(created),
      );
    }
  })();

  // Settlements for completed weeks.
  ws = weekStart(addDays(start, 7));
  while (addDays(ws, 6) < today) {
    clock.set(pktInstant(addDays(ws, 8), '09:00').toISOString());
    if (addDays(ws, 8) <= today) {
      runSettlements(ctx, sys, ws);
      db.prepare(
        `UPDATE settlements SET status = 'paid', bank_reference = 'IBFT' || substr(id, 5), paid_at = created_at WHERE week_start = ? AND ? < ?`,
      ).run(ws, addDays(ws, 10), today);
    }
    ws = addDays(ws, 7);
  }
  clock.set(nowInstant.toISOString());
  // Payments: older invoices mostly paid.
  db.transaction(() => {
    for (const inv of db.prepare(`SELECT * FROM invoices ORDER BY issue_date`).all()) {
      if (inv.due_date >= today || chance(0.25)) continue;
      const bal = inv.total_paisa - inv.credited_paisa - inv.paid_paisa;
      if (bal <= 0) continue;
      db.prepare(
        'INSERT INTO payments (invoice_id, amount_paisa, paid_on, method, reference) VALUES (?, ?, ?, ?, ?)',
      ).run(
        inv.id,
        bal,
        addDays(inv.issue_date, int(2, 20)),
        pick(['bank', 'cheque']),
        `TRX${int(100000, 999999)}`,
      );
      db.prepare(
        `UPDATE invoices SET paid_paisa = paid_paisa + ?, status = 'paid' WHERE id = ?`,
      ).run(bal, inv.id);
    }
  })();

  // Support tickets
  const shipIds = [...refs.keys()];
  const staff = ['USR-00007', 'USR-00008'];
  db.transaction(() => {
    const n = Math.max(20, Math.floor(shipIds.length / 50));
    for (let i = 0; i < n; i++) {
      const sid = pick(shipIds);
      const s = refs.get(sid);
      const [cat, subject] = pick(TICKET_SUBJECTS);
      const created = new Date(Math.max(Date.parse(s.booked_at) + int(1, 72) * 3600000, 0));
      if (created > nowInstant) continue;
      const id = nextId(db, 'tickets');
      clock.set(created.toISOString());
      const due = slaDue(ctx, created);
      const answered = created < new Date(nowInstant.getTime() - 86400000) || chance(0.5);
      const firstAt = answered
        ? new Date(Date.parse(due.first_response_due) - int(-120, 200) * 60000)
        : null;
      const resolved =
        answered && chance(0.7) && firstAt < nowInstant
          ? new Date(firstAt.getTime() + int(1, 30) * 3600000)
          : null;
      const status =
        resolved && resolved < nowInstant
          ? pick(['resolved', 'closed'])
          : answered
            ? 'pending'
            : 'open';
      db.prepare(
        `INSERT INTO tickets (id, number, merchant_id, shipment_id, subject, category, status, priority, assignee_id, created_by, created_at, first_response_due, first_response_at, resolution_due, resolved_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        Number(id.split('-')[1]),
        s.merchant_id,
        sid,
        subject,
        cat,
        status,
        pick(['low', 'normal', 'normal', 'high']),
        pick(staff),
        'USR-00001',
        iso(created),
        due.first_response_due,
        firstAt && firstAt < nowInstant ? iso(firstAt) : null,
        due.resolution_due,
        resolved && resolved < nowInstant && status !== 'pending' ? iso(resolved) : null,
      );
      db.prepare(
        'INSERT INTO ticket_messages (ticket_id, author_id, body, internal, created_at) VALUES (?, ?, ?, 0, ?)',
      ).run(id, null, `Hi, ${subject.toLowerCase()} for ${sid}. Please check.`, iso(created));
      if (firstAt && firstAt < nowInstant) {
        db.prepare(
          'INSERT INTO ticket_messages (ticket_id, author_id, body, internal, created_at) VALUES (?, ?, ?, 1, ?)',
        ).run(
          id,
          pick(staff),
          'Checked the timeline, courier notes attached.',
          iso(new Date(firstAt.getTime() - 60000)),
        );
        db.prepare(
          'INSERT INTO ticket_messages (ticket_id, author_id, body, internal, created_at) VALUES (?, ?, ?, 0, ?)',
        ).run(
          id,
          pick(staff),
          'Thanks for reaching out. We are looking into it and will update you shortly.',
          iso(firstAt),
        );
      }
    }
  })();
  clock.set(nowInstant.toISOString());

  // Outbox history, opt-outs and webhooks
  db.transaction(() => {
    for (const sid of shipIds.slice(-200)) {
      const s = refs.get(sid);
      const status = chance(0.03) ? 'failed' : 'sent';
      db.prepare(
        `INSERT INTO outbox (channel, to_addr, template, payload_json, status, attempts, next_attempt_at, last_error, created_at, sent_at) VALUES ('sms', ?, 'booked', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        s.recipient_phone,
        JSON.stringify({ id: sid }),
        status,
        status === 'failed' ? 5 : 1,
        s.booked_at,
        status === 'failed' ? 'Gateway timeout' : null,
        s.booked_at,
        status === 'sent' ? s.booked_at : null,
      );
    }
    db.prepare('INSERT INTO sms_optouts (phone, at) VALUES (?, ?)').run(
      refs.get(shipIds[3]).recipient_phone,
      iso(nowInstant),
    );
    for (const m of merchants.slice(0, 3)) {
      db.prepare(
        `INSERT INTO webhooks (id, merchant_id, url, secret, events, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)`,
      ).run(
        nextId(db, 'webhooks'),
        m.id,
        `https://hooks.${m.code.toLowerCase()}.example.com/lastmile`,
        `whsec_${randomToken(32)}`,
        'shipment.delivered,shipment.attempted,shipment.return_to_origin',
        iso(pktInstant(start, '12:00')),
      );
    }
  })();

  // Depot scans for today's routed work, a few exceptions and recipient ratings.
  db.transaction(() => {
    const todays = db
      .prepare(
        `SELECT id, zone FROM shipments WHERE promised_date = ? AND status IN ('assigned', 'out_for_delivery')`,
      )
      .all(today);
    for (const sh of todays) {
      db.prepare(
        'INSERT INTO scans (shipment_id, kind, depot, scanned_by, at) VALUES (?, ?, ?, ?, ?)',
      ).run(sh.id, 'inbound', sh.zone, 'USR-00003', iso(pktInstant(today, '07:10')));
    }
    const open = db
      .prepare(`SELECT id FROM shipments WHERE status IN ('booked', 'attempted') ORDER BY id`)
      .all();
    const kinds = ['address_problem', 'damaged_in_depot', 'missing', 'other'];
    const text = {
      address_problem: 'House number does not exist on the street',
      damaged_in_depot: 'Outer box torn during sorting',
      missing: 'Not found on the shelf at inbound',
      other: 'Recipient asked to hold',
    };
    for (let i = 0; i < Math.min(open.length, Math.max(4, Math.floor(open.length / 15))); i++) {
      const sh = open[Math.floor(rnd() * open.length)];
      if (db.prepare('SELECT 1 FROM exceptions WHERE shipment_id = ?').get(sh.id)) continue;
      const pr = chance(0.3) ? 'high' : 'normal';
      const openedAt = new Date(nowInstant.getTime() - int(1, 40) * 3600000);
      const due = cal.addBusinessMinutes(openedAt, pr === 'high' ? 240 : 540).toISOString();
      const kind = pick(kinds);
      db.prepare(
        `INSERT INTO exceptions (id, shipment_id, kind, priority, status, description, due_at, opened_by, opened_at) VALUES (?, ?, ?, ?, 'open', ?, ?, 'USR-00003', ?)`,
      ).run(nextId(db, 'exceptions'), sh.id, kind, pr, text[kind], due, iso(openedAt));
    }
    const delivered = db
      .prepare(
        `SELECT id, courier_id, delivered_at FROM shipments WHERE status = 'delivered' ORDER BY id`,
      )
      .all();
    for (const sh of delivered) {
      if (!chance(0.25)) continue;
      const c = couriers.find((x) => x.id === sh.courier_id);
      const stars = Math.max(1, Math.min(5, Math.round((c?.rating ?? 4) + (rnd() - 0.5) * 2)));
      const at = new Date(Date.parse(sh.delivered_at) + int(1, 30) * 3600000);
      if (at > nowInstant) continue;
      const comment =
        stars <= 2
          ? pick(['Rude on the phone', 'Came very late', 'Did not call before arriving'])
          : stars === 5
            ? pick(['Very polite', 'Fast delivery', null])
            : null;
      db.prepare(
        'INSERT INTO feedback (shipment_id, courier_id, stars, comment, at) VALUES (?, ?, ?, ?, ?)',
      ).run(sh.id, sh.courier_id, stars, comment, iso(at));
    }
  })();

  // Fleet: services, odometer and fuel; one unsafe defect grounds a van in the east.
  db.transaction(() => {
    const KM_DAY = { bike: 60, car: 90, van: 110, truck: 110 };
    for (const v of db.prepare('SELECT * FROM vehicles ORDER BY id').all()) {
      const interval = { bike: 3000, car: 10000, van: 15000, truck: 15000 }[v.type];
      const lastServiceKm = int(5, 40) * 1000;
      const sinceService = int(0, Math.floor(interval * 0.8));
      const servicedOn = addDays(today, -int(5, 150));
      db.prepare(
        'INSERT INTO vehicle_services (vehicle_id, serviced_on, odometer_km, workshop, cost_paisa, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(
        v.id,
        servicedOn,
        lastServiceKm,
        pick(['Honda Service Centre', 'Toyota Garden Town', 'Al-Madina Motors', 'Depot workshop']),
        int(1500, 25000) * 100,
        'Oil, filters, brakes checked',
        'USR-00003',
        iso(pktInstant(servicedOn, '12:00')),
      );
      let km = lastServiceKm + sinceService;
      for (let d = 14; d >= 0; d--) {
        const day = addDays(today, -d);
        if (!cal.isWorkingDay(day)) continue;
        km += KM_DAY[v.type] + int(-15, 15);
        db.prepare('INSERT INTO odometer_readings (vehicle_id, km, at) VALUES (?, ?, ?)').run(
          v.id,
          km,
          iso(pktInstant(day, '08:30')),
        );
        if (d % 3 === 0 && v.type !== 'bike') {
          db.prepare(
            'INSERT INTO fuel_logs (vehicle_id, date, litres_ml, amount_paisa, odometer_km, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          ).run(
            v.id,
            day,
            int(15, 40) * 1000,
            int(4500, 11000) * 100,
            km,
            iso(pktInstant(day, '19:00')),
          );
        }
      }
    }
    const eastVan = db
      .prepare(
        `SELECT v.id FROM vehicles v JOIN couriers c ON c.vehicle_id = v.id WHERE c.zone = 'east' AND v.type = 'van' LIMIT 1`,
      )
      .get();
    if (eastVan) {
      db.prepare(
        `INSERT INTO vehicle_defects (vehicle_id, description, severity, status, reported_by, reported_at) VALUES (?, 'Front brake pads worn through', 'unsafe', 'open', 'USR-00003', ?)`,
      ).run(eastVan.id, iso(new Date(nowInstant.getTime() - 3 * 3600000)));
    }
    const anyBike = db
      .prepare(`SELECT id FROM vehicles WHERE type = 'bike' LIMIT 1 OFFSET 3`)
      .get();
    if (anyBike)
      db.prepare(
        `INSERT INTO vehicle_defects (vehicle_id, description, severity, status, reported_by, reported_at) VALUES (?, 'Mirror cracked', 'minor', 'open', 'USR-00003', ?)`,
      ).run(anyBike.id, iso(nowInstant));
  })();

  // Depot deposits for reconciled cash of past days; most confirmed by the bank.
  db.transaction(() => {
    const days = db
      .prepare(`SELECT DISTINCT date FROM cash_handovers WHERE date < ? ORDER BY date`)
      .all(today)
      .map((r) => r.date);
    let slip = 700000;
    for (const day of days) {
      for (const zone of ZONES) {
        const hs = db
          .prepare(
            `SELECT h.* FROM cash_handovers h JOIN couriers c ON c.id = h.courier_id WHERE c.zone = ? AND h.date = ? AND h.deposit_id IS NULL`,
          )
          .all(zone, day)
          .filter((h) => {
            const col = db
              .prepare(
                'SELECT COALESCE(SUM(amount_paisa), 0) v FROM cod_collections WHERE courier_id = ? AND date = ?',
              )
              .get(h.courier_id, day).v;
            return col === h.amount_paisa;
          });
        if (!hs.length) continue;
        const depOn = cal.nextWorkingDay(day);
        if (depOn >= today) continue;
        const id = nextId(db, 'deposits');
        const amount = hs.reduce((t, h) => t + h.amount_paisa, 0);
        const slipNo = `HBL-${slip++}`;
        const confirmed = daysBetween(depOn, today) > 2 || chance(0.5);
        db.prepare(
          `INSERT INTO deposits (id, depot, slip_number, amount_paisa, deposited_on, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 'USR-00005', ?)`,
        ).run(
          id,
          zone,
          slipNo,
          amount,
          depOn,
          confirmed ? 'confirmed' : 'pending',
          iso(pktInstant(depOn, '11:00')),
        );
        for (const h of hs)
          db.prepare('UPDATE cash_handovers SET deposit_id = ? WHERE id = ?').run(id, h.id);
        if (confirmed) {
          const line = db
            .prepare(
              'INSERT INTO bank_lines (statement_id, date, reference, amount_paisa, deposit_id, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .run(
              `BS-${depOn}`,
              depOn,
              slipNo,
              amount,
              id,
              iso(pktInstant(addDays(depOn, 1), '10:00')),
            );
          db.prepare('UPDATE deposits SET bank_line_id = ? WHERE id = ?').run(
            line.lastInsertRowid,
            id,
          );
        }
      }
    }
  })();

  // Merchant applications in different states.
  db.transaction(() => {
    const apps = [
      ['Lahore Leather Co', 'Usman Tariq', 'submitted'],
      ['Gulberg Gadgets', 'Hira Malik', 'in_review'],
      ['Desi Spices Online', 'Faisal Raza', 'more_info'],
      ['Mall Road Books', 'Sana Iqbal', 'rejected'],
    ];
    apps.forEach(([name, contact, status], i) => {
      const id = nextId(db, 'merchant_applications');
      const created = iso(new Date(nowInstant.getTime() - (i + 1) * 2 * 86400000));
      db.prepare(
        `INSERT INTO merchant_applications (id, business_name, contact_name, email, phone, ntn, owner_cnic, address, postcode, expected_monthly_parcels, status, reviewer_id, note, more_info_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        name,
        contact,
        `${contact.split(' ')[0].toLowerCase()}@${name.replace(/\W/g, '').toLowerCase()}.pk`,
        `0300${int(1000000, 9999999)}`,
        `${int(1000000, 9999999)}-${int(0, 9)}`,
        `35202-${int(1000000, 9999999)}-${int(1, 9)}`,
        `${int(1, 90)} ${pick(AREAS.central)} Road`,
        '54810',
        int(200, 3000),
        status,
        status === 'submitted' ? null : 'USR-00001',
        status === 'more_info'
          ? 'Please upload a utility bill for the pickup address'
          : status === 'rejected'
            ? 'Business registration could not be verified'
            : null,
        status === 'more_info' ? created : null,
        created,
        created,
      );
    });
  })();

  // Customer return requests on recent deliveries; a third of merchants accept returns automatically.
  db.transaction(() => {
    db.prepare(
      `UPDATE contracts SET customer_returns = 1 WHERE status = 'active' AND merchant_id IN (SELECT id FROM merchants WHERE CAST(substr(id, 5) AS INTEGER) % 3 = 0)`,
    ).run();
    const recent = db
      .prepare(
        `SELECT id, merchant_id, delivered_at FROM shipments WHERE status = 'delivered' AND delivered_at >= ? ORDER BY id`,
      )
      .all(iso(pktInstant(addDays(today, -6), '00:00')));
    const reasons = ['damaged', 'wrong_item', 'not_as_described', 'changed_mind'];
    for (const sh of recent) {
      if (!chance(0.03)) continue;
      const at = new Date(Date.parse(sh.delivered_at) + int(2, 48) * 3600000);
      if (at > nowInstant) continue;
      db.prepare(
        `INSERT INTO return_requests (id, shipment_id, merchant_id, reason, comment, status, created_at) VALUES (?, ?, ?, ?, ?, 'requested', ?)`,
      ).run(
        nextId(db, 'return_requests'),
        sh.id,
        sh.merchant_id,
        pick(reasons),
        pick([null, 'Size too small', 'Colour differs from the photo', 'Box was crushed']),
        iso(at),
      );
    }
  })();

  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('seed_today', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(today);
  db.pragma('foreign_keys = ON');
  return { today, shipments: made, merchants: merchants.length, couriers: couriers.length };
}

// CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (k, d) => {
    const i = process.argv.indexOf(`--${k}`);
    return i > 0 ? process.argv[i + 1] : d;
  };
  const out = path.resolve(arg('out', process.env.LM_DB ?? 'data/lastmile.db'));
  for (const f of [out, `${out}-wal`, `${out}-shm`]) fs.rmSync(f, { force: true });
  const db = openDb(out);
  migrate(db);
  const t = Date.now();
  const r = await seed(db, {
    size: arg('size', 'full'),
    today: arg('today', undefined) ?? pktDate(new Date()),
  });
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();
  console.log(`Seeded ${out}: ${JSON.stringify(r)} in ${((Date.now() - t) / 1000).toFixed(1)}s`);
}
