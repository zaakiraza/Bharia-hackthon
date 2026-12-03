// Test harness: every test file gets its own in-memory copy of a seeded snapshot.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import request from 'supertest';
import { fileURLToPath } from 'node:url';
import { migrate } from '../server/lib/db.js';
import { createApp } from '../server/app.js';
import { createContext } from '../server/context.js';
import { Clock } from '../server/lib/clock.js';
import { seed, PASSWORD } from '../seed/build.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TODAY = '2026-12-09';
export const NOW = '2026-12-09T05:30:00.000Z'; // 10:30 PKT, Wednesday
const SNAP = path.join(HERE, '.snapshot', `test-${TODAY}.db`);

export async function snapshotBuffer() {
  if (!fs.existsSync(SNAP)) {
    fs.mkdirSync(path.dirname(SNAP), { recursive: true });
    const tmp = `${SNAP}.${process.pid}.tmp`;
    const db = new Database(tmp);
    db.pragma('foreign_keys = ON');
    migrate(db);
    await seed(db, { size: 'test', today: TODAY });
    db.close();
    fs.renameSync(tmp, SNAP);
  }
  return fs.readFileSync(SNAP);
}

/** A fresh platform on a copy of the snapshot. Returns helpers bound to it. */
export async function platform({ now = NOW, fetchImpl, dnsLookup, transport, log } = {}) {
  const db = new Database(await snapshotBuffer());
  db.pragma('foreign_keys = ON');
  migrate(db);
  const clock = new Clock();
  clock.set(now);
  const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-files-'));
  const ctx = createContext({
    db,
    clock,
    config: {
      storageDir,
      secret: 'test-secret',
      testHooks: true,
      log: log ?? { error() {} },
      transport,
      dnsLookup,
    },
    fetchImpl,
  });
  const app = createApp({ ctx });
  const tokens = {};
  const api = {
    db,
    ctx,
    clock,
    app,
    storageDir,
    async login(email, password = PASSWORD, extra = {}) {
      const r = await request(app)
        .post('/api/auth/login')
        .send({ email, password, ...extra });
      if (r.status !== 200)
        throw new Error(`login ${email} failed: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    },
    async as(who) {
      const email = who.includes('@') ? who : `${who}@lastmile.pk`;
      const fresh = async () => {
        const now = clock.now().getTime();
        const t = tokens[email];
        if (!t || now < t.at || now - t.at > 10 * 60000)
          tokens[email] = { at: now, token: (await api.login(email)).access_token };
        return tokens[email].token;
      };
      await fresh();
      const wrap = (m) => (url) => {
        const req = request(app)[m](url);
        const then = req.then.bind(req);
        req.then = (ok, bad) =>
          fresh().then((t) => {
            req.set('Authorization', `Bearer ${t}`);
            return then(ok, bad);
          });
        return req;
      };
      return {
        get: wrap('get'),
        post: wrap('post'),
        put: wrap('put'),
        patch: wrap('patch'),
        delete: wrap('delete'),
        email,
      };
    },
    anon: () => request(app),
    setNow(iso) {
      clock.set(iso);
    },
    one(sql, ...p) {
      return db.prepare(sql).get(...p);
    },
    all(sql, ...p) {
      return db.prepare(sql).all(...p);
    },
  };
  return api;
}

export const PKT = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00+05:00`)).toISOString();

/** A valid new shipment body. */
export function newShipment(over = {}) {
  return {
    recipient_name: 'Test Person',
    recipient_phone: '03001234567',
    line1: 'House 1, Street 2',
    postcode: '54010',
    weight_g: 1000,
    length_cm: 20,
    width_cm: 15,
    height_cm: 10,
    ...over,
  };
}
