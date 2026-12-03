import path from 'node:path';
import fs from 'node:fs';
import dns from 'node:dns';
import { Cache } from './lib/cache.js';
import { Clock } from './lib/clock.js';
import { Calendar } from './lib/time.js';
import { getSettings, holidays } from './lib/settings.js';

/** Everything a module needs: database, clock, cache, settings, calendar, config, outbound fetch. */
export function createContext({ db, clock = new Clock(), config = {}, fetchImpl } = {}) {
  const storageDir = config.storageDir ?? path.resolve('data/files');
  fs.mkdirSync(storageDir, { recursive: true });
  const ctx = {
    db,
    clock,
    cache: new Cache(clock),
    config: {
      secret: config.secret ?? process.env.LM_SECRET ?? 'dev-secret-change-me',
      publicUrl: config.publicUrl ?? process.env.LM_PUBLIC_URL ?? 'http://localhost:5173',
      storageDir,
      testHooks: config.testHooks ?? process.env.LM_TEST_HOOKS === '1',
    },
    transport: config.transport ?? {
      sent: [],
      async send(m) {
        this.sent.push(m);
        if (this.sent.length > 1000) this.sent.shift();
      },
    },
    dnsLookup: config.dnsLookup ?? ((host) => dns.promises.lookup(host, { all: true })),
    fetch: fetchImpl ?? ((...a) => fetch(...a)),
    log: config.log ?? console,
    settings() {
      return ctx.cache.wrap('settings', () => getSettings(db), { tags: ['settings'] });
    },
    calendar() {
      return ctx.cache.wrap('calendar', () => new Calendar(holidays(db)), { tags: ['holidays'] });
    },
    now() {
      return clock.now();
    },
    nowIso() {
      return clock.now().toISOString();
    },
  };
  return ctx;
}
