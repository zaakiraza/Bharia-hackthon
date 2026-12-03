import path from 'node:path';
import { openDb, migrate } from './lib/db.js';
import { createApp } from './app.js';
import { Clock } from './lib/clock.js';
import { pktDate } from './lib/time.js';

// LM_CLOCK=2026-12-09T05:30:00Z runs the platform on a simulated clock that starts at that instant
// and then moves with real time (staging and the Mission 2 sandbox use it).
const clock = new Clock();
if (process.env.LM_CLOCK) clock.advance(Date.parse(process.env.LM_CLOCK) - Date.now());

const file = process.env.LM_DB ?? path.resolve('data/lastmile.db');
const db = openDb(file);
migrate(db);
const n = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
if (n === 0) {
  const { seed } = await import('../seed/build.js');
  await seed(db, {
    size: process.env.LM_SEED_SIZE ?? 'full',
    ...(process.env.LM_CLOCK ? { today: pktDate(new Date(process.env.LM_CLOCK)) } : {}),
  });
}
const app = createApp({ db, clock });
if (process.env.LM_SCHEDULER !== 'off') {
  const { startScheduler } = await import('./modules/jobs/service.js');
  startScheduler(app.locals.ctx);
}
const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Last Mile platform on http://localhost:${port}`));
