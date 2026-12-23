// Pretend friends over real connections:  node test/friends.mjs CODE 3 [host] [seconds]   (they join, fly, chase and steal)
import { Sim, autopilot, pull, slow } from '../public/src/sim.js';
const [code, n = 1, host = 'localhost:5178', secs = 170] = process.argv.slice(2), NAMES = ['Mitu', 'Rahul', 'Priya', 'Sourav', 'Tania', 'Arjun', 'Riya'];
for (let i = 0; i < +n; i++) {
  const ws = new WebSocket(`${/^localhost/.test(host) ? 'ws' : 'wss'}://${host}/ws?room=${code}`), say = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)); let id, sim, at, snap, off = 0, brain = {}, last = 0;
  ws.onopen = () => say({ t: 'hello', name: NAMES[i], key: 'friend' + i });
  ws.onclose = () => console.log(NAMES[i], 'closed');
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'you') { id = m.id; off = m.now - Date.now(); console.log(NAMES[i], 'joined'); }
    if (m.t === 'no') console.log(NAMES[i], 'refused', m.why);
    if (m.t === 'go') { sim = new Sim(m.seed, true); Object.assign(sim.p, { d: m.d, x: m.x, y: m.y }); at = m.at; snap = null; }
    if (m.t === 's') snap = m; if (m.t === 'warp') Object.assign(sim.p, { d: m.d, x: m.x, y: m.y });
    if (m.t === 'ev' && m.k === 'bump' && m.to === id) slow(sim.p, 1, m.dir * 14);
    if (m.t === 'lobby' && m.phase === 'lobby') sim = null;
  };
  setInterval(() => {
    const k = (Date.now() + off - at) / 1000; if (!sim || !snap || k < 0) return; const p = sim.p, [d, x, y, by, calm] = snap.s; sim.s = { d, x, y, held: by === id }; sim.mod = pull(p, d, [], by === id).mod;
    const inp = autopilot(sim, brain), hits = p.hits; if (by && by !== id && Math.abs(d - p.d) < 3 && Math.random() < 0.05) inp.flick = { x: x - p.x, y: y - p.y };
    while (sim.t < k) { sim.step(1 / 60, inp); inp.flick = null; } if (p.hits > hits) say({ t: 'drop' });
    say({ t: 'st', k, d: p.d, x: p.x, y: p.y, vx: p.vx, vy: p.vy, sp: p.speed, l: p.light, h: p.hold, sn: p.stun, sf: p.safe, r: p.roll, rx: p.rollX });
    if (!by && calm <= 0 && Math.abs(d - p.d) < 3 && Math.hypot(x - p.x, y - p.y) < 2.7) say({ t: 'claim' });
    if (by && by !== id && p.roll > 0 && Math.abs(d - p.d) < 3 && Math.hypot(x - p.x, y - p.y) < 2.4) say({ t: 'bump', to: by });
  }, 50);
}
setTimeout(() => process.exit(), secs * 1000);
