import express from 'express';
import { router } from '../../lib/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { validate, str, email, phone, int, oneOf, normalisePhone } from '../../lib/validate.js';
import { paged } from '../../lib/paging.js';
import { HttpError, badRequest } from '../../lib/errors.js';
import { saveFile, ALLOWED_MIME, MAX_BYTES } from '../pod/files.js';
import * as svc from './service.js';

export function mount(app, ctx) {
  const pub = router();
  pub.use(rateLimit(ctx, { windowMs: 3600000, max: 30, key: (req) => `apply:${req.ip}` }));
  pub.post('/applications', (req, res) => {
    const b = validate(req.body, {
      business_name: str({ required: true, min: 2, max: 120 }),
      contact_name: str({ required: true, min: 2, max: 100 }),
      email: email({ required: true }),
      phone: phone({ required: true }),
      ntn: str({ required: true, max: 9 }),
      owner_cnic: str({ required: true, max: 15 }),
      address: str({ required: true, min: 5, max: 300 }),
      postcode: str({ required: true, pattern: /^\d{5}$/ }),
      expected_monthly_parcels: int({ min: 0, max: 1000000 }),
    });
    res.status(201).json(svc.submit(ctx, { ...b, phone: normalisePhone(b.phone) }));
  });
  pub.get('/applications/:id', (req, res) => {
    svc.checkKey(ctx, req.params.id, req.get('x-application-key'));
    res.json(svc.publicView(svc.getApplication(ctx, req.params.id)));
  });
  pub.post(
    '/applications/:id/documents',
    express.raw({ type: () => true, limit: MAX_BYTES }),
    (req, res) => {
      svc.checkKey(ctx, req.params.id, req.get('x-application-key'));
      const kind = String(req.query.kind ?? '');
      if (!['business_registration', 'utility_bill', 'cnic_copy', 'other'].includes(kind))
        throw badRequest('kind must be business_registration, utility_bill, cnic_copy or other');
      const mime = (req.get('content-type') ?? '').split(';')[0].trim();
      if (!ALLOWED_MIME.includes(mime))
        throw new HttpError(415, 'unsupported_type', `Upload ${ALLOWED_MIME.join(', ')} only`);
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('The file is empty');
      const f = saveFile(ctx, { buffer: req.body, mime, originalName: req.get('x-file-name') });
      res.status(201).json(svc.addDocument(ctx, req.params.id, kind, f.id));
    },
  );
  app.use('/api/onboarding', pub);

  const r = router();
  r.use(requireAuth(ctx), requireRole('admin'));
  r.get('/', (req, res) => {
    const where = req.query.status ? 'WHERE status = ?' : '';
    const out = paged(
      ctx.db,
      {
        select: '*',
        from: 'merchant_applications',
        where,
        params: req.query.status ? [String(req.query.status)] : [],
        order: 'created_at DESC, id DESC',
      },
      req.query,
    );
    out.items = out.items.map(({ note, ...a }) => ({
      ...a,
      note:
        (note ?? '')
          .split('\n')
          .filter((l) => !l.startsWith('key:'))
          .join('\n') || null,
    }));
    res.json(out);
  });
  const view = (a) => ({
    ...a,
    note:
      (a.note ?? '')
        .split('\n')
        .filter((l) => !l.startsWith('key:'))
        .join('\n') || null,
  });
  r.get('/:id', (req, res) => res.json(view(svc.getApplication(ctx, req.params.id))));
  r.post('/:id/review', (req, res) => res.json(view(svc.startReview(ctx, req, req.params.id))));
  r.post('/:id/more-info', (req, res) =>
    res.json(view(svc.askMore(ctx, req, req.params.id, String(req.body?.note ?? '').trim()))),
  );
  r.post('/:id/reject', (req, res) =>
    res.json(view(svc.reject(ctx, req, req.params.id, String(req.body?.note ?? '').trim()))),
  );
  r.post('/:id/approve', (req, res) => {
    const b = validate(req.body, {
      code: str({ required: true, min: 2, max: 12, pattern: /^[A-Z0-9-]+$/ }),
      terms_days: oneOf([7, 15, 30], { default: 15 }),
      discount_bp: int({ min: 0, max: 5000, default: 0 }),
    });
    res.json(view(svc.approve(ctx, req, req.params.id, b)));
  });
  app.use('/api/applications', r);
}
