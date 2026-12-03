// Tiny in-memory cache with optional TTL and tag-based invalidation.
export class Cache {
  constructor(clock) {
    this.clock = clock;
    this.map = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  get(key) {
    const e = this.map.get(key);
    if (!e) {
      this.misses++;
      return undefined;
    }
    if (e.expires && e.expires < this.clock.now().getTime()) {
      this.map.delete(key);
      this.misses++;
      return undefined;
    }
    this.hits++;
    return e.value;
  }
  set(key, value, { ttlMs, tags = [] } = {}) {
    this.map.set(key, { value, tags, expires: ttlMs ? this.clock.now().getTime() + ttlMs : 0 });
    return value;
  }
  wrap(key, fn, opts) {
    const v = this.get(key);
    return v === undefined ? this.set(key, fn(), opts) : v;
  }
  invalidateTag(tag) {
    for (const [k, e] of this.map) if (e.tags.includes(tag)) this.map.delete(k);
  }
  delete(key) {
    this.map.delete(key);
  }
  clear() {
    this.map.clear();
  }
}
