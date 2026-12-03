// Zones, postcodes and distances. Handbook section 2.
export function zones(ctx) {
  return ctx.cache.wrap(
    'zones',
    () => ctx.db.prepare('SELECT * FROM zones ORDER BY postcode_from').all(),
    { tags: ['zones'] },
  );
}

export function zoneForPostcode(ctx, postcode) {
  const n = Number(postcode);
  if (!/^\d{5}$/.test(String(postcode))) return null;
  return zones(ctx).find((z) => n >= z.postcode_from && n <= z.postcode_to) ?? null;
}

/** Great-circle distance in km. */
export function distanceKm(a, b) {
  const R = 6371,
    rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad,
    dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Travel minutes between two points at the zone's average speed (road factor 1.3), at least 2 minutes. */
export function travelMinutes(zone, a, b) {
  if (a.lat == null || b.lat == null) return 10;
  return Math.max(2, Math.round(((distanceKm(a, b) * 1.3) / zone.avg_speed_kmh) * 60));
}

/** Rough point for a postcode inside its zone (used when an address has no coordinates). */
export function pointForPostcode(zone, postcode) {
  const n = Number(postcode) - zone.postcode_from;
  return {
    lat: zone.depot_lat + ((n % 20) - 10) * 0.002,
    lng: zone.depot_lng + ((Math.floor(n / 20) % 10) - 5) * 0.003,
  };
}
