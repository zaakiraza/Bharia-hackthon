// The platform's clock. Tests can freeze or move it; production uses real time.
export class Clock {
  constructor() {
    this.fixed = null;
    this.offset = 0;
  }
  now() {
    return this.fixed ? new Date(this.fixed) : new Date(Date.now() + this.offset);
  }
  set(iso) {
    this.fixed = Date.parse(iso);
  }
  advance(ms) {
    if (this.fixed) this.fixed += ms;
    else this.offset += ms;
  }
  release() {
    this.fixed = null;
    this.offset = 0;
  }
}
