// Runs the Cloudflare file against small stand-ins for Cloudflare's own parts.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve: (s, c, n) => s === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject{constructor(c,e){this.ctx=c;this.env=e}}', shortCircuit: true } : n(s, c) });
class End { on = {}; accept() {} addEventListener(k, f) { (this.on[k] ||= []).push(f); } fire(k, e = {}) { for (const f of this.on[k] || []) f(e); } send(s) { this.peer.got.push(JSON.parse(s)); } close() { this.closed = true; } }
globalThis.WebSocketPair = class { constructor() { this[0] = { got: [] }; this[1] = new End(); this[1].peer = this[0]; this[0].server = this[1]; } };
const Real = globalThis.Response; globalThis.Response = class extends Real { constructor(b, o = {}) { super(b, o.status === 101 ? {} : o); if (o.webSocket) { this.webSocket = o.webSocket; this.code = 101; } } };
const { default: worker, RoomObject, DirectoryObject } = await import('../server/worker.js');
const space = (Cls) => { const m = new Map(); return { getByName: (n) => { if (!m.has(n)) m.set(n, new Cls({ id: n, waitUntil() {} }, env)); return m.get(n); } }; };
const env = { ASSETS: { fetch: async () => new Response('page') } }; env.ROOMS = space(RoomObject); env.DIRECTORY = space(DirectoryObject);
const get = (p, h = {}) => worker.fetch({ url: 'https://x.dev' + p, headers: new Headers(h) }, env), ws = (c, o = 'https://x.dev') => get('/ws?room=' + c, { Upgrade: 'websocket', Origin: o });
assert.equal(await (await get('/')).text(), 'page'); assert.equal((await get('/healthz')).status, 200);
assert.equal((await get('/ws?room=ABCD')).status, 400); assert.equal((await ws('ABCD', 'https://evil.dev')).status, 403); assert.equal((await ws('a!')).status, 400);
const say = (c, m) => c.server.fire('message', { data: JSON.stringify(m) });
const a = (await ws('abcd')).webSocket, b = (await ws('ABCD')).webSocket;
say(a, { t: 'hello', name: 'Avijit', key: 'a', create: true }); say(b, { t: 'hello', name: 'Mitu', key: 'b' }); say(a, { t: 'open', v: true }); await new Promise((r) => setTimeout(r, 50));
env.ROOMS.getByName('ABCD').report();
const live = await get('/live'); assert.equal(live.headers.get('Access-Control-Allow-Origin'), '*'); assert.deepEqual(await live.json(), { rooms: 1, players: 2, open: [{ room: 'ABCD', host: 'Avijit', players: 2, max: 8 }] });
say(a, { t: 'start' }); await new Promise((r) => setTimeout(r, 400)); assert.ok(b.got.some((m) => m.t === 'go') && b.got.some((m) => m.t === 's'), 'race reaches friends');
a.server.fire('close'); assert.equal(b.got.findLast((m) => m.t === 'lobby').host, b.got.find((m) => m.t === 'you').id, 'host passes on'); b.server.fire('close');
console.log('Passed: worker'); process.exit(0);
