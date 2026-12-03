import { HttpError } from '../lib/errors.js';

export function notFoundHandler(req, res) {
  res
    .status(404)
    .json({ error: { code: 'not_found', message: `No route for ${req.method} ${req.path}` } });
}

export function errorHandler(ctx) {
  return (err, req, res, _next) => {
    if (err instanceof HttpError) {
      if (err.details?.retry_after) res.set('Retry-After', String(err.details.retry_after));
      return res
        .status(err.status)
        .json({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err?.type === 'entity.parse.failed') {
      return res
        .status(400)
        .json({ error: { code: 'bad_json', message: 'Request body is not valid JSON' } });
    }
    if (err?.type === 'entity.too.large') {
      return res
        .status(413)
        .json({ error: { code: 'too_large', message: 'Request body is too large' } });
    }
    if (err?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({
        error: { code: 'conflict', message: 'A record with these values already exists' },
      });
    }
    // Never log bodies, headers or query strings: they carry tokens and personal data (T-115).
    ctx.log?.error?.({ method: req.method, url: req.path, error: err?.message, stack: err?.stack });
    res.status(500).json({ error: { code: 'internal', message: 'Something went wrong' } });
  };
}
