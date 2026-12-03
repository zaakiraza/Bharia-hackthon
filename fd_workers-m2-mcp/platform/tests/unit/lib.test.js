import { describe, it, expect } from 'vitest';
import {
  validate,
  str,
  int,
  num,
  bool,
  oneOf,
  date,
  time,
  email,
  phone,
  arrayOf,
  normalisePhone,
} from '../../server/lib/validate.js';
import { parseCsv, parseCsvObjects, toCsv, csvField } from '../../server/lib/csv.js';
import {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  totp,
  verifyTotp,
  base32Decode,
  sha256,
  hmacHex,
  safeEqual,
} from '../../server/lib/crypto.js';
import { Cache } from '../../server/lib/cache.js';
import { Clock } from '../../server/lib/clock.js';
import { pageParams, sortClause } from '../../server/lib/paging.js';
import { randomToken, randomOtp } from '../../server/lib/ids.js';
import { isPrivateIp } from '../../server/modules/webhooks/net.js';
import { chargeableGrams, volumetricGrams } from '../../server/modules/rate-cards/pricing.js';
import { shiftSpan } from '../../server/modules/shifts/service.js';
import { canMove, TRANSITIONS, FINAL } from '../../server/modules/shipments/state.js';
import { flag, kgToGrams, rowToInput } from '../../server/modules/imports/routes.js';
import { render } from '../../server/modules/notifications/service.js';

describe('validate', () => {
  it('collects every error', () => {
    try {
      validate(
        { a: 'x', b: 1.5 },
        { a: int({ required: true }), b: int(), c: str({ required: true }) },
      );
      throw new Error('should fail');
    } catch (e) {
      expect(e.status).toBe(422);
      expect(Object.keys(e.details).sort()).toEqual(['a', 'b', 'c']);
    }
  });
  it('coerces and trims', () => {
    const v = validate(
      { n: '42', s: '  hi  ', b: 'true', f: '2.5' },
      { n: int(), s: str(), b: bool(), f: num() },
    );
    expect(v).toEqual({ n: 42, s: 'hi', b: true, f: 2.5 });
  });
  it('applies defaults and partial mode', () => {
    expect(validate({}, { x: int({ default: 3 }) })).toEqual({ x: 3 });
    expect(validate({}, { x: int({ required: true }) }, { partial: true })).toEqual({});
  });
  it('nullable fields accept null', () => {
    expect(validate({ x: null }, { x: str({ nullable: true }) })).toEqual({ x: null });
  });
  it('rule builders', () => {
    const ok = (rule, v) => !rule.check(rule.coerce ? rule.coerce(v) : v);
    expect(ok(oneOf(['a', 'b']), 'a')).toBe(true);
    expect(ok(oneOf(['a', 'b']), 'c')).toBe(false);
    expect(ok(date(), '2026-02-30')).toBe(false);
    expect(ok(date(), '2026-02-28')).toBe(true);
    expect(ok(time(), '23:59')).toBe(true);
    expect(ok(time(), '24:00')).toBe(false);
    expect(ok(email(), ' A@B.PK ')).toBe(true);
    expect(ok(email(), 'nope')).toBe(false);
    expect(ok(phone(), '0300 123 4567')).toBe(true);
    expect(ok(phone(), '+923001234567')).toBe(true);
    expect(ok(phone(), '0421234567')).toBe(false);
    expect(ok(arrayOf(int({ min: 1 })), [1, '2'])).toBe(true);
    expect(ok(arrayOf(int({ min: 1 }), { min: 1 }), [])).toBe(false);
    expect(ok(str({ pattern: /^[A-Z]+$/ }), 'abc')).toBe(false);
  });
  it('normalises phones', () => {
    expect(normalisePhone('+92 300-1234567')).toBe('03001234567');
    expect(normalisePhone('0300 1234567')).toBe('03001234567');
  });
});

describe('csv', () => {
  it('round trips awkward fields', () => {
    const rows = [{ a: 'x,y', b: 'say "hi"', c: 'line\nbreak', d: null }];
    const text = toCsv(rows);
    expect(text).toBe('a,b,c,d\r\n"x,y","say ""hi""","line\nbreak",\r\n');
    expect(parseCsv(text)).toEqual([
      ['a', 'b', 'c', 'd'],
      ['x,y', 'say "hi"', 'line\nbreak', ''],
    ]);
  });
  it('objects with line numbers, BOM and blank lines', () => {
    const o = parseCsvObjects('﻿Name,Age\r\nAli,3\r\n\r\nSara,4');
    expect(o).toEqual([
      { _line: 2, name: 'Ali', age: '3' },
      { _line: 3, name: 'Sara', age: '4' },
    ]);
  });
  it('csvField', () => {
    expect(csvField(5)).toBe('5');
    expect(csvField(undefined)).toBe('');
  });
});

describe('crypto', () => {
  it('passwords', () => {
    const h = hashPassword('secret-password');
    expect(h).toMatch(/^scrypt\$/);
    expect(verifyPassword('secret-password', h)).toBe(true);
    expect(verifyPassword('wrong', h)).toBe(false);
    expect(verifyPassword('x', null)).toBe(false);
    expect(hashPassword('a')).not.toBe(hashPassword('a'));
  });
  it('tokens', () => {
    const t = signToken({ sub: 'u', exp: 1 }, 'k');
    expect(verifyToken(t, 'k')).toEqual({ sub: 'u', exp: 1 });
    expect(verifyToken(t, 'other')).toBeNull();
    expect(verifyToken('garbage', 'k')).toBeNull();
    expect(verifyToken(`${t}x`, 'k')).toBeNull();
  });
  it('TOTP matches RFC 6238 test vector style and accepts one step of drift', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
    expect(totp(secret, 59000)).toBe('287082');
    expect(verifyTotp(secret, '287082', 59000 + 30000)).toBe(true);
    expect(verifyTotp(secret, '287082', 59000 + 90000)).toBe(false);
  });
  it('hashes', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hmacHex('key', 'The quick brown fox jumps over the lazy dog')).toBe(
      'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8',
    );
    expect(safeEqual('a', 'a')).toBe(true);
    expect(safeEqual('a', 'ab')).toBe(false);
  });
});

describe('cache and clock', () => {
  it('ttl and tags', () => {
    const clock = new Clock();
    clock.set('2026-01-01T00:00:00Z');
    const c = new Cache(clock);
    c.set('a', 1, { ttlMs: 1000, tags: ['t'] });
    c.set('b', 2, { tags: ['t'] });
    c.set('c', 3);
    expect(c.get('a')).toBe(1);
    clock.advance(1001);
    expect(c.get('a')).toBeUndefined();
    c.invalidateTag('t');
    expect(c.get('b')).toBeUndefined();
    expect(c.get('c')).toBe(3);
    let calls = 0;
    c.wrap('w', () => ++calls);
    c.wrap('w', () => ++calls);
    expect(calls).toBe(1);
  });
  it('clock release', () => {
    const clock = new Clock();
    clock.set('2020-01-01T00:00:00Z');
    expect(clock.now().getUTCFullYear()).toBe(2020);
    clock.release();
    expect(clock.now().getUTCFullYear()).toBeGreaterThan(2024);
  });
});

describe('paging and ids', () => {
  it('page params', () => {
    expect(pageParams({})).toEqual({ page: 1, per: 25, limit: 25, offset: 0 });
    expect(pageParams({ page: '3', per_page: '10' }).offset).toBe(20);
    expect(() => pageParams({ per_page: '0' })).toThrow();
    expect(() => pageParams({ page: 'x' })).toThrow();
  });
  it('sort whitelist with a tiebreak', () => {
    expect(sortClause('-a', ['a'], 'b ASC', 'id ASC')).toBe('a DESC, id ASC');
    expect(sortClause(undefined, ['a'], 'b ASC', 'id ASC')).toBe('b ASC, id ASC');
    expect(() => sortClause('password', ['a'], 'b', 'id')).toThrow();
  });
  it('random tokens', () => {
    const t = randomToken(16);
    expect(t).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(t).not.toMatch(/[0O1lI]/);
    expect(new Set(Array.from({ length: 200 }, () => randomToken(16))).size).toBe(200);
    expect(randomOtp()).toMatch(/^\d{4}$/);
  });
});

describe('private addresses', () => {
  it.each([
    ['127.0.0.1', true],
    ['10.1.2.3', true],
    ['172.16.0.1', true],
    ['172.31.255.255', true],
    ['172.32.0.1', false],
    ['192.168.1.1', true],
    ['169.254.169.254', true],
    ['100.64.0.1', true],
    ['0.0.0.0', true],
    ['8.8.8.8', false],
    ['::1', true],
    ['fd00::1', true],
    ['fe80::1', true],
    ['::ffff:10.0.0.1', true],
    ['::ffff:7f00:1', true],
    ['2001:4860:4860::8888', false],
  ])('%s private = %s', (ip, want) => expect(isPrivateIp(ip)).toBe(want));
});

describe('domain helpers', () => {
  it('chargeable weight', () => {
    expect(volumetricGrams(50, 40, 30)).toBe(12000);
    expect(chargeableGrams({ weight_g: 1001, length_cm: 1, width_cm: 1, height_cm: 1 })).toBe(1500);
    expect(chargeableGrams({ weight_g: 500, length_cm: 1, width_cm: 1, height_cm: 1 })).toBe(500);
    expect(chargeableGrams({ weight_g: 100, length_cm: 40, width_cm: 30, height_cm: 20 })).toBe(
      5000,
    );
  });
  it('shift spans across midnight', () => {
    expect(shiftSpan({ start_time: '16:00', end_time: '00:00' })).toEqual({
      start: 960,
      end: 1440,
    });
    expect(shiftSpan({ start_time: '22:00', end_time: '06:00' })).toEqual({
      start: 1320,
      end: 1800,
    });
    expect(shiftSpan({ start_time: '09:00', end_time: '18:00' })).toEqual({
      start: 540,
      end: 1080,
    });
  });
  it('state machine', () => {
    for (const f of FINAL) expect(TRANSITIONS[f]).toEqual([]);
    expect(canMove('booked', 'assigned')).toBe(true);
    expect(canMove('delivered', 'return_to_origin')).toBe(false);
    expect(canMove('out_for_delivery', 'cancelled')).toBe(false);
    expect(canMove('attempted', 'return_to_origin')).toBe(true);
  });
  it('import parsing', () => {
    expect(flag('YES')).toBe(true);
    expect(flag('')).toBe(false);
    expect(() => flag('maybe')).toThrow();
    expect(kgToGrams('1.25')).toBe(1250);
    expect(kgToGrams('2')).toBe(2000);
    expect(() => kgToGrams('1,5')).toThrow();
    const input = rowToInput({
      recipient_name: 'A',
      recipient_phone: '03001234567',
      line1: 'x',
      postcode: '54010',
      weight_kg: '1',
      length_cm: '1',
      width_cm: '1',
      height_cm: '1',
      cod: '10.50',
      priority: 'y',
      fragile: '',
    });
    expect(input.cod_paisa).toBe(1050);
    expect(input.priority).toBe(true);
    try {
      rowToInput({ recipient_name: '', postcode: 'x' });
    } catch (e) {
      expect(Object.keys(e.fields)).toEqual(
        expect.arrayContaining(['weight_g', 'recipient_name', 'postcode']),
      );
    }
  });
  it('template rendering', () => {
    expect(render('Hi {{name}}, {{missing}}!', { name: 'Ali' })).toBe('Hi Ali, !');
    expect(render(null, {})).toBe('');
  });
});
