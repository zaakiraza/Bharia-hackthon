// Shipment pricing. Handbook section 6.
import { pct } from '../../lib/money.js';
import { unprocessable } from './errors.js';

export const GRAMS_STEP = 500;

/** Volumetric weight in grams: L x W x H (cm) / 5000 kg = L x W x H / 5 g, rounded up. */
export function volumetricGrams(l, w, h) {
  return Math.ceil((l * w * h) / 5);
}

/** Greater of actual and volumetric, rounded up to the next 500 g. */
export function chargeableGrams({ weight_g, length_cm, width_cm, height_cm }) {
  const g = Math.max(weight_g, volumetricGrams(length_cm, width_cm, height_cm));
  return Math.ceil(g / GRAMS_STEP) * GRAMS_STEP;
}

/** The rate card version in force on `date` for a merchant (cached; cache is cleared when a version is saved). */
export function versionFor(ctx, merchantId, date) {
  return ctx.cache.wrap(
    `rate:${merchantId}:${date}`,
    () => {
      const v = ctx.db
        .prepare(
          `SELECT v.* FROM rate_card_versions v JOIN rate_cards c ON c.id = v.rate_card_id
      WHERE c.merchant_id = ? AND v.effective_from <= ? ORDER BY v.effective_from DESC, v.version DESC LIMIT 1`,
        )
        .get(merchantId, date);
      if (!v) return null;
      v.bands = ctx.db
        .prepare(
          'SELECT zone, max_weight_g, price_paisa FROM rate_bands WHERE version_id = ? ORDER BY zone, max_weight_g',
        )
        .all(v.id);
      return v;
    },
    { tags: [`ratecard:${merchantId}`, 'ratecards'] },
  );
}

export function contractFor(ctx, merchantId, date) {
  return ctx.db
    .prepare(
      `SELECT * FROM contracts WHERE merchant_id = ? AND status = 'active' AND starts_on <= ? AND (ends_on IS NULL OR ends_on >= ?)
    ORDER BY starts_on DESC LIMIT 1`,
    )
    .get(merchantId, date, date);
}

/**
 * Price one shipment. Every step in whole paisa, percentages half-up (handbook 6.2).
 * Returns { version_id, chargeable_g, base, surcharges: {...}, surcharge, discount, taxable, tax, total }.
 */
export function quote(ctx, merchantId, date, s) {
  const version = versionFor(ctx, merchantId, date);
  if (!version) throw unprocessable('This merchant has no rate card in force on that date');
  const chargeable_g = chargeableGrams(s);
  const band = version.bands.find((b) => b.zone === s.zone && b.max_weight_g >= chargeable_g);
  if (!band) throw unprocessable(`No rate for ${chargeable_g / 1000} kg to ${s.zone}`);
  const base = band.price_paisa;
  const surcharges = {
    fuel: pct(base, version.fuel_bp),
    cod: s.cod_paisa > 0 ? Math.max(pct(s.cod_paisa, version.cod_bp), version.cod_min_paisa) : 0,
    fragile: s.fragile ? version.fragile_paisa : 0,
    same_day: s.service === 'express' ? version.same_day_paisa : 0,
  };
  const surcharge = surcharges.fuel + surcharges.cod + surcharges.fragile + surcharges.same_day;
  const contract = contractFor(ctx, merchantId, date);
  const discount = pct(base + surcharge, contract?.discount_bp ?? 0);
  const taxable = base + surcharge - discount;
  const tax = pct(taxable, ctx.settings().tax_bp);
  return {
    version_id: version.id,
    version: version.version,
    chargeable_g,
    base,
    surcharges,
    surcharge,
    discount,
    taxable,
    tax,
    total: taxable + tax,
  };
}
