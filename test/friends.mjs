// Pretend friends over real connections:  node test/friends.mjs CODE 3 [host] [seconds]   (they join and race; the host can start)
import { Sim, autopilot, draft, slow } from '../public/src/sim.js';
const [code, n = 1, host = 'localhost:5178', secs = 240] = process.argv.slice(2), NAMES = ['Mitu', 'Rahul', 'Priya', 'Sourav', 'Tania', 'Arjun', 'Riya'];
for (let i = 0; i < +n; i++) {
  const ws = new WebSocket(`${/^localhost/.test(host) ? 'ws' : 'wss'}://${host}/ws?room=${code}`), say = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)); let id, sim, at, snap, off = 0, brain = { ph: i * 2.1 + 1 };
  ws.onopen = () => say({ t: 'hello', name: NAMES[i], key: 'friend' + i });
  ws.onclose = () => console.log(NAMES[i], 'closed');
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'you') { id = m.id; off = m.now - Date.now(); console.log(NAMES[i], 'joined'); }
    if (m.t === 'no') console.log(NAMES[i], 'refused', m.why);
    if (m.t === 'go') { sim = new Sim(m.seed, true, m.size, 0, m.mode); Object.assign(sim.p, { d: m.d, x: m.x, y: m.y }); at = m.at; snap = null; }
    if (m.t === 's') snap = m; if (m.t === 'warp') Object.assign(sim.p, { d: m.d, x: m.x, y: m.y });
    if (m.t === 'ev' && m.k === 'bump' && m.to === id) slow(sim.p, 1, m.dir * 14);
    if (m.t === 'ev' && m.k === 'finish' && m.id === id) console.log(NAMES[i], 'finished', m.place, m.time);
    if (m.t === 'lobby' && m.results && i === 0) console.log('results', m.results?.map((r) => `${r.place || '-'} ${r.name}`).join(', '));
    if (m.t === 'lobby' && m.phase === 'lobby') sim = null;
  };
  setInterval(() => {
    const k = (Date.now() + off - at) / 1000; if (!sim || !snap || k < 0) return; const p = sim.p;
    sim.mod = draft(p, snap.p.filter((a) => a[0] !== id).map((a) => ({ d: a[1], x: a[2], y: a[3] }))).mod;
    const inp = autopilot(sim, brain); while (sim.t < k) sim.step(1 / 60, inp);
    say({ t: 'st', k, d: p.d, x: p.x, y: p.y, vx: p.vx, vy: p.vy, sp: p.speed, l: p.light, h: p.hold, sn: p.stun, sf: p.safe, r: p.roll, rx: p.rollX });
  }, 50);
}
setTimeout(() => process.exit(), secs * 1000);
