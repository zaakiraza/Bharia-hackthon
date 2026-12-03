import express from 'express';
import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate, str, oneOf, date, arrayOf, int } from '../../lib/validate.js';
import { paged } from '../../lib/paging.js';
import { badRequest } from '../../lib/errors.js';
import * as svc from './service.js';

const ZONES = ['north', 'south', 'east', 'west', 'central'];

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'finance'));

  r.get('/safes', (_req, res) => res.json(ZONES.map((z) => svc.safeBalance(ctx, z))));
  r.get('/safes/:depot/handovers', (req, res) => {
    if (!ZONES.includes(req.params.depot)) throw badRequest('Unknown depot');
    res.json(svc.undeposited(ctx, req.params.depot));
  });

  r.get('/deposits', (req, res) => {
    const where = [];
    const params = [];
    for (const k of ['depot', 'status']) {
      if (req.query[k]) {
        where.push(`${k} = ?`);
        params.push(String(req.query[k]));
      }
    }
    res.json(
      paged(
        ctx.db,
        {
          select: '*',
          from: 'deposits',
          where: where.length ? `WHERE ${where.join(' AND ')}` : '',
          params,
          order: 'deposited_on DESC, id DESC',
        },
        req.query,
      ),
    );
  });
  r.post('/deposits', (req, res) => {
    const b = validate(req.body, {
      depot: oneOf(ZONES, { required: true }),
      slip_number: str({ required: true, min: 4, max: 30, pattern: /^[A-Z0-9-]+$/ }),
      handover_ids: arrayOf(int({ min: 1 }), { required: true, min: 1, max: 500 }),
      deposited_on: date(),
    });
    res.status(201).json(svc.createDeposit(ctx, req, b));
  });
  r.get('/deposits/:id', (req, res) => res.json(svc.getDeposit(ctx, req.params.id)));

  r.post(
    '/statements',
    express.text({ type: ['text/csv', 'text/plain'], limit: '1mb' }),
    (req, res) => {
      if (typeof req.body !== 'string' || !req.body.trim())
        throw badRequest('Send the statement CSV as the body');
      res.status(201).json(svc.uploadStatement(ctx, req, req.body));
    },
  );
  r.get('/statements/lines', (req, res) => {
    res.json(
      paged(
        ctx.db,
        {
          select: '*',
          from: 'bank_lines',
          where: req.query.unmatched === 'true' ? 'WHERE deposit_id IS NULL' : '',
          params: [],
          order: 'id DESC',
        },
        req.query,
      ),
    );
  });

  app.use('/api/cash', r);
}
