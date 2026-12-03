// LAST MILE: GHOST ROUTE — courier stealth-delivery game. Canvas 2D, vanilla JS, no build step.
// Pick up at the depot (SPACE), deliver to the glowing door (SPACE), stay out of drone searchlights.
(function () {
  'use strict';
  const T = 16, COLS = 20, ROWS = 14, HUD = 24;
  const W = COLS * T, H = ROWS * T + HUD;
  const BEST_KEY = 'lastmile.ghostroute.best';
  const cv = document.getElementById('game');
  const g = cv.getContext('2d');
  let S = 3;
  let sprites = null;

  // ---------- input ----------
  const down = new Set();
  const pressed = new Set();
  addEventListener('keydown', (e) => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ', 'Escape'].includes(e.key)) e.preventDefault();
    if (!down.has(k)) pressed.add(k);
    down.add(k);
    LMAudio.unlock();
  });
  addEventListener('keyup', (e) => down.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
  addEventListener('blur', () => { down.clear(); if (game.state === 'play') setState('pause'); });
  const hit = (...keys) => keys.some((k) => pressed.has(k));
  const held = (...keys) => keys.some((k) => down.has(k));

  // ---------- layout ----------
  function resize() {
    S = Math.max(1, Math.floor(Math.min(innerWidth / W, innerHeight / H)));
    if (innerWidth / W >= 1 && S < 1) S = 1;
    cv.width = W * S;
    cv.height = H * S;
    g.imageSmoothingEnabled = false;
  }
  addEventListener('resize', resize);

  // ---------- helpers ----------
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const best = () => Number(localStorage.getItem(BEST_KEY) || 0);

  // ---------- game state ----------
  const game = {
    state: 'loading', t: 0, stateT: 0, level: 0, score: 0, shownScore: 0, hearts: 3,
    stats: { delivered: 0, nearMisses: 0, caught: 0, droneEscapes: 0, timeLeft: 0 },
    streak: 0, shake: 0, flash: 0, particles: [], floats: [], rain: [], help: false, newBest: false,
  };
  let L = null; // current level runtime

  function setState(s) {
    game.state = s;
    game.stateT = 0;
    if (s === 'play') LMAudio.startMusic();
    if (['pause', 'title', 'win', 'lose'].includes(s)) LMAudio.stopMusic();
  }

  function buildLevel(i) {
    const def = LMLevels[i];
    const grid = [];
    for (let y = 0; y < ROWS; y++) {
      grid.push([]);
      for (let x = 0; x < COLS; x++) grid[y].push(x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1 ? 'wall' : 'road');
    }
    for (const [bx, by, bw, bh] of def.buildings)
      for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) grid[y][x] = 'wall';
    // pavement around buildings
    for (let y = 1; y < ROWS - 1; y++)
      for (let x = 1; x < COLS - 1; x++)
        if (grid[y][x] === 'road') {
          let near = false;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (grid[y + dy][x + dx] === 'wall' && !(x + dx === 0 || y + dy === 0 || x + dx === COLS - 1 || y + dy === ROWS - 1)) near = true;
          if (near) grid[y][x] = 'pavement';
        }
    const doors = def.doors.map(([x, y]) => ({ x, y, state: 'door' }));
    for (const d of doors) grid[d.y][d.x] = 'doorwall';
    L = {
      def, grid, doors,
      depot: { x: def.depot[0], y: def.depot[1] },
      courier: {
        x: def.start[0] * T + 8, y: def.start[1] * T + 8, vx: 0, vy: 0, dir: 's', step: 0, stepT: 0,
        stamina: 1, carrying: false, inv: 0, sprint: false, frame: 'courier_s_1',
      },
      drones: def.drones.map((d, i) => ({
        id: i, path: d.path.map(([x, y]) => ({ x: x * T + 8, y: y * T + 8 })), wp: 1, speed: d.speed * (1 + i * 0.03),
        x: d.path[0][0] * T + 8, y: d.path[0][1] * T + 8, a: 0, meter: 0, mode: 'patrol', lost: 0, peak: 0, frame: 'drone_0',
      })),
      timeLeft: def.time, delivered: 0, target: null, carryT: 0, seenThisCarry: false, tutorial: i === 0 ? 0 : -1,
      usedTargets: new Set(),
    };
    for (const dr of L.drones) {
      const n = dr.path[1] ?? dr.path[0];
      dr.a = Math.atan2(n.y - dr.y, n.x - dr.x);
    }
  }

  const solid = (tx, ty) => tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS || L.grid[ty][tx] === 'wall' || L.grid[ty][tx] === 'doorwall';
  function blockedPx(x, y) {
    // courier hitbox 8x6 at the feet
    const pts = [[x - 4, y], [x + 3, y], [x - 4, y + 5], [x + 3, y + 5]];
    return pts.some(([px, py]) => solid(Math.floor(px / T), Math.floor(py / T)));
  }
  function los(ax, ay, bx, by) {
    const d = Math.hypot(bx - ax, by - ay);
    const n = Math.ceil(d / 3);
    for (let i = 1; i < n; i++) {
      const x = ax + ((bx - ax) * i) / n, y = ay + ((by - ay) * i) / n;
      if (solid(Math.floor(x / T), Math.floor(y / T))) return false;
    }
    return true;
  }
  const courierTile = () => ({ x: Math.floor(L.courier.x / T), y: Math.floor((L.courier.y + 2) / T) });
  const adjacent = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) <= 1;

  function newTarget() {
    const free = L.doors.filter((d) => d.state !== 'done' && !L.usedTargets.has(d));
    let pick = L.tutorial === 0 && L.def.firstTarget !== undefined ? L.doors[L.def.firstTarget] : free[Math.floor(Math.random() * free.length)];
    if (!pick) pick = L.doors[0];
    L.target = pick;
    pick.state = 'door_target';
  }

  // ---------- effects ----------
  function burst(x, y, color, n = 16, speed = 60) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), v = rand(speed * 0.3, speed);
      game.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.4, 0.9), max: 0.9, color, s: rand(1, 2.5) });
    }
  }
  const floatText = (x, y, text, color = '#ffd36b') => game.floats.push({ x, y, text, color, life: 1.2 });
  const addScore = (n) => { game.score = Math.max(0, game.score + n); };

  // ---------- start / flow ----------
  function newRun() {
    game.level = 0; game.score = 0; game.shownScore = 0; game.hearts = 3; game.streak = 0; game.newBest = false;
    game.stats = { delivered: 0, nearMisses: 0, caught: 0, droneEscapes: 0, timeLeft: 0 };
    buildLevel(0);
    setState('brief');
  }
  function startLevel() {
    LMAudio.setTempo(1 + game.level * 0.18);
    LMAudio.sfx.select();
    setState('play');
  }
  function finishRun(won) {
    game.stats.timeLeft += Math.ceil(L.timeLeft);
    if (game.score > best()) { localStorage.setItem(BEST_KEY, String(game.score)); game.newBest = true; }
    setState(won ? 'win' : 'lose');
    (won ? LMAudio.sfx.win : LMAudio.sfx.lose)();
  }
  function rank() {
    const s = game.score;
    return s >= 2200 ? 'GHOST' : s >= 1500 ? 'NIGHT RIDER' : s >= 800 ? 'COURIER' : 'ROOKIE';
  }

  function caught(dr) {
    const c = L.courier;
    game.hearts--;
    game.stats.caught++;
    game.streak = 0;
    game.shake = 0.45;
    game.flash = 0.35;
    L.timeLeft = Math.max(0, L.timeLeft - 8);
    LMAudio.sfx.caught();
    burst(c.x, c.y, '#ff4d6d', 24, 90);
    floatText(c.x, c.y - 10, 'CAUGHT  -8s', '#ff4d6d');
    for (const d of L.drones) { d.meter = 0; d.mode = 'return'; d.peak = 0; }
    if (c.carrying) { c.carrying = false; if (L.target) { L.target.state = 'door'; L.target = null; } }
    c.x = L.depot.x * T + 8 + (L.def.start[0] - L.depot.x) * T;
    c.y = L.depot.y * T + 8 + (L.def.start[1] - L.depot.y) * T;
    c.inv = 2;
    if (game.hearts <= 0) finishRun(false);
  }

  // ---------- update ----------
  function update(dt) {
    game.t += dt;
    game.stateT += dt;
    game.shownScore += (game.score - game.shownScore) * Math.min(1, dt * 8);
    if (Math.abs(game.score - game.shownScore) < 1) game.shownScore = game.score;
    game.shake = Math.max(0, game.shake - dt);
    game.flash = Math.max(0, game.flash - dt);
    for (const p of game.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.9; p.vy *= 0.9; p.life -= dt; }
    game.particles = game.particles.filter((p) => p.life > 0);
    for (const f of game.floats) { f.y -= 14 * dt; f.life -= dt; }
    game.floats = game.floats.filter((f) => f.life > 0);
    if (game.rain.length < 70) game.rain.push({ x: rand(0, W + 40), y: rand(-20, H), v: rand(160, 240) });
    for (const r of game.rain) { r.y += r.v * dt; r.x -= r.v * 0.25 * dt; if (r.y > H) { r.y = -10; r.x = rand(0, W + 40); } }

    if (hit('m')) LMAudio.toggleMute();
    const st = game.state;
    if (st === 'title') {
      if (hit('Enter', ' ')) newRun();
      if (hit('h')) game.help = !game.help;
    } else if (st === 'brief') {
      if (hit('Enter', ' ')) startLevel();
      if (hit('h')) game.help = !game.help;
    } else if (st === 'pause') {
      if (hit('Escape', 'p', 'Enter')) { setState('play'); game.help = false; }
      if (hit('h')) game.help = !game.help;
      if (hit('r')) newRun();
      if (hit('q')) setState('title');
    } else if (st === 'clear') {
      if (game.stateT > 1.2 && hit('Enter', ' ')) { game.level++; buildLevel(game.level); setState('brief'); }
    } else if (st === 'win' || st === 'lose') {
      if (game.stateT > 0.8 && hit('Enter', ' ', 'r')) newRun();
      if (hit('Escape', 'q')) setState('title');
    } else if (st === 'play') {
      if (hit('Escape', 'p')) { setState('pause'); LMAudio.sfx.pause(); }
      else if (hit('h')) { setState('pause'); game.help = true; }
      else play(dt);
    }
    pressed.clear();
  }

  function play(dt) {
    const c = L.courier;
    L.timeLeft -= dt;
    if (L.timeLeft <= 0) { L.timeLeft = 0; return finishRun(false); }
    c.inv = Math.max(0, c.inv - dt);

    // movement with light acceleration
    let ix = (held('ArrowRight', 'd') ? 1 : 0) - (held('ArrowLeft', 'a') ? 1 : 0);
    let iy = (held('ArrowDown', 's') ? 1 : 0) - (held('ArrowUp', 'w') ? 1 : 0);
    if (ix && iy) { ix *= 0.7071; iy *= 0.7071; }
    const moving = ix || iy;
    c.sprint = held('Shift') && moving && c.stamina > 0.05;
    c.stamina = clamp(c.stamina + (c.sprint ? -0.45 : 0.25) * dt, 0, 1);
    const speed = c.sprint ? 92 : 60;
    const k = Math.min(1, dt * 14);
    c.vx += (ix * speed - c.vx) * k;
    c.vy += (iy * speed - c.vy) * k;
    const nx = c.x + c.vx * dt;
    if (!blockedPx(nx, c.y)) c.x = nx; else c.vx = 0;
    const ny = c.y + c.vy * dt;
    if (!blockedPx(c.x, ny)) c.y = ny; else c.vy = 0;
    if (moving) {
      c.dir = Math.abs(ix) > Math.abs(iy) ? (ix > 0 ? 'e' : 'w') : iy > 0 ? 's' : 'n';
      c.stepT += dt * (c.sprint ? 12 : 8);
      const prev = c.step;
      c.step = Math.floor(c.stepT) % 4;
      if (c.step !== prev && c.step % 2 === 0) LMAudio.sfx.step();
    } else c.step = 1;
    c.frame = `courier_${c.dir}_${[1, 0, 1, 2][c.step]}`;

    // interact
    const tile = courierTile();
    if (hit(' ', 'e')) {
      if (!c.carrying && adjacent(tile, L.depot)) {
        c.carrying = true;
        L.carryT = 0;
        L.seenThisCarry = false;
        newTarget();
        LMAudio.sfx.pickup();
        burst(c.x, c.y - 6, '#ffb347', 12, 50);
        floatText(c.x, c.y - 12, 'PARCEL', '#ffb347');
        if (L.tutorial === 0) L.tutorial = 1;
      } else if (c.carrying) {
        const door = L.doors.find((d) => adjacent(tile, d));
        if (door && door === L.target) deliver(door);
        else if (door) {
          addScore(-20);
          game.shake = 0.15;
          LMAudio.sfx.seen();
          floatText(c.x, c.y - 12, 'WRONG ADDRESS -20', '#ff4d6d');
        }
      }
    }
    if (c.carrying) L.carryT += dt;

    // drones
    let maxMeter = 0;
    for (const d of L.drones) {
      const seen = c.inv <= 0 && inCone(d, c);
      if (d.mode === 'chase') {
        const ang = Math.atan2(c.y - d.y, c.x - d.x);
        d.a = turn(d.a, ang, dt * 6);
        const v = d.speed * 1.55;
        d.x += Math.cos(ang) * v * dt;
        d.y += Math.sin(ang) * v * dt;
        if (Math.hypot(c.x - d.x, c.y - d.y) < 9 && c.inv <= 0) { caught(d); return; }
        d.lost = seen || los(d.x, d.y, c.x, c.y) && Math.hypot(c.x - d.x, c.y - d.y) < 60 ? 0 : d.lost + dt;
        if (d.lost > 2.2) { d.mode = 'return'; d.meter = 0.4; game.stats.droneEscapes++; floatText(c.x, c.y - 12, 'LOST THEM +75', '#35e0ff'); addScore(75); }
      } else {
        const tgt = d.mode === 'return' ? nearestWp(d) : d.path[d.wp];
        const dx = tgt.x - d.x, dy = tgt.y - d.y, dist = Math.hypot(dx, dy);
        const ang = Math.atan2(dy, dx);
        d.a = turn(d.a, ang, dt * 3);
        if (dist < 2) {
          if (d.mode === 'return') { d.mode = 'patrol'; d.wp = d.path.indexOf(tgt); }
          d.wp = (d.wp + 1) % d.path.length;
        } else {
          d.x += (dx / dist) * d.speed * dt;
          d.y += (dy / dist) * d.speed * dt;
        }
        if (seen) {
          d.meter = Math.min(1, d.meter + dt * (1.1 + game.level * 0.25));
          if (c.carrying) L.seenThisCarry = true;
        } else d.meter = Math.max(0, d.meter - dt * 0.7);
        d.peak = Math.max(d.peak, d.meter);
        if (d.meter >= 1) { d.mode = 'chase'; d.lost = 0; LMAudio.sfx.caught(); game.shake = 0.2; floatText(d.x, d.y - 12, '!', '#ff4d6d'); }
        else if (d.meter === 0 && d.peak >= 0.5) {
          d.peak = 0;
          game.stats.nearMisses++;
          addScore(50);
          floatText(c.x, c.y - 12, 'CLOSE CALL +50', '#35e0ff');
          LMAudio.sfx.express();
        } else if (d.meter === 0) d.peak = 0;
        if (seen && Math.floor(game.t * 8) !== Math.floor((game.t - dt) * 8)) LMAudio.sfx.seen();
      }
      d.frame = `drone_${Math.floor(game.t * 12) % 2}`;
      maxMeter = Math.max(maxMeter, d.mode === 'chase' ? 1 : d.meter);
    }
    L.alert = maxMeter;
  }

  function turn(a, b, max) {
    let d = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    return a + clamp(d, -max, max);
  }
  function nearestWp(d) {
    let best = d.path[0], bd = Infinity;
    for (const p of d.path) { const k = Math.hypot(p.x - d.x, p.y - d.y); if (k < bd) { bd = k; best = p; } }
    return best;
  }
  const CONE_R = 52, CONE_A = 0.55;
  function inCone(d, c) {
    const dx = c.x - d.x, dy = c.y - d.y, dist = Math.hypot(dx, dy);
    if (dist > CONE_R) return false;
    let da = Math.atan2(dy, dx) - d.a;
    da = ((da + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    return Math.abs(da) <= CONE_A && los(d.x, d.y, c.x, c.y);
  }

  function deliver(door) {
    const c = L.courier;
    door.state = 'door_done';
    L.usedTargets.add(door);
    L.target = null;
    c.carrying = false;
    L.delivered++;
    game.stats.delivered++;
    game.streak++;
    const mult = Math.min(2, 1 + (game.streak - 1) * 0.25);
    let pts = Math.round(100 * mult);
    let label = `DELIVERED +${pts}`;
    if (L.carryT < 12) { pts += 50; label += '  EXPRESS +50'; LMAudio.sfx.express(); }
    if (!L.seenThisCarry) { pts += 50; label += '  GHOST +50'; }
    addScore(pts);
    floatText(door.x * T + 8, door.y * T - 4, label, '#ffd36b');
    if (game.streak > 1) floatText(door.x * T + 8, door.y * T + 6, `STREAK x${mult.toFixed(2)}`, '#35e0ff');
    burst(door.x * T + 8, door.y * T + 8, '#35e0ff', 22, 80);
    burst(door.x * T + 8, door.y * T + 8, '#ffb347', 14, 60);
    game.shake = 0.12;
    LMAudio.sfx.deliver();
    if (L.tutorial >= 0) L.tutorial = 2;
    if (L.delivered >= L.def.deliveries) {
      const bonus = Math.ceil(L.timeLeft) * 5 + game.hearts * 50;
      L.bonus = bonus;
      addScore(bonus);
      game.stats.timeLeft += Math.ceil(L.timeLeft);
      if (game.level >= LMLevels.length - 1) {
        L.timeLeft = 0; // already counted
        return finishRun(true);
      }
      game.hearts = Math.min(3, game.hearts + 1);
      LMAudio.sfx.clear();
      setState('clear');
    }
  }

  // ---------- render ----------
  const spr = (name, x, y, w, h) => { const s = sprites[name]; if (s) g.drawImage(s, Math.round(x), Math.round(y), w ?? s.width, h ?? s.height); };
  function text(str, x, y, { size = 8, color = '#e8f1ff', align = 'left', bold = true, glow = null } = {}) {
    g.font = `${bold ? 'bold ' : ''}${size}px ui-monospace, Consolas, monospace`;
    g.textAlign = align;
    g.textBaseline = 'top';
    if (glow) { g.shadowColor = glow; g.shadowBlur = 6; }
    g.fillStyle = 'rgba(0,0,0,.6)';
    g.fillText(str, x + 0.5, y + 0.5);
    g.fillStyle = color;
    g.fillText(str, x, y);
    g.shadowBlur = 0;
  }

  function drawWorld() {
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) {
        const t = L.grid[y][x];
        spr(t === 'pavement' ? 'pavement' : t === 'road' ? 'road' : 'wall', x * T, y * T + HUD);
      }
    // neon signage on building edges
    for (const [bx, by, bw] of L.def.buildings) {
      g.fillStyle = (bx + by) % 3 === 0 ? 'rgba(53,224,255,.55)' : (bx + by) % 3 === 1 ? 'rgba(255,77,109,.5)' : 'rgba(255,179,71,.5)';
      g.fillRect(bx * T + 3, by * T + HUD + 2, Math.min(bw * T - 6, 18), 2);
    }
    spr('depot', L.depot.x * T, L.depot.y * T + HUD);
    if (!L.courier.carrying) spr('parcel', L.depot.x * T + 2, L.depot.y * T + HUD + 3 + Math.sin(game.t * 4) * 1.5);
    for (const d of L.doors) {
      spr(d.state, d.x * T, d.y * T + HUD);
      if (d === L.target) {
        const p = (Math.sin(game.t * 5) + 1) / 2;
        g.strokeStyle = `rgba(53,224,255,${0.4 + p * 0.5})`;
        g.lineWidth = 1;
        g.strokeRect(d.x * T - 1.5 - p * 2, d.y * T + HUD - 1.5 - p * 2, T + 3 + p * 4, T + 3 + p * 4);
      }
    }
    // night tint
    g.fillStyle = 'rgba(8, 12, 38, 0.38)';
    g.fillRect(0, HUD, W, H - HUD);
    // drone searchlights
    for (const d of L.drones) {
      const chase = d.mode === 'chase';
      const r = chase ? 62 : CONE_R;
      const grad = g.createRadialGradient(d.x, d.y + HUD, 2, d.x, d.y + HUD, r);
      const col = chase ? '255,40,70' : d.meter > 0 ? `255,${Math.round(210 - d.meter * 170)},${Math.round(90 - d.meter * 40)}` : '255,236,160';
      grad.addColorStop(0, `rgba(${col},${chase ? 0.45 : 0.32 + d.meter * 0.2})`);
      grad.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(d.x, d.y + HUD);
      g.arc(d.x, d.y + HUD, r, d.a - CONE_A, d.a + CONE_A);
      g.closePath();
      g.fill();
    }
    // courier light + courier
    const c = L.courier;
    const lg = g.createRadialGradient(c.x, c.y + HUD, 1, c.x, c.y + HUD, 22);
    lg.addColorStop(0, 'rgba(53,224,255,.22)');
    lg.addColorStop(1, 'rgba(53,224,255,0)');
    g.fillStyle = lg;
    g.fillRect(c.x - 22, c.y + HUD - 22, 44, 44);
    if (!(c.inv > 0 && Math.floor(game.t * 12) % 2)) {
      g.fillStyle = 'rgba(0,0,0,.35)';
      g.beginPath(); g.ellipse(c.x, c.y + HUD + 7, 5, 2, 0, 0, Math.PI * 2); g.fill();
      const bob = c.step % 2 ? 0 : -0.5;
      spr(c.frame, c.x - 8, c.y + HUD - 16 + 6 + bob);
      if (c.carrying) spr('parcel', c.x - 6, c.y + HUD - 22 + bob, 12, 10);
    }
    // drones + meters
    for (const d of L.drones) {
      g.fillStyle = 'rgba(0,0,0,.35)';
      g.beginPath(); g.ellipse(d.x, d.y + HUD + 8, 5, 2, 0, 0, Math.PI * 2); g.fill();
      spr(d.frame, d.x - 8, d.y + HUD - 10 + Math.sin(game.t * 3 + d.id) * 1.5);
      if (d.meter > 0 || d.mode === 'chase') {
        const m = d.mode === 'chase' ? 1 : d.meter;
        g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(d.x - 8, d.y + HUD - 15, 16, 3);
        g.fillStyle = m >= 1 ? '#ff2846' : m > 0.5 ? '#ff8a3d' : '#ffd36b'; g.fillRect(d.x - 8, d.y + HUD - 15, 16 * m, 3);
        if (d.mode === 'chase') text('!', d.x, d.y + HUD - 26, { align: 'center', color: '#ff2846', size: 10 });
      }
    }
    // directional hint toward the objective
    const goal = c.carrying ? L.target : L.depot;
    if (goal) {
      const gx = goal.x * T + 8, gy = goal.y * T + 8;
      const a = Math.atan2(gy - c.y, gx - c.x);
      if (Math.hypot(gx - c.x, gy - c.y) > 30) {
        const ax = c.x + Math.cos(a) * 14, ay = c.y + HUD - 4 + Math.sin(a) * 14;
        g.fillStyle = c.carrying ? '#35e0ff' : '#ffb347';
        g.beginPath();
        g.moveTo(ax + Math.cos(a) * 4, ay + Math.sin(a) * 4);
        g.lineTo(ax + Math.cos(a + 2.4) * 3, ay + Math.sin(a + 2.4) * 3);
        g.lineTo(ax + Math.cos(a - 2.4) * 3, ay + Math.sin(a - 2.4) * 3);
        g.fill();
      }
    }
  }

  function drawFx() {
    for (const p of game.particles) { g.globalAlpha = clamp(p.life / p.max, 0, 1); g.fillStyle = p.color; g.fillRect(p.x - p.s / 2, p.y + HUD - p.s / 2, p.s, p.s); }
    g.globalAlpha = 1;
    for (const f of game.floats) { g.globalAlpha = clamp(f.life, 0, 1); text(f.text, f.x, f.y + HUD - 8, { align: 'center', size: 7, color: f.color }); }
    g.globalAlpha = 1;
    g.strokeStyle = 'rgba(150,190,255,.25)';
    g.lineWidth = 0.6;
    g.beginPath();
    for (const r of game.rain) { g.moveTo(r.x, r.y); g.lineTo(r.x + 2, r.y - 6); }
    g.stroke();
    if (game.flash > 0) { g.fillStyle = `rgba(255,40,70,${game.flash})`; g.fillRect(0, 0, W, H); }
    if (L?.alert > 0.5 && game.state === 'play') {
      g.strokeStyle = `rgba(255,40,70,${(L.alert - 0.5) * (0.6 + 0.4 * Math.sin(game.t * 12))})`;
      g.lineWidth = 3;
      g.strokeRect(1.5, HUD + 1.5, W - 3, H - HUD - 3);
    }
  }

  function drawHud() {
    g.fillStyle = '#070b1c';
    g.fillRect(0, 0, W, HUD);
    g.fillStyle = '#35e0ff';
    g.fillRect(0, HUD - 1, W, 1);
    for (let i = 0; i < 3; i++) spr(i < game.hearts ? 'heart' : 'heart_empty', 4 + i * 11, 3);
    text(`L${game.level + 1} ${L.def.name}`, 38, 3, { size: 7, color: '#35e0ff' });
    text(`${L.delivered}/${L.def.deliveries} DROPS`, 38, 13, { size: 7, color: '#ffb347' });
    const t = Math.ceil(L.timeLeft);
    text(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`, W / 2, 3, { size: 12, align: 'center', color: t <= 15 ? (Math.floor(game.t * 4) % 2 ? '#ff4d6d' : '#ffffff') : '#e8f1ff' });
    text(`${Math.round(game.shownScore)}`, W - 4, 3, { size: 9, align: 'right', color: '#ffd36b' });
    text(game.streak > 1 ? `STREAK x${Math.min(2, 1 + (game.streak - 1) * 0.25).toFixed(2)}` : 'SCORE', W - 4, 14, { size: 6, align: 'right', color: '#8fa3c7' });
    // stamina + alert bars
    const bx = W / 2 + 24;
    g.fillStyle = '#1a2240'; g.fillRect(bx, 5, 50, 4); g.fillRect(bx, 14, 50, 4);
    g.fillStyle = L.courier.stamina < 0.2 ? '#ff8a3d' : '#35e0ff'; g.fillRect(bx, 5, 50 * L.courier.stamina, 4);
    g.fillStyle = (L.alert ?? 0) >= 1 ? '#ff2846' : '#ffb347'; g.fillRect(bx, 14, 50 * (L.alert ?? 0), 4);
    text('RUN', bx - 2, 4, { size: 5, align: 'right', color: '#8fa3c7' });
    text('ALERT', bx - 2, 13, { size: 5, align: 'right', color: '#8fa3c7' });
    // objective / tutorial line
    const c = L.courier;
    let obj = c.carrying ? 'DELIVER TO THE GLOWING CYAN DOOR  [SPACE]' : 'COLLECT A PARCEL AT THE DEPOT  [SPACE]';
    if (L.tutorial === 0) obj = 'MOVE: WASD / ARROWS · GO TO THE DEPOT, PRESS SPACE';
    else if (L.tutorial === 1) obj = 'FOLLOW THE ARROW · AVOID THE DRONE LIGHT · SPACE AT THE DOOR';
    const tw = obj.length * 4.3 + 10;
    g.fillStyle = 'rgba(7,11,28,.8)';
    g.fillRect(W / 2 - tw / 2, H - 13, tw, 11);
    text(obj, W / 2, H - 11, { size: 6, align: 'center', color: c.carrying ? '#35e0ff' : '#ffb347' });
  }

  function panel(x, y, w, h) {
    g.fillStyle = 'rgba(5,8,22,.88)';
    g.fillRect(x, y, w, h);
    g.strokeStyle = '#35e0ff';
    g.lineWidth = 1;
    g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    g.fillStyle = '#ffb347';
    g.fillRect(x, y, 18, 2);
  }

  function drawHelp() {
    panel(40, 40, W - 80, H - 80);
    text('HOW TO PLAY', W / 2, 48, { size: 10, align: 'center', color: '#35e0ff' });
    const lines = [
      ['WASD / ARROWS', 'move'], ['SHIFT', 'sprint (uses stamina)'], ['SPACE', 'pick up at depot / deliver at door'],
      ['ESC / P', 'pause'], ['H', 'this help'], ['M', 'sound on/off'], ['R', 'restart (from pause)'],
    ];
    lines.forEach(([k, v], i) => { text(k, 60, 66 + i * 12, { size: 7, color: '#ffb347' }); text(v, 140, 66 + i * 12, { size: 7, bold: false }); });
    text('Drone light fills its meter. Full meter = chase.', W / 2, 156, { size: 6, align: 'center', color: '#ff8a9a', bold: false });
    text('Break line of sight to lose them. Touch = caught.', W / 2, 166, { size: 6, align: 'center', color: '#ff8a9a', bold: false });
    text('Fast, unseen drops and close calls pay bonuses.', W / 2, 176, { size: 6, align: 'center', color: '#9fe9ff', bold: false });
    text('press H to close', W / 2, H - 52, { size: 6, align: 'center', color: '#8fa3c7', bold: false });
  }

  function drawTitle() {
    g.fillStyle = '#05070f';
    g.fillRect(0, 0, W, H);
    // skyline
    for (let i = 0; i < 24; i++) {
      const bw = 10 + ((i * 37) % 16), bh = 30 + ((i * 53) % 70), x = i * 14 - 6;
      g.fillStyle = i % 2 ? '#0c1330' : '#0a0f26';
      g.fillRect(x, H - bh - 30, bw, bh + 30);
      for (let wy = H - bh - 24; wy < H - 36; wy += 7)
        if ((i * 7 + wy) % 3) { g.fillStyle = (i + wy) % 5 ? 'rgba(255,179,71,.35)' : 'rgba(53,224,255,.45)'; g.fillRect(x + 3, wy, 2, 2); }
    }
    // patrol drone sweeping the skyline
    const dx = ((game.t * 40) % (W + 80)) - 40, dy = 120 + Math.sin(game.t * 1.3) * 8;
    const grad = g.createRadialGradient(dx, dy, 2, dx, dy, 70);
    grad.addColorStop(0, 'rgba(255,236,160,.35)'); grad.addColorStop(1, 'rgba(255,236,160,0)');
    g.fillStyle = grad;
    g.beginPath(); g.moveTo(dx, dy); g.arc(dx, dy, 70, Math.PI / 2 - 0.45, Math.PI / 2 + 0.45); g.fill();
    spr(`drone_${Math.floor(game.t * 12) % 2}`, dx - 8, dy - 8);
    // insignia + title
    g.strokeStyle = '#35e0ff'; g.lineWidth = 1;
    g.strokeRect(W / 2 - 9.5, 18.5, 19, 19);
    g.fillStyle = '#ffb347'; g.fillRect(W / 2 - 5, 24, 10, 8);
    text('LAST MILE', W / 2, 44, { size: 22, align: 'center', color: '#e8f1ff', glow: '#35e0ff' });
    text('G H O S T   R O U T E', W / 2, 70, { size: 10, align: 'center', color: '#35e0ff', glow: '#35e0ff' });
    text('EVERY PACKAGE HAS A DESTINATION. EVERY STREET HAS A WITNESS.', W / 2, 86, { size: 5, align: 'center', color: '#8fa3c7', bold: false });
    const blink = Math.floor(game.t * 2) % 2;
    if (blink) text('PRESS ENTER TO START YOUR SHIFT', W / 2, 150, { size: 8, align: 'center', color: '#ffb347' });
    text('H  HOW TO PLAY     M  SOUND ' + (LMAudio.muted ? 'OFF' : 'ON'), W / 2, 166, { size: 6, align: 'center', color: '#8fa3c7' });
    text(`PERSONAL BEST  ${best()}`, W / 2, 182, { size: 7, align: 'center', color: '#ffd36b' });
    text('COURIER TRAINING SIMULATOR · SECTOR 09', W / 2, H - 14, { size: 5, align: 'center', color: '#55627f', bold: false });
    for (const r of game.rain) { g.strokeStyle = 'rgba(150,190,255,.18)'; g.beginPath(); g.moveTo(r.x, r.y); g.lineTo(r.x + 2, r.y - 6); g.stroke(); }
    if (game.help) drawHelp();
  }

  function drawBrief() {
    drawWorld();
    drawHud();
    const def = L.def;
    const p = ease(game.stateT * 2);
    panel(50, 60 - (1 - p) * 20, W - 100, 140);
    g.globalAlpha = p;
    text(`MISSION BRIEFING · ROUTE ${String(game.level + 1).padStart(2, '0')}`, W / 2, 70, { size: 6, align: 'center', color: '#8fa3c7' });
    text(def.name, W / 2, 82, { size: 14, align: 'center', color: '#35e0ff', glow: '#35e0ff' });
    text(def.brief, W / 2, 104, { size: 6, align: 'center', bold: false });
    text(`${def.deliveries} DELIVER${def.deliveries > 1 ? 'IES' : 'Y'} · ${def.time}s · ${def.drones.length} DRONE${def.drones.length > 1 ? 'S' : ''}`, W / 2, 118, { size: 7, align: 'center', color: '#ffb347' });
    def.tips.forEach((t, i) => text(`› ${t}`, 70, 136 + i * 11, { size: 6, color: '#cfe3ff', bold: false }));
    if (Math.floor(game.t * 2) % 2) text('PRESS ENTER TO DEPART', W / 2, 182, { size: 7, align: 'center', color: '#ffd36b' });
    text('COURIER #0917 · RIZ · ROOKIE CLASS', W / 2, 192, { size: 5, align: 'center', color: '#55627f', bold: false });
    g.globalAlpha = 1;
    if (game.help) drawHelp();
  }

  function report(title, banner) {
    g.fillStyle = 'rgba(3,5,14,.82)';
    g.fillRect(0, 0, W, H);
    const bs = sprites[banner];
    const p = ease(game.stateT * 2.5);
    if (bs) { const bw = Math.min(bs.width, 200) * (0.7 + 0.3 * p); spr(banner, W / 2 - bw / 2, 22, bw, (bs.height * bw) / bs.width); }
    text(title, W / 2, 76, { size: 8, align: 'center', color: '#8fa3c7' });
    panel(70, 90, W - 140, 112);
    const st = game.stats;
    const rows = [
      ['PARCELS DELIVERED', st.delivered], ['TIME REMAINING', `${st.timeLeft}s`], ['CLOSE CALLS', st.nearMisses],
      ['DRONES SHAKEN OFF', st.droneEscapes], ['TIMES CAUGHT', st.caught], ['TOTAL SCORE', game.score],
    ];
    rows.forEach(([k, v], i) => { text(k, 82, 98 + i * 11, { size: 6, color: '#8fa3c7' }); text(String(v), W - 82, 98 + i * 11, { size: 7, align: 'right', color: i === 5 ? '#ffd36b' : '#e8f1ff' }); });
    text(`COURIER RANK: ${rank()}`, W / 2, 166, { size: 9, align: 'center', color: '#35e0ff', glow: '#35e0ff' });
    text(game.newBest ? 'NEW PERSONAL BEST!' : `PERSONAL BEST ${best()}`, W / 2, 182, { size: 6, align: 'center', color: '#ffd36b' });
    if (game.stateT > 0.8 && Math.floor(game.t * 2) % 2) text('ENTER  NEW SHIFT     ESC  TITLE', W / 2, 212, { size: 7, align: 'center', color: '#ffb347' });
  }

  function render() {
    g.setTransform(S, 0, 0, S, 0, 0);
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, W, H);
    if (game.state === 'loading') { text('LOADING…', W / 2, H / 2, { align: 'center' }); return; }
    if (game.state === 'error') { text('Could not load the sprites. Open the game through README steps.', W / 2, H / 2, { align: 'center', size: 6 }); return; }
    if (game.state === 'title') return drawTitle();
    const sh = game.shake > 0 ? game.shake * 6 : 0;
    g.save();
    g.translate(rand(-sh, sh), rand(-sh, sh));
    if (game.state === 'brief') { drawBrief(); g.restore(); return; }
    drawWorld();
    drawFx();
    g.restore();
    drawHud();
    if (game.state === 'pause') {
      g.fillStyle = 'rgba(3,5,14,.6)'; g.fillRect(0, 0, W, H);
      const bs = sprites.banner_pause;
      if (bs) spr('banner_pause', W / 2 - bs.width / 2, 70);
      text('ESC  RESUME   ·   H  HELP   ·   R  RESTART   ·   Q  TITLE', W / 2, 140, { size: 6, align: 'center', color: '#ffb347' });
      text(`SOUND ${LMAudio.muted ? 'OFF' : 'ON'} (M)`, W / 2, 152, { size: 6, align: 'center', color: '#8fa3c7' });
      if (game.help) drawHelp();
    }
    if (game.state === 'clear') {
      g.fillStyle = 'rgba(3,5,14,.7)'; g.fillRect(0, 0, W, H);
      const p = ease(game.stateT * 2);
      text('ROUTE CLEARED', W / 2, 70 + (1 - p) * 20, { size: 16, align: 'center', color: '#35e0ff', glow: '#35e0ff' });
      text(`TIME + LIVES BONUS  +${L.bonus}`, W / 2, 100, { size: 8, align: 'center', color: '#ffd36b' });
      text('+1 HEART', W / 2, 114, { size: 7, align: 'center', color: '#ff8a9a' });
      text(`NEXT: ${LMLevels[game.level + 1].name}`, W / 2, 134, { size: 8, align: 'center' });
      if (game.stateT > 1.2 && Math.floor(game.t * 2) % 2) text('PRESS ENTER', W / 2, 156, { size: 7, align: 'center', color: '#ffb347' });
    }
    if (game.state === 'win') report('ALL ROUTES DELIVERED · SHIFT COMPLETE', 'banner_win');
    if (game.state === 'lose') report(game.hearts <= 0 ? 'CAUGHT TOO MANY TIMES' : 'OUT OF TIME', 'banner_lose');
  }

  // ---------- test hook: what each entity is drawn with ----------
  window.__game = {
    get state() { return game.state; },
    get level() { return game.level + 1; },
    get score() { return game.score; },
    get best() { return best(); },
    get hearts() { return game.hearts; },
    get timeLeft() { return L ? Math.ceil(L.timeLeft) : null; },
    get delivered() { return L ? L.delivered : 0; },
    get needed() { return L ? L.def.deliveries : 0; },
    get courier() { return L && { x: L.courier.x, y: L.courier.y, frame: L.courier.frame, carrying: L.courier.carrying }; },
    get drones() { return L ? L.drones.map((d) => ({ x: d.x, y: d.y, frame: d.frame, mode: d.mode, meter: d.meter })) : []; },
    get doors() { return L ? L.doors.map((d) => ({ x: d.x, y: d.y, frame: d.state, target: d === L.target })) : []; },
    get depot() { return L && { x: L.depot.x, y: L.depot.y, frame: 'depot' }; },
    get entities() {
      if (!L) return [];
      return [
        { type: 'courier', frame: L.courier.frame },
        ...L.drones.map((d) => ({ type: 'drone', frame: d.frame })),
        ...L.doors.map((d) => ({ type: 'door', frame: d.state })),
        { type: 'depot', frame: 'depot' },
        ...(L.courier.carrying ? [{ type: 'parcel', frame: 'parcel' }] : [{ type: 'parcel', frame: 'parcel' }]),
      ];
    },
  };

  // ---------- loop ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (sprites) update(dt);
    render();
    requestAnimationFrame(frame);
  }
  resize();
  requestAnimationFrame(frame);
  LMAtlas.load('assets/')
    .then((a) => { sprites = a.sprites; setState('title'); cv.focus(); })
    .catch((e) => { console.error(e); game.state = 'error'; });
})();
