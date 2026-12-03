import { router } from '../../lib/http.js';
import {
  requireAuth,
  requireRole,
  assertMerchantAccess,
  isMerchant,
} from '../../middleware/auth.js';
import { validate, int, date, arrayOf, oneOf, bool, str } from '../../lib/validate.js';
import { notFound, badRequest, validationError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { pktDate } from '../../lib/time.js';
import { quote } from './pricing.js';

const ZONES = ['north', 'south', 'east', 'west', 'central'];

export function cardFor(ctx, merchantId) {
  const card = ctx.db.prepare('SELECT * FROM rate_cards WHERE merchant_id = ?').get(merchantId);
  if (!card) throw notFound('Rate card');
  card.versions = ctx.db
    .prepare('SELECT * FROM rate_card_versions WHERE rate_card_id = ? ORDER BY version DESC')
    .all(card.id);
  return card;
}

export function versionDetail(ctx, id) {
  const v = ctx.db
    .prepare(
      'SELECT v.*, c.merchant_id FROM rate_card_versions v JOIN rate_cards c ON c.id = v.rate_card_id WHERE v.id = ?',
    )
    .get(id);
  if (!v) throw notFound('Rate card version');
  v.bands = ctx.db
    .prepare(
      'SELECT zone, max_weight_g, price_paisa FROM rate_bands WHERE version_id = ? ORDER BY zone, max_weight_g',
    )
    .all(v.id);
  return v;
}

/** Save a new version. Takes effect for bookings on or after effective_from, immediately. Handbook 6.3. */
export function saveVersion(ctx, req, merchantId, b) {
  const card = ctx.db.prepare('SELECT * FROM rate_cards WHERE merchant_id = ?').get(merchantId);
  if (!card) throw notFound('Rate card');
  const errors = {};
  for (const z of ZONES) {
    const bands = b.bands
      .filter((x) => x.zone === z)
      .sort((a, c) => a.max_weight_g - c.max_weight_g);
    if (!bands.length) errors[`bands.${z}`] = 'every zone needs at least one band';
    for (let i = 1; i < bands.length; i++)
      if (bands[i].max_weight_g === bands[i - 1].max_weight_g)
        errors[`bands.${z}`] = 'duplicate weight band';
  }
  if (Object.keys(errors).length) throw validationError(errors);
  const id = ctx.db.transaction(() => {
    const ver =
      (ctx.db
        .prepare('SELECT MAX(version) AS v FROM rate_card_versions WHERE rate_card_id = ?')
        .get(card.id).v ?? 0) + 1;
    const info = ctx.db
      .prepare(
        `INSERT INTO rate_card_versions (rate_card_id, version, effective_from, fuel_bp, cod_bp, cod_min_paisa, fragile_paisa, same_day_paisa, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        card.id,
        ver,
        b.effective_from,
        b.fuel_bp,
        b.cod_bp,
        b.cod_min_paisa,
        b.fragile_paisa,
        b.same_day_paisa,
        req.user.id,
        ctx.nowIso(),
      );
    const ins = ctx.db.prepare(
      'INSERT INTO rate_bands (version_id, zone, max_weight_g, price_paisa) VALUES (?, ?, ?, ?)',
    );
    for (const band of b.bands)
      ins.run(info.lastInsertRowid, band.zone, band.max_weight_g, band.price_paisa);
    return info.lastInsertRowid;
  })();
  ctx.cache.invalidateTag(`ratecard:${card.merchant_id}`);
  ctx.cache.invalidateTag("ratecards");
  audit(ctx, req, {
    action: 'ratecard.version',
    entity: 'rate_card',
    entityId: card.id,
    after: { version_id: id, effective_from: b.effective_from },
  });
  return versionDetail(ctx, id);
}

const bandRule = {
  check: (v) => {
    if (!v || typeof v !== 'object') return 'must be an object';
    if (!ZONES.includes(v.zone)) return 'zone is not valid';
    if (!Number.isInteger(v.max_weight_g) || v.max_weight_g < 500 || v.max_weight_g % 500)
      return 'max_weight_g must be a multiple of 500';
    if (!Number.isInteger(v.price_paisa) || v.price_paisa < 0)
      return 'price_paisa must be whole paisa';
  },
};

export function mount(app, ctx) {
  const r = router();
  r.use(requireAuth(ctx));

  r.get(
    '/merchant/:merchantId',
    requireRole('admin', 'finance', 'dispatcher', 'support', 'merchant', 'merchant_admin'),
    (req, res) => {
      assertMerchantAccess(req, req.params.merchantId);
      res.json(cardFor(ctx, req.params.merchantId));
    },
  );

  r.get(
    '/versions/:id',
    requireRole('admin', 'finance', 'dispatcher', 'support', 'merchant', 'merchant_admin'),
    (req, res) => {
      const v = versionDetail(ctx, req.params.id);
      assertMerchantAccess(req, v.merchant_id);
      res.json(v);
    },
  );

  r.post('/merchant/:merchantId/versions', requireRole('admin', 'finance'), (req, res) => {
    const b = validate(req.body, {
      effective_from: date({ required: true }),
      fuel_bp: int({ min: 0, max: 5000, default: 0 }),
      cod_bp: int({ min: 0, max: 1000, default: 0 }),
      cod_min_paisa: int({ min: 0, default: 3000 }),
      fragile_paisa: int({ min: 0, default: 0 }),
      same_day_paisa: int({ min: 0, default: 0 }),
      bands: arrayOf(bandRule, { required: true, min: 5, max: 200 }),
    });
    if (b.effective_from < pktDate(ctx.now()))
      throw badRequest('effective_from cannot be in the past: rate cards are never retroactive');
    res.status(201).json(saveVersion(ctx, req, req.params.merchantId, b));
  });

  // Rate cards are for staff and the merchant itself; couriers never see prices (handbook 3).
  r.post('/quote', requireRole('admin', 'finance', 'dispatcher', 'support', 'merchant', 'merchant_admin'), (req, res) => {
    const b = validate(req.body, {
      merchant_id: str({ max: 20 }),
      date: date(),
      zone: oneOf(ZONES, { required: true }),
      weight_g: int({ required: true, min: 1, max: 100000 }),
      length_cm: int({ required: true, min: 1, max: 300 }),
      width_cm: int({ required: true, min: 1, max: 300 }),
      height_cm: int({ required: true, min: 1, max: 300 }),
      cod_paisa: int({ min: 0, default: 0 }),
      fragile: bool({ default: false }),
      service: oneOf(['standard', 'express'], { default: 'standard' }),
    });
    const merchantId = isMerchant(req.user) ? req.user.merchant_id : b.merchant_id;
    if (!merchantId) throw badRequest('merchant_id is required');
    res.json(quote(ctx, merchantId, b.date ?? pktDate(ctx.now()), b));
  });

  app.use('/api/rate-cards', r);
}
