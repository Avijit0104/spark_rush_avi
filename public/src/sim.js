// Game rules only: no drawing, no DOM. The online version can run this same file on the server.
export const FIELD = { x: 9.5, yMin: 1.1, yMax: 11.5 };
export const RUN_TIME = 120;
const GLIDE = 34, FLY = 62, TIRED = 24, STUNNED = 17;
const ROW_START = 230, ROW_GAP = 56;

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Every obstacle is a box: centre x,y, half sizes hw,hh,hd, optional sideways swing.
export function makeRow(seed, i) {
  const r = rng(seed * 7919 + i * 104729);
  const d = ROW_START + i * ROW_GAP;
  const hard = Math.min(1, i / 40);
  const list = [];
  const pillar = (x, dd = 0) => list.push({ type: 'pillar', x, y: 7, hw: 1.45, hh: 8, hd: 1.3, d: d + dd, amp: 0, rate: 0, ph: 0, v: r() });
  const bar = (y) => list.push({ type: 'bar', x: 0, y, hw: 16, hh: 0.75, hd: 1.0, d, amp: 0, rate: 0, ph: 0, v: r() });
  const mover = (y, dd = 0) => list.push({ type: 'mover', x: (r() - 0.5) * 6, y, hw: 1.5, hh: 1.15, hd: 3.6, d: d + dd, amp: 3 + r() * 3, rate: 0.7 + hard * 0.6, ph: r() * 6.28, v: r() });
  const k = i < 2 ? 0 : Math.floor(r() * 6);
  if (k === 0) { pillar((r() < 0.5 ? -1 : 1) * (2 + r() * 4)); }
  else if (k === 1) { const c = (r() - 0.5) * 9; pillar(c - 5.2); pillar(c + 5.2); }
  else if (k === 2) { bar(r() < 0.5 ? 2.6 + r() : 7.4 + r() * 1.5); }
  else if (k === 3) { mover(3 + r() * 2.5); if (hard > 0.15) mover(8 + r() * 2, 12); }
  else if (k === 4) { bar(5.4 + r()); pillar((r() - 0.5) * 12, 16); }
  else { pillar(-7 + r() * 3); pillar(4 + r() * 3, 14); mover(4 + r() * 4, 26); }
  // A curved line of embers in the calm stretch before each row.
  const embers = [];
  const ex = (r() - 0.5) * 13, ey = 2.5 + r() * 7, sw = (r() - 0.5) * 7, sh = (r() - 0.5) * 4;
  if (r() < 0.8) for (let n = 0; n < 5; n++) {
    embers.push({ id: i * 8 + n, d: d - 36 + n * 4.5, x: clamp(ex + Math.sin(n * 0.7) * sw * 0.5, -9, 9), y: clamp(ey + Math.sin(n * 0.6) * sh, 1.6, 11) });
  }
  return { i, d, obstacles: list, embers };
}

export const obstacleX = (o, t) => o.x + (o.amp ? Math.sin(t * o.rate + o.ph) * o.amp : 0);

// The track: same seed, same obstacles, for every player.
export class Course {
  constructor(seed) { this.seed = seed; this.rows = new Map(); this.empty = false; }
  row(i) {
    if (!this.rows.has(i)) { this.rows.set(i, makeRow(this.seed, i)); if (this.rows.size > 150) this.rows.delete(Math.min(...this.rows.keys())); }
    return this.rows.get(i);
  }
  visibleRows(from, to) {
    if (this.empty) return []; // open sky behind the title screen
    const a = Math.max(0, Math.floor((from - ROW_START - 40) / ROW_GAP)), b = Math.ceil((to - ROW_START + 40) / ROW_GAP), out = [];
    for (let i = a; i <= b; i++) out.push(this.row(i));
    return out;
  }
}

export const makeFlyer = (x = 0, y = 4) => ({
  d: 0, x, y, vx: 0, vy: 0, tx: x, ty: y, speed: GLIDE, light: 1, tired: false, stun: 0, safe: 0, roll: 0, rollCd: 0, rollX: 0, rollY: 0, hold: false,
  near: 0, hits: 0, taken: new Set(), passed: new Set(),
});

// Touching anything slows you: obstacles, or other flyers. Returns false if you were protected.
export function slow(p, secs, pushX = 0, pushY = 0) {
  if (p.safe > 0) return false;
  p.stun = secs; p.safe = secs + 1.1; p.vx += pushX; p.vy += pushY;
  p.tx = clamp(p.x + pushX * 0.2, -FIELD.x, FIELD.x); p.ty = clamp(p.y + pushY * 0.2, FIELD.yMin, FIELD.yMax);
  return true;
}

// One flyer for one moment. input: { hold, tx, ty, flick: {x,y} | null }. mod scales speed (trails, catching up).
export function fly(p, dt, input, course, t, emit, mod = 1) {
  p.hold = input.hold && !p.tired && p.stun <= 0;
  if (input.hold || input.steer) { p.tx = clamp(input.tx, -FIELD.x, FIELD.x); p.ty = clamp(input.ty, FIELD.yMin, FIELD.yMax); }
  if (p.hold) {
    p.light -= dt * 0.135;
    if (p.light <= 0) { p.light = 0; p.tired = true; emit('tired'); }
  } else {
    p.light = Math.min(1, p.light + dt * 0.3);
    if (p.tired && p.light > 0.45) { p.tired = false; emit('ready'); }
  }
  const goal = p.stun > 0 ? STUNNED : (p.tired ? TIRED : p.hold ? FLY : GLIDE) * mod;
  p.speed += (goal - p.speed) * (1 - Math.exp(-dt * (goal > p.speed ? 2.6 : p.stun > 0 ? 9 : 3.4)));
  p.stun = Math.max(0, p.stun - dt); p.safe = Math.max(0, p.safe - dt); p.rollCd = Math.max(0, p.rollCd - dt);

  if (input.flick && p.rollCd <= 0 && p.stun <= 0) {
    const m = Math.hypot(input.flick.x, input.flick.y) || 1;
    p.rollX = input.flick.x / m; p.rollY = input.flick.y / m;
    p.roll = 0.5; p.rollCd = 0.85; p.safe = Math.max(p.safe, 0.42);
    p.vx += p.rollX * 25; p.vy += p.rollY * 17;
    p.tx = clamp(p.x + p.rollX * 5, -FIELD.x, FIELD.x); p.ty = clamp(p.y + p.rollY * 3.5, FIELD.yMin, FIELD.yMax);
    emit('roll');
  }
  p.roll = Math.max(0, p.roll - dt);
  p.vx += ((p.tx - p.x) * 72 - p.vx * 14) * dt; p.vy += ((p.ty - p.y) * 72 - p.vy * 14) * dt;
  p.vx = clamp(p.vx, -30, 30); p.vy = clamp(p.vy, -22, 22);
  p.x = clamp(p.x + p.vx * dt, -FIELD.x, FIELD.x); p.y = clamp(p.y + p.vy * dt, FIELD.yMin, FIELD.yMax);
  p.d += p.speed * dt;

  for (const row of course.visibleRows(p.d - 12, p.d + 12)) {
    row.obstacles.forEach((o, n) => {
      const id = row.i * 8 + n, dd = o.d - p.d;
      const gx = Math.abs(obstacleX(o, t) - p.x) - o.hw - 0.75, gy = Math.abs(o.y - p.y) - o.hh - 0.32;
      const gap = Math.max(gx, gy);
      if (Math.abs(dd) < o.hd + 0.6 && gap < 0 && p.safe <= 0) {
        slow(p, 1); p.light = Math.max(0.1, p.light - 0.2); p.hits++; p.passed.add(id); emit('hit');
      } else if (dd < -o.hd && !p.passed.has(id)) {
        p.passed.add(id);
        if (gap >= 0 && gap < 1.25 && p.stun <= 0) { p.near++; p.light = Math.min(1, p.light + 0.16); emit('near'); }
      }
    });
    for (const e of row.embers) {
      if (!p.taken.has(e.id) && Math.abs(e.d - p.d) < 1.6 && Math.hypot(e.x - p.x, e.y - p.y) < 2) {
        p.taken.add(e.id); p.light = Math.min(1, p.light + 0.05); emit('ember');
      }
    }
  }
}

export const makeSpark = () => ({ d: 130, x: 3, y: 6, held: false, holdT: 0, calm: 0 });
// The free spark dances ahead of `lead` (the front flyer). Returns true when it has to skip away.
export function drift(s, dt, t, lead) {
  s.calm = Math.max(0, s.calm - dt);
  s.d += (s.calm > 0 ? 95 : s.d - lead > 150 ? 30 : 49) * dt;
  const wx = Math.sin(t * 0.62) * 5.5 + Math.sin(t * 1.37) * 2, wy = 6 + Math.sin(t * 0.83 + 1) * 3.2, k = 1 - Math.exp(-dt * 3);
  s.x += (wx - s.x) * k; s.y += (wy - s.y) * k;
  if (s.d - lead < -4) { s.d = lead + 4; s.calm = 0.75; return true; }
  return false;
}
export const touchesSpark = (s, p) => s.calm <= 0 && Math.abs(s.d - p.d) < 3 && Math.hypot(s.x - p.x, s.y - p.y) < 2.7;
export const letGo = (s, d) => { s.held = false; s.calm = 1.8; s.d = d + 8; };
export const HOLD_MAX = 11;

// Friends stay together: a push if the spark is far ahead, a headwind if you overshoot it, a lift in someone's trail.
export function pull(p, sparkD, others, holding) {
  const gap = sparkD - p.d; let m = 1;
  if (holding) m = 0.93; else if (gap > 25) m = Math.min(1.4, 1 + (gap - 25) / 220); else if (gap < -12) m = Math.max(0.55, 1 + (gap + 12) / 90);
  let trail = false;
  if (!holding) for (const o of others) { const a = o.d - p.d; if (a > 3 && a < 26 && Math.hypot(o.x - p.x, o.y - p.y) < 2.4) { trail = true; break; } }
  return { mod: m + (trail ? 0.13 : 0), trail };
}

// The solo game, and the local half of an online one (remote = true: the server owns the spark).
export class Sim {
  constructor(seed = 1, remote = false) {
    this.seed = seed; this.remote = remote; this.t = 0; this.course = new Course(seed); this.events = [];
    this.p = makeFlyer(); this.s = makeSpark(); this.world = 0; this.catches = 0; this.heldTime = 0; this.over = false; this.mod = 1;
  }
  get taken() { return this.p.taken; } get near() { return this.p.near; } get hits() { return this.p.hits; }
  set empty(v) { this.course.empty = v; }
  visibleRows(a, b) { return this.course.visibleRows(a, b); }
  emit(type, data) { this.events.push({ type, ...data }); }
  step(dt, input) {
    if (this.over) return;
    this.t += dt; const p = this.p, s = this.s, hits = p.hits;
    fly(p, dt, input, this.course, this.t, (e) => this.emit(e), this.mod);
    if (this.remote) return;
    if (s.held) {
      s.holdT += dt; this.heldTime += dt; s.d = p.d; s.x = p.x; s.y = p.y;
      if (p.hits > hits) { letGo(s, p.d); this.emit('drop'); } else if (s.holdT > HOLD_MAX) { letGo(s, p.d); this.emit('escape'); }
    } else {
      if (drift(s, dt, this.t, p.d)) this.emit('slip');
      if (touchesSpark(s, p)) {
        s.held = true; s.holdT = 0; this.catches++; this.world ^= 1; p.light = 1; p.safe = Math.max(p.safe, 1.5); this.emit('catch', { world: this.world });
      }
    }
    if (this.t >= RUN_TIME) { this.over = true; this.emit('over'); }
  }
}

// Flies by itself: title screen, room bots, and anyone whose phone went to sleep.
// sim needs { p, s, t, visibleRows }; s.held means "this flyer holds it".
export function autopilot(sim, mem) {
  const p = sim.p, s = sim.s;
  mem.hold = p.light < 0.25 ? false : p.light > 0.7 ? true : mem.hold ?? true;
  const near = s.d - p.d;
  const goal = s.held ? { x: Math.sin(sim.t * 0.5) * 5, y: 5 + Math.sin(sim.t * 0.7) * 2 } : near < 70 ? s : { x: 0, y: 5 };
  let ember = null;
  const obs = [];
  for (const row of sim.visibleRows(p.d, p.d + 70)) {
    for (const o of row.obstacles) if (o.d + o.hd > p.d - 1 && o.d < p.d + 58) obs.push(o);
    for (const e of row.embers) if (!ember && e.d > p.d + 3 && e.d < p.d + 45 && !p.taken.has(e.id)) ember = e;
  }
  const aim = near < 30 && !s.held ? goal : ember || goal;
  let best = 1e9, bx = 0, by = 5;
  for (let x = -9; x <= 9; x += 1.5) for (let y = 1.6; y <= 11; y += 1.35) {
    let c = Math.hypot(x - aim.x, y - aim.y) + 0.35 * Math.hypot(x - p.x, y - p.y);
    for (const o of obs) {
      const eta = Math.max(0, (o.d - p.d) / p.speed);
      const g = Math.max(Math.abs(obstacleX(o, sim.t + eta) - x) - o.hw - 0.75, Math.abs(o.y - y) - o.hh - 0.32);
      if (g < 0.9) c += (0.9 - g + 0.5) * 60 / (1 + eta);
    }
    if (c < best) { best = c; bx = x; by = y; }
  }
  return { hold: mem.hold, tx: bx, ty: by, flick: null, steer: true };
}
