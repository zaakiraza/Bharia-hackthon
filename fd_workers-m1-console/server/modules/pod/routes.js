import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  assertMerchantAccess,
  isMerchant,
} from '../../middleware/auth.js';
import { validate, str, oneOf } from '../../lib/validate.js';
import { badRequest, forbidden, HttpError } from '../../lib/errors.js';
import { presentShipment } from './present.js';
import { saveFile, fileRow, filePath, dispositionName, ALLOWED_MIME, MAX_BYTES } from './files.js';
import { deliver } from './service.js';

export function mount(app, ctx) {
  const f = router();
  f.use(requireAuth(ctx));

  f.post(
    '/',
    requireRole('admin', 'dispatcher', 'courier', 'support', 'merchant', 'merchant_admin'),
    express.raw({ type: () => true, limit: MAX_BYTES }),
    (req, res) => {
      const mime = (req.get('content-type') ?? '').split(';')[0].trim();
      if (!ALLOWED_MIME.includes(mime))
        throw new HttpError(415, 'unsupported_type', `Upload ${ALLOWED_MIME.join(', ')} only`);
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('The file is empty');
      res
        .status(201)
        .json(saveFile(ctx, { buffer: req.body, mime, originalName: req.get('x-file-name') }));
    },
  );

  const canRead = (req, file) => {
    if (['admin', 'dispatcher', 'support', 'finance'].includes(req.user.role)) return;
    if (file.owner_type === 'ticket') {
      const t = ctx.db
        .prepare(
          `SELECT t.merchant_id, tm.internal FROM message_attachments ma JOIN ticket_messages tm ON tm.id = ma.message_id JOIN tickets t ON t.id = tm.ticket_id WHERE ma.file_id = ?`,
        )
        .get(file.id);
      if (t && isMerchant(req.user) && !t.internal) return assertMerchantAccess(req, t.merchant_id);
    }
    if (file.owner_type === 'pod') {
      const s = ctx.db
        .prepare('SELECT merchant_id, courier_id FROM shipments WHERE id = ?')
        .get(file.owner_id);
      if (s && isMerchant(req.user)) return assertMerchantAccess(req, s.merchant_id);
      if (s && req.user.role === 'courier' && s.courier_id === req.user.courier_id) return;
    }
    throw forbidden();
  };

  const download = (req, res) => {
    const file = fileRow(ctx, req.params.id);
    canRead(req, file);
    // Files are read by id only; a name from the user is never used as a path (handbook 12).
    const p = filePath(ctx, file);
    if (!fs.existsSync(p)) throw new HttpError(410, 'gone', 'The file is no longer stored');
    res.set('Content-Type', file.mime);
    res.set(
      'Content-Disposition',
      `inline; filename="${dispositionName(file.original_name)}"`,
    );
    res.send(fs.readFileSync(p));
  };
  f.get('/:id', download);
  f.get('/:id/download/:name', download);
  f.get('/:id/meta', (req, res) => {
    const file = fileRow(ctx, req.params.id);
    canRead(req, file);
    const { storage_name, ...meta } = file;
    res.json(meta);
  });
  app.use('/api/files', f);

  const p = router();
  p.use(requireAuth(ctx));
  p.post('/:shipmentId/deliver', requireRole('admin', 'dispatcher', 'courier'), (req, res) => {
    const b = validate(req.body, {
      otp: str({ max: 4 }),
      kind: oneOf(['otp', 'signature', 'photo']),
      file_id: str({ max: 20 }),
    });
    res.json(presentShipment(deliver(ctx, req, req.params.shipmentId, b)));
  });
  p.get(
    '/:shipmentId',
    requireRole(
      'admin',
      'dispatcher',
      'support',
      'finance',
      'merchant',
      'merchant_admin',
      'courier',
    ),
    (req, res) => {
      const s = ctx.db
        .prepare('SELECT merchant_id, courier_id FROM shipments WHERE id = ?')
        .get(req.params.shipmentId);
      if (!s) throw new HttpError(404, 'not_found', 'Shipment not found');
      assertMerchantAccess(req, s.merchant_id);
      if (req.user.role === 'courier' && s.courier_id !== req.user.courier_id) throw forbidden();
      res.json(
        ctx.db
          .prepare(
            `SELECT p.kind, p.file_id, p.otp_ok, p.captured_at, f.mime, f.original_name FROM pod p LEFT JOIN files f ON f.id = p.file_id WHERE p.shipment_id = ? ORDER BY p.id`,
          )
          .all(req.params.shipmentId),
      );
    },
  );
  app.use('/api/pod', p);
}
