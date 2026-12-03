import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createContext } from './context.js';
import { MODULES } from './modules/index.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { mountTestHooks } from './testHooks.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function createApp(opts) {
  const ctx = opts?.ctx ?? createContext(opts);
  const app = express();
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.locals.ctx = ctx;

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    next();
  });
  // Raw body kept for webhook verification and uploads; JSON parsed for everything else.
  app.use('/api', express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => res.json({ ok: true, version: '7.2.0', time: ctx.nowIso() }));
  if (ctx.config.testHooks) mountTestHooks(app, ctx);
  for (const m of MODULES) m.mount(app, ctx);

  app.use('/api', notFoundHandler);
  const dist = path.join(HERE, '..', 'web', 'dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^\/(?!api|__test).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use(errorHandler(ctx));
  return app;
}
