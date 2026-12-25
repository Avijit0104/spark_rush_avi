// One room of friends. Knows nothing about Cloudflare or sockets: the shells (worker.js, dev.mjs) feed it messages and time.
import { Course, TRACKS, MODES, trackOf, FIELD, BOT_NAMES, botPace, makeFlyer, fly, slow, draft, autopilot } from '../public/src/sim.js';

export const SEATS = 8;
// After the first flyer finishes, the rest have this long before the race ends.
const GRACE = 30, COUNTDOWN = 4200, AWAY_AFTER = 4000, IDLE_CLOSE = 20 * 60e3, REACH = 34;
const num = (v, lo, hi, or = 0) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, +v)) : or);
const r2 = (v) => Math.round(v * 100) / 100;
export const cleanName = (n) => String(n ?? '').replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 14);

export class Room {
  constructor(code, now = Date.now) {
    this.code = code; this.now = now; this.players = []; this.phase = 'lobby'; this.bots = 0; this.open = false; this.size = 'medium'; this.mode = 'easy'; this.nextId = 1; this.host = 0; this.made = false; this.active = now(); this.results = null;
  }
  get humans() { return this.players.filter((p) => !p.bot); }
  get empty() { return !this.humans.some((p) => p.sock); }
  info() {
    return { room: this.code, host: this.players.find((p) => p.id === this.host)?.name || '', players: this.humans.length, max: SEATS, open: this.open && this.phase === 'lobby' && this.humans.length < SEATS };
  }
  send(p, m) { try { p.sock?.send(JSON.stringify(m)); } catch { /* socket is closing */ } }
  all(m) { const s = JSON.stringify(m); for (const p of this.players) try { p.sock?.send(s); } catch { /* socket is closing */ } }

  // sock: { send(text), close() }. create: true when this person is making the room.
  join(sock, { name, key, create }) {
    const refuse = (why) => { try { sock.send(JSON.stringify({ t: 'no', why })); sock.close(); } catch { /* gone */ } return null; };
    if (create && this.made && !this.players.some((p) => p.key === key)) return refuse('taken');
    if (!create && !this.made) return refuse('missing');
    this.made = true; this.active = this.now();
    key = String(key || '').slice(0, 40);
    let p = key && this.players.find((q) => !q.bot && q.key === key);
    if (p) { const old = p.sock; p.sock = sock; if (old && old !== sock) try { old.close(); } catch { /* gone */ } p.back = true; }
    else {
      if (this.humans.length >= SEATS) return refuse('full');
      p = { id: this.nextId++, key, sock, bot: false, seat: this.freeSeat(), done: 0, brain: {}, f: makeFlyer(), at: 0, away: false, knock: 0 };
      this.players.push(p);
    }
    p.name = cleanName(name) || 'Guest'; p.heard = this.now(); p.gone = 0;
    if (!this.players.some((q) => q.id === this.host && q.sock)) this.host = p.id;
    this.fitBots();
    this.send(p, { t: 'you', id: p.id, code: this.code, now: this.now() });
    this.lobby();
    if (this.phase === 'race') {
      if (!p.back) this.placeLate(p);
      this.send(p, { t: 'go', seed: this.seed, size: this.size, mode: this.mode, at: this.startAt, d: p.f.d, x: p.f.x, y: p.f.y, done: p.done });
    }
    p.back = false;
    return p;
  }
  freeSeat() { for (let i = 0; i < SEATS; i++) if (!this.players.some((p) => p.seat === i)) return i; const b = this.players.findLast((p) => p.bot); const seat = b.seat; this.players.splice(this.players.indexOf(b), 1); return seat; }
  fitBots() {
    if (this.phase === 'race') return;
    const want = Math.min(this.bots, SEATS - this.humans.length); let bots = this.players.filter((p) => p.bot);
    while (bots.length > want) { this.players.splice(this.players.indexOf(bots.pop()), 1); }
    while (bots.length < want) {
      const name = BOT_NAMES.find((n) => !bots.some((b) => b.name === n));
      const b = { id: this.nextId++, bot: true, name, seat: this.freeSeat(), done: 0, brain: {}, f: makeFlyer(), at: 0, knock: 0 }; this.players.push(b); bots.push(b);
    }
  }
  lobby() {
    this.all({ t: 'lobby', phase: this.phase, host: this.host, bots: this.bots, open: this.open, size: this.size, mode: this.mode, players: this.players.map((p) => ({ id: p.id, name: p.name, seat: p.seat, bot: p.bot, off: !p.bot && !p.sock })), results: this.phase === 'lobby' ? this.results : null });
  }
  leave(p, sock) {
    if (sock && p.sock !== sock) return; // an older tab of someone who already came back
    p.sock = null; p.gone = this.now();
    if (this.phase === 'lobby') this.remove(p); else if (this.host === p.id) this.newHost();
    this.lobby();
  }
  remove(p) { const i = this.players.indexOf(p); if (i >= 0) this.players.splice(i, 1); if (this.host === p.id) this.newHost(); this.fitBots(); }
  newHost() { this.host = this.humans.find((q) => q.sock)?.id || 0; }

  message(p, text) {
    if (typeof text !== 'string' || text.length > 600) return;
    let m; try { m = JSON.parse(text); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const now = this.now(); p.heard = now;
    if (m.t === 'ping') return this.send(p, { t: 'pong', c: m.c, now });
    if (m.t !== 'st') this.active = now;
    const host = p.id === this.host, lobby = this.phase === 'lobby';
    if (m.t === 'bye') return this.quit(p);
    if (m.t === 'bots' && host && lobby) { this.bots = Math.round(num(m.n, 0, SEATS - 1)); this.fitBots(); return this.lobby(); }
    if (m.t === 'open' && host && lobby) { this.open = !!m.v; return this.lobby(); }
    if (m.t === 'size' && host && lobby && Object.hasOwn(TRACKS, m.v)) { this.size = m.v; return this.lobby(); }
    if (m.t === 'mode' && host && lobby && Object.hasOwn(MODES, m.v)) { this.mode = m.v; return this.lobby(); }
    if (m.t === 'start' && host && lobby) return this.start();
    if (this.phase !== 'race') return;
    if (m.t === 'st') return this.state(p, m);
    if (p.away) return;
    if (m.t === 'bump' || m.t === 'touch') {
      const q = this.players.find((o) => o.id === m.to); if (!q || q === p) return; this.refresh(p); this.refresh(q);
      if (Math.abs(q.f.d - p.f.d) < REACH && Math.hypot(q.f.x - p.f.x, q.f.y - p.f.y) < 9) this.contact(p, q, m.t === 'bump');
    }
  }
  quit(p) { const s = p.sock; p.sock = null; this.remove(p); this.lobby(); try { s?.close(); } catch { /* gone */ } }

  /* ---------------- the race ---------------- */
  start() {
    this.seed = (Math.random() * 1e9) | 0; this.course = new Course(this.seed, this.size, this.mode); this.tr = trackOf(this.size); this.finished = 0; this.firstDone = 0; this.results = null;
    this.startAt = this.now() + COUNTDOWN; this.t = 0; this.last = 0; this.phase = 'race';
    const n = this.players.length;
    [...this.players].sort((a, b) => a.seat - b.seat).forEach((p, i) => { p.f = makeFlyer(n > 1 ? -7.5 + 15 * i / (n - 1) : 0, 4 + (i % 2) * 1.6); p.done = 0; p.place = 0; p.time = 0; p.at = 0; p.met = {}; p.grace = 0; p.raw = null; p.fresh = 0; p.skip = 0; p.away = false; p.knock = 0; p.brain = { ph: p.seat * 2.1 + 1 }; });
    this.lobby();
    for (const p of this.players) this.send(p, { t: 'go', seed: this.seed, size: this.size, mode: this.mode, at: this.startAt, d: 0, x: p.f.x, y: p.f.y, done: 0 });
  }
  placeLate(p) { const ds = this.players.filter((q) => q !== p).map((q) => q.f.d).sort((a, b) => a - b); p.f = makeFlyer((Math.random() - 0.5) * 10, 6); p.f.d = ds[ds.length >> 1] || 0; p.f.safe = 2; p.at = this.t; }
  state(p, m) {
    if (p.away) { // they are back: hand the controls over where the autopilot left off
      p.away = false; p.fresh = this.t; p.raw = null; p.brain = { ph: p.seat * 2.1 + 1 }; p.f.safe = Math.max(p.f.safe, 1.5); this.send(p, { t: 'warp', d: r2(p.f.d), x: r2(p.f.x), y: r2(p.f.y) }); p.skip = this.now() + 400; return;
    }
    if (p.skip > this.now()) return;
    const f = p.f, before = f.d, d = num(m.d, 0, 1e5, before), at = num(m.k, this.t - 1, this.t + 0.3, this.t);
    f.d = Math.min(d, before + 90 * Math.max(0.3, at - p.at) + 6); f.x = num(m.x, -FIELD.x, FIELD.x); f.y = num(m.y, FIELD.yMin, FIELD.yMax);
    f.vx = num(m.vx, -30, 30); f.vy = num(m.vy, -22, 22); f.speed = num(m.sp, 0, 100, 34); f.light = num(m.l, 0, 1); f.hold = !!m.h; f.stun = num(m.sn, 0, 2); f.safe = num(m.sf, 0, 4); f.roll = num(m.r, 0, 0.5); f.rollX = num(m.rx, -1, 1);
    p.at = at; p.fresh = this.t; p.raw = { d: f.d, x: f.x, y: f.y, safe: f.safe, roll: f.roll };
  }
  // Best guess of where a real player is right now, from their last message.
  refresh(p) { if (p.bot || p.away || !p.raw) return; const dt = Math.max(0, Math.min(0.5, this.t - p.at)); p.f.d = p.raw.d + p.f.speed * dt; p.f.safe = Math.max(0, p.raw.safe - dt); p.f.roll = Math.max(0, p.raw.roll - dt); }
  ev(k, d) { this.all({ t: 'ev', k, ...d }); }
  // Someone reached the finish line.
  cross(p) {
    if (p.done || p.f.d < this.tr.len) return;
    p.done = this.t; p.place = ++this.finished; p.time = r2(this.t); if (!this.firstDone) this.firstDone = this.t;
    this.ev('finish', { id: p.id, place: p.place, time: p.time });
  }
  // a touched b. A dodge roll knocks b back; a plain bump slows them both.
  contact(a, b, rolling) {
    const now = this.t, kind = rolling ? 'r' : 't'; a.met ||= {}; b.met ||= {}; if (a.met[kind + b.id] > now) return;
    if (rolling && (b.f.safe > 0 || b.grace > now)) return;
    a.met[kind + b.id] = now + (rolling ? 1.1 : 5); if (!rolling) b.met[kind + a.id] = now + 5;
    const sx = Math.sign(b.f.x - a.f.x) || 1;
    if (b.bot || b.away) slow(b.f, rolling ? 1 : 0.55, sx * 14);
    if (!rolling && (a.bot || a.away)) slow(a.f, 0.55, -sx * 14);
    this.ev('bump', { by: a.id, to: b.id, roll: rolling, dir: sx });
  }

  tick() {
    const now = this.now();
    if (this.phase !== 'race') {
      if (now - this.active > IDLE_CLOSE) { for (const p of this.humans) { this.send(p, { t: 'no', why: 'idle' }); try { p.sock?.close(); } catch { /* gone */ } } this.players = []; this.made = false; }
      return;
    }
    const t = (now - this.startAt) / 1000; if (t < 0) { this.shot(t); return; }
    let left = Math.min(0.5, t - this.t);
    for (const p of this.humans) if (!p.away && (now - p.heard > AWAY_AFTER || (!p.sock && now - p.gone > 1200) || t - (p.fresh || 0) > 4)) { p.away = true; p.brain = {}; p.f.tx = p.f.x; p.f.ty = p.f.y; p.f.near ??= 0; }
    // Bots think once per tick, then move in the same small steps as everyone else.
    const pilots = this.players.filter((p) => p.bot || p.away);
    for (const p of this.players) this.refresh(p);
    for (const p of pilots) {
      p.in = autopilot({ p: p.f, t, visibleRows: (a, b) => this.course.visibleRows(a, b) }, p.brain);
      p.mod = draft(p.f, this.players.filter((q) => q !== p).map((q) => q.f)).mod * (p.bot ? botPace(p.seat, this.mode) : 0.95);
      // Give people room to fly.
      for (const q of this.humans) if (!q.away && Math.abs(q.f.d - p.f.d) < 9 && Math.hypot(q.f.x - p.f.x, q.f.y - p.f.y) < 4) p.in.tx = q.f.x + (q.f.x > 0 ? -5 : 5);
    }
    while (left > 1e-6) {
      const dt = Math.min(1 / 60, left); left -= dt; this.t += dt;
      for (const p of pilots) { fly(p.f, dt, p.in, this.course, this.t, () => {}, p.mod); p.in.flick = null; }
      for (const p of this.players) this.cross(p);
    }
    this.t = t;
    for (const p of pilots) for (const q of this.players) if (q !== p && (p.f.roll > 0 || !(q.bot || q.away)) && Math.abs(q.f.d - p.f.d) < 2.2 && Math.hypot(q.f.x - p.f.x, q.f.y - p.f.y) < 2) { if (p.f.roll > 0) this.contact(p, q, true); else if (p.f.safe <= 0 && q.f.safe <= 0 && q.f.roll <= 0) this.contact(p, q, false); }
    this.shot(t);
    // The race ends when every person is home, or a while after the first one finished, or if it drags on far too long.
    const home = this.humans.every((p) => p.done || (!p.sock && p.away));
    if ((home && this.finished) || (this.firstDone && t > this.firstDone + GRACE) || t > this.tr.len / 22) this.finish();
  }
  shot(t) {
    this.all({ t: 's', k: r2(t),
      p: this.players.map((p) => { const f = p.f; return [p.id, r2(f.d), r2(f.x), r2(f.y), r2(f.vx), r2(f.vy), r2(f.speed), r2(f.light), (f.hold ? 1 : 0) | (p.away ? 4 : 0), r2(f.stun), r2(f.roll), r2(f.rollX), r2(p.done), f.safe > 0 ? 1 : 0, !p.bot && !p.away && p.raw ? r2(Math.max(0, Math.min(0.5, t - p.at))) : 0]; }) });
  }
  finish() {
    // Finishers in the order they crossed, then everyone else by how far they got.
    const order = [...this.players].sort((a, b) => (a.done && b.done ? a.done - b.done : a.done ? -1 : b.done ? 1 : b.f.d - a.f.d));
    this.results = order.map((p, i) => ({ id: p.id, name: p.name, seat: p.seat, bot: p.bot, place: i + 1, time: p.done ? r2(p.done) : 0, left: p.done ? 0 : Math.max(0, Math.round(this.tr.len - p.f.d)) }));
    this.phase = 'lobby'; this.active = this.now(); for (const p of [...this.humans]) if (!p.sock) this.remove(p); this.fitBots(); this.lobby();
  }
}
