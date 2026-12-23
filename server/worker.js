// Cloudflare shell: one Durable Object per room, plus one that lists the rooms for Friend's Night.
import { DurableObject } from 'cloudflare:workers';
import { Room } from './room.js';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const roomCode = (v) => { const c = String(v || '').toUpperCase(); return /^[A-Z0-9]{4,8}$/.test(c) ? c : null; };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/healthz') return new Response('ok', { headers: CORS });
    if (url.pathname === '/live') return Response.json(await env.DIRECTORY.getByName('all').list(), { headers: CORS });
    if (url.pathname === '/ws') {
      const code = roomCode(url.searchParams.get('room'));
      if (!code || req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a game connection', { status: 400 });
      const origin = req.headers.get('Origin'); if (origin && new URL(origin).host !== url.host) return new Response('Wrong site', { status: 403 });
      return env.ROOMS.getByName(code).fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
};

export class RoomObject extends DurableObject {
  async fetch(req) {
    const q = new URL(req.url).searchParams, code = roomCode(q.get('room')), [client, server] = Object.values(new WebSocketPair());
    server.accept(); this.room ||= new Room(code);
    let me = null;
    server.addEventListener('message', (e) => {
      if (me) return this.room.message(me, e.data);
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m?.t === 'hello') { me = this.room.join(server, m); this.wake(); }
    });
    const bye = () => { if (me) { this.room.leave(me, server); me = null; this.report(); } };
    server.addEventListener('close', () => { try { server.close(); } catch { /* already closed */ } bye(); }); server.addEventListener('error', bye);
    return new Response(null, { status: 101, webSocket: client });
  }
  wake() {
    this.report(); if (this.timer) return;
    this.timer = setInterval(() => {
      this.room.tick();
      if (Date.now() - (this.told || 0) > 5000) this.report();
      if (this.room.empty && Date.now() - Math.max(this.room.active, ...this.room.humans.map((p) => p.gone || 0)) > 20000) { clearInterval(this.timer); this.timer = null; this.room = null; this.report(); }
    }, 50);
  }
  report() { this.told = Date.now(); const i = this.room?.info(); this.ctx.waitUntil(this.env.DIRECTORY.getByName('all').report(this.ctx.id.toString(), i?.players ? i : null).catch(() => {})); }
}

export class DirectoryObject extends DurableObject {
  rooms = new Map();
  async report(id, info) { if (info) this.rooms.set(id, { ...info, seen: Date.now() }); else this.rooms.delete(id); }
  async list() { return summary(this.rooms); }
}
export function summary(rooms) {
  for (const [id, r] of rooms) if (Date.now() - r.seen > 20000) rooms.delete(id);
  const all = [...rooms.values()];
  return { rooms: all.length, players: all.reduce((n, r) => n + r.players, 0), open: all.filter((r) => r.open).map(({ room, host, players, max }) => ({ room, host, players, max })) };
}
