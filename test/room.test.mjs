// Plays whole races on a fake clock:  node test/room.test.mjs
import assert from 'node:assert/strict';
import { Room, SEATS } from '../server/room.js';
import { Sim, autopilot, pull } from '../public/src/sim.js';

let clock = 1e6; const now = () => clock;
class Friend {
  constructor(room, name, create) { this.room = room; this.got = []; this.sock = { send: (s) => this.hear(JSON.parse(s)), close: () => { this.closed = true; } }; this.key = 'k' + name; this.name = name; this.enter(create); }
  enter(create) { this.closed = false; this.me = this.room.join(this.sock, { name: this.name, key: this.key, create }); }
  hear(m) {
    this.got.push(m); if (this.got.length > 4000) this.got.splice(0, 2000);
    if (m.t === 'you') this.id = m.id; if (m.t === 'lobby') this.lobby = m; if (m.t === 'no') this.no = m.why;
    if (m.t === 'go') { this.sim = new Sim(m.seed, true); Object.assign(this.sim.p, { d: m.d, x: m.x, y: m.y }); this.at = m.at; this.brain = {}; }
    if (m.t === 's') this.snap = m; if (m.t === 'warp') { Object.assign(this.sim.p, { d: m.d, x: m.x, y: m.y }); this.warped = true; }
  }
  say(m) { this.room.message(this.me, JSON.stringify(m)); }
  play() {
    if (!this.sim || !this.snap || clock < this.at || this.asleep) return; const p = this.sim.p, k = (clock - this.at) / 1000; this.sim.t = k - 0.05; const [d, x, y, by, calm] = this.snap.s;
    this.sim.s = { d, x, y, held: by === this.id }; this.sim.mod = pull(p, d, [], by === this.id).mod;
    const inp = autopilot(this.sim, this.brain), hits = p.hits; for (let i = 0; i < 3; i++) this.sim.step(1 / 60, inp);
    if (p.hits > hits) this.say({ t: 'drop' });
    this.say({ t: 'st', k, d: p.d, x: p.x, y: p.y, vx: p.vx, vy: p.vy, sp: p.speed, l: p.light, h: p.hold, sn: p.stun, sf: p.safe, r: p.roll, rx: p.rollX });
    if (!by && calm <= 0 && Math.abs(d - p.d) < 3 && Math.hypot(x - p.x, y - p.y) < 2.7) this.say({ t: 'claim' });
    if (by && by !== this.id && Math.abs(d - p.d) < 3 && Math.hypot(x - p.x, y - p.y) < 4) this.say({ t: 'bump', to: by });
  }
}
const run = (room, friends, secs, each) => { for (let i = 0; i < secs * 20; i++) { clock += 50; friends.forEach((f) => f.play()); room.tick(); each?.(); } };

// Parts can run side by side:  rooms | naps | race 2 3 (people, bots). No arguments runs everything.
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
  for (const bad of ['', '{', 'null', '[]', '{"t":"st"}', '{"t":"bots","n":"x"}', '"x"']) room.message(b.me, bad);
}
let steals = 0, turns = 0, spreadMax = 0;
if (want('race')) for (const [people, bots] of RACES) {
  const room = new Room('RACE', now), fs = Array.from({ length: people }, (_, i) => new Friend(room, 'P' + i, i === 0)); fs[0].say({ t: 'bots', n: bots }); fs[0].say({ t: 'start' });
  let w = 0, free = 0, spreads = [];
  run(room, fs, 126, () => { if (room.phase !== 'race' || room.t < 20) return; const ds = room.players.map((p) => p.f.d); spreads.push(Math.max(...ds) - Math.min(...ds)); if (room.world !== w) { w = room.world; turns++; } if (!room.spark.by) free++; });
  assert.equal(room.phase, 'lobby', 'race ends'); const r = fs[0].lobby.results; assert.equal(r.length, people + bots); assert.ok(r[0].held > 5);
  const s = r.reduce((n, p) => n + p.steals, 0); steals += s; spreads.sort((a, b) => a - b); spreadMax = Math.max(spreadMax, spreads[spreads.length >> 1]);
  console.log(`${people} people + ${bots} bots: held ${r.map((p) => p.held.toFixed(0)).join('/')}  steals ${s}  usual gap first-last ${spreads[spreads.length >> 1].toFixed(0)} m  spark free ${(free / 20).toFixed(0)} s`);
}
if (want('race')) { assert.ok(turns > 2, 'worlds change'); if (!nums.length) assert.ok(steals > 0); assert.ok(spreadMax < 160, 'the pack stays together'); }
if (want('naps')) { // phone goes to sleep, autopilot covers, then they return; and a dropped connection rejoins with the same score
  const room = new Room('NAPS', now), a = new Friend(room, 'A', true), b = new Friend(room, 'B', false); a.say({ t: 'start' }); run(room, [a, b], 12);
  b.asleep = true; run(room, [a, b], 8); assert.ok(b.me.away, 'autopilot takes over'); const d = b.me.f.d; assert.ok(d > 200); b.asleep = false; run(room, [a, b], 1); assert.ok(b.warped && !b.me.away); assert.ok(Math.abs(b.sim.p.d - b.me.f.d) < 30);
  const held = (b.me.held = 9), id = b.id; room.leave(b.me, b.sock); run(room, [a], 3); assert.equal(room.players.length, 2); b.enter(false); assert.equal(b.id, id); assert.ok(b.me.held >= held); run(room, [a, b], 2); assert.ok(!b.me.away);
  const c = new Friend(room, 'C', false); assert.ok(c.sim.p.d > 100, 'latecomers start with the pack'); room.leave(c.me, c.sock);
  run(room, [a, b], 110); assert.equal(room.phase, 'lobby'); a.say({ t: 'start' }); assert.equal(room.phase, 'race', 'race again');
}
console.log(`Passed: ${part || 'all'} ${nums.join('+')}`);
