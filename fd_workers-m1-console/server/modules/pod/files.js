// File storage: files are saved under the storage folder by id only. Handbook section 12.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { nextId } from '../../lib/ids.js';
import { notFound } from '../../lib/errors.js';

export const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const MAX_BYTES = 5 * 1024 * 1024;

export function saveFile(ctx, { buffer, mime, originalName, ownerType = null, ownerId = null }) {
  const id = nextId(ctx.db, 'files');
  const storage = `${crypto.randomUUID()}.bin`;
  fs.writeFileSync(path.join(ctx.config.storageDir, storage), buffer);
  ctx.db
    .prepare(
      'INSERT INTO files (id, owner_type, owner_id, original_name, mime, size, storage_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(id, ownerType, ownerId, originalName ?? null, mime, buffer.length, storage, ctx.nowIso());
  return ctx.db
    .prepare(
      'SELECT id, owner_type, owner_id, original_name, mime, size, created_at FROM files WHERE id = ?',
    )
    .get(id);
}

export function fileRow(ctx, id) {
  const f = ctx.db.prepare('SELECT * FROM files WHERE id = ?').get(id);
  if (!f) throw notFound('File');
  return f;
}

export function filePath(ctx, f) {
  return path.join(ctx.config.storageDir, f.storage_name);
}

/** Safe file name for Content-Disposition. */
export function dispositionName(name) {
  return (
    String(name ?? 'file')
      .replace(/[^\w.\- ]+/g, '_')
      .slice(0, 100) || 'file'
  );
}
