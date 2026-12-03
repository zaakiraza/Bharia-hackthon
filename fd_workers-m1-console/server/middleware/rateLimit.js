import { tooMany } from '../lib/errors.js';

/** Fixed-window limiter in memory, keyed by a function of the request. */
export function rateLimit(ctx, { windowMs, max, key }) {
  const hits = new Map();
  return (req, _res, next) => {
    const now = ctx.clock.now().getTime();
    const k = key(req);
    let e = hits.get(k);
    if (!e || e.reset <= now) {
      e = { n: 0, reset: now + windowMs };
      hits.set(k, e);
    }
    e.n++;
    if (e.n > max)
      return next(tooMany('Too many requests, slow down', Math.ceil((e.reset - now) / 1000)));
    next();
  };
}
