// The see-through mini map in the top left: the whole track, its checkpoints, and a coloured dot for every flyer.
import { rng } from './sim.js';

const NS = 'http://www.w3.org/2000/svg', N = 120;
const mk = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };

export function makeMap(svg) {
  let pts = [];
  const dots = new Map(), layer = mk('g', {});
  const at = (u) => { const f = Math.max(0, Math.min(1, u)) * N, i = Math.min(N - 1, Math.floor(f)), t = f - i, a = pts[i], b = pts[i + 1]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
  // A tick across the track at u, w long.
  const tick = (u, w, cls) => { const [x, y] = at(u), [x2, y2] = at(Math.min(1, u + 0.01)), [x1, y1] = at(Math.max(0, u - 0.01)); let nx = -(y2 - y1), ny = x2 - x1; const l = Math.hypot(nx, ny) || 1; nx *= w / l; ny *= w / l; return mk('line', { x1: x - nx, y1: y - ny, x2: x + nx, y2: y + ny, class: cls }); };
  return {
    // Draw a new track. Same seed, same shape, for everyone in the race.
    build(seed, tr) {
      const r = rng(seed * 31 + 7), a = r() * 6.28, b = r() * 6.28, w = 0.9 + r() * 0.7;
      pts = []; for (let i = 0; i <= N; i++) { const u = i / N; pts.push([50 + 27 * Math.sin(u * 6.283 * w + a) + 9 * Math.sin(u * 6.283 * 2.6 + b), 131 - 122 * u]); }
      const d = 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L');
      svg.replaceChildren(mk('path', { d, class: 'road' }), mk('path', { d, class: 'line' }));
      for (let k = 1; k <= tr.cps; k++) svg.append(tick(k / (tr.cps + 1), 5.5, 'gate'));
      svg.append(tick(0, 4, 'start'), tick(1, 7, 'fin'), layer); layer.replaceChildren(); dots.clear();
    },
    // list: [{ key, color, u (0..1 of the way), lead, me }]
    update(list) {
      if (!pts.length) return; const seen = new Set();
      for (const f of list) {
        let c = dots.get(f.key); if (!c) { c = mk('circle', { r: 3 }); dots.set(f.key, c); layer.append(c); }
        seen.add(f.key); const [x, y] = at(f.u), r = f.lead ? 4.6 : f.me ? 3.8 : 3.1;
        c.setAttribute('cx', x.toFixed(1)); c.setAttribute('cy', y.toFixed(1)); if (c.r0 !== r) { c.r0 = r; c.setAttribute('r', r); }
        if (c.col !== f.color) { c.col = f.color; c.setAttribute('fill', f.color); } c.setAttribute('class', f.me ? 'me' : '');
      }
      for (const [k, c] of dots) if (!seen.has(k)) { c.remove(); dots.delete(k); }
      const mine = list.find((f) => f.me), md = mine && dots.get(mine.key); if (md && layer.lastChild !== md) layer.append(md); // your own dot on top
    },
  };
}
