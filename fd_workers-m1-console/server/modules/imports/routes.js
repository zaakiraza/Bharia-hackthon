import express from 'express';
import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  merchantScope,
  assertMerchantAccess,
  isMerchant,
} from '../../middleware/auth.js';
import { parseCsvObjects } from '../../lib/csv.js';
import { parseRupees } from '../../lib/money.js';
import { validate } from '../../lib/validate.js';
import { badRequest, notFound, HttpError } from '../../lib/errors.js';
import { nextId } from '../../lib/ids.js';
import { paged } from '../../lib/paging.js';
import { shipmentSchema, checkWindow } from '../shipments/schema.js';
import { book } from '../shipments/service.js';
import { zoneForPostcode } from '../geo/service.js';

export const COLUMNS = [
  'merchant_ref',
  'recipient_name',
  'recipient_name_ur',
  'recipient_phone',
  'line1',
  'line2',
  'postcode',
  'weight_kg',
  'length_cm',
  'width_cm',
  'height_cm',
  'cod',
  'service',
  'priority',
  'fragile',
  'window_start',
  'window_end',
  'description',
];
const MAX_ROWS = 2000;

const YES = ['1', 'true', 'yes', 'y'];
const NO = ['', '0', 'false', 'no', 'n'];
export function flag(v) {
  const s = String(v ?? '')
    .trim()
    .toLowerCase();
  if (YES.includes(s)) return true;
  if (NO.includes(s)) return false;
  throw new Error('must be yes or no');
}

/** "1.25" kg -> 1250 g, parsed as text. */
export function kgToGrams(v) {
  const m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(String(v ?? '').trim());
  if (!m) throw new Error('must be a weight in kg like 1.25');
  return Number(m[1]) * 1000 + Number((m[2] ?? '0').padEnd(3, '0'));
}

/** Turn one CSV row into a shipment input, or throw with field errors. */
export function rowToInput(row) {
  const errors = {};
  const out = {};
  const tryField = (k, fn) => {
    try {
      out[k] = fn();
    } catch (e) {
      errors[k] = e.details ? Object.values(e.details)[0] : e.message;
    }
  };
  tryField('weight_g', () => kgToGrams(row.weight_kg));
  tryField('cod_paisa', () => parseRupees(row.cod) ?? 0);
  tryField('priority', () => row.priority === 'true');
  tryField('fragile', () => flag(row.fragile));
  const base = {
    merchant_ref: row.merchant_ref || undefined,
    recipient_name: row.recipient_name,
    recipient_name_ur: row.recipient_name_ur || undefined,
    recipient_phone: row.recipient_phone,
    line1: row.line1,
    line2: row.line2 || undefined,
    postcode: row.postcode,
    length_cm: row.length_cm,
    width_cm: row.width_cm,
    height_cm: row.height_cm,
    service: row.service || 'standard',
    window_start: row.window_start || undefined,
    window_end: row.window_end || undefined,
    description: row.description || undefined,
    ...out,
  };
  let input;
  try {
    input = validate(base, shipmentSchema);
  } catch (e) {
    Object.assign(errors, e.details);
  }
  if (input) {
    const w = checkWindow(input);
    if (w) errors.window_end = w;
  }
  if (Object.keys(errors).length) {
    const e = new Error('row invalid');
    e.fields = errors;
    throw e;
  }
  return input;
}

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx), requireRole('admin', 'dispatcher', 'merchant', 'merchant_admin'));

  r.post(
    '/',
    express.text({ type: ['text/csv', 'text/plain', 'application/csv'], limit: '2mb' }),
    (req, res) => {
      if (typeof req.body !== 'string' || !req.body.trim())
        throw badRequest('Send the CSV file as the request body (Content-Type: text/csv)');
      const merchantId = isMerchant(req.user)
        ? req.user.merchant_id
        : String(req.query.merchant_id ?? '');
      if (!merchantId || !ctx.db.prepare('SELECT 1 FROM merchants WHERE id = ?').get(merchantId))
        throw badRequest('merchant_id is required');
      const dryRun = req.query.dry_run === '1' || req.query.dry_run === 'true';
      const rows = parseCsvObjects(req.body);
      if (!rows.length) throw badRequest('The file has no rows');
      if (rows.length > MAX_ROWS)
        throw new HttpError(413, 'too_many_rows', `At most ${MAX_ROWS} rows per file`);
      const missing = [
        'recipient_name',
        'recipient_phone',
        'line1',
        'postcode',
        'weight_kg',
        'length_cm',
        'width_cm',
        'height_cm',
      ].filter((c) => !(c in rows[0]));
      if (missing.length) throw badRequest(`Missing columns: ${missing.join(', ')}`);

      const report = [];
      let ok = 0;
      for (const row of rows) {
        try {
          const input = rowToInput(row);
          if (!zoneForPostcode(ctx, input.postcode)) {
            const e = new Error('row invalid');
            e.fields = { postcode: 'outside our delivery area' };
            throw e;
          }
          if (dryRun) {
            report.push({ line: row._line, ok: true });
            ok++;
            continue;
          }
          const { shipment, created } = book(ctx, req, merchantId, input);
          report.push({ line: row._line, ok: true, shipment_id: shipment.id, duplicate: !created });
          ok++;
        } catch (e) {
          report.push({ line: row._line, ok: false, errors: e.fields ?? { row: e.message } });
        }
      }
      const id = nextId(ctx.db, 'import_jobs');
      ctx.db
        .prepare(
          `INSERT INTO import_jobs (id, merchant_id, filename, dry_run, status, total, ok, failed, report_json, created_by, created_at)
      VALUES (?, ?, ?, ?, 'done', ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          merchantId,
          req.get('x-file-name') ?? null,
          dryRun ? 1 : 0,
          rows.length,
          ok,
          rows.length - ok,
          JSON.stringify(report),
          req.user.id,
          ctx.nowIso(),
        );
      res
        .status(dryRun ? 200 : 201)
        .json({ id, dry_run: dryRun, total: rows.length, ok, failed: rows.length - ok, report });
    },
  );

  r.get('/', (req, res) => {
    const own = merchantScope(req);
    res.json(
      paged(
        ctx.db,
        {
          select:
            'id, merchant_id, filename, dry_run, status, total, ok, failed, created_by, created_at',
          from: 'import_jobs',
          where: own ? 'WHERE merchant_id = ?' : '',
          params: own ? [own] : [],
          order: 'created_at DESC, id DESC',
        },
        req.query,
      ),
    );
  });

  r.get('/template.csv', (_req, res) => {
    res
      .type('text/csv')
      .send(
        `${COLUMNS.join(',')}\r\nORD-1001,Ayesha Khan,عائشہ خان,03001234567,House 4 Street 9,Gulberg,54010,1.2,30,20,10,1500,standard,no,no,,,Shoes\r\n`,
      );
  });

  r.get('/:id', (req, res) => {
    const j = ctx.db.prepare('SELECT * FROM import_jobs WHERE id = ?').get(req.params.id);
    if (!j) throw notFound('Import');
    assertMerchantAccess(req, j.merchant_id);
    j.report = JSON.parse(j.report_json ?? '[]');
    delete j.report_json;
    res.json(j);
  });

  app.use('/api/imports', r);
}
