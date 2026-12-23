// Local stand-in for Cloudflare: serves public/ and runs the same room code over real WebSockets. No packages needed.
// Use:  play.bat          this PC only
//       play.bat --lan    also phones on the same Wi-Fi
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Room } from './room.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public'), lan = process.argv.includes('--lan'), port = +(process.env.PORT || 5178);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const rooms = new Map();
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/live') {
    const all = [...rooms.values()].map((r) => r.info()).filter((r) => r.players);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ rooms: all.length, players: all.reduce((n, r) => n + r.players, 0), open: all.filter((r) => r.open).map(({ room, host, players, max }) => ({ room, host, players, max })) }));
  }
  const file = path.normalize(path.join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
  if (!file.startsWith(root + path.sep)) { res.writeHead(404); return res.end(); }
  try { const data = await readFile(file); res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(data); }
  catch { res.writeHead(404); res.end('Not found'); }
});
server.on('upgrade', (req, sock) => {
  const url = new URL(req.url, 'http://x'), code = (url.searchParams.get('room') || '').toUpperCase();
  if (url.pathname !== '/ws' || !/^[A-Z0-9]{4,8}$/.test(code) || (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) return sock.destroy();
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
  sock.setNoDelay(true);
  const frame = (op, data) => { if (sock.destroyed) return; const n = data.length, h = n < 126 ? Buffer.from([0x80 | op, n]) : Buffer.from([0x80 | op, 126, n >> 8, n & 255]); sock.write(Buffer.concat([h, data])); };
  const wire = { send: (s) => frame(1, Buffer.from(s)), close: () => { frame(8, Buffer.alloc(0)); sock.end(); } };
  if (!rooms.has(code)) rooms.set(code, new Room(code));
  const room = rooms.get(code); let me = null, buf = Buffer.alloc(0);
  const onText = (s) => { if (me) return room.message(me, s); let m; try { m = JSON.parse(s); } catch { return; } if (m?.t === 'hello') me = room.join(wire, m); };
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 6) {
      const op = buf[0] & 15; let n = buf[1] & 127, o = 2; if (n === 126) { if (buf.length < 8) return; n = buf.readUInt16BE(2); o = 4; } else if (n === 127) return sock.destroy();
      if (buf.length < o + 4 + n) return; const mask = buf.subarray(o, o + 4), body = Buffer.from(buf.subarray(o + 4, o + 4 + n)); for (let i = 0; i < n; i++) body[i] ^= mask[i & 3]; buf = buf.subarray(o + 4 + n);
      if (op === 8) { wire.close(); return; } if (op === 9) frame(10, body); if (op === 1) onText(body.toString());
    }
  });
  const bye = () => { if (me) { room.leave(me, wire); me = null; } }; sock.on('close', bye); sock.on('error', bye);
});
setInterval(() => { for (const [c, r] of rooms) { r.tick(); if (r.empty && Date.now() - Math.max(r.active, ...r.humans.map((p) => p.gone || 0)) > 20000) rooms.delete(c); } }, 50);
server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`Spark Rush: http://localhost:${port}`);
  if (lan) for (const i of Object.values(networkInterfaces()).flat()) if (i.family === 'IPv4' && !i.internal) console.log(`On your phone:  http://${i.address}:${port}`);
});
