import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, LOOP, HEAD, NOISE, VERT, FRAG, mat } from './shaders.js';
import { rng, obstacleX, obstacleY } from './sim.js';

const thick = (den, q) => (q.far ? Math.max(den, 1.72 / q.far) : den); // fog has to close before scenery stops
const C = (h) => new THREE.Color(h);
const dummy = new THREE.Object3D();
function instanced(geo, material, list) {
  list = [...list].sort((a, b) => a.p[2] - b.p[2]);
  const m = new THREE.InstancedMesh(geo, material, Math.max(1, list.length));
  m.frustumCulled = false; m.count = list.length;
  list.forEach((o, i) => {
    dummy.position.set(...o.p); dummy.rotation.set(...(o.r || [0, 0, 0])); dummy.scale.set(...(o.s || [1, 1, 1])); dummy.updateMatrix();
    m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, o.c || C('#fff'));
  });
  if (list.length && list[0].k !== undefined) geo.setAttribute('aK', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((o) => [o.k, o.v ?? 0])), 2));
  m.userData.z = list.map((o) => o.p[2]); return m;
}
// Keep looping scenery listed nearest first, so hidden walls are skipped and anything lost in fog isn't drawn at all.
function arranger(scene, q) {
  if (!q.far) return () => {};
  const sets = scene.children.filter((m) => m.userData.z?.length).map((m) => ({ m, z: m.userData.z, bufs: [m.instanceMatrix, m.instanceColor, m.geometry.attributes.aK].filter(Boolean).map((a) => { a.setUsage(THREE.DynamicDrawUsage); return { a, all: a.array.slice() }; }) }));
  let at = -1; const wrap = (z) => ((z % LOOP) + LOOP) % LOOP;
  return (d) => {
    const step = Math.floor(d / 12); if (step === at) return; at = step; const from = step * 12 - 34;
    for (const { m, z, bufs } of sets) {
      const n = z.length, first = wrap(from); let s = z.findIndex((v) => v >= first); if (s < 0) s = 0;
      for (const { a, all } of bufs) { const k = a.itemSize; a.array.set(all.subarray(s * k)); a.array.set(all.subarray(0, s * k), (n - s) * k); a.needsUpdate = true; }
      const upTo = (far) => { let c = 0; while (c < n && wrap(z[(s + c) % n] - from) < far + 34 + 16) c++; return c; };
      m.count = upTo(q.far); m.userData.near = upTo(q.reflFar || q.far);
    }
  };
}
const boxes = (...b) => mergeGeometries(b.map(([w, h, d, x, y, z]) => new THREE.BoxGeometry(w, h, d).translate(x, y, z)));
// Hard mode's own obstacles. A fighter kite (a square turned on its corner, with a short tail) and a hanging lantern.
// vL.z tells the shaders which part is which: the kite's sail sits at z 0, its spine and tail just in front.
function kiteGeo() {
  const sail = new THREE.BoxGeometry(1.75, 1.75, 0.12), spine = new THREE.BoxGeometry(0.09, 2.5, 0.2).rotateZ(-0.785).translate(0, 0, 0.1);
  const tail = new THREE.BoxGeometry(0.5, 0.5, 0.1).rotateZ(0.2).translate(0.95, -0.95, 0.06), tail2 = new THREE.BoxGeometry(0.34, 0.34, 0.1).translate(1.45, -1.3, 0.06);
  return mergeGeometries([sail, spine, tail, tail2].map((g) => g.toNonIndexed()));
}
function lanternGeo() {
  const body = new THREE.SphereGeometry(1, 20, 14).scale(0.95, 1.2, 0.95), cap = new THREE.CylinderGeometry(0.5, 0.55, 0.22, 16).translate(0, 1.18, 0);
  const foot = new THREE.CylinderGeometry(0.55, 0.45, 0.2, 16).translate(0, -1.18, 0), cord = new THREE.BoxGeometry(0.05, 4, 0.05).translate(0, 3.2, 0);
  return mergeGeometries([body, cap, foot, cord].map((g) => g.toNonIndexed()));
}

/* ---------------- sign lettering: Bengali street signs, drawn once to a texture ---------------- */
function signAtlas() {
  const words = ['চা', 'মিষ্টি', 'আলো', 'বই ঘর', 'ফুচকা', 'সিনেমা', 'রাত', 'গান'];
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1024;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 1024);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  words.forEach((w, i) => {
    const x = (i % 2) * 512 + 256, y = Math.floor(i / 2) * 256 + 128;
    let size = 170; const f = (s) => `700 ${s}px "Baloo Da 2","Nirmala UI",sans-serif`;
    g.font = f(size); size = Math.min(size, size * 410 / g.measureText(w).width); g.font = f(size);
    g.shadowColor = '#fff'; g.shadowBlur = 22; g.fillStyle = '#888'; g.fillText(w, x, y + 12);
    g.shadowBlur = 0; g.fillStyle = '#fff'; g.fillText(w, x, y + 12);
    g.strokeStyle = '#999'; g.lineWidth = 7; g.beginPath(); g.roundRect(x - 238, y - 112, 476, 224, 30); g.stroke();
  });
  const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
}

/* ---------------- shared pieces ---------------- */
function sky(frag) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 20), new THREE.ShaderMaterial({
    uniforms: U, side: THREE.BackSide, depthWrite: false,
    vertexShader: `varying vec3 vD;void main(){vD=position;gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);}`,
    fragmentShader: `${HEAD}${NOISE}varying vec3 vD;${frag}`,
  }));
  m.frustumCulled = false; m.renderOrder = 1; return m; // drawn after solid things so hidden sky costs nothing
}
function water(frag, q) {
  const geo = new THREE.PlaneGeometry(500, 460, 1, 70).rotateX(-Math.PI / 2).translate(0, 0, -200);
  const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: { ...U, tRefl: { value: null }, uReflM: { value: new THREE.Matrix4() } },
    vertexShader: `${VERT}uniform mat4 uReflM;varying vec4 vR;varying vec3 vW;varying vec2 vT;
      void main(){vec3 p=position;vT=vec2(p.x,p.z-uDist);p=bend(p);vW=p;vR=uReflM*vec4(p,1.);gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader: `${FRAG}uniform sampler2D tRefl;${q.ssr ? "uniform mat4 uReflM;" : ""}varying vec4 vR;varying vec3 vW;varying vec2 vT;
      ${q.ssr ? `// Cheap reflections: follow the mirrored view to the canyon wall and look it up in the last picture.
      vec3 refl(vec2 o){vec3 R=normalize(vW-cameraPosition);R.y=-R.y;float x=vW.x-uBend*vW.z*vW.z*.00055;
        float L=clamp((15.5-x*sign(R.x))/max(abs(R.x),.001),0.,110.);vec3 h=vW+R*L;h.x+=uBend*(h.z*h.z-vW.z*vW.z)*.00055;
        vec4 s=uReflM*vec4(h,1.);vec2 u=s.xy/s.w+o;return mix(texture2D(tRefl,clamp(u,.004,.996)).rgb,uFogTop,smoothstep(.9,1.25,u.y)*.7);}`
      : 'vec3 refl(vec2 o){vec2 u=vR.xy/vR.w+o;return texture2D(tRefl,clamp(u,.002,.998)).rgb;}'}
      ${frag}`,
  }));
  m.frustumCulled = false; return m;
}
const GLASSY = `
  float t=uTime;vec2 p=vT;float dist=length(vW-cameraPosition);float calm=1./(1.+dist*.03);
  vec2 n=vec2(vn(p*vec2(.9,.35)+vec2(0.,t*.9))-.5,vn(p*vec2(.8,.5)+vec2(9.,-t*.7))-.5);
  n=n*.6+.22*vec2(vn(p*2.6+t)-.5,vn(p*2.3-t*1.2)-.5);
  vec3 V=normalize(cameraPosition-vW);float fres=pow(1.-sat(V.y),3.);
`;
// Obstacles are the same boxes in every world; each world only dresses them differently.
// Room for 80 of each kind: Hard can have 50+ kites in sight at once, and anything past the limit would pop in late.
const MAX_OB = 80;
function obstacleSet(scene, defs, q) {
  const set = {}, far = q.far || 290;
  for (const [type, { geo, material }] of Object.entries(defs)) {
    const m = new THREE.InstancedMesh(geo, material, MAX_OB); m.frustumCulled = false; m.count = 0;
    geo.setAttribute('aV', new THREE.InstancedBufferAttribute(new Float32Array(MAX_OB), 1));
    scene.add(m); set[type] = m;
  }
  return (sim) => {
    for (const m of Object.values(set)) m.count = 0;
    for (const row of sim.visibleRows(sim.p.d - 25, sim.p.d + far)) for (const o of row.obstacles) {
      const m = set[o.type], z = o.d - sim.p.d; if (m.count >= MAX_OB || z < -25 || z > far + 10) continue;
      const sw = o.amp ? Math.cos(sim.t * o.rate + o.ph) : 0;
      dummy.position.set(obstacleX(o, sim.t), o.type === 'pillar' ? 0 : obstacleY(o, sim.t), -(o.d - sim.p.d));
      // kites lean into their loop, lanterns swing gently on their string
      dummy.rotation.set(0, 0, o.type === 'kite' ? -sw * 0.45 + 0.785 : o.type === 'lantern' ? Math.sin(sim.t * o.rate * 1.3 + o.ph) * 0.15 : -sw * 0.12); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      m.geometry.attributes.aV.array[m.count] = o.v; m.setMatrixAt(m.count++, dummy.matrix);
    }
    for (const m of Object.values(set)) { m.instanceMatrix.needsUpdate = true; m.geometry.attributes.aV.needsUpdate = true; }
  };
}
function particles(count, size, seed, vert, frag, extra = {}) {
  const r = rng(seed), pos = [], uv = [], idx = [];
  for (let i = 0; i < count; i++) {
    const a = [r(), r(), r()];
    for (const c of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(...a); uv.push(...c); }
    idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...extra,
    vertexShader: `${VERT}${NOISE}varying vec2 vC;varying float vA;void main(){vC=uv;vec3 r=position;vA=1.;vec3 w;float S=${size.toFixed(3)};${vert} gl_Position=projectionMatrix*viewMatrix*vec4(bend(w),1.);}`,
    fragmentShader: `${HEAD}varying vec2 vC;varying float vA;void main(){${frag}}`,
  }));
  m.frustumCulled = false; m.renderOrder = 5; return m;
}

/* ================================ WORLD 1: rainy neon canal city ================================ */
export function makeCity(q) {
  const scene = new THREE.Scene(), r = rng(41);
  const env = { fog: C('#2a1c52'), fogTop: C('#141236'), den: thick(0.0078, q), sun: new THREE.Vector3(-0.4, 0.8, 0.3).normalize(), world: 0 };
  const neon = ['#ff3f7f', '#ffb038', '#25e0d0', '#ff6a2b', '#8e6bff', '#46b4ff'].map(C);
  const walls = ['#b9823f', '#4a7f86', '#a2505c', '#6d6aa6', '#b59a6a', '#4d6f5a'].map(C);
  scene.add(sky(`
    float truss(vec2 p){ // the great bridge on the horizon
      float x=abs(p.x);float top=.075+.105*exp(-pow((x-.27)*7.,2.));float deck=.055;
      float s=0.;s=max(s,step(abs(p.y-deck),.0035)*step(x,.75));
      s=max(s,step(abs(p.y-top),.004)*step(x,.62));
      float cell=fract(x*26.);float di=mix(deck,top,abs(cell*2.-1.));
      s=max(s,step(abs(p.y-di),.0035)*step(x,.62)*step(deck,p.y));
      s=max(s,step(abs(x-.27),.008)*step(p.y,top));return s;}
    void main(){vec3 d=normalize(vD);float y=d.y;vec2 a=vec2(atan(d.x,-d.z),y);
      vec3 c=mix(vec3(.17,.045,.19),vec3(.012,.016,.075),smoothstep(-.02,.55,y));
      c+=vec3(.75,.17,.16)*exp(-abs(y)*9.)*.42;
      float cl=fbm(vec2(a.x*2.2+uTime*.008,y*5.));c=mix(c,vec3(.13,.07,.24),smoothstep(.45,.85,cl)*smoothstep(0.,.25,y));
      float col=floor(a.x*46.);float hgt=.03+.10*pow(h11(col+4.),2.);
      float b=step(y,hgt);vec2 w=vec2(a.x*46.*5.,y*190.);float lit=step(.72,h21(floor(w)))*step(.25,fract(w.x))*step(.35,fract(w.y));
      c=mix(c,vec3(.06,.03,.13)+vec3(1.,.55,.25)*lit*.5,b*.75);
      float br=truss(vec2(a.x,y));c=mix(c,vec3(.05,.025,.12),br);
      float bulbs=step(.8,fract(a.x*70.))*step(abs(y-.0615),.0022)*step(abs(a.x),.72);c+=vec3(1.,.6,.25)*bulbs*2.4;
      gl_FragColor=vec4(c,1.);}`));

  // Buildings, ledges, signs and lamps are all one stretched box, told apart by "kind".
  const L = [];
  const add = (k, p, s, c, v = r(), rot) => L.push({ k, v, p, s, c, r: rot });
  for (const side of [-1, 1]) {
    for (let z = 0; z < LOOP - 4;) {
      const w = Math.min(9 + r() * 6, LOOP - z), h = 13 + r() * 17, dep = 11, x = side * (15.5 + dep / 2 + r() * 1.6), wall = walls[Math.floor(r() * walls.length)];
      const face = x - side * dep / 2;
      add(0, [x, h / 2, z + w / 2], [dep, h, w - 0.35], wall);
      add(1, [x, h + 0.2, z + w / 2], [dep + 1, 0.5, w], wall);
      add(1, [face, 4.2, z + w / 2], [1.8, 0.22, w - 0.6], wall);
      for (let y = 7.4; y < h - 2; y += 5.6) if (r() < 0.75) {
        add(1, [face - side * 0.6, y, z + w / 2], [1.5, 0.2, w * 0.62], wall);
        add(1, [face - side * 1.25, y + 0.6, z + w / 2], [0.08, 0.9, w * 0.62], wall);
      }
      if (r() < 0.6) { add(1, [x, h + 2, z + w * 0.5], [2.6, 2.6, 2.6], C('#5a5670')); }
      const n = 1 + Math.floor(r() * 3), sx = face - side * (1.5 + r() * 0.5), sz = z + 0.8 + r() * (w - 2), sc = neon[Math.floor(r() * neon.length)];
      const sy = 5.5 + r() * (h * 0.35);
      if (r() < 0.85) for (let i = 0; i < n; i++) add(2, [sx, sy + i * 1.75, sz], [3.2, 1.6, 0.3], sc, Math.floor(r() * 8) / 8);
      if (r() < 0.5) add(2, [face - side * 0.2, 5.6, z + w / 2], [0.3, 1.8, 3.8], neon[Math.floor(r() * neon.length)], Math.floor(r() * 8) / 8);
      z += w;
    }
    for (let z = 0; z < LOOP; z += 16) {
      const h = 34 + r() * 34; add(0, [side * (42 + r() * 8), h / 2, z + 8], [18, h, 13], walls[Math.floor(r() * 6)]);
      add(1, [side * 14.4, 0.55, z + 8], [2.4, 1.1, 16.2], C('#6b6480')); add(1, [side * 13, 0.2, z + 8], [1.1, 0.45, 7], C('#6b6480'));
      add(1, [side * 13.7, 2.6, z + 3], [0.12, 4, 0.12], C('#333')); add(3, [side * 13.7, 4.8, z + 3], [0.55, 0.7, 0.55], C('#ffb35a'));
    }
  }
  const atlas = signAtlas();
  const body = `
    varying vec2 vK;uniform sampler2D tSign;
    float shelf(vec2 q,float s){vec2 g=vec2(q.x*2.7,q.y*1.15);float hh=.25+.5*h21(floor(g)+s*31.);vec2 f=fract(g);
      float thing=step(f.y,hh)*smoothstep(.44,.38,abs(f.x-.5)-.12*step(hh*.7,f.y)*-1.);return (1.-.72*thing)*(1.-.75*step(.94,f.y));}
    void main(){
      vec3 n=normalize(vN),c;float side=step(.5,abs(n.x));
      if(vK.x<1.5){
        vec2 q=vec2(side>.5?vT.z:vT.x,vT.y);
        vec3 wall=vCol*(.55+.6*fbm(q*vec2(.5,.35)))*(.8+.35*vn(q*vec2(3.,.4)));
        float up=sat(n.y);
        vec3 amb=mix(vec3(.10,.065,.20),vec3(.05,.07,.19),sat(vW.y/30.))*(.65+.5*up+.3*side);
        float id=floor(vT.z/9.);vec3 spill=mix(vec3(1.,.42,.16),mix(vec3(1.,.12,.32),vec3(.08,.75,.8),h11(id+7.)),h11(id));
        amb+=spill*.62*exp(-abs(vW.y-3.)*.19)*(1.-up*.6);
        c=wall*amb+wall*sparkLight(vW)*.8;
        if(vK.x<.5&&abs(n.y)<.5){
          vec2 cs=vec2(2.3,2.8),g=q/cs,i=floor(g),f=fract(g);
          vec2 fw=fwidth(g)*1.2+.01;float far=sat(1.2-max(fw.x,fw.y)*1.6);
          vec2 e=smoothstep(vec2(.24,.2)-fw,vec2(.24,.2)+fw,f)*(1.-smoothstep(vec2(.76,.78)-fw,vec2(.76,.78)+fw,f));
          float win=e.x*e.y,rn=h21(i+floor(vK.y*97.)),on=step(.56,rn);
          float arch=1.;float bars=step(.045,abs(f.x-.5))*step(.03,abs(f.y-.62));
          float slat=.6+.4*step(.5,fract(f.y*14.));
          vec3 lamp=mix(vec3(1.,.5,.17),vec3(.35,.8,.95),step(.9,h21(i+3.)))*(.55+.9*h21(i+9.))*(1.15-.55*f.y);
          lamp*=.75+.25*smoothstep(.5,.2,abs(f.x-.5));
          vec3 dark=wall*amb*.35*slat;
          c=mix(c,mix(dark,lamp*mix(1.,bars,far)*1.35,on),win*mix(.5,1.,far));
          float shop=step(vT.y,3.8)*step(1.2,vT.y);vec2 sf=vec2(fract(q.x/4.6),0.);
          float open=smoothstep(.06,.1,sf.x)*smoothstep(.94,.9,sf.x)*step(vT.y,3.4);
          float shut=.55+.45*step(.5,fract(vT.y*4.));float so=step(.4,h11(floor(q.x/4.6)+vK.y*50.));
          c=mix(c,mix(wall*amb*shut*.7,mix(vec3(1.,.42,.13),spill,.4)*(.25+.95*smoothstep(1.2,3.4,vT.y))*shelf(q,vK.y),so),shop*open);
        }
      } else if(vK.x<2.5){
        vec2 u=abs(n.x)>.5?vec2(n.x>0.?1.-(vL.z+.5):vL.z+.5,vL.y+.5):vec2(vL.x+.5,vL.y+.5);
        float s=vK.y*8.+.01;vec2 cell=vec2(mod(floor(s),2.),floor(s/2.));
        float g=texture2D(tSign,vec2((u.x+cell.x)*.5,1.-(1.-u.y+cell.y)*.25)).r;
        float fl=h11(floor(vT.z)+vK.y)<.12?.55+.45*step(.3,vn(vec2(uTime*9.,vT.z))):1.;
        c=vCol*.09+(vCol*2.6*g+vec3(1.)*pow(g,3.)*.9)*fl;
      } else c=vCol*3.2;
      gl_FragColor=vec4(fogged(c,vW),1.);}`;
  const cityMat = mat({ attrs: '@vec2 aK;', vary: '', vert: 'vK=aK;', frag: body, uniforms: { tSign: { value: atlas } } });
  cityMat.vertexShader = cityMat.vertexShader.replace('void main(){', 'varying vec2 vK;void main(){');
  scene.add(instanced(new THREE.BoxGeometry(), cityMat, L));

  // Lantern strings above the canal.
  const lan = [], cable = [];
  for (let z = 10; z < LOOP; z += 21) {
    const tilt = (r() - 0.5) * 8, n = 9, sag = 3 + r();
    for (let i = 0; i <= n; i++) {
      const u = i / n * 2 - 1, y = 16.6 - sag * (1 - u * u);
      if (i > 0 && i < n) lan.push({ p: [u * 15, y - 0.75, z + tilt * u], s: [0.62, 0.78, 0.62], c: neon[[0, 1, 3, 1][Math.floor(r() * 4)]] });
      if (i < n) { const v = (i + 1) / n * 2 - 1, y2 = 16.6 - sag * (1 - v * v), dx = (v - u) * 15, dz = tilt * (v - u), dy = y2 - y;
        cable.push({ p: [(u + v) * 7.5, (y + y2) / 2, z + tilt * (u + v) / 2], s: [Math.hypot(dx, dy, dz), 0.05, 0.05], r: [0, -Math.atan2(dz, dx), Math.atan2(dy, dx)] }); }
    }
  }
  scene.add(instanced(new THREE.SphereGeometry(1, q.ssr ? 8 : 14, q.ssr ? 6 : 10), mat({ frag: `void main(){float rib=.75+.25*cos(atan(vL.x,vL.z)*12.);float f=pow(sat(dot(normalize(vN),normalize(cameraPosition-vW))),.7);
    gl_FragColor=vec4(fogged(vCol*rib*(.5+2.1*f)*smoothstep(1.05,.75,abs(vL.y))+vCol*.1,vW),1.);}` }), lan));
  scene.add(instanced(new THREE.BoxGeometry(), mat({ frag: `void main(){gl_FragColor=vec4(fogged(vec3(.02,.015,.05),vW),1.);}` }), cable));

  const w = water(`void main(){${GLASSY}
    vec2 o=n*vec2(.035,.10)*(calm*.8+.25);vec3 R=vec3(0.);
    for(int i=0;i<3;i++){float k=float(i)/2.-.5;R+=refl(o+vec2(n.x*.02,k*.075*(calm+.35)));}R/=3.;
    vec2 g=p*1.1;vec2 id=floor(g);float ph=fract(uTime*.9+h21(id)*7.);vec2 ce=fract(g)-.5-(vec2(h21(id+3.),h21(id+8.))-.5)*.5;
    float ring=smoothstep(.05,.0,abs(length(ce)-ph*.42))*(1.-ph)*smoothstep(60.,10.,dist);
    vec3 c=vec3(.008,.012,.035)+R*mix(.42,.95,fres)+vec3(.35,.32,.55)*ring*.35;
    c+=sparkLight(vW)*(.05+.12*vn(p*3.+uTime));
    gl_FragColor=vec4(fogged(c,vW),1.);}`, q);
  scene.add(w);

  scene.add(particles(Math.round(1500 * q.particles), 0.012, 5, `
    float fall=46.;w.x=(r.x-.5)*46.;w.y=mod(r.y*34.-uTime*fall,34.);w.z=-(mod(r.z*70.-uDist,70.)-8.);
    vec3 dir=normalize(vec3(.05,1.,-uSpeed/fall));w+=dir*uv.y*.62;w.x+=uv.x*S*(1.+.03*max(0.,-w.z));vA=.6;`,
    `gl_FragColor=vec4(vec3(.55,.6,1.)*vA,.26*(1.-abs(vC.x)*.5)*(.5+.5*vC.y));`, { blending: THREE.AdditiveBlending }));

  const obMat = (frag) => mat({ loop: false, attrs: '@float aV;', vert: 'vV=aV;', vary: 'varying float vV;', frag, uniforms: { tSign: { value: atlas } } });
  // Sign tower: a lit Bengali signboard rising from the water.
  const pillar = obMat(`uniform sampler2D tSign;void main(){vec3 n=normalize(vN);vec3 hue=vV<.33?vec3(1.,.16,.3):vV<.66?vec3(1.,.42,.08):vec3(1.,.1,.55);
    vec3 c=vec3(.035,.025,.07)+vec3(.03)*vn(vL.xy*3.);float u=(abs(n.z)>.5?vL.x:vL.z)/2.6+.5;
    float row=floor(vL.y/1.5);vec2 q=vec2(u,fract(vL.y/1.5));
    if(abs(n.y)<.5&&vL.y>1.5&&vL.y<13.5&&u>0.&&u<1.){float s=mod(floor(vV*50.)+row,8.);vec2 cell=vec2(mod(s,2.),floor(s/2.));
      float g=texture2D(tSign,vec2((q.x+cell.x)*.5,1.-(1.-q.y+cell.y)*.25)).r;c+=(hue*2.5+pow(g,3.))*g;}
    float e=max(smoothstep(1.36,1.42,abs(vL.x))*step(.5,abs(n.z)),0.);c+=hue*2.8*e;c+=vec3(.2,.1,.05)*sparkLight(vW);
    gl_FragColor=vec4(fogged(c,vW),1.);}`);
  const bar = obMat(`void main(){vec3 n=normalize(vN);vec3 c=vec3(.10,.055,.15)*(.6+.6*sat(n.y+.4))+vec3(.03,.01,.02);
    float lat=step(.13,abs(fract(vL.x*.5+vL.y*.6)-.5))*step(.13,abs(fract(vL.x*.5-vL.y*.6)-.5));
    if(abs(n.z)>.5&&abs(vL.y)<.55)c=mix(vec3(1.,.36,.1)*1.5,c,lat);
    float b=step(.7,fract(vL.x*.9))*step(abs(abs(vL.y)-.66),.08);c+=vec3(1.,.42,.12)*3.5*b*step(.5,abs(n.z));
    if(n.y<-.5)c+=vec3(1.,.4,.12)*(.4+step(.7,fract(vL.x*.9))*2.);
    gl_FragColor=vec4(fogged(c,vW),1.);}`);
  const tram = obMat(`void main(){vec3 n=normalize(vN);vec3 body=vV<.5?vec3(.55,.09,.07):vec3(.06,.28,.32);float cream=step(.18,vL.y);
    vec3 c=mix(body,vec3(.75,.6,.38),cream)*(.18+.25*sat(n.y))+body*.12;
    vec2 q=abs(n.x)>.5?vec2(vL.z*.8,vL.y):vec2(vL.x*.95+.5,vL.y);
    float win=step(.12,fract(q.x))*step(fract(q.x),.88)*step(-.05,q.y)*step(q.y,.68)*step(abs(n.y),.5);
    c=mix(c,vec3(1.,.62,.26)*1.7,win);
    if(abs(n.z)>.5){float hl=smoothstep(.24,.12,length(vec2(abs(vL.x)-.95,vL.y+.62)));c+=vec3(1.,.75,.4)*4.*hl;}
    if(n.y<-.5)c+=vec3(.1,.8,.9)*1.8*smoothstep(1.3,.2,abs(vL.x));
    c+=vec3(1.,.42,.12)*2.4*step(abs(vL.y+.98),.06)*step(abs(n.y),.5);
    gl_FragColor=vec4(fogged(c,vW),1.);}`);
  const update = obstacleSet(scene, {
    pillar: { geo: boxes([2.85, 14.4, 0.7, 0, 7.2, 0], [0.35, 15.4, 1.0, 0, 7.7, 0], [3.4, 0.7, 2, 0, 0.35, 0]), material: pillar },
    bar: { geo: boxes([32, 1.1, 1.8, 0, 0, 0], [32, 0.18, 2.1, 0, 0.66, 0], [32, 0.18, 2.1, 0, -0.66, 0]), material: bar },
    mover: { geo: boxes([2.8, 2.05, 7, 0, 0, 0], [2.2, 0.25, 6.2, 0, 1.12, 0], [3.0, 0.14, 7.2, 0, -0.98, 0]), material: tram },
    // neon fighter kites: two-colour paper with a glowing rim, like the kites over Kolkata rooftops
    kite: { geo: kiteGeo(), material: obMat(`void main(){vec3 n=normalize(vN);vec3 a=vV<.33?vec3(1.,.16,.3):vV<.66?vec3(1.,.55,.08):vec3(.15,.85,1.);vec3 b=vec3(.98,.92,.8);
      float hf=step(0.,vL.x+vL.y);vec3 c=mix(a,b,hf*.65)*.85;float rim=smoothstep(.72,.86,max(abs(vL.x),abs(vL.y)));c+=a*2.6*rim;
      if(vL.z>.04)c=a*2.2;c+=vec3(.2,.1,.05)*sparkLight(vW);gl_FragColor=vec4(fogged(c,vW),1.);}`) },
    // paper lanterns, lit from inside
    lantern: { geo: lanternGeo(), material: obMat(`void main(){vec3 n=normalize(vN);float rib=smoothstep(.06,.0,abs(fract(atan(vL.x,vL.z)*1.27)-.5)-.44);
      vec3 hue=vV<.5?vec3(1.,.45,.12):vec3(1.,.2,.28);vec3 c=hue*(1.6+.9*sat(dot(n,normalize(cameraPosition-vW))))*(1.-rib*.55);
      if(abs(vL.y)>1.08)c=vec3(.12,.05,.03)+hue*.3;if(vL.y>1.3)c=vec3(.05);gl_FragColor=vec4(fogged(c,vW),1.);}`) },
  }, q);
  return { scene, env, water: w, update, arrange: arranger(scene, q) };
}

/* ================================ WORLD 2: ink scroll valley ================================ */
function rockGeo(seed, [around, tall] = [22, 18]) {
  const g = new THREE.CylinderGeometry(1, 1, 1, around, tall, false).translate(0, 0.5, 0), p = g.attributes.position, r = rng(seed);
  const a = [r() * 9, r() * 9, r() * 9, r() * 9];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), th = Math.atan2(z, x), rad = Math.hypot(x, z);
    let k = 1 + 0.16 * Math.sin(th * 3 + a[0] + y * 2.4) + 0.09 * Math.sin(th * 5 + a[1] - y * 5) + 0.12 * Math.sin(y * 9 + a[2] + Math.sin(th + a[3]) * 1.5);
    k *= (1.12 - 0.42 * y) * Math.pow(Math.max(0, 1 - Math.pow(y, 9)), 0.5) + 0.02;
    p.setXYZ(i, Math.cos(th) * rad * k + Math.sin(y * 3 + a[0]) * 0.14, y, Math.sin(th) * rad * k);
  }
  g.computeVertexNormals(); return g;
}
function treeGeo(seed, pine, leaf) {
  const r = rng(seed), parts = [], tag = (g, v) => { g.deleteAttribute('uv'); if (g.index) g = g.toNonIndexed(); g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1)); parts.push(g); };
  const seg = leaf ? 10 : 5, ring = leaf ? 5 : 3;
  const limb = (pts, w) => {
    const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), g = new THREE.TubeGeometry(c, seg, w, ring), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const u = Math.floor(i / (ring + 1)) / seg, q = c.getPoint(u), k = 1 - u * 0.8; p.setXYZ(i, q.x + (p.getX(i) - q.x) * k, q.y + (p.getY(i) - q.y) * k, q.z + (p.getZ(i) - q.z) * k); }
    tag(g, 0);
  };
  limb([[0, -0.4, 0], [0.3, 1.5, 0.1], [-0.2, 3, 0.2], [0.9, 4.6, 0]], 0.26);
  const tips = [[0.9, 4.8, 0]];
  for (let i = 0; i < 6; i++) { const y = 1.8 + i * 0.5, s = i % 2 ? -1 : 1, l = 1.7 + r() * 1.7, tip = [s * l + 0.3, y + 0.7 + r(), (r() - 0.5) * 2.4]; limb([[0, y, 0.1], [s * l * 0.5, y + 0.2, tip[2] * 0.4], tip], 0.1); tips.push(tip); }
  for (const t of tips) for (let k = 0; k < (pine ? 2 : 3); k++) {
    const g = new THREE.IcosahedronGeometry(1, leaf), s = 0.75 + r() * 0.6;
    if (!leaf) g.attributes.normal.array.set(g.attributes.position.array); // round shading on simple leaves
    g.scale(s * (pine ? 1.5 : 1), s * (pine ? 0.3 : 0.62), s * (pine ? 1.2 : 1)).translate(t[0] + (r() - 0.5) * 1.6, t[1] + (r() - 0.3) * 0.7, t[2] + (r() - 0.5) * 1.3);
    tag(g, 1);
  }
  const g = mergeGeometries(parts); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); return g;
}
function pagodaGeo() {
  const p = [];
  for (let i = 0; i < 3; i++) {
    const s = 1 - i * 0.22, y = i * 1.9;
    p.push(new THREE.BoxGeometry(2.6 * s, 1.5, 2.6 * s).translate(0, y + 0.75, 0));
    const roof = new THREE.ConeGeometry(2.9 * s, 0.95, 4, 3).rotateY(Math.PI / 4).translate(0, y + 1.85, 0), a = roof.attributes.position;
    for (let v = 0; v < a.count; v++) { const e = Math.hypot(a.getX(v), a.getZ(v)) / (2.9 * s); a.setY(v, a.getY(v) + (e > 0.9 ? 0.22 : -e * 0.18)); }
    p.push(roof);
  }
  p.push(new THREE.CylinderGeometry(0.04, 0.12, 1.5, 6).translate(0, 6.6, 0));
  const g = mergeGeometries(p.map((x) => x.toNonIndexed())); g.computeVertexNormals(); return g;
}
export function makeInk(q) {
  const scene = new THREE.Scene(), r = rng(77);
  const env = { fog: C('#e9dcc0'), fogTop: C('#efe4cc'), den: thick(0.0074, q), sun: new THREE.Vector3(-0.55, 0.62, 0.45).normalize(), world: 1 };
  scene.add(sky(`
    float ridge(float x,float s){return fbm(vec2(x,s))*.75+.25*pow(vn(vec2(x*1.7,s+4.)),3.);}
    void main(){vec3 d=normalize(vD);float a=atan(d.x,-d.z)+uDist*.00004,y=d.y;
      vec3 paper=vec3(.80,.70,.50);vec3 c=paper*(1.02-.18*y);c*=.94+.1*fbm(vec2(a*3.,y*9.));
      vec2 sp=vec2(a-uDist*.00004-.17,y-.29);float sun=smoothstep(.083,.079,length(sp)+(.004*vn(sp*90.)));
      c=mix(c,vec3(.74,.115,.05)*(.9+.2*vn(sp*40.)),sun*.93);
      for(int i=0;i<4;i++){float f=float(i);float hh=(.40-.075*f)*ridge(a*(1.9+f*.9)+f*13.+uDist*.00006*f,f*7.1)-.02*f;
        hh+=.012*vn(vec2(a*60.,f))+.006*vn(vec2(a*160.,f));
        float m=smoothstep(.004,-.004,y-hh);float dep=sat((hh-y)/.17);
        vec3 ink=mix(vec3(.45,.47,.44),vec3(.15,.20,.21),f/3.);
        float stroke=.75+.5*vn(vec2(a*70.+y*24.,y*8.+f*9.));
        float wash=(1.-dep)*(.42+.14*f)*stroke+.05;c=mix(c,ink,m*sat(wash));}
      float mist=smoothstep(.13,-.02,y+.05*(fbm(vec2(a*3.+uTime*.01,y*6.))-.5));c=mix(c,vec3(.815,.72,.53),mist);
      gl_FragColor=vec4(c,1.);}`));

  const rockFrag = (extra = '') => `void main(){vec3 n=normalize(vN);
    float th=atan(vL.z,vL.x);vec2 q=vec2(th*3.+vT.x*.3,vT.y*.16+vT.z*.05);
    float stroke=fbm(vec2(q.x*2.6+fbm(q*2.)*2.,q.y*1.6)),fine=vn(vec2(q.x*13.+stroke*4.,vT.y*.7));
    float l=dot(n,uSun)*.5+.5;float tone=l*1.05+(stroke-.5)*.95+(fine-.5)*.26;
    vec3 ink=vec3(.028,.034,.036),mid=vec3(.22,.235,.20),paper=vec3(.74,.645,.455);
    vec3 c=mix(ink,mid,smoothstep(.12,.42,tone));c=mix(c,paper,smoothstep(.42,.86,tone)*.92);
    float moss=smoothstep(.25,.75,n.y+(fbm(vT.xz*.9)-.5)*.9);c=mix(c,vec3(.065,.17,.135)*(.55+l*.9),moss*.78);
    ${extra}
    c+=c*sparkLight(vW)*1.4;gl_FragColor=vec4(fogged(c,vW),1.);}`;
  const bank = [[], [], []], trees = [[], []], pag = [];
  for (const side of [-1, 1]) for (let z = 0; z < LOOP; z += 6.4) {
    const s = 2.6 + r() * 3.4, h = 3 + Math.pow(r(), 1.7) * 21, x = side * (15.5 + s * 0.6 + r() * 5);
    bank[Math.floor(r() * 3)].push({ p: [x, -0.2, z + r() * 3], s: [s, h, s * (0.8 + r() * 0.5)], r: [0, r() * 6, 0] });
    if (r() < 0.8) { const b = 1 + r() * 1.7; bank[Math.floor(r() * 3)].push({ p: [side * (13.2 + r() * 1.5), -0.2, z + r() * 6], s: [b * 1.3, 0.8 + r() * 2, b], r: [0, r() * 6, 0] }); }
    if (r() < 0.62) { const g = 6 + r() * 7; bank[Math.floor(r() * 3)].push({ p: [side * (31 + r() * 24), -0.2, z], s: [g, 24 + r() * 36, g], r: [0, r() * 6, 0] }); }
    if (r() < 0.52) { const red = r() < 0.62, k = 0.9 + r() * 0.8; trees[red ? 0 : 1].push({ p: [side * (13.9 + r() * 2), 0.5, z + r() * 5], s: [k * -side, k, k], r: [0, (r() - 0.5) * 0.7, 0], c: red ? C(r() < 0.75 ? '#c8261a' : '#e2664a') : C('#1f4a3d') }); }
    if (h > 9 && r() < 0.5) trees[1].push({ p: [x, h * 0.93, z], s: [0.75 * -side, 0.75, 0.75], c: C('#23483c') });
    if (r() < 0.055) pag.push({ p: [side * 20, 0, z + 3], s: [2, 2, 2], r: [0, 0.2, 0], c: C('#fff') });
  }
  bank.forEach((list, i) => scene.add(instanced(rockGeo(i + 3, q.rock), mat({ frag: rockFrag() }), list)));
  const treeMat = () => mat({ attrs: '@float aPart;', vary: 'varying float vP;', vert: 'vP=aPart;transformed.x+=sin(uTime*1.3+instanceMatrix[3].z+position.y)*.035*position.y*aPart;', side: THREE.DoubleSide,
    frag: `void main(){vec3 c;vec3 n=normalize(vN);if(vP<.5){c=vec3(.035,.028,.025)*(1.+2.*vn(vL.xy*vec2(9.,3.)));}
      else{float s=vn(vL.xy*5.5+vL.z*3.)*.55+vn(vL.xz*11.+vL.y*7.)*.45;if(s<.43)discard;float l=dot(n,uSun)*.5+.5;
        c=vCol*(.42+.95*l)*(.7+.6*s);c=mix(c,vec3(.9,.62,.45),step(.74,s)*.35*step(.3,vCol.r));}
      c+=c*sparkLight(vW)*1.4;gl_FragColor=vec4(fogged(c,vW),1.);}` });
  trees.forEach((list, i) => scene.add(instanced(treeGeo(i + 11, i === 1, q.leaf), treeMat(), list)));
  scene.add(instanced(pagodaGeo(), mat({ frag: `void main(){vec3 n=normalize(vN);float roof=step(1.45,mod(vL.y,1.9))+step(5.6,vL.y);float l=dot(n,uSun)*.5+.5;
    vec3 c=mix(vec3(.62,.13,.07),vec3(.07,.085,.085),sat(roof))*(.45+.8*l);if(roof<.5){float p=step(.8,fract((abs(n.x)>.5?vL.z:vL.x)*1.7+.1));c=mix(mix(vec3(.72,.60,.40),vec3(1.,.72,.35),.4)*(.6+.4*l),c,p);}
    c+=c*sparkLight(vW);gl_FragColor=vec4(fogged(c,vW),1.);}` }), pag));

  const w = water(`void main(){${GLASSY}
    vec2 o=n*vec2(.022,.05)*(calm+.25);vec3 R=vec3(0.);for(int i=0;i<3;i++){float k=float(i)/2.-.5;R+=refl(o+vec2(0.,k*.05*(calm+.3)));}R/=3.;
    vec2 f=vec2(p.x*.16+fbm(p*vec2(.07,.018)+t*.03)*2.2,p.y*.02);
    float line=abs(fract(f.x*1.6+vn(f*4.)*.35)-.5);float w=.5-fwidth(f.x*1.6);float st=smoothstep(w-.055,w,line)*smoothstep(.3,.62,vn(p*vec2(.35,.05)+3.));
    vec3 paper=vec3(.66,.60,.445);vec3 c=mix(paper,R,mix(.52,.86,fres));
    c*=.9+.16*fbm(p*vec2(.12,.03));c=mix(c,vec3(.86,.79,.60),st*.75*smoothstep(120.,30.,dist));
    float dk=smoothstep(.62,.8,fbm(p*vec2(.3,.06)-t*.05));c=mix(c,vec3(.10,.13,.13),dk*.34);
    c+=sparkLight(vW)*.10;gl_FragColor=vec4(fogged(c,vW),1.);}`, q);
  scene.add(w);
  scene.add(particles(Math.round(420 * q.particles), 0.13, 9, `
    float a=uTime*(1.+r.x)+r.y*40.;w.x=(r.x-.5)*44.+sin(a*.6)*1.5;w.y=mod(r.y*20.-uTime*(1.1+r.z),20.);w.z=-(mod(r.z*90.-uDist,90.)-8.);
    vec2 c=mat2(cos(a),-sin(a),sin(a),cos(a))*uv;w+=vec3(c.x*S,c.y*S*.65*cos(a*1.7),c.y*S*.7);vA=r.x;`,
    `if(length(vC*vec2(1.,1.35))>.95)discard;gl_FragColor=vec4(mix(vec3(.62,.07,.04),vec3(.85,.30,.18),vA),.95);`));

  const obMat = (frag, vert = '') => mat({ loop: false, attrs: '@float aV;', vary: 'varying float vV;', vert: 'vV=aV;' + vert, frag });
  const spire = rockGeo(23).scale(1.5, 15.5, 1.5); spire.translate(0, -0.1, 0);
  const koi = new THREE.SphereGeometry(1, 28, 18), kp = koi.attributes.position;
  for (let i = 0; i < kp.count; i++) { const z = kp.getZ(i), t = (z + 1) / 2, taper = 1 - 0.72 * Math.pow(t, 1.6); kp.setXYZ(i, kp.getX(i) * 1.25 * taper, kp.getY(i) * 1.0 * taper, z * 2.7 - 0.6); }
  const fin = (pts) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pts.length * 2), 2)); g.computeVertexNormals(); return g; };
  const koiGeo = mergeGeometries([koi.toNonIndexed(),
    fin([[0, 0.05, 1.7], [0.1, 1.3, 3.7], [0, 0.1, 3.0], [0, 0.05, 1.7], [0, 0.1, 3.0], [-0.1, -1.1, 3.7]]),
    fin([[0, 0.8, -1.4], [0, 1.5, -0.2], [0, 0.45, 1.2]]),
    fin([[0.9, -0.2, -1.6], [2.2, -0.6, -0.4], [0.8, -0.3, -0.5]]), fin([[-0.9, -0.2, -1.6], [-2.2, -0.6, -0.4], [-0.8, -0.3, -0.5]])]);
  koiGeo.computeVertexNormals();
  const update = obstacleSet(scene, {
    pillar: { geo: spire, material: obMat(rockFrag('float band=smoothstep(.35,.15,abs(vT.y-7.5+sin(th*2.)*.25));c=mix(c,vec3(.72,.09,.045),band*.92);')) },
    bar: { geo: boxes([32, 0.75, 1.5, 0, -0.2, 0], [32, 0.14, 0.14, 0, 0.72, 0.75], [32, 0.14, 0.14, 0, 0.72, -0.75], ...Array.from({ length: 17 }, (_, i) => [0.2, 1.3, 1.9, -16 + i * 2, 0.15, 0])),
      material: obMat(`void main(){vec3 n=normalize(vN);float l=dot(n,uSun)*.5+.5;float g=vn(vec2(vL.x*.8,vL.y*9.+vL.z*4.));vec3 c=mix(vec3(.34,.035,.02),vec3(.80,.13,.055),sat(l*.9+g*.4-.1));
        c=mix(c,vec3(.05,.035,.03),step(n.y,-.5)*.75);c+=c*sparkLight(vW);gl_FragColor=vec4(fogged(c,vW),1.);}`) },
    mover: { geo: koiGeo, material: obMat(`void main(){vec3 n=normalize(vN);if(!gl_FrontFacing)n=-n;float l=dot(n,uSun)*.5+.5;
        float pat=fbm(vL.xz*vec2(.9,.75)+vV*30.);vec3 c=mix(vec3(.86,.78,.62),vec3(.82,.14,.045),smoothstep(.44,.5,pat));c=mix(c,vec3(.05,.05,.055),smoothstep(.66,.69,fbm(vL.zx*1.3+vV*70.))*.95);
        vec2 sc=vec2(atan(vL.x,vL.y)*5.,vL.z*4.);float sc1=abs(length(fract(sc+vec2(step(1.,mod(sc.y,2.))*.5,0.))-.5)-.42);c*=.86+.14*smoothstep(0.,.14,sc1);
        c*=.5+.62*l;float eye=length(vec3(abs(vL.x)-.72,vL.y-.28,vL.z+2.35));c=mix(c,vec3(.02),smoothstep(.24,.19,eye));
        c+=c*sparkLight(vW);gl_FragColor=vec4(fogged(c,vW),1.);}`, `float sw=(position.z+3.3)*.16;transformed.x+=sin(uTime*5.+aV*20.-position.z*.9)*sw*.55;`) },
    // rice-paper kites with an ink stroke and a red seal
    kite: { geo: kiteGeo(), material: obMat(`void main(){vec3 n=normalize(vN);float l=dot(n,uSun)*.5+.5;float g=vn(vL.xy*3.+vV*20.);
      vec3 c=mix(vec3(.82,.74,.58),vec3(.93,.87,.72),g)*(.55+.5*l);float stroke=smoothstep(.16,.06,abs(vL.x-vL.y*.3+sin(vL.y*3.+vV*9.)*.15));c=mix(c,vec3(.06,.05,.05),stroke*.85);
      c=mix(c,vec3(.75,.1,.05),smoothstep(.24,.18,length(vL.xy-vec2(-.3,.35))));if(vL.z>.04)c=vec3(.08,.05,.04);c+=c*sparkLight(vW);gl_FragColor=vec4(fogged(c,vW),1.);}`) },
    lantern: { geo: lanternGeo(), material: obMat(`void main(){vec3 n=normalize(vN);float rib=smoothstep(.06,.0,abs(fract(atan(vL.x,vL.z)*1.27)-.5)-.44);
      vec3 c=mix(vec3(.82,.13,.055),vec3(1.,.55,.25),.35+.4*sat(dot(n,normalize(cameraPosition-vW))))*(1.-rib*.5);
      if(abs(vL.y)>1.08)c=vec3(.08,.05,.04);c+=c*sparkLight(vW);gl_FragColor=vec4(fogged(c,vW),1.);}`) },
  }, q);
  update.koi = true; scene.children[scene.children.length - 1].material.side = THREE.DoubleSide;
  return { scene, env, water: w, update, arrange: arranger(scene, q) };
}
