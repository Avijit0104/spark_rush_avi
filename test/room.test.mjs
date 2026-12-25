// Plays whole races on a fake clock:  node test/room.test.mjs
import assert from 'node:assert/strict';
import { Room, SEATS } from '../server/room.js';
import { Sim, Course, autopilot, draft, fly, makeFlyer, clearOf, trackOf } from '../public/src/sim.js';

let clock = 1e6; const now = () => clock;
class Friend {
  constructor(room, name, create) { this.room = room; this.got = []; this.sock = { send: (s) => this.hear(JSON.parse(s)), close: () => { this.closed = true; } }; this.key = 'k' + name; this.name = name; this.enter(create); }
  enter(create) { this.closed = false; this.me = this.room.join(this.sock, { name: this.name, key: this.key, create }); }
  hear(m) {
    this.got.push(m); if (this.got.length > 4000) this.got.splice(0, 2000);
    if (m.t === 'you') this.id = m.id; if (m.t === 'lobby') this.lobby = m; if (m.t === 'no') this.no = m.why;
    if (m.t === 'go') { this.size = m.size; this.mode = m.mode; this.sim = new Sim(m.seed, true, m.size, 0, m.mode); Object.assign(this.sim.p, { d: m.d, x: m.x, y: m.y }); this.at = m.at; this.brain = {}; }
    if (m.t === 's') this.snap = m; if (m.t === 'warp') { Object.assign(this.sim.p, { d: m.d, x: m.x, y: m.y }); this.warped = true; }
  }
  say(m) { this.room.message(this.me, JSON.stringify(m)); }
  play() {
    if (!this.sim || !this.snap || clock < this.at || this.asleep) return; const p = this.sim.p, k = (clock - this.at) / 1000; this.sim.t = k - 0.05;
    const others = this.snap.p.filter((a) => a[0] !== this.id).map((a) => ({ d: a[1], x: a[2], y: a[3] })); this.sim.mod = draft(p, others).mod;
    const inp = autopilot(this.sim, this.brain); for (let i = 0; i < 3; i++) this.sim.step(1 / 60, inp);
    for (const e of this.sim.events.splice(0)) if (e.type === 'checkpoint') this.turns = (this.turns || 0) + 1;
    this.say({ t: 'st', k, d: p.d, x: p.x, y: p.y, vx: p.vx, vy: p.vy, sp: p.speed, l: p.light, h: p.hold, sn: p.stun, sf: p.safe, r: p.roll, rx: p.rollX });
    const near = this.snap.p.find((a) => a[0] !== this.id && Math.abs(a[1] - p.d) < 2.5 && Math.hypot(a[2] - p.x, a[3] - p.y) < 2.2); if (near) this.say({ t: 'touch', to: near[0] });
  }
}
const run = (room, friends, secs, each) => { for (let i = 0; i < secs * 20; i++) { clock += 50; friends.forEach((f) => f.play()); room.tick(); each?.(); } };

// Parts can run side by side:  rooms | naps | modes | race 2 3 (people, bots). No arguments runs everything.
const [part, ...nums] = process.argv.slice(2), want = (n) => !part || part === n;
const RACES = part === 'race' && nums.length ? [nums.map(Number)] : [[2, 0], [2, 3], [4, 0], [8, 0], [1, 7]];
if (want('rooms')) { // joining rules
  const room = new Room('ABCD', now), a = new Friend(room, 'Avijit', true), b = new Friend(room, '<b>Mitu</b>', false);
  assert.equal(room.humans.length, 2); assert.ok(!b.lobby.players[1].name.includes('<')); assert.equal(b.lobby.host, a.id);
  b.say({ t: 'start' }); assert.equal(room.phase, 'lobby', 'only the host starts');
  assert.equal(new Friend(new Room('ZZZZ', now), 'x', false).no, 'missing'); assert.equal(new Friend(room, 'y', true).no, 'taken');
  a.say({ t: 'bots', n: 7 }); assert.equal(room.players.length, SEATS);
  for (let i = 0; i < 6; i++) new Friend(room, 'f' + i, false); assert.equal(room.players.length, SEATS); assert.equal(room.humans.length, SEATS); assert.equal(new Friend(room, 'late', false).no, 'full');
  assert.equal(new Set(room.players.map((p) => p.seat)).size, SEATS, 'everyone has their own colour');
  room.leave(a.me, a.sock); assert.equal(room.host, b.id, 'host passes on');
  for (const bad of ['', '{', 'null', '[]', '{"t":"st"}', '{"t":"bots","n":"x"}', '"x"', '{"t":"size","v":"constructor"}', '{"t":"mode","v":"__proto__"}']) room.message(b.me, bad);
  assert.equal(room.size, 'medium'); assert.equal(room.mode, 'easy', 'new rooms start on Easy');
  a.enter(false); a.say({ t: 'mode', v: 'hard' }); assert.equal(room.mode, 'easy', 'only the host picks the mode'); b.say({ t: 'mode', v: 'hard' }); assert.equal(room.mode, 'hard');
}
if (want('race')) for (const [people, bots] of RACES) for (const size of ['small', 'medium', 'large']) {
  if (size !== 'small' && people + bots > 4) continue; // the long tracks once is enough
  const room = new Room('RACE', now), fs = Array.from({ length: people }, (_, i) => new Friend(room, 'P' + i, i === 0)); fs[0].say({ t: 'bots', n: bots }); fs[0].say({ t: 'size', v: size }); fs[0].say({ t: 'start' });
  assert.equal(fs[0].size, size);
  run(room, fs, trackOf(size).len / 22 + 10);
  assert.equal(room.phase, 'lobby', 'race ends'); const r = fs[0].lobby.results; assert.equal(r.length, people + bots);
  assert.deepEqual(r.map((p) => p.place), r.map((_, i) => i + 1)); assert.ok(r[0].time > 0, 'someone finished');
  const times = r.filter((p) => p.time).map((p) => p.time); assert.deepEqual(times, [...times].sort((a, b) => a - b), 'finishers in order');
  for (const f of fs) assert.equal(f.turns, trackOf(size).cps, 'every checkpoint turns that person\'s world');
  assert.ok(fs[0].got.some((m) => m.t === 'ev' && m.k === 'finish'));
  console.log(`${people} people + ${bots} bots, ${size}: ${r.map((p) => p.time ? p.time.toFixed(0) + 's' : p.left + 'm left').join(' / ')}`);
}
if (want('modes')) {
  // Easy is exactly the race from before modes: same rows, same obstacles (fingerprint taken from the old rules).
  const c = new Course(4242, 'medium', 'easy'), rows = c.visibleRows(0, c.tr.len); let h = 0;
  for (const r of rows) for (const o of r.obstacles) for (const v of [o.d, o.x, o.y, o.hw, o.amp]) h = (h * 31 + Math.round(v * 1000)) % 1000000007;
  assert.deepEqual([rows.length, rows.reduce((a, r) => a + r.obstacles.length, 0), h], [114, 198, 972670754], 'Easy unchanged');
  const count = {}, kinds = {};
  for (const mode of ['easy', 'medium', 'hard']) {
    count[mode] = 0; kinds[mode] = new Set(); let splashes = 0, hits = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const cs = new Course(seed * 977, 'medium', mode);
      for (const r of cs.visibleRows(0, cs.tr.len)) {
        count[mode] += r.obstacles.length; r.obstacles.forEach((o) => kinds[mode].add(o.type)); if (!r.splash) continue; splashes++;
        // every piece of a splash keeps clear of the open path, even at the far end of its swing
        for (const o of r.obstacles) { const pt = r.path.reduce((a, b) => (Math.abs(b.d - o.d) < Math.abs(a.d - o.d) ? b : a)); assert.ok(clearOf(o, pt.x, pt.y) >= 1.69, `${mode} splash leaves a way through`); }
      }
      // someone flat out who follows each splash's open path gets through (almost) cleanly
      const p = makeFlyer(0, 4); let t = 0;
      while (p.d < cs.tr.len && t < 400) {
        const near = cs.visibleRows(p.d - 10, p.d + 30).filter((r) => r.splash && r.path[0].d - 22 < p.d && r.path.at(-1).d + 5 > p.d);
        let aim = null; for (const r of near) for (const pt of r.path) if (pt.d > p.d - 4.5 && !aim) aim = pt;
        const h0 = p.hits; fly(p, 1 / 60, aim ? { hold: true, tx: aim.x, ty: aim.y, steer: true, flick: null } : autopilot({ p, t, visibleRows: (a, b) => cs.visibleRows(a, b) }, { ph: 1 }), cs, t, () => {}); t += 1 / 60;
        if (aim && p.hits > h0) hits++;
      }
    }
    if (mode !== 'easy') { assert.ok(splashes > 60, `${mode} has bursts`); assert.ok(hits < splashes * 0.03, `${mode} bursts can be flown: ${hits} bumps in ${splashes}`); }
    console.log(`${mode}: ${count[mode]} obstacles over 12 medium tracks, ${splashes} bursts, kinds ${[...kinds[mode]].join(' ')}`);
  }
  assert.ok(count.medium > count.easy * 1.15 && count.hard > count.medium * 1.5, 'each mode is busier');
  assert.ok(kinds.hard.has('kite') && kinds.hard.has('lantern') && !kinds.medium.has('kite'), 'kites and lanterns only on Hard');
  // the host's mode reaches everyone, and a hard race still finishes
  for (const mode of ['medium', 'hard']) {
    const room = new Room('MODE', now), fs = [new Friend(room, 'H', true), new Friend(room, 'G', false)]; fs[0].say({ t: 'bots', n: 2 }); fs[0].say({ t: 'size', v: 'small' }); fs[0].say({ t: 'mode', v: mode });
    assert.equal(fs[1].lobby.mode, mode, 'everyone sees the mode'); fs[0].say({ t: 'start' }); assert.equal(fs[1].mode, mode); assert.equal(room.course.mode, mode);
    run(room, fs, trackOf('small').len / 22 + 10); assert.equal(room.phase, 'lobby'); const r = fs[0].lobby.results; assert.ok(r[0].time > 0);
    assert.equal(room.mode, mode, 'the room keeps its mode for the next race');
    console.log(`${mode} online, small: ${r.map((p) => p.time ? p.time.toFixed(0) + 's' : p.left + 'm left').join(' / ')}`);
  }
  // solo against bots on each mode
  for (const mode of ['easy', 'medium', 'hard']) { const s = new Sim(31337, false, 'small', 3, mode), brain = { ph: 1 }; for (let k = 0; k < 60000 && !s.over; k++) s.step(1 / 60, autopilot(s, brain)); assert.ok(s.over && s.done > 0, `solo ${mode} finishes`); }
}
if (want('naps')) { // phone goes to sleep, autopilot covers, then they return; and a dropped connection rejoins with the same score
  const room = new Room('NAPS', now), a = new Friend(room, 'A', true), b = new Friend(room, 'B', false); a.say({ t: 'start' }); run(room, [a, b], 12);
  b.asleep = true; run(room, [a, b], 8); assert.ok(b.me.away, 'autopilot takes over'); const d = b.me.f.d; assert.ok(d > 200); b.asleep = false; run(room, [a, b], 1); assert.ok(b.warped && !b.me.away); assert.ok(Math.abs(b.sim.p.d - b.me.f.d) < 30);
  const id = b.id, d2 = b.me.f.d; room.leave(b.me, b.sock); run(room, [a], 3); assert.equal(room.players.length, 2); b.enter(false); assert.equal(b.id, id); assert.ok(b.me.f.d >= d2, 'keeps their place'); run(room, [a, b], 2); assert.ok(!b.me.away);
  const c = new Friend(room, 'C', false); assert.ok(c.sim.p.d > 100, 'latecomers start with the pack'); room.leave(c.me, c.sock);
  run(room, [a, b], 260); assert.equal(room.phase, 'lobby'); a.say({ t: 'start' }); assert.equal(room.phase, 'race', 'race again');
}
console.log(`Passed: ${part || 'all'} ${nums.join('+')}`);
