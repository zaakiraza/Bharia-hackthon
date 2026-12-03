// Drone Yard bot (Node 20, no dependencies). POST /tick -> { move, action, target? } within 100 ms.
// Rules: docs m4-rules, m4-tick-schema, m4-fine-rules. x grows east, y grows south.
import http from "node:http";

const W = 40, H = 40;
const DIRS = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
const key = (x, y) => y * W + x;
const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const inMap = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

// ---- memory across ticks (one match at a time; reset when the tick goes backwards) ----
let mem = null;
function memory(state) {
  if (!mem || state.tick < mem.tick || state.self.id !== mem.id) {
    mem = { id: state.self.id, tick: state.tick, walls: new Set(), crates: new Set(), pickups: new Map() };
  }
  mem.tick = state.tick;
  const me = state.self;
  const vis = state.visible ?? {};
  for (const [x, y] of vis.walls ?? []) mem.walls.add(key(x, y));
  // Crates: what we see is the truth inside sight range (they break).
  const seenCrates = new Set((vis.crates ?? []).map(([x, y]) => key(x, y)));
  for (const k of [...mem.crates]) {
    const x = k % W, y = (k / W) | 0;
    if (cheb(me, { x, y }) <= 7 && !seenCrates.has(k)) mem.crates.delete(k);
  }
  for (const k of seenCrates) mem.crates.add(k);
  // Pickups: refresh what is in sight, keep remembered ones elsewhere.
  for (const [k, p] of [...mem.pickups]) if (cheb(me, p) <= 7) mem.pickups.delete(k);
  for (const p of vis.pickups ?? []) mem.pickups.set(key(p.x, p.y), p);
  return mem;
}

const solid = (m, x, y) => !inMap(x, y) || m.walls.has(key(x, y)) || m.crates.has(key(x, y));

/** Line of sight centre to centre; a blocker touching the line only at a corner does not block. */
function los(m, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const steps = Math.max(Math.abs(dx), Math.abs(dy)) * 8;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = a.x + dx * t + 0.5, py = a.y + dy * t + 0.5;
    const fx = px - Math.floor(px), fy = py - Math.floor(py);
    if ((fx < 1e-6 || fx > 1 - 1e-6) && (fy < 1e-6 || fy > 1 - 1e-6)) continue; // exact corner
    const tx = Math.floor(px), ty = Math.floor(py);
    if ((tx === a.x && ty === a.y) || (tx === b.x && ty === b.y)) continue;
    if (solid(m, tx, ty)) return false;
  }
  return true;
}

function inZone(z, p, r = z.radius) {
  return Math.hypot(p.x - z.cx, p.y - z.cy) <= r;
}

/** BFS distances from a start over free tiles; `occupied` tiles (other drones) block. */
function bfs(m, start, occupied) {
  const dist = new Int16Array(W * H).fill(-1);
  const first = new Array(W * H);
  const q = [key(start.x, start.y)];
  dist[q[0]] = 0;
  for (let h = 0; h < q.length; h++) {
    const k = q[h], x = k % W, y = (k / W) | 0;
    for (const [d, [ox, oy]] of Object.entries(DIRS)) {
      const nx = x + ox, ny = y + oy, nk = key(nx, ny);
      if (!inMap(nx, ny) || dist[nk] !== -1 || solid(m, nx, ny) || occupied.has(nk)) continue;
      dist[nk] = dist[k] + 1;
      first[nk] = h === 0 ? d : first[k];
      q.push(nk);
    }
  }
  return { dist, first };
}

function decide(state) {
  const m = memory(state);
  const me = state.self;
  const z = state.zone ?? { cx: 20, cy: 20, radius: 99, next_radius: 99 };
  const enemies = (state.visible?.bots ?? []).filter((b) => b.id !== me.id && b.hp > 0);
  const occupied = new Set(enemies.map((b) => key(b.x, b.y)));
  const { dist, first } = bfs(m, me, occupied);
  const reach = (p) => dist[key(p.x, p.y)];

  // Safe radius: stay inside the next ring a little early.
  const safeR = Math.max(0, Math.min(z.radius, z.next_radius ?? z.radius) - 1.5);
  const safe = (p) => inZone(z, p, Math.max(safeR, 0.8));

  // ---------- action ----------
  const ehp = (b) => b.hp + (b.shield ?? 0) * 20;
  const shootable = enemies
    .filter((b) => cheb(me, b) <= 6 && (b.x !== me.x || b.y !== me.y) && los(m, me, b))
    .sort((a, b) => ehp(a) - ehp(b) || cheb(me, a) - cheb(me, b));
  const onPickup = m.pickups.get(key(me.x, me.y));
  let action = { action: "none" };
  const wantUse =
    onPickup &&
    ((onPickup.type === "repair" && me.hp <= 70) ||
      (onPickup.type === "ammo" && me.ammo <= 10) ||
      (onPickup.type === "shield" && (me.shield ?? 0) < 2));
  if (shootable.length && me.ammo > 0 && !(wantUse && onPickup.type === "repair" && me.hp <= 40)) {
    const t = shootable[0];
    action = { action: "shoot", target: [t.x, t.y] };
  } else if (wantUse) action = { action: "use" };

  // ---------- goal ----------
  const threats = enemies.filter((b) => cheb(me, b) <= 7);
  const strongest = threats.reduce((s, b) => s + ehp(b), 0);
  const weak = me.hp <= 35 || (threats.length >= 2 && me.hp < strongest * 0.6) || me.ammo === 0;

  const pick = (types) => {
    let best = null;
    for (const p of m.pickups.values()) {
      if (!types.includes(p.type)) continue;
      const d = reach(p);
      if (d < 0 || !safe(p)) continue;
      if (!best || d < best.d) best = { p, d };
    }
    return best;
  };

  let goal = null;
  let mode = "roam";
  if (!inZone(z, me, Math.max(safeR, 0.8))) {
    goal = { x: z.cx, y: z.cy };
    mode = "zone";
  } else if (me.ammo === 0 && pick(["ammo"])) {
    goal = pick(["ammo"]).p;
    mode = "ammo";
  } else if (me.hp <= 60 && pick(["repair"]) && pick(["repair"]).d <= 12) {
    goal = pick(["repair"]).p;
    mode = "repair";
  } else if (weak && threats.length) {
    mode = "flee";
  } else if (threats.length && me.ammo > 0) {
    mode = "fight";
  } else {
    const p = pick(["shield", "repair", "ammo"].filter((t) =>
      t === "shield" ? (me.shield ?? 0) < 2 : t === "repair" ? me.hp < 100 : me.ammo < 15));
    if (p && p.d <= 10) {
      goal = p.p;
      mode = "loot";
    } else goal = { x: z.cx, y: z.cy };
  }

  // ---------- move: score each neighbour ----------
  const options = [["stay", 0, 0], ["N", 0, -1], ["S", 0, 1], ["E", 1, 0], ["W", -1, 0]];
  let best = null;
  for (const [mv, ox, oy] of options) {
    const p = { x: me.x + ox, y: me.y + oy };
    if (mv !== "stay" && (solid(m, p.x, p.y) || occupied.has(key(p.x, p.y)))) continue;
    let s = 0;
    // Zone: being outside costs 5 HP per tick.
    if (!inZone(z, p)) s -= 60;
    if (!safe(p)) s -= 8 + Math.hypot(p.x - z.cx, p.y - z.cy);
    // Exposure: enemies that could shoot this tile next tick.
    const exposed = enemies.filter((b) => cheb(p, b) <= 6 && los(m, b, p));
    if (mode === "flee") {
      s -= exposed.length * 30;
      s += Math.min(...enemies.map((b) => cheb(p, b)), 10) * 3;
    } else if (mode === "fight") {
      const target = [...threats].sort((a, b) => ehp(a) - ehp(b))[0];
      const d = cheb(p, target);
      const canHit = d <= 6 && los(m, p, target);
      s += canHit ? 25 : 0;
      s -= Math.abs(d - 5) * 3; // keep at range 4-6, not point blank
      s -= Math.max(0, exposed.length - 1) * 18; // avoid being in sight of several at once
    }
    if (goal) {
      const gd = goal.x === p.x && goal.y === p.y ? 0 : null;
      // Distance after this step, using BFS from our tile as a proxy via the first-step map.
      const target = key(Math.round(goal.x), Math.round(goal.y));
      const firstStep = first[target];
      if (gd === 0) s += 40;
      else if (firstStep === mv) s += 20;
      else s -= Math.hypot(p.x - goal.x, p.y - goal.y) * 0.8;
    }
    // Do not stand still forever when nothing happens.
    if (mv === "stay" && mode !== "fight" && action.action !== "use") s -= 2;
    if (!best || s > best.s) best = { mv, s };
  }
  let move = best?.mv ?? "stay";
  // Using a pickup: stay on it.
  if (action.action === "use") move = "stay";

  // Dash to escape the zone or a bad fight, if the 3 tiles ahead are free (never dash into a crate).
  if (action.action === "none" && me.dash_ready_in === 0 && move !== "stay" && (mode === "zone" || mode === "flee")) {
    const [ox, oy] = DIRS[move];
    let ok = true;
    for (let i = 1; i <= 3; i++) {
      const x = me.x + ox * i, y = me.y + oy * i;
      if (solid(m, x, y) || occupied.has(key(x, y))) ok = false;
    }
    if (ok) action = { action: "dash" };
  }
  return { move, ...action };
}

function safeDecide(state) {
  try {
    return decide(state);
  } catch (e) {
    process.stderr.write(`decide failed: ${e?.stack ?? e}\n`);
    const me = state?.self ?? { x: 20, y: 20 };
    const z = state?.zone ?? { cx: 20, cy: 20 };
    const dx = z.cx - me.x, dy = z.cy - me.y;
    return { move: Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? "E" : dx < 0 ? "W" : "stay") : dy > 0 ? "S" : "N", action: "none" };
  }
}

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

http
  .createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true });
    if (req.method !== "POST" || req.url !== "/tick") return send(res, 404, { error: "not found" });
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      let state;
      try {
        state = JSON.parse(body);
      } catch {
        return send(res, 200, { move: "stay", action: "none" });
      }
      send(res, 200, safeDecide(state));
    });
  })
  .listen(Number(process.env.PORT ?? 8080), "0.0.0.0");
