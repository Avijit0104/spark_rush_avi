import * as THREE from 'three';
import { Sim, autopilot, draft, slow, FIELD, TRACKS, MODES, trackOf, modeOf, modeKey, passed, ordinal } from './sim.js';
import { makeMap } from './map.js';
import { Net, newCode } from './net.js';
import { U, setLook } from './shaders.js';
import { makeCity, makeInk } from './worlds.js';
import { makeCrane, makeGlows, makeRibbon } from './actors.js';
import { Painter } from './post.js';
import { Sound } from './audio.js';

const $ = (id) => document.getElementById(id), body = document.body, canvas = $('view');
const coarse = matchMedia('(pointer:coarse)').matches, calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const Q = {
  // mp: million pixels, oct: texture detail, far: how far scenery is drawn, ssr: reflections taken from the last picture
  // instead of drawing the world twice, turns: during a world change draw one world per frame, bloom: [first size, steps]
  high: { dpr: 1.5, mp: 2.8, msaa: 4, refl: 0.5, blur: true, particles: 1, oct: 4, lines: true, bloom: [1, 6], rock: [22, 18], leaf: 2 },
  medium: { dpr: 1.6, mp: 1.15, msaa: 2, refl: 0.36, blur: true, particles: 0.6, tex: true, oct: 4, lines: true, bloom: [1, 6], rock: [16, 12], leaf: 1, far: 300, reflFar: 150 },
  low: { dpr: 1.4, mp: 0.62, msaa: 0, ssr: true, turns: true, blur: false, particles: 0.35, tex: true, oct: 3, lines: true, bloom: [2, 4], rock: [12, 8], leaf: 0, far: 220 },
  lowest: { dpr: 1, mp: 0.36, msaa: 0, ssr: true, turns: true, blur: false, particles: 0.2, tex: true, oct: 2, lines: false, bloom: [2, 3], rock: [9, 6], leaf: 0, far: 165 },
};
const TIERS = Object.keys(Q);
// First guess from the graphics chip; the check while loading corrects it.
function firstGuess() {
  const gl = document.createElement('canvas').getContext('webgl2'), ex = gl?.getExtension('WEBGL_debug_renderer_info');
  const name = ex ? gl.getParameter(ex.UNMASKED_RENDERER_WEBGL) : ''; gl?.getExtension('WEBGL_lose_context')?.loseContext();
  const old = /mali-(4|t|g31|g51|g52|g57)|adreno[^0-9]*[3-5]\d\d|adreno[^0-9]*6[01]\d|powervr|videocore/i.test(name), few = (navigator.deviceMemory || 8) <= 3;
  if (/swiftshader|llvmpipe|basic render/i.test(name) || (coarse && old && few)) return 'lowest';
  // Phones start on Low unless the chip is a known strong one. Nobody misses a bit of detail, everybody notices lag.
  if (coarse) return !old && !few && /adreno[^0-9]*(7[3-9]|8)\d|mali-g(7[1-9]\d|6[15]\d|9)|immortalis|xclipse|apple/i.test(name) ? 'medium' : 'low';
  return /intel(?!.*arc)|radeon(\(tm\))? (vega|graphics)/i.test(name) ? 'medium' : 'high';
}
const params = new URLSearchParams(location.search);
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } } };
// "Auto" remembers what suited this device for two weeks, then checks again.
let choice = Q[params.get('q')] ? params.get('q') : Q[store.get('spark-gfx')] ? store.get('spark-gfx') : 'auto';
const known = store.get('spark-auto'), fits = known?.v === 2 && Q[known.tier] && Date.now() - known.at < 12096e5 ? known.tier : null;
let tier = choice !== 'auto' ? choice : fits || (Q[params.get('guess')] ? params.get('guess') : firstGuess()), q;
const state = (s) => { if (s !== undefined) { body.dataset.state = s; if (s === 'end' || s === 'pause') showGfx(); } return body.dataset.state; };

/* ---------------- set up ---------------- */
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); }
catch { document.querySelector('#load span').textContent = 'This browser can\'t show 3D graphics. Try the latest Chrome, Edge or Safari.'; throw new Error('no webgl'); }
renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.setClearColor(0, 1);
await Promise.race([Promise.all([document.fonts.load('700 100px "Baloo Da 2"', 'চা'), document.fonts.load('800 60px "Baloo Da 2"', 'Spark')]), new Promise((r) => setTimeout(r, 4000))]).catch(() => {});

const cam = new THREE.PerspectiveCamera(62, 1, 0.4, 700);
let worlds = [], painter = null, scale = 1; const sound = new Sound();
function build(name) {
  for (const W of worlds) { W.scene.remove(shared); W.scene.traverse((m) => { m.geometry?.dispose(); if (m.material) { m.material.uniforms?.tSign?.value?.dispose(); m.material.dispose(); } m.dispose?.(); }); }
  painter?.dispose(); tier = name; q = { ...Q[name] }; for (const k of ['dpr', 'msaa', 'refl']) if (params.has(k)) q[k] = +params.get(k);
  setLook(q); worlds = [makeCity(q), makeInk(q)]; painter = new Painter(renderer, q);
  for (const W of worlds) for (const m of W.scene.children) { m.updateMatrix(); m.matrixAutoUpdate = false; } body.classList.toggle('light-ui', !!q.ssr);
}
setLook(Q[tier]);
const shared = new THREE.Group(), crane = makeCrane(), glows = makeGlows();
const tail = makeRibbon(44, 0.3, '#ff7a30', '#11181a'), sparkTail = makeRibbon(44, 0.42, '#ffb040', '#c8360f');
const tips = [-1, 1].map(() => makeRibbon(22, 0.07, '#8f7bff', '#2b3436'));
shared.add(crane.root, glows.mesh, tail.mesh, sparkTail.mesh, ...tips.map((t) => t.mesh));
build(tier);

let vw = 1, vh = 1; // remembered, because asking the browser every frame forces it to redo the page layout
function resize() {
  const w = vw = innerWidth, h = vh = innerHeight, dpr = Math.min(devicePixelRatio || 1, q.dpr, Math.sqrt(q.mp * 1e6 / (w * h))) * scale;
  renderer.setPixelRatio(1); renderer.setSize(Math.round(w * dpr), Math.round(h * dpr), false);
  painter.resize(Math.round(w * dpr), Math.round(h * dpr)); cam.aspect = w / h;
}
addEventListener('resize', resize);

/* ---------------- one run ---------------- */
let sim, brain = {}, shown = 0, morph = 0, morphTo = 0, bits = [], shake = 0, hit = 0, rush = 0, view = { x: 0, y: 5, roll: 0, fov: 62, side: 1 };
const input = { hold: false, tx: 0, ty: 4, flick: null };
const told = {};
const map = makeMap($('map'));
let size = Object.hasOwn(TRACKS, localStorage.getItem('spark-size')) ? localStorage.getItem('spark-size') : 'medium', myPlace = 0;
let mode = modeKey(localStorage.getItem('spark-mode'));
function newRun(seed, remote = false, sz = 'medium', bots = 0, md = 'easy') {
  sim = new Sim(seed, remote, sz, bots, md); sim.empty = state() !== 'play'; brain = {}; shown = sim.world; morph = 0; bits = []; hit = shake = 0; myPlace = 0;
  if (state() === 'play') map.build(seed, sim.tr);
  input.tx = 0; input.ty = 4; input.flick = null; input.hold = ptr !== null || keys.size > 0; [tail, sparkTail, ...tips].forEach((r) => r.clear());
}

let sayT = 0, sayQ = [];
function say(text, secs = 2.6, now = true) { if (now) sayQ = []; sayQ.push([text, secs]); if (now || sayT <= 0) nextSay(); }
function nextSay() { const n = sayQ.shift(); if (!n) { $('say').classList.remove('on'); sayT = 0; return; } $('say').textContent = n[0]; $('say').classList.add('on'); sayT = n[1]; }
function pop(text) { const p = $('pop'); p.textContent = text; p.classList.remove('on'); void p.offsetWidth; p.classList.add('on'); }
function burst(x, y, z, n, col, power) { for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, b = Math.random() * 2 - 1, s = power * (0.4 + Math.random()); bits.push({ x, y, z, vx: Math.cos(a) * s, vy: b * s, vz: Math.sin(a) * s, t: 0, life: 0.5 + Math.random() * 0.7, col, size: 0.12 + Math.random() * 0.22 }); } if (bits.length > 110) bits.splice(0, bits.length - 110); }
const GOLD = new THREE.Color('#ffb547'), CORAL = new THREE.Color('#ff5a2e'), PALE = new THREE.Color('#ffe6b8'), GATE = new THREE.Color('#7fe8ff');
const clockText = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
function flash() { const f = $('flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); }

/* ---------------- friends ---------------- */
const COLORS = ['#ff5a3c', '#2ec4b6', '#ffb52e', '#a06bff', '#ff5fa2', '#57b8ff', '#8fd14f', '#f4efe6'];
const others = new Map(); // id -> everything we draw for another flyer
const SEND = 1 / 15; // seconds between position messages: a steady flow, so friends see you move evenly
const net = new Net(onNet); let room = null, race = null, snap = null, sentAt = -9, trailing = false;
const me = () => room?.players.find((p) => p.id === net.id);
const nameOf = (id) => id === net.id ? 'You' : room?.players.find((p) => p.id === id)?.name || 'Someone';
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const person = (p, value) => { const li = el('li', p.id === net.id ? 'me' : ''), dot = el('i', 'dot'); dot.style.setProperty('--c', COLORS[p.seat]); li.append(dot, el('span', 'nm', p.name)); if (value !== undefined) li.append(el('span', 'v', value)); return li; };
function clearOthers() { for (const o of others.values()) { shared.remove(o.crane.root, o.tail.mesh); o.crane.root.traverse((m) => m.geometry?.dispose()); o.crane.paper.dispose(); o.tail.mesh.geometry.dispose(); o.tail.mesh.material.dispose(); o.tag.remove(); } others.clear(); }
function flyerFor(id, given) {
  let o = others.get(id); if (o) return o; const info = given || room.players.find((p) => p.id === id); if (!info) return null;
  const c = COLORS[info.seat]; o = { name: info.name, seat: info.seat, done: 0, crane: makeCrane(c, 0.5), tail: makeRibbon(q.ssr ? 16 : 30, 0.24, c, new THREE.Color(c).multiplyScalar(0.35)), tag: el('span', '', info.name), color: new THREE.Color(c), x: 0, y: 4, d: 0, fresh: true, met: 0, metT: 0, p: { vx: 0, vy: 0, light: 1, stun: 0, roll: 0, rollX: 0, hold: false } };
  o.tag.style.color = c; $('tags').append(o.tag); shared.add(o.crane.root, o.tail.mesh); others.set(id, o); return o;
}
function onNet(m) {
  if (m.t === 'you' && net.create) { net.say({ t: 'size', v: size }); net.say({ t: 'mode', v: mode }); return; } // a new room starts on the track size and mode picked on the title screen
  if (m.t === 'no') {
    const why = { missing: "There's no room with that code.", full: 'That room is full.', taken: 'taken', idle: 'The room closed because nobody was playing.', lost: 'The connection was lost.', offline: "Can't reach the game server. Check your internet." }[m.why] || 'Could not join.';
    if (m.why === 'taken') return net.open(newCode(), myName(), true);
    goHome(why); return;
  }
  if (m.t === 'wait') { if (race) say('Reconnecting...', 1.5); else $('l-wait').textContent = 'Reconnecting...'; return; }
  if (m.t === 'lobby') { room = m; const mine = me(); if (mine) crane.uni.uTint.value.set(COLORS[mine.seat]); if (m.phase === 'lobby') { if (race && m.results) results(m.results); else if (state() !== 'end') { race = null; showLobby(); } } if (state() === 'end') endButtons(); if (state() === 'lobby') showLobby(); return; }
  if (m.t === 'go') {
    race = { at: m.at, counted: 9 }; snap = null; clearOthers(); state('play'); body.classList.add('online'); body.classList.remove('solo-run'); newRun(m.seed, true, m.size, 0, m.mode); view.side = 0; trailing = false;
    Object.assign(sim.p, { d: m.d, x: m.x, y: m.y, tx: m.x, ty: m.y }); input.tx = m.x; input.ty = m.y; sim.gates = passed(sim.tr, m.d); sim.world = shown = sim.gates % 2; sim.done = m.done || 0;
    sim.t = Math.max(0, (net.now() - m.at) / 1000); say(sim.t > 0 ? 'Race to the finish!' : intro(), 2.6); return;
  }
  if (!race) return;
  if (m.t === 'warp') { Object.assign(sim.p, { d: m.d, x: m.x, y: m.y, tx: m.x, ty: m.y, stun: 0, safe: 1.5 }); input.tx = m.x; input.ty = m.y; return; }
  if (m.t === 's') {
    snap = m; const seen = new Set();
    for (const a of m.p) { seen.add(a[0]); if (a[0] === net.id) continue; const o = flyerFor(a[0]); if (!o) continue; o.at = m.k; o.done = a[12]; o.g = { d: a[1], x: a[2], y: a[3], speed: a[6], age: a[14] || 0 }; Object.assign(o.p, { vx: a[4], vy: a[5], light: a[7], hold: !!(a[8] & 1), stun: a[9], rollX: a[11] }); if (a[10] > o.p.roll + 0.1 || !a[10]) o.p.roll = a[10]; }
    for (const [id, o] of others) if (!seen.has(id)) { shared.remove(o.crane.root, o.tail.mesh); o.tag.remove(); others.delete(id); }
    return;
  }
  if (m.t === 'ev') {
    const mine = m.id === net.id, p = sim.p, at = others.get(m.id);
    if (m.k === 'finish') {
      if (at) { at.done = m.time; burst(at.x, at.y, -(at.d - p.d), 26, GOLD, 12); }
      if (mine) { myPlace = m.place; pop(ordinal(m.place)); say(m.place === 1 ? 'You won the race!' : `You finished ${ordinal(m.place)}. Waiting for the others`, 3); }
      else say(`${nameOf(m.id)} finished ${ordinal(m.place)}`, 1.6);
    } else if (m.k === 'bump') bumped(m);
  }
}
function turnWorld(w) { sim.world = w; if (morph > 0) shown = morphTo; morphTo = w; if (shown !== w) morph = 0.0001; }
// Whoever touches something slows down: here, one flyer touching another.
function bumped(m) {
  const p = sim.p, a = m.by === net.id, b = m.to === net.id; if (!a && !b) return; const o = others.get(a ? m.to : m.by); if (o) { if (m.roll) o.met = sim.t + 1.1; else o.metT = sim.t + 5; }
  const hurt = b || !m.roll; sound.fx(hurt ? 'hit' : 'near'); burst(p.x, p.y, -0.5, 14, hurt ? CORAL : PALE, 11);
  if (hurt && slow(p, b && m.roll ? 1 : 0.55, (b ? m.dir : -m.dir) * 14)) { input.tx = p.tx; input.ty = p.ty; shake = 0.7; hit = 0.7; navigator.vibrate?.(50); }
  pop(b && m.roll ? `${nameOf(m.by)} hit you!` : m.roll ? 'Got them!' : 'Bump!');
}
const inviteUrl = () => `${location.origin}${location.pathname}?room=${net.code}`;
function showLobby() {
  if (state() !== 'lobby') { state('lobby'); body.classList.remove('online', 'solo-run', 'ink'); clearOthers(); newRun(7); $('invite').textContent = navigator.share && coarse ? 'Invite friends' : 'Copy invite link'; }
  $('l-code').textContent = net.code; const host = room.host === net.id, n = room.players.length;
  $('l-players').replaceChildren(...room.players.map((p) => { const li = person(p); if (p.id === room.host) li.append(el('span', 'sub', 'host')); else if (p.bot) li.append(el('span', 'sub', 'bot')); return li; }));
  for (const b of $('l-size').querySelectorAll('button')) { b.classList.toggle('on', b.dataset.size === room.size); b.disabled = !host; }
  for (const b of $('l-mode').querySelectorAll('button')) { b.classList.toggle('on', b.dataset.mode === modeKey(room.mode)); b.disabled = !host; }
  $('l-host').hidden = !host; $('l-start').hidden = !host; $('l-start').disabled = n < 2; $('l-bots').textContent = room.players.filter((p) => p.bot).length; $('l-open').checked = room.open; $('less').disabled = !room.players.some((p) => p.bot); $('more').disabled = n >= 8;
  $('l-wait').textContent = !host ? `Waiting for ${nameOf(room.host)} to start the ${trackOf(room.size).name.toLowerCase()} track on ${modeOf(room.mode).name}` : n < 2 ? 'Invite a friend or add a bot' : `${n} of 8 seats filled`;
}
function results(list) {
  room.results = null; race = null; state('end'); input.hold = false; $('say').classList.remove('on'); sayQ = []; sayT = 0; clearOthers();
  const mine = list.find((p) => p.id === net.id) || list[0];
  showEnd(list, mine, sim.near, sim.tr, sizeName(room.size), modeKey(room.mode)); endButtons();
}
const sizeName = (sz) => sz || 'medium';
// Easy keeps the best times saved before modes existed.
const bestKey = (sz, md) => `spark-best-${sz}${md === 'easy' ? '' : '-' + md}`;
const intro = () => `${modeOf(sim.mode).name} · ${sim.tr.name} track: ${sim.tr.cps} checkpoints to the finish`;
// The end screen, the same for solo and online. list: [{ id, name, seat, place, time, left }]
function showEnd(list, mine, near, tr, sz, md) {
  const w = list[0], key = bestKey(sz, md), old = +localStorage.getItem(key) || 0, best = mine.time && (!old || mine.time < old) ? mine.time : old;
  if (best) localStorage.setItem(key, best.toFixed(1));
  $('e-lead').textContent = mine.place === 1 && mine.time ? 'You won the race!' : mine.time ? 'You finished' : w.time ? `${w.id === net.id ? 'You' : w.name} won. You came` : 'Nobody reached the finish. You came';
  $('r-place').textContent = ordinal(mine.place); $('r-time').textContent = mine.time ? clockText(mine.time) : `${mine.left} m to go`;
  $('r-near').textContent = near; $('r-best').textContent = best ? clockText(best) : '-';
  $('table').replaceChildren(...list.map((p) => person({ ...p, id: p.id === 0 ? net.id || 0 : p.id }, `${ordinal(p.place)}  ${p.time ? clockText(p.time) : p.left + ' m to go'}`)));
}
function endButtons() { const host = room?.host === net.id; $('again').textContent = host ? 'Race again' : 'Back to the room'; $('home').textContent = 'Leave room'; }
const myName = () => { const n = $('name').value.trim(); if (n) localStorage.setItem('spark-name', n); return n; };
function enter(code, create) {
  if (!myName()) { $('note').textContent = 'Type your name first.'; $('name').focus(); return; }
  sound.start(); $('note').textContent = create ? 'Making a room...' : 'Joining...'; race = null; net.open(code, myName(), create);
}
function goHome(note = '') { net.leave(); room = race = null; clearOthers(); body.classList.remove('online', 'ink'); state('title'); newRun(7); crane.uni.uTint.value.set(COLORS[0]); $('note').textContent = note; if (location.search.includes('room=')) history.replaceState(null, '', location.pathname); }
$('host').onclick = () => enter(newCode(), true);
$('joinform').onsubmit = (e) => { e.preventDefault(); let c = $('code').value.trim(); try { c = new URL(c).searchParams.get('room') || c; } catch { /* a plain code */ } c = c.toUpperCase(); if (!/^[A-Z0-9]{4,8}$/.test(c)) { $('note').textContent = 'Type the 4-letter room code.'; $('code').focus(); return; } enter(c, false); };
$('invite').onclick = async () => { const url = inviteUrl(); try { if (navigator.share && coarse) await navigator.share({ title: 'Spark Rush', text: `Join my Spark Rush room: ${net.code}`, url }); else { await navigator.clipboard.writeText(url); $('invite').textContent = 'Link copied'; setTimeout(() => { $('invite').textContent = 'Copy invite link'; }, 1600); } } catch (e) { if (e.name !== 'AbortError') $('invite').textContent = url; } };
const bots = (d) => net.say({ t: 'bots', n: room.players.filter((p) => p.bot).length + d }); $('less').onclick = () => bots(-1); $('more').onclick = () => bots(1);
$('l-open').onchange = (e) => net.say({ t: 'open', v: e.target.checked });
for (const b of $('l-size').querySelectorAll('button')) b.onclick = () => net.say({ t: 'size', v: b.dataset.size });
function pickSize(sz) { size = sz; localStorage.setItem('spark-size', sz); for (const b of $('t-size').querySelectorAll('button')) b.classList.toggle('on', b.dataset.size === sz); }
for (const b of $('t-size').querySelectorAll('button')) b.onclick = () => pickSize(b.dataset.size); pickSize(size);
for (const b of $('l-mode').querySelectorAll('button')) b.onclick = () => net.say({ t: 'mode', v: b.dataset.mode });
function pickMode(md) { mode = modeKey(md); localStorage.setItem('spark-mode', mode); for (const b of $('t-mode').querySelectorAll('button')) b.classList.toggle('on', b.dataset.mode === mode); }
for (const b of $('t-mode').querySelectorAll('button')) b.onclick = () => pickMode(b.dataset.mode); pickMode(mode); $('l-start').onclick = () => { sound.start(); net.say({ t: 'start' }); };
$('l-leave').onclick = $('home').onclick = $('quit').onclick = () => { sound.start(); goHome(); };

// Everything an online race needs each moment, on top of the normal flying rules.
function online(dt) {
  const p = sim.p, k = (net.now() - race.at) / 1000;
  if (k < 0) { const n = Math.ceil(-k); if (n <= 3 && n < race.counted) { race.counted = n; count(n); } } else if (race.counted > 0 && k < 1.5) { race.counted = 0; count('Go!'); }
  const lag = snap ? Math.max(0, Math.min(0.6, k - snap.k)) : 0, e = 1 - Math.exp(-dt * 12);
  for (const o of others.values()) { if (!o.g) continue; const td = o.g.d + (k > 0 ? o.g.speed * lag : 0), ahead = Math.min(lag + o.g.age, 0.15), tx = o.g.x + o.p.vx * ahead, ty = o.g.y + o.p.vy * ahead;
    if (o.fresh || Math.abs(td - o.d) > 60) { o.d = td; o.x = tx; o.y = ty; o.fresh = false; o.tail.clear(); } else { o.d += (k > 0 ? o.g.speed * dt : 0); o.d += (td - o.d) * e * 0.6; o.x += (tx - o.x) * e; o.y += (ty - o.y) * e; } o.p.roll = Math.max(0, o.p.roll - dt); }
  if (snap) { const r = draft(p, [...others.values()].filter((o) => !o.fresh)); sim.mod = r.mod; if (r.trail && !trailing && !told.trail) { told.trail = true; say('Riding a trail makes you faster!', 1.8); } trailing = r.trail; }
  return k;
}
function touching(k) {
  const p = sim.p; if (!snap || k < 0) return;
  for (const [id, o] of others) { if (o.fresh || Math.abs(o.d - p.d) > 2.6 || Math.hypot(o.x - p.x, o.y - p.y) > 2.2) continue;
    if (p.roll > 0) { if (o.met > sim.t) continue; o.met = sim.t + 0.3; net.say({ t: 'bump', to: id }); } else if (p.safe <= 0 && o.p.roll <= 0 && o.metT < sim.t) { o.metT = sim.t + 0.6; net.say({ t: 'touch', to: id }); } }
  if (k < sentAt - 0.2 || k > sentAt + 0.3) sentAt = k - SEND; // first message, or the clock moved
  if (k >= sentAt + SEND) { sentAt += SEND; const f = (v) => Math.round(v * 100) / 100; net.say({ t: 'st', k: f(k), d: f(p.d), x: f(p.x), y: f(p.y), vx: f(p.vx), vy: f(p.vy), sp: f(p.speed), l: f(p.light), h: p.hold, sn: f(p.stun), sf: f(p.safe), r: f(p.roll), rx: f(p.rollX) }); }
}
function count(n) { const c = $('count'); c.textContent = n; c.classList.remove('on'); void c.offsetWidth; c.classList.add('on'); sound.fx(n === 'Go!' ? 'ready' : 'ember'); }

function start() {
  if (race || (room && state() === 'end')) { if (room.host === net.id && room.players.length > 1) net.say({ t: 'start' }); else { state('x'); showLobby(); } return; }
  sound.start(); body.classList.remove('online'); body.classList.add('solo-run'); $('note').textContent = ''; myName(); $('home').textContent = 'Main menu'; $('again').textContent = 'Race again';
  state('play'); clearOthers(); newRun((Math.random() * 1e9) | 0, false, size, 3, mode); for (const b of sim.bots) flyerFor(b.id, b).fresh = false; for (const k in told) delete told[k]; view.side = 1;
  crane.uni.uTint.value.set(COLORS[0]); say(intro(), 2.6); say(mode === 'hard' ? 'Watch out for kites and lanterns!' : mode === 'medium' ? 'Obstacles come in bursts. Stay sharp!' : 'Each checkpoint takes you to another world.', 2.6, false);
}
function finish() {
  state('end'); input.hold = false; say('', 0); $('say').classList.remove('on');
  const list = sim.standings().map((r, i) => ({ id: r.id, name: r.name, seat: r.seat, place: i + 1, time: r.done ? Math.round(r.done * 10) / 10 : 0, left: r.done ? 0 : Math.max(0, Math.round(sim.tr.len - r.p.d)) }));
  showEnd(list, list.find((r) => r.id === 0), sim.near, sim.tr, size, mode); clearOthers();
  $('again').focus({ preventScroll: true });
}
$('go').onclick = $('again').onclick = start;
$('resume').onclick = () => { sound.start(); state('play'); };
const soundLabel = () => { $('sound').textContent = sound.on ? 'Sound on' : 'Sound off'; }; soundLabel();
$('sound').onclick = () => { sound.toggle(); soundLabel(); };
const pause = () => { if (state() === 'play') { state('pause'); input.hold = false; $('p-title').textContent = race ? 'Autopilot is flying' : 'Paused'; if (!race) sound.ctx?.suspend(); } };
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (race) { input.hold = false; sound.ctx?.suspend(); } else pause(); } else if (race) sound.ctx?.resume(); });

/* ---------------- hold, drag, flick ---------------- */
let ptr = null, trail = [];
const span = () => Math.min(innerWidth * 0.8, 620);
canvas.addEventListener('pointerdown', (e) => {
  if (state() !== 'play' || ptr !== null || e.button > 0) return;
  ptr = e.pointerId; try { canvas.setPointerCapture(ptr); } catch { /* pointer already gone */ }
  trail = [{ x: e.clientX, y: e.clientY, t: e.timeStamp }]; input.hold = true; input.tx = sim.p.x; input.ty = sim.p.y; told.hold = true;
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== ptr) return;
  for (const ev of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) {
    const l = trail[trail.length - 1], k = 19 / span();
    input.tx = Math.max(-FIELD.x, Math.min(FIELD.x, input.tx + (ev.clientX - l.x) * k));
    input.ty = Math.max(FIELD.yMin, Math.min(FIELD.yMax, input.ty - (ev.clientY - l.y) * k));
    trail.push({ x: ev.clientX, y: ev.clientY, t: ev.timeStamp });
  }
  const n = trail[trail.length - 1]; while (trail.length > 2 && n.t - trail[0].t > 80) trail.shift();
  const dx = n.x - trail[0].x, dy = n.y - trail[0].y;
  if (Math.hypot(dx, dy) > span() * 0.3 && sim.p.rollCd <= 0) { input.flick = { x: dx, y: -dy }; trail = [n]; }
});
const lift = (e) => { if (e.pointerId === ptr) { ptr = null; input.hold = keys.size > 0; } };
canvas.addEventListener('pointerup', lift); canvas.addEventListener('pointercancel', lift);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

const keys = new Set(), MOVE = { KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0], KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], ShiftLeft: [0, 0] };
addEventListener('keydown', (e) => {
  if (e.code === 'Escape' || e.code === 'KeyP') { state() === 'pause' ? $('resume').click() : pause(); return; }
  if (state() !== 'play') return;
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) { const d = keyDir(); input.flick = d.x || d.y ? d : Math.hypot(sim.p.vx, sim.p.vy) > 3 ? { x: sim.p.vx, y: sim.p.vy } : { x: sim.p.x > 0 ? -1 : 1, y: 0 }; } }
  if (MOVE[e.code]) { e.preventDefault(); if (!keys.size && ptr === null) { input.tx = sim.p.x; input.ty = sim.p.y; } keys.add(e.code); input.hold = true; told.hold = true; }
});
addEventListener('keyup', (e) => { keys.delete(e.code); if (!keys.size && ptr === null) input.hold = false; });
addEventListener('blur', () => { keys.clear(); ptr = null; input.hold = false; });
const keyDir = () => { let x = 0, y = 0; for (const k of keys) { x += MOVE[k][0]; y += MOVE[k][1]; } return { x, y }; };

/* ---------------- what happens when the rules say something happened ---------------- */
function react(playing) {
  for (const e of sim.events.splice(0)) {
    const p = sim.p; if (playing) sound.fx(e.type);
    if (e.type === 'near') { burst(p.x, p.y, 0, 9, PALE, 9); if (playing) pop('Close!'); }
    if (e.type === 'roll') { burst(p.x, p.y, 0, 7, PALE, 6); told.roll = true; }
    if (e.type === 'hit') { shake = 1; hit = 1; burst(p.x, p.y, -0.5, 26, CORAL, 14); navigator.vibrate?.(60); }
    if (e.type === 'checkpoint') {
      turnWorld(e.world); if (!playing) continue; shake = 0.45; burst(p.x, p.y, 0, 44, GATE, 17); navigator.vibrate?.([20, 40, 30]); flash(); sound.fx('catch');
      pop(ordinal(placeNow().place)); say(`Checkpoint ${e.n} of ${sim.tr.cps}`, 1.8);
    }
    if (!playing) continue;
    if (e.type === 'cross') { flash(); burst(p.x, p.y, 0, 60, GOLD, 20); sound.fx('ready'); navigator.vibrate?.([30, 50, 30, 50, 60]); if (!race) { myPlace = e.place; pop(ordinal(e.place)); say(e.place === 1 ? 'You won the race!' : `You finished ${ordinal(e.place)}!`, 2.5); } else if (!myPlace) say('Finished!', 1.6); }
    if (e.type === 'botDone' && !sim.done) say(`${e.name} finished ${ordinal(e.place)}`, 1.5);
    if (race && e.type === 'hit' && snap?.by === net.id) net.say({ t: 'drop' });
    if (e.type === 'hit') pop('Slowed!');
    if (e.type === 'over') finish();
  }
}
function coach() {
  const p = sim.p; if (sayT > 0 || (race && sim.t < 0.1)) return;
  if (!told.hold) say(coarse ? 'Hold anywhere and drag to fly' : 'Hold the mouse and drag to fly', 0.6);
  else if (!told.roll && !told.rollHint && p.d > 200) { told.rollHint = true; say(coarse ? 'Flick to dodge' : 'Flick the mouse or press Space to dodge', 2.6); }
  else if (!told.chase && p.d > 420) { told.chase = true; say('Fly through the glowing gates. First to the finish wins', 2.6); }
}

/* ---------------- who is where ---------------- */
// Everyone in race order: finished first (earliest first), then whoever is furthest along.
function placeNow() {
  const list = [{ key: 'me', seat: race ? me()?.seat ?? 0 : 0, d: sim.p.d, done: sim.done, me: true }];
  if (race) { for (const [id, o] of others) if (!o.fresh) list.push({ key: id, seat: o.seat, d: o.d, done: o.done || 0, o }); }
  else for (const b of sim.bots) list.push({ key: b.id, seat: b.seat, d: b.p.d, done: b.done, o: others.get(b.id) });
  list.sort((a, b) => (a.done && b.done ? a.done - b.done : a.done ? -1 : b.done ? 1 : b.d - a.d));
  const i = list.findIndex((f) => f.me); return { place: race && myPlace ? myPlace : i + 1, total: list.length, list };
}

/* ---------------- drawing one frame ---------------- */
const v3 = new THREE.Vector3(), centre = new THREE.Vector2(0.5, 0.5), sparkPos = new THREE.Vector3();
const bent = (x, z) => x + U.uBend.value * Math.min(z, 0) ** 2 * 0.00055;
let gaugeAt = 0, tagAt = 0, mapAt = 0; const move = (e, t) => { if (e.moved !== t) { e.moved = t; e.style.transform = t; } }; const put = (e, text) => { if (e.textContent !== text) e.textContent = text; };
function draw(dt, now) {
  const p = sim.p, st = state(), playing = st === 'play', tall = cam.aspect < 0.85, title = st === 'title' || st === 'load' || st === 'lobby', standing = playing ? placeNow() : null;
  U.uTime.value = now; U.uDist.value = p.d; U.uSpeed.value = p.speed;
  U.uBend.value = Math.sin(p.d * 0.0021) * 0.75 + Math.sin(p.d * 0.0008 + 2) * 0.5;
  const sp = Math.max(0, (p.speed - 38) / 24); rush += ((calm ? 0 : Math.min(1.2, sp)) - rush) * Math.min(1, dt * 4);
  shake = Math.max(0, shake - dt * 1.7); hit = Math.max(0, hit - dt * 2);

  crane.root.position.set(p.x, p.y, 0); crane.pose(p, dt);
  if (!race) for (const b of sim.bots) { const o = others.get(b.id); if (o) { o.x = b.p.x; o.y = b.p.y; o.d = b.p.d; o.p = b.p; } }
  for (const o of others.values()) { o.crane.root.visible = !o.fresh; if (o.fresh) continue; const z = -(o.d - p.d); o.crane.root.position.set(o.x, o.y, z); o.crane.pose(o.p, dt); o.crane.root.visible = z < 12 && z > -260; }
  // The warm light that lights up the world around you now travels with your own crane.
  sparkPos.set(p.x, p.y + 0.75, -1.5); U.uSpark.value.set(sparkPos.x, sparkPos.y, sparkPos.z); U.uSparkI.value = 1.3 * (1 + 0.08 * Math.sin(now * 13));

  // Camera: behind the crane in play, drifting round to the side on the title screen.
  const want = title ? 1 : 0; view.side += (want - view.side) * Math.min(1, dt * 1.6);
  const e = view.side * view.side * (3 - 2 * view.side), k = 1 - Math.exp(-dt * 7);
  view.x += (p.x - view.x) * k; view.y += (p.y - view.y) * k; view.roll += (-p.vx * 0.006 - view.roll) * Math.min(1, dt * 5);
  const back = (tall ? 11.5 : 9.2) - rush * 1.1, sh = calm ? 0 : shake * shake;
  const orbit = e * (0.62 + Math.sin(now * 0.13) * 0.16), dist = back - e * (tall ? 0.5 : 2.6);
  cam.position.set(view.x * (0.8 + 0.2 * e) + Math.sin(orbit) * dist + Math.sin(now * 61) * 0.3 * sh, Math.max(0.9, view.y * 0.82 + 2.3 - e * 1.9 + Math.sin(now * 73) * 0.3 * sh), Math.cos(orbit) * dist);
  const lx = view.x * 0.9 - (tall ? 0 : e * 2.7), ly = view.y * 0.84 + 0.55 + e * (tall ? -1.7 : 0.15);
  cam.up.set(Math.sin(view.roll), Math.cos(view.roll), 0); cam.lookAt(lx, ly, -16 + e * 14.5);
  view.fov += ((tall ? 74 : 60) + rush * 13 - view.fov) * Math.min(1, dt * 4); cam.fov = view.fov; cam.updateProjectionMatrix(); cam.updateMatrixWorld();

  // Glows and ribbons.
  glows.begin();
  const tw = 1 + 0.12 * Math.sin(now * 17);
  // Gates: a frame of lights at each checkpoint, gold at the finish.
  if (!sim.course.empty) sim.course.gates.forEach((gd, gi) => {
    const z = -(gd - p.d); if (z > 6 || z < -320) return; const fin = gi === sim.course.gates.length - 1, col = fin ? GOLD : GATE, sz = (fin ? 0.95 : 0.7) * tw + Math.max(0, -z) * 0.006, k = gd <= p.d ? 0.5 : fin ? 2 : 1.5;
    const X = FIELD.x + 0.9, Y0 = 0.5, Y1 = FIELD.yMax + 0.8;
    for (let i = 0; i <= 8; i++) { const x = -X + 2 * X * i / 8; glows.add(x, Y1, z, sz, col, k, i % 2); if (fin || i % 2 === 0) glows.add(x, Y0, z, sz * 0.8, col, k * 0.8); }
    for (let i = 1; i < 5; i++) { const y = Y0 + (Y1 - Y0) * i / 5; glows.add(-X, y, z, sz, col, k); glows.add(X, y, z, sz, col, k); }
  });
  if (shown === 0 && morph === 0) glows.add(p.x, p.y - 0.1, 0.15, 1.5, CORAL, 0.05 + p.light * 0.24);
  for (const o of others.values()) { const z = -(o.d - p.d); if (o.fresh || z > 9 || z < (q.ssr ? -70 : -260)) { o.tail.mesh.visible = false; continue; } o.tail.mesh.visible = true; if (shown === 0 && morph === 0) glows.add(o.x, o.y - 0.1, z + 0.15, 1.6 + Math.max(0, -z) * 0.012, o.color, 0.12 + o.p.light * 0.3); o.tail.uni.uA.value = 0.3 + o.p.light * 0.7; o.tail.update(o.x, o.y + 0.05, o.d - 1.2, p.d, cam.position); }
  for (let i = bits.length - 1; i >= 0; i--) { const b = bits[i]; b.t += dt; if (b.t > b.life) { bits.splice(i, 1); continue; } b.x += b.vx * dt; b.y += b.vy * dt - dt * 2 * b.t; b.z += (b.vz + p.speed * 0.32) * dt; const f = 1 - b.t / b.life; glows.add(b.x, b.y, b.z, b.size * (0.5 + f), b.col, f * 1.8); }
  glows.end();
  tail.uni.uA.value = 0.25 + p.light * 0.8; tail.update(p.x, p.y + 0.05, p.d - 1.2, p.d, cam.position);
  sparkTail.mesh.visible = false;
  const bank = crane.root.children[0].rotation.z; tips.forEach((t, i) => { t.mesh.visible = !q.ssr; if (q.ssr) return; const w = i ? 2.4 : -2.4; t.uni.uA.value = rush * 1.1; t.update(p.x + Math.cos(bank) * w, p.y + Math.sin(bank) * w + 0.3, p.d - 0.6, p.d, cam.position); });
  for (const W of worlds) if (W === worlds[shown] || (morph > 0 && W === worlds[morphTo])) { W.update(sim); W.arrange(p.d); }

  v3.set(p.x, p.y, 0).project(cam); centre.set(v3.x * 0.5 + 0.5, v3.y * 0.5 + 0.5);
  if (morph > 0) { morph += dt / 2.1; if (morph >= 1) { morph = 0; shown = morphTo; } }
  const m = morph * morph * (1.9 - 0.9 * morph), ink = morph > 0 ? shown + (morphTo - shown) * Math.min(1, m * 1.3) : shown;
  painter.draw(worlds[shown], worlds[morph > 0 ? morphTo : shown], m, shared, cam, centre, ink, rush, hit);

  body.classList.toggle('ink', ink > 0.5 && (playing || st === 'pause'));
  if (playing) {
    const t = Math.max(0, sim.done || sim.t); put($('place'), ordinal(standing.place)); put($('clock'), `of ${standing.total}  ·  ${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`);
    // Mini map, a few times a second on weak devices.
    if (now - mapAt > (q.ssr ? 0.1 : 0.04) || now < mapAt) { mapAt = now; const len = sim.tr.len, lead = standing.list[0]; map.update(standing.list.map((f) => ({ key: f.key, color: COLORS[f.seat], u: f.done ? 1 : f.d / len, lead: f === lead && standing.total > 1, me: f.me }))); }
    // Speed meter: gold when flying, blue with a boost, red when something slowed you.
    const kmh = race && sim.t <= 0 ? 0 : p.speed * 3.6, g = $('gauge'); if (now - gaugeAt > (q.ssr ? 0.2 : 0.03) || now < gaugeAt) { gaugeAt = now; put($('speed').firstElementChild, String(Math.round(kmh))); $('arc').style.strokeDasharray = `${Math.min(100, kmh / 3.2).toFixed(1)} 200`; }
    g.classList.toggle('slow', p.stun > 0); g.classList.toggle('fast', kmh > 232 && p.stun <= 0);
    // Weak devices get tags for the leader and the two nearest flyers only.
    const gaps = q.ssr ? [...others.values()].map((o) => (o.fresh || o.d < p.d - 4 ? 999 : Math.abs(o.d - p.d))).sort((a, b) => a - b) : null, reach = gaps?.length > 2 ? Math.min(60, gaps[1]) : 60, slowText = !q.ssr || now - tagAt > 0.3 || now < tagAt; if (slowText) tagAt = now;
    const leader = standing.list[0].o;
    for (const o of others.values()) { const z = -(o.d - p.d); const has = o === leader; if (o.fresh || z > 4 || z < (has ? -240 : -reach)) { put(o.tag, ''); continue; } v3.set(bent(o.x, z), o.y + 1.7, z).project(cam); if (slowText || !o.tag.textContent) put(o.tag, has && z < -12 ? `${o.name} ${Math.round(-z)} m` : o.name); if ((o.tag.className === 'has') !== has) o.tag.className = has ? 'has' : ''; move(o.tag, `translate(${((v3.x * 0.5 + 0.5) * vw).toFixed(1)}px,${((0.5 - v3.y * 0.5) * vh).toFixed(1)}px) translate(-50%,-100%)`); }
    // Label over the next gate: which checkpoint, and how far.
    const tag = $('tag'), gi = sim.course.gates.findIndex((gd) => gd > p.d), gd = sim.course.gates[gi], gap = gd - p.d;
    if (gi >= 0 && gap > 14 && gap < 330) { const z = -gap; v3.set(bent(0, z), FIELD.yMax + 1.6, z).project(cam); if (slowText || !tag.textContent) put(tag, `${gi === sim.course.gates.length - 1 ? 'Finish' : `Checkpoint ${gi + 1}`}  ${Math.round(gap)} m`); move(tag, `translate(${((v3.x * 0.5 + 0.5) * vw).toFixed(1)}px,${((0.5 - v3.y * 0.5) * vh).toFixed(1)}px) translate(-50%,-100%)`); } else put(tag, '');
  }
}

/* ---------------- main loop ---------------- */
const STEP = 1 / 60; let last = 0, acc = 0;
function tick(dt, now) {
  const st = state();
  if (st !== 'pause' || race) {
    const playing = st === 'play' || (st === 'pause' && !!race), away = st === 'pause', clock = race ? online(dt) : 0; acc = Math.min(acc + dt, 0.1);
    if (playing) { const d = keyDir(); if (d.x || d.y) { input.tx = Math.max(-FIELD.x, Math.min(FIELD.x, input.tx + d.x * 24 * dt)); input.ty = Math.max(FIELD.yMin, Math.min(FIELD.yMax, input.ty + d.y * 17 * dt)); } }
    if (race) { // follow the shared clock so moving obstacles are in the same place for everyone
      if (clock <= 0) acc = 0; else { acc = clock - sim.t; if (acc > 0.3) { sim.t = clock - STEP; acc = STEP; } }
    }
    while (acc >= STEP) {
      acc -= STEP; const auto = !playing || away || params.has('auto') || !!sim.done; const inp = auto ? autopilot(sim, brain) : input;
      if (st === 'end') break;
      sim.step(STEP, inp); if (playing) input.flick = null;
      if (!playing && sim.over) { newRun(sim.seed + 1); break; }
    }
    if (race) touching(clock);
    react(playing); if (playing && !params.has('auto')) coach();
    if (sayT > 0) { sayT -= dt; if (sayT <= 0) nextSay(); }
  }
  draw(st === 'pause' && !race ? 0 : dt, now); sound.frame(sim.p.speed, shown, st === 'play' && sim.p.speed > 55, st === 'play');
}
function loop(ms) {
  requestAnimationFrame(loop); const now = ms / 1000; if (steady && now - last < 0.029) return; const dt = Math.min(0.05, Math.max(0.001, now - last)), raw = now - last; last = now; tick(dt, now);
  keepUp(raw);
}
/* ---------------- keeping it smooth ---------------- */
// Slow frames first lower the resolution, which can happen at any moment. If that isn't enough the whole look
// steps down a level, but only between races because rebuilding the worlds takes a moment.
let fps = 0, steady = false, laps = [], lapSum = 0, before = 0, fails = 0, settled = false, stepDown = false;
const flying = () => state() === 'play' || !!race;
function fresh() { laps = []; lapSum = before = fails = 0; settled = stepDown = steady = false; }
function keepUp(raw) {
  if (stepDown && (!flying() || stepDown === 'now')) { const next = TIERS[TIERS.indexOf(tier) + 1]; use(next); remember(); return; }
  if (stepDown || document.hidden || raw > 1.2) return;
  laps.push(raw); lapSum += raw; if (lapSum < 0.9 || (laps.length < 12 && lapSum < 2.5)) return;
  const usual = laps.sort((x, y) => x - y)[laps.length >> 1]; laps = []; lapSum = 0;
  fps = Math.round(1 / usual);
  if (settled) return;
  if (usual < 0.0215) { before = fails = 0; return; }
  if (before && usual > before * 0.9) fails++; else fails = 0;
  before = usual; const canDrop = choice === 'auto' && tier !== 'lowest';
  if (fails >= 2 || scale <= 0.6) {
    // Fewer pixels didn't help. About 30 a second is often a battery saver's limit, so give the sharpness back.
    const capped = usual > 0.032 && usual < 0.0345; steady = usual > 0.0255; // an even 30 a second feels better than an uneven 25 to 50
    if (steady && !capped && canDrop) stepDown = usual > 0.045 && sim.t > 0 ? 'now' : true; // really bad: a short pause beats a slow race
    else { settled = true; if (fails >= 2) { scale = usual > 0.036 ? 0.7 : 0.9; resize(); } }
    return;
  }
  scale = Math.max(0.6, scale * (usual > 0.036 ? 0.72 : 0.84)); resize();
}
function use(name) { build(name); scale = 1; resize(); fresh(); last = performance.now() / 1000; showGfx(); }
const remember = () => { if (choice === 'auto') store.set('spark-auto', { v: 2, tier, at: Date.now() }); };
// Time a few real frames of both worlds. Reading a pixel back makes the browser wait until the picture is really finished.
function frameCost() {
  const gl = renderer.getContext(), px = new Uint8Array(4), was = shown; let worst = 0;
  for (const w of [0, 1]) {
    shown = w; const a = [], t0 = performance.now(); draw(0.016, 1); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (let i = 0; i < 9 && (i < 3 || performance.now() - t0 < 700); i++) { const t = performance.now(); draw(0.016, 1 + i / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const ms = performance.now() - t; a.push(ms); if (ms > 90) break; }
    worst = Math.max(worst, a.sort((x, y) => x - y)[a.length >> 1]);
  }
  shown = was; return worst;
}
const LABEL = { auto: 'Auto', high: 'High', medium: 'Medium', low: 'Low', lowest: 'Lowest' };
function showGfx() { $('gfx').textContent = `Graphics: ${LABEL[tier]}${choice === 'auto' ? ' (auto)' : ''}${fps ? `, ${fps} fps` : ''}`; }
$('gfx').onclick = () => { const all = ['auto', ...TIERS]; choice = all[(all.indexOf(choice) + 1) % all.length]; store.set('spark-gfx', choice); use(choice === 'auto' ? store.get('spark-auto')?.tier || firstGuess() : choice); };
const NS = 'http://www.w3.org/2000/svg'; for (let i = 0; i <= 8; i++) { const a = Math.PI * (1 - i / 8), l = document.createElementNS(NS, 'line'); for (const [k, r] of [['1', 72], ['2', i % 4 ? 67 : 62]]) { l.setAttribute('x' + k, 100 + Math.cos(a) * r); l.setAttribute('y' + k, 98 - Math.sin(a) * r); } $('ticks').append(l); }
newRun(7); resize();
// Draw both worlds once behind the loading screen so the first world change doesn't stutter.
painter.draw(worlds[0], worlds[1], 0.4, shared, cam, centre, 0, 0, 0); draw(0.016, 0);
if (choice === 'auto' && !fits) {
  // 13 ms leaves room for 60 pictures a second. Up to twice that can be fixed with resolution alone.
  for (;;) { const ms = frameCost(); if (ms > (coarse ? 18 : 26) && tier !== 'lowest') { build(TIERS[TIERS.indexOf(tier) + 1]); resize(); continue; } const room = coarse ? 9 : 13; if (ms > room) { scale = Math.max(0.65, Math.sqrt(room / ms)); resize(); } break; }
  remember();
}
showGfx(); state('title');
{ // Friend's Night opens rooms as ?room=CODE#name=Someone
  const named = new URLSearchParams(location.hash.slice(1)).get('name'); $('name').value = (named || localStorage.getItem('spark-name') || '').slice(0, 14);
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  const code = params.get('room'); if (code) { $('code').value = code.toUpperCase().slice(0, 8); if ($('name').value) $('joinform').requestSubmit(); else { $('note').textContent = 'Type your name, then press Join.'; $('name').focus(); } }
}
if (location.hostname === 'localhost') window.__spark = { get tier() { return tier; }, frameCost, settleWorld(w) { shown = morphTo = sim.world = w; morph = 0; }, get sim() { return sim; }, net, others, get snap() { return snap; }, get race() { return race; }, get room() { return room; }, tick, state, renderer, input, worlds, get scale() { return scale; }, get steady() { return steady; }, turnWorld, get morph() { return morph; }, start };
requestAnimationFrame((t) => { last = t / 1000; loop(t); });
