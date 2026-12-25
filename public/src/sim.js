// Game rules only: no drawing, no DOM. The online version can run this same file on the server.
export const FIELD = { x: 9.5, yMin: 1.1, yMax: 11.5 };
// Three track lengths. Each has its own number of checkpoints, and every checkpoint turns the world for whoever crosses it.
export const TRACKS = {
  small: { len: 3200, cps: 3, name: 'Small' },
  medium: { len: 5200, cps: 4, name: 'Medium' },
  large: { len: 8400, cps: 6, name: 'Large' },
};
export const trackOf = (size) => (Object.hasOwn(TRACKS, size) ? TRACKS[size] : TRACKS.medium);
// Checkpoint k (1..cps) sits at k/(cps+1) of the way; the finish line is at the end.
export const checkpointD = (tr, k) => tr.len * k / (tr.cps + 1);
export const passed = (tr, d) => Math.max(0, Math.min(tr.cps, Math.floor(d * (tr.cps + 1) / tr.len)));
// No obstacles just before a gate or after the finish, so crossing one always feels clean.
const GATE_CLEAR = 28;
const GLIDE = 34, FLY = 62, STUNNED = 17;
// Obstacle rows: far apart at first, closer together the further (and so the faster) you fly.
const ROW_START = 230, GAP_EASY = 56, GAP_BUSY = 38, BUSY_FROM = 600;
// Three modes. Easy is the race as it always was. Medium and Hard pack the rows closer and throw in bursts
// ("splashes") of obstacles that come one right after another; Hard also brings kites and lanterns.
// Every splash is built around a clear path that only drifts a little from piece to piece, so it can always be flown.
export const MODES = {
  easy: { name: 'Easy', gap: 1, splash: 0, step: 0, pieces: [0, 0], kinds: false, bot: 0 },
  medium: { name: 'Medium', gap: 0.86, splash: 0.36, step: 19, pieces: [3, 4], kinds: false, bot: 0.01 },
  hard: { name: 'Hard', gap: 0.78, splash: 0.5, step: 16, pieces: [4, 6], kinds: true, bot: 0.025 },
};
export const modeKey = (m) => (Object.hasOwn(MODES, m) ? m : 'easy');
export const modeOf = (m) => MODES[modeKey(m)];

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
// In busy stretches the rows sit closer, so each row is squeezed by the same amount to keep it dodgeable.
export function makeRow(seed, i, d, gap) {
  const r = rng(seed * 7919 + i * 104729);
  const z = gap / GAP_EASY;
  const hard = Math.min(1, (d - ROW_START) / 2240);
  const list = [];
  const pillar = (x, dd = 0) => list.push({ type: 'pillar', x, y: 7, hw: 1.45, hh: 8, hd: 1.3, d: d + dd * z, amp: 0, rate: 0, ph: 0, v: r() });
  const bar = (y) => list.push({ type: 'bar', x: 0, y, hw: 16, hh: 0.75, hd: 1.0, d, amp: 0, rate: 0, ph: 0, v: r() });
  const mover = (y, dd = 0) => list.push({ type: 'mover', x: (r() - 0.5) * 6, y, hw: 1.5, hh: 1.15, hd: 3.6, d: d + dd * z, amp: 3 + r() * 3, rate: 0.7 + hard * 0.6, ph: r() * 6.28, v: r() });
  const k = i < 2 ? 0 : Math.floor(r() * 6);
  if (k === 0) { pillar((r() < 0.5 ? -1 : 1) * (2 + r() * 4)); }
  else if (k === 1) { const c = (r() - 0.5) * 9; pillar(c - 5.2); pillar(c + 5.2); }
  else if (k === 2) { bar(r() < 0.5 ? 2.6 + r() : 7.4 + r() * 1.5); }
  else if (k === 3) { mover(3 + r() * 2.5); if (hard > 0.15) mover(8 + r() * 2, 12); }
  else if (k === 4) { bar(5.4 + r()); pillar((r() - 0.5) * 12, 16); }
  else { pillar(-7 + r() * 3); pillar(4 + r() * 3, 14); mover(4 + r() * 4, 26); }
  return { i, d, obstacles: list };
}

export const obstacleX = (o, t) => o.x + (o.amp ? Math.sin(t * o.rate + o.ph) * o.amp : 0);
// Kites loop in a figure of eight; lanterns bob up and down. Everything else keeps its height.
export const obstacleY = (o, t) => o.y + (o.ay ? Math.sin((o.type === 'kite' ? 2 : 1) * (t * o.rate + o.ph)) * o.ay : 0);

// A splash: a quick burst of pieces, `step` apart, around a clear path that drifts a little each time.
// Every piece keeps at least CLEAR between its furthest swing and the path, counting the flyer's own size.
const CLEAR = 1.7, SHIFT_X = 2.4, SHIFT_Y = 1.5, HIT_X = 0.75, HIT_Y = 0.32;
export const clearOf = (o, x, y) => Math.max(Math.abs(o.x - x) - o.hw - (o.amp || 0) - HIT_X, Math.abs(o.y - y) - o.hh - (o.ay || 0) - HIT_Y);
export function makeSplash(seed, i, d, n, md) {
  const r = rng(seed * 6007 + i * 15485863 + 11), list = [], path = [];
  let cx = (r() - 0.5) * 9, cy = 3.2 + r() * 5.6;
  const base = (type, x, y, dd, sz) => ({ type, x, y, d: dd, amp: 0, rate: 0, ph: 0, ay: 0, v: r(), ...sz });
  const ok = (o) => clearOf(o, cx, cy) >= CLEAR && o.x - o.hw - (o.amp || 0) < FIELD.x + 1 && o.x + o.hw + (o.amp || 0) > -FIELD.x - 1;
  const kinds = md.kinds ? ['wall', 'kites', 'bar', 'lanterns', 'kites', 'tram', 'wall', 'lanterns'] : ['wall', 'bar', 'tram', 'wall', 'post'];
  let last = '';
  for (let j = 0; j < n; j++) {
    const dd = d + j * md.step;
    if (j) { cx = clamp(cx + (r() - 0.5) * 2 * SHIFT_X, -6.6, 6.6); cy = clamp(cy + (r() - 0.5) * 2 * SHIFT_Y, 2.8, 9.4); }
    path.push({ d: dd, x: cx, y: cy });
    let kind = kinds[Math.floor(r() * kinds.length)]; if (kind === last) kind = kinds[(kinds.indexOf(kind) + 1) % kinds.length]; last = kind;
    const add = (o) => { if (ok(o)) list.push(o); };
    const pillar = (x, ddd = dd) => add(base('pillar', x, 7, ddd, { hw: 1.45, hh: 8, hd: 1.3 }));
    const reachX = 1.45 + HIT_X + CLEAR, reachY = (hh) => hh + HIT_Y + CLEAR;
    if (kind === 'wall') { // two towers, one each side of the path
      const a = r() * 1.4, b = r() * 1.4; pillar(cx - reachX - a); pillar(cx + reachX + b);
      if (md.kinds && r() < 0.5) pillar(cx + (r() < 0.5 ? -1 : 1) * (reachX + 4.2 + r() * 2), dd + 5);
    } else if (kind === 'post') { // one tower, on the wider side
      pillar(cx + (cx > 0 ? -1 : 1) * (reachX + r() * 2));
    } else if (kind === 'bar') { // a beam above or below the path, and a tower beside it
      const room = cy - FIELD.yMin > FIELD.yMax - cy, y = room ? cy - reachY(0.75) - r() * 1.2 : cy + reachY(0.75) + r() * 1.2;
      add(base('bar', 0, y, dd, { hw: 16, hh: 0.75, hd: 1.0 }));
      if (r() < 0.6) pillar(cx + (r() < 0.5 ? -1 : 1) * (reachX + 0.5 + r() * 2.5), dd + 6);
    } else if (kind === 'tram') { // a swinging tram above or below
      const amp = 2.4 + r() * 2.4, up = cy < 6.3, y = up ? cy + reachY(1.15) + r() : cy - reachY(1.15) - r();
      add(base('mover', (r() - 0.5) * 6, y, dd, { hw: 1.5, hh: 1.15, hd: 3.6, amp, rate: 0.8 + r() * 0.5, ph: r() * 6.28 }));
    } else if (kind === 'kites') { // a flock of fighter kites scattered round the path
      const want = 3 + Math.floor(r() * 3);
      for (let k = 0, made = 0; k < 24 && made < want; k++) {
        const o = base('kite', (r() - 0.5) * 2 * FIELD.x, FIELD.yMin + 0.8 + r() * (FIELD.yMax - FIELD.yMin - 1.4), dd + (r() - 0.5) * 7, { hw: 0.95, hh: 1.15, hd: 0.5, amp: 0.9 + r() * 0.6, ay: 0.6 + r() * 0.4, rate: 1.3 + r() * 0.8, ph: r() * 6.28 });
        if (ok(o)) { list.push(o); made++; }
      }
    } else { // a string of lanterns bobbing up and down
      const ay = 1.6 + r() * 0.9, rate = 1.6 + r() * 0.6, ph = r() * 6.28;
      for (let x = -8.4 + r() * 2.4, k = 0; x < 9; x += 3.4 + r() * 1.6, k++) add(base('lantern', x, 3 + r() * 6, dd + (k % 2) * 2.5, { hw: 1.0, hh: 1.25, hd: 1.0, ay, rate, ph: ph + k * 0.9 }));
    }
  }
  return { i, d, obstacles: list, path, splash: true };
}

// The track: same seed, same obstacles, for every player. Rows get busier until 70% of the way, then stay busy.
export class Course {
  constructor(seed, size, mode = 'easy') {
    this.seed = seed; this.tr = trackOf(size); this.mode = modeKey(mode); this.md = modeOf(mode); this.rows = new Map(); this.empty = false; this.ds = [ROW_START];
    this.busyLen = Math.max(1000, this.tr.len * 0.7 - BUSY_FROM);
    const gates = []; for (let k = 1; k <= this.tr.cps; k++) gates.push(checkpointD(this.tr, k)); gates.push(this.tr.len); this.gates = gates;
  }
  gap(d) { return (GAP_EASY + (GAP_BUSY - GAP_EASY) * clamp((d - BUSY_FROM) / this.busyLen, 0, 1)) * this.md.gap; }
  // How many pieces row i's splash has, or 0 for an ordinary row. Splashes get a little more common further along.
  splash(i) {
    const md = this.md; if (!md.splash || i < 3) return 0;
    const r = rng(this.seed * 4241 + i * 7717 + 3), d = this.ds[i] ?? this.rowD(i), far = clamp(d / this.tr.len, 0, 1);
    if (r() > md.splash * (0.7 + 0.6 * far)) return 0;
    return md.pieces[0] + Math.floor(r() * (md.pieces[1] - md.pieces[0] + 1));
  }
  // Where row i starts. A splash takes up its own stretch before the next row.
  rowD(i) { const ds = this.ds; while (ds.length <= i) { const n = ds.length - 1, last = ds[n], s = this.md.splash ? this.splash(n) : 0; ds.push(last + this.gap(last) + (s ? (s - 0.4) * this.md.step : 0)); } return ds[i]; }
  // The first row that starts at or after distance d.
  rowAt(d) {
    const ds = this.ds; while (ds[ds.length - 1] < d) this.rowD(ds.length);
    let lo = 0, hi = ds.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (ds[m] < d) lo = m + 1; else hi = m; }
    return lo;
  }
  row(i) {
    let row = this.rows.get(i);
    if (!row) {
      const d = this.rowD(i), g = this.gap(d), s = this.md.splash ? this.splash(i) : 0; row = s ? makeSplash(this.seed, i, d, s, this.md) : makeRow(this.seed, i, d, g);
      // keep the stretch just before each gate, and everything past the finish, empty
      row.obstacles = row.obstacles.filter((o) => !this.gates.some((gd) => o.d + o.hd > gd - GATE_CLEAR && o.d - o.hd < gd + 4) && o.d < this.tr.len);
      this.rows.set(i, row); if (this.rows.size > 150) this.rows.delete(Math.min(...this.rows.keys()));
    }
    return row;
  }
  visibleRows(from, to) {
    if (this.empty) return []; // open sky behind the title screen
    const a = Math.max(0, this.rowAt(from - 40) - 1), b = Math.min(this.rowAt(to + 40), this.rowAt(this.tr.len)), out = [];
    for (let i = a; i <= b; i++) out.push(this.row(i));
    return out;
  }
}

export const makeFlyer = (x = 0, y = 4) => ({
  d: 0, x, y, vx: 0, vy: 0, tx: x, ty: y, speed: GLIDE, light: 1, tired: false, stun: 0, safe: 0, roll: 0, rollCd: 0, rollX: 0, rollY: 0, hold: false,
  near: 0, hits: 0, passed: new Set(),
});

// Touching anything slows you: obstacles, or other flyers. Returns false if you were protected.
export function slow(p, secs, pushX = 0, pushY = 0) {
  if (p.safe > 0) return false;
  p.stun = secs; p.safe = secs + 1.1; p.vx += pushX; p.vy += pushY;
  p.tx = clamp(p.x + pushX * 0.2, -FIELD.x, FIELD.x); p.ty = clamp(p.y + pushY * 0.2, FIELD.yMin, FIELD.yMax);
  return true;
}

// One flyer for one moment. input: { hold, tx, ty, flick: {x,y} | null }. mod scales speed (trails, catching up).
// Flying never runs out: hold as long as you like. Only bumping into things slows you.
export function fly(p, dt, input, course, t, emit, mod = 1) {
  p.hold = input.hold && p.stun <= 0; p.light = 1; p.tired = false;
  if (input.hold || input.steer) { p.tx = clamp(input.tx, -FIELD.x, FIELD.x); p.ty = clamp(input.ty, FIELD.yMin, FIELD.yMax); }
  const goal = p.stun > 0 ? STUNNED : (p.hold ? FLY : GLIDE) * mod;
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
      const id = row.i * 64 + n, dd = o.d - p.d;
      const gx = Math.abs(obstacleX(o, t) - p.x) - o.hw - 0.75, gy = Math.abs(obstacleY(o, t) - p.y) - o.hh - 0.32;
      const gap = Math.max(gx, gy);
      if (Math.abs(dd) < o.hd + 0.6 && gap < 0 && p.safe <= 0) {
        slow(p, 1); p.hits++; p.passed.add(id); emit('hit');
      } else if (dd < -o.hd && !p.passed.has(id)) {
        p.passed.add(id);
        if (gap >= 0 && gap < 1.25 && p.stun <= 0) { p.near++; emit('near'); }
      }
    });
  }
}

// Riding close behind another flyer gives a lift (a slipstream).
export function draft(p, others) {
  for (const o of others) { const a = o.d - p.d; if (a > 3 && a < 26 && Math.hypot(o.x - p.x, o.y - p.y) < 2.4) return { mod: 1.13, trail: true }; }
  return { mod: 1, trail: false };
}
export const BOT_NAMES = ['Kanu', 'Titun', 'Vombol', 'Lullu', 'Guddu', 'Bisu', 'Koli'];
// Bots fly a little slower than a flyer who holds all the way, so a person who dodges well can win.
// On Medium and Hard they are a touch sharper, since the busier sky slows them down too.
export const botPace = (seat, mode) => 0.87 + (seat % 4) * 0.022 + modeOf(mode).bot;
export const ordinal = (n) => n + ([, 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th');

// The solo race against bots, and the local half of an online one (remote = true: the server keeps the places).
export class Sim {
  constructor(seed = 1, remote = false, size = 'medium', bots = 0, mode = 'easy') {
    this.seed = seed; this.remote = remote; this.t = 0; this.course = new Course(seed, size, mode); this.mode = this.course.mode; this.md = this.course.md; this.tr = this.course.tr; this.events = [];
    this.p = makeFlyer(bots ? -3 : 0, 4); this.world = 0; this.gates = 0; this.done = 0; this.place = 0; this.over = false; this.mod = 1;
    this.bots = Array.from({ length: bots }, (_, i) => ({ id: -1 - i, name: BOT_NAMES[i], seat: i + 1, p: makeFlyer(-3 + (i + 1) * 2.4, 4 + ((i + 1) % 2) * 1.6), brain: { ph: i * 2.1 + 1 }, done: 0 }));
    this.finished = 0;
  }
  get near() { return this.p.near; } get hits() { return this.p.hits; }
  set empty(v) { this.course.empty = v; }
  visibleRows(a, b) { return this.course.visibleRows(a, b); }
  emit(type, data) { this.events.push({ type, ...data }); }
  // Everyone in order: finished first (earliest first), then whoever is furthest along.
  standings() {
    const all = [{ id: 0, name: 'You', seat: 0, p: this.p, done: this.done }, ...this.bots];
    return all.sort((a, b) => (a.done && b.done ? a.done - b.done : a.done ? -1 : b.done ? 1 : b.p.d - a.p.d));
  }
  step(dt, input) {
    if (this.over) return;
    this.t += dt; const p = this.p;
    if (!this.remote) this.mod = draft(p, this.bots.map((b) => b.p)).mod;
    fly(p, dt, input, this.course, this.t, (e) => this.emit(e), this.mod);
    const g = passed(this.tr, p.d);
    if (g > this.gates) { this.gates = g; this.world = g % 2; this.emit('checkpoint', { n: g, world: this.world }); }
    if (!this.done && p.d >= this.tr.len) { this.done = this.t; if (!this.remote) this.place = ++this.finished; this.emit('cross', { place: this.place, time: this.t }); }
    if (this.remote) return;
    for (const b of this.bots) {
      const others = [p, ...this.bots.filter((o) => o !== b).map((o) => o.p)];
      fly(b.p, dt, autopilot({ p: b.p, t: this.t, visibleRows: (x, y) => this.visibleRows(x, y) }, b.brain), this.course, this.t, () => {}, draft(b.p, others).mod * botPace(b.seat, this.mode));
      if (!b.done && b.p.d >= this.tr.len) { b.done = this.t; b.place = ++this.finished; this.emit('botDone', { name: b.name, place: b.place }); }
    }
    if (this.done && this.t > this.done + 2.5) { this.over = true; this.emit('over'); }
  }
}

// Flies by itself: title screen, bots, and anyone whose phone went to sleep.
// sim needs { p, t, visibleRows }. Each pilot drifts round its own bit of sky (mem.ph) and steers clear of obstacles.
export function autopilot(sim, mem) {
  const p = sim.p; mem.hold = true; mem.ph ??= Math.random() * 6.28;
  const aim = { x: Math.sin(sim.t * 0.37 + mem.ph) * 6, y: 5.6 + Math.sin(sim.t * 0.53 + mem.ph * 1.7) * 3 };
  const obs = [];
  for (const row of sim.visibleRows(p.d, p.d + 70)) for (const o of row.obstacles) if (o.d + o.hd > p.d - 1 && o.d < p.d + 58) obs.push(o);
  let best = 1e9, bx = 0, by = 5;
  for (let x = -9; x <= 9; x += 1.5) for (let y = 1.6; y <= 11; y += 1.35) {
    let c = Math.hypot(x - aim.x, y - aim.y) + 0.35 * Math.hypot(x - p.x, y - p.y);
    for (const o of obs) {
      const eta = Math.max(0, (o.d - p.d) / p.speed);
      const g = Math.max(Math.abs(obstacleX(o, sim.t + eta) - x) - o.hw - 0.75, Math.abs(obstacleY(o, sim.t + eta) - y) - o.hh - 0.32);
      if (g < 0.9) c += (0.9 - g + 0.5) * 60 / (1 + eta);
    }
    if (c < best) { best = c; bx = x; by = y; }
  }
  return { hold: mem.hold, tx: bx, ty: by, flick: null, steer: true };
}
