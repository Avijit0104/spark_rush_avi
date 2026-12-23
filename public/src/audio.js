// All sound is made live in the browser, so there are no audio files to download.
export class Sound {
  constructor() { this.on = localStorage.getItem('spark-sound') !== 'off'; }
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const c = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.out = c.createGain(); this.out.gain.value = this.on ? 0.7 : 0;
    const comp = c.createDynamicsCompressor(); this.out.connect(comp).connect(c.destination);
    const len = c.sampleRate * 2.4, ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
    this.rev = c.createConvolver(); this.rev.buffer = ir; const rg = c.createGain(); rg.gain.value = 0.32; this.rev.connect(rg).connect(this.out);
    this.music = c.createGain(); this.music.gain.value = 0.5; this.music.connect(this.out); this.music.connect(this.rev);
    const nb = this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const loop = (type, f, q) => { const s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain(); s.buffer = nb; s.loop = true; fl.type = type; fl.frequency.value = f; fl.Q.value = q; g.gain.value = 0; s.connect(fl).connect(g).connect(this.out); s.start(); return { fl, g }; };
    this.wind = loop('bandpass', 500, 0.8); this.rain = loop('highpass', 2600, 0.2);
    this.next = c.currentTime + 0.1; this.beat = 0;
  }
  toggle() { this.on = !this.on; localStorage.setItem('spark-sound', this.on ? 'on' : 'off'); if (this.ctx) this.out.gain.setTargetAtTime(this.on ? 0.7 : 0, this.ctx.currentTime, 0.05); }
  tone(f, t, dur, vol, type = 'sine', to = this.music, bend = 0, cut = 0) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (bend) o.frequency.exponentialRampToValueAtTime(f * bend, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + Math.min(0.02, dur * 0.2)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (cut) { const l = c.createBiquadFilter(); l.type = 'lowpass'; l.frequency.value = cut; o.connect(l).connect(g); } else o.connect(g);
    g.connect(to); o.start(t); o.stop(t + dur + 0.05);
  }
  puff(t, dur, f0, f1, vol, type = 'bandpass') {
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; f.type = type; f.Q.value = 1.2; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); s.connect(f).connect(g); g.connect(this.out); g.connect(this.rev); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  frame(speed, world, held, playing) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const c = this.ctx, t = c.currentTime, k = Math.max(0, (speed - 24) / 40);
    this.wind.g.gain.setTargetAtTime(0.03 + k * 0.10, t, 0.15); this.wind.fl.frequency.setTargetAtTime(350 + k * 900, t, 0.15); this.rain.g.gain.setTargetAtTime(world ? 0 : 0.035, t, 0.4);
    const step = 60 / (held ? 126 : 112) / 4;
    if (this.next < t - 1) this.next = t + 0.05;
    while (this.next < t + 0.14) { this.note(this.beat++, this.next, world, held, playing, step); this.next += step; }
  }
  note(i, t, world, held, playing, step) {
    const s = i % 16, bar = Math.floor(i / 16), hz = (n) => 220 * Math.pow(2, n / 12);
    if (!world) {
      const root = [0, -4, 3, -2][Math.floor(bar / 2) % 4], sc = [0, 3, 7, 10, 12, 15, 19];
      if (s === 0 && bar % 2 === 0) for (const n of [0, 7, 15]) this.tone(hz(root + n - 12), t, step * 34, 0.05, 'sawtooth', this.music, 0, 650);
      if (playing) {
        if (s % 4 === 0) { this.tone(105, t, 0.2, 0.42, 'sine', this.out, 0.4); }
        if (s % 8 === 4) this.puff(t, 0.13, 1900, 900, 0.10);
        if (s % 2 === 0) this.tone(hz(root - 24 + (s === 6 ? 12 : 0)), t, step * 1.7, 0.17, 'sawtooth', this.out, 0, 330);
        if (s % 4 === 2) this.puff(t, 0.04, 8000, 7000, 0.05, 'highpass');
      }
      if ([0, 3, 6, 8, 11, 14].includes(s)) this.tone(hz(root + sc[(i * 5 + bar * 3) % 7] + 12), t, 0.4, held ? 0.10 : 0.055, 'triangle');
    } else {
      const sc = [0, 2, 4, 7, 9, 12, 14, 16], pat = [0, -1, 3, 4, -1, 5, -1, 3, 6, -1, 4, -1, 2, 3, -1, 1], root = [-2, -5, -2, 0][Math.floor(bar / 2) % 4];
      if (s === 0 && bar % 2 === 0) for (const n of [-12, 0, 7]) this.tone(hz(root + n), t, step * 34, 0.07, 'sine');
      const p = pat[(s + bar * 3) % 16];
      if (p >= 0) { const f = hz(root + sc[p] + 12); this.tone(f, t, 0.75, held ? 0.15 : 0.1, 'triangle', this.music, 0.996); this.tone(f * 2.01, t, 0.2, 0.035, 'sawtooth', this.music, 0, 3000); }
      if (playing) { if (s === 0 || s === 6 || s === 10) this.tone(s === 0 ? 82 : 118, t, 0.38, s === 0 ? 0.5 : 0.26, 'sine', this.out, 0.55); if (s % 4 === 2) this.puff(t, 0.05, 3200, 2400, 0.045); }
    }
  }
  fx(type) {
    if (!this.ctx) return; const t = this.ctx.currentTime;
    if (type === 'ember') { this.em = ((this.em || 0) + 1) % 6; this.tone(880 * Math.pow(2, [0, 2, 4, 7, 9, 12][this.em] / 12), t, 0.22, 0.12); }
    if (type === 'near') { this.puff(t, 0.3, 2800, 500, 0.32); this.tone(1320, t, 0.25, 0.10); }
    if (type === 'roll') this.puff(t, 0.42, 500, 2600, 0.3);
    if (type === 'hit' || type === 'drop') { this.puff(t, 0.5, 700, 90, 0.7, 'lowpass'); this.tone(130, t, 0.4, 0.5, 'triangle', this.out, 0.3); }
    if (type === 'tired') this.tone(330, t, 0.5, 0.2, 'triangle', this.music, 0.45);
    if (type === 'ready') this.tone(520, t, 0.2, 0.1, 'sine', this.music, 1.5);
    if (type === 'catch') { [0, 4, 7, 12, 16, 19, 24].forEach((n, i) => this.tone(440 * Math.pow(2, n / 12), t + i * 0.055, 0.9, 0.13, 'triangle')); this.puff(t, 1.7, 200, 5200, 0.34); this.tone(60, t, 1.3, 0.6, 'sine', this.out, 0.5); }
    if (type === 'escape') [12, 7, 4].forEach((n, i) => this.tone(660 * Math.pow(2, n / 12), t + i * 0.07, 0.4, 0.1));
  }
}
