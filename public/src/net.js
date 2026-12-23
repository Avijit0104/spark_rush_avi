// Talks to the room server and keeps a shared clock.
const KEY = (() => { let k = sessionStorage.getItem('spark-key'); if (!k) { k = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''); sessionStorage.setItem('spark-key', k); } return k; })();
export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[b % 24]).join('');

export class Net {
  constructor(on) { this.on = on; this.code = null; this.id = 0; this.offset = 0; this.rtt = 1e9; this.tries = 0; }
  now() { return Date.now() + this.offset; }
  get live() { return this.ws?.readyState === 1; }
  open(code, name, create) { this.leave(); this.code = code; this.name = name; this.create = create; this.tries = 0; this.joined = false; this.connect(); }
  connect() {
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?room=${this.code}`); this.rtt = 1e9;
    ws.onopen = () => { this.say({ t: 'hello', name: this.name, key: KEY, create: this.create && !this.joined }); this.ping(); this.beat = setInterval(() => this.ping(), 2000); for (let i = 1; i < 5; i++) setTimeout(() => ws === this.ws && this.ping(), i * 150); };
    ws.onmessage = (e) => {
      if (ws !== this.ws) return; const m = JSON.parse(e.data);
      if (m.t === 'pong') { const r = Date.now() - m.c; if (r <= this.rtt + 5) { this.rtt = Math.min(this.rtt, r); this.offset = m.now + r / 2 - Date.now(); } return; }
      if (m.t === 'you') { this.id = m.id; this.joined = true; this.tries = 0; if (this.rtt > 1e8) this.offset = m.now - Date.now(); }
      if (m.t === 'no') { this.code = null; }
      this.on(m);
    };
    ws.onclose = () => {
      clearInterval(this.beat); if (ws !== this.ws || !this.code) return;
      if (++this.tries > 8) { this.code = null; this.on({ t: 'no', why: this.joined ? 'lost' : 'offline' }); return; }
      if (this.joined) this.on({ t: 'wait' }); setTimeout(() => { if (ws === this.ws && this.code) this.connect(); }, Math.min(3000, 300 * this.tries));
    };
  }
  ping() { this.say({ t: 'ping', c: Date.now() }); }
  say(m) { if (this.live) this.ws.send(JSON.stringify(m)); }
  leave() { if (this.live) this.say({ t: 'bye' }); clearInterval(this.beat); const ws = this.ws; this.ws = null; this.code = null; this.id = 0; ws?.close(); }
}
