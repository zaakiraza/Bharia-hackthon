import express from 'express';

/** Router whose handlers may be async; errors go to the error handler. Express 5 does this natively. */
export function router() {
  return express.Router({ mergeParams: true });
}

export function sendCsv(res, filename, text) {
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(text);
}

export function nowIso(ctx) {
  return ctx.clock.now().toISOString();
}
