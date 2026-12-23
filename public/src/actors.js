import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, HEAD, VERT, FRAG, mat } from './shaders.js';

/* ---------------- the paper crane ---------------- */
const tri = (pts) => {
  const g = new THREE.BufferGeometry(), uv = [];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
  for (let i = 0; i < pts.length; i++) uv.push(...[[0, 0], [1, 0], [0, 1]][i % 3]);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals(); return g;
};
export function makeCrane(tint = '#ff5a3c', dye = 0) { // dye: how much of the whole crane takes the colour
  const root = new THREE.Group(), inner = new THREE.Group(); root.add(inner);
  const uni = { uGlow: { value: 1 }, uTint: { value: new THREE.Color(tint) }, uHurt: { value: 0 }, uDye: { value: dye }, uFlap: { value: new THREE.Vector3() } };
  const paper = mat({ loop: false, side: THREE.DoubleSide, uniforms: uni, attrs: '@float aTip;@vec2 aWing;uniform vec3 uFlap;', vary: 'varying float vTip;',
    // The whole crane is one mesh. Wings fold here: aWing is (side, 1 for the outer half), uFlap is (inner, outer, sweep).
    vert: `vTip=aTip;if(aWing.x!=0.){vec3 w=transformed;float a,c,s;
      if(aWing.y>.5){a=aWing.x*uFlap.y;c=cos(a);s=sin(a);w.xy=vec2(c*w.x-s*w.y,s*w.x+c*w.y);w.x+=aWing.x*1.15;}
      a=aWing.x*uFlap.x;c=cos(a);s=sin(a);w.xy=vec2(c*w.x-s*w.y,s*w.x+c*w.y);
      a=aWing.x*uFlap.z;c=cos(a);s=sin(a);w.xz=vec2(c*w.x+s*w.z,c*w.z-s*w.x);transformed=w+vec3(aWing.x*.12,.12,0.);}`,
    frag: `uniform float uGlow,uHurt,uDye;uniform vec3 uTint;void main(){
      vec3 n=normalize(cross(dFdx(vW),dFdy(vW)));vec3 V=normalize(cameraPosition-vW);if(dot(n,V)<0.)n=-n;
      float e=min(min(vUv2.x,vUv2.y),1.-vUv2.x-vUv2.y);float crease=smoothstep(.035,.0,e);
      vec3 base=mix(mix(vec3(.86,.80,.70),uTint,uDye),uTint,smoothstep(.52,.6,vTip));
      vec2 w=vL.xz*5.;float wave=abs(length(vec2(fract(w.x+step(1.,mod(w.y,2.))*.5)-.5,fract(w.y)))-.55);
      base=mix(base,mix(uTint,vec3(1.,.75,.4),.3),smoothstep(.09,.04,wave)*step(.1,vTip)*step(vTip,.52)*.55);
      float l=dot(n,uSun)*.5+.5;vec3 c;
      float belly=exp(-dot(vL,vL)*1.5)*uGlow;
      if(uWorld<.5){c=base*(vec3(.24,.21,.38)+vec3(.46,.40,.55)*l);c+=base*vec3(1.,.42,.14)*(.10+.5*belly+.16*uGlow*exp(-abs(vL.x)*.8));c+=vec3(.5,.35,.75)*pow(1.-abs(dot(n,V)),3.)*.4;}
      else{c=base*(.50+.52*l)+vec3(.55,.22,.04)*belly*.45;}
      c=mix(c,c*.45,crease*.55);c+=base*sparkLight(vW)*.35;c=mix(c,vec3(.9,.08,.04),uHurt*.6);
      gl_FragColor=vec4(c,1.);}` });
  const parts = [], part = (pts, tip, wing = [0, 0]) => { const g = tri(pts); g.setAttribute('aTip', new THREE.Float32BufferAttribute(pts.map((p, i) => (Array.isArray(tip) ? tip[i] : tip)), 1)); g.setAttribute('aWing', new THREE.Float32BufferAttribute(pts.flatMap(() => wing), 2)); parts.push(g); };
  const N = [0, 0, -1], T = [0, 0.08, 1], B = [0, -0.42, 0.05], P = [0, 0.26, 0], L = [-0.36, 0, 0], R = [0.36, 0, 0];
  part([N, P, L, N, R, P, T, L, P, T, P, R, N, L, B, N, B, R, T, B, L, T, R, B], 0);
  const h1 = [0, 0.95, -1.62], hw = 0.1;
  part([[-hw * 1.6, 0.02, -0.72], [hw * 1.6, 0.02, -0.72], h1, [-hw * 1.6, 0.02, -0.72], h1, [0, -0.1, -1.02], [hw * 1.6, 0.02, -0.72], [0, -0.1, -1.02], h1], 0);
  part([h1, [-0.07, 0.78, -1.5], [0, 0.66, -2.12], h1, [0, 0.66, -2.12], [0.07, 0.78, -1.5]], 1);
  part([[-0.17, 0.05, 0.72], [0.17, 0.05, 0.72], [0, 0.95, 1.95], [0, -0.12, 0.95], [-0.17, 0.05, 0.72], [0, 0.95, 1.95], [0.17, 0.05, 0.72], [0, -0.12, 0.95], [0, 0.95, 1.95]], [0, 0, 1, 0, 0, 1, 0, 0, 1]);
  for (const s of [-1, 1]) {
    const A = [0, 0, -0.72], Bk = [0, 0, 0.62], Cf = [s * 1.15, 0, -0.5], D = [s * 1.15, 0, 0.72];
    part([A, Bk, Cf, Bk, D, Cf], [0.15, 0.15, 0.35, 0.15, 0.35, 0.35], [s, 0]);
    part([[0, 0, -0.5], [0, 0, 0.72], [s * 1.6, 0, 0.62]], [0.35, 0.35, 1.05], [s, 1]);
  }
  const whole = new THREE.Mesh(mergeGeometries(parts), paper); whole.frustumCulled = false; inner.add(whole);
  root.scale.setScalar(1.05);
  let ph = 0, amp = 0.3;
  return {
    root, uni, paper,
    pose(p, dt, idle = 0) {
      const want = p.stun > 0 ? 0.75 : p.hold ? 0.5 : 0.1; amp += (want - amp) * Math.min(1, dt * 5);
      ph += dt * (p.stun > 0 ? 24 : p.hold ? 11 : 3.2);
      const up = p.hold ? 0.12 : 0.24;
      uni.uFlap.value.set(up + Math.sin(ph) * amp, -0.18 + Math.sin(ph - 1.1) * amp * 0.9, p.hold ? -0.16 : 0);
      const spin = p.roll > 0 ? (1 - Math.pow(1 - (0.5 - p.roll) / 0.5, 2)) * Math.PI * 2 * (p.rollX > 0 ? -1 : 1) : 0;
      inner.rotation.set(-0.34 + Math.max(-0.6, Math.min(0.6, p.vy * 0.032)) + (p.stun > 0 ? Math.sin(ph) * 0.25 : 0), -p.vx * 0.014, -p.vx * 0.042 + spin + idle);
      root.visible = true;
      inner.position.y = Math.sin(ph) * -0.08 * amp * 2;
      uni.uGlow.value += ((0.12 + p.light * 1.05) - uni.uGlow.value) * Math.min(1, dt * 6);
      uni.uHurt.value = p.stun > 0 ? 0.5 + 0.5 * Math.sin(ph * 1.5) : 0;
    },
  };
}

/* ---------------- glows and ribbons: light in the city, ink and gold on paper ---------------- */
const BLEND = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, side: THREE.DoubleSide };

export function makeGlows(max = 260) {
  const geo = new THREE.PlaneGeometry(2, 2), a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4), c = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
  geo.setAttribute('aP', a); geo.setAttribute('aC', c);
  const m = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({ uniforms: U, ...BLEND,
    vertexShader: `${VERT}attribute vec4 aP,aC;varying vec2 vC;varying vec4 vK;void main(){vC=position.xy;vK=aC;vec4 v=viewMatrix*vec4(bend(aP.xyz),1.);v.xy+=position.xy*aP.w;gl_Position=projectionMatrix*v;}`,
    fragmentShader: `${HEAD}varying vec2 vC;varying vec4 vK;void main(){float r=length(vC);if(r>1.)discard;
      float star=vK.a;float core=smoothstep(.24,.05,r),halo=pow(max(1.-r,0.),2.6);
      float rays=(exp(-abs(vC.x)*26.)*exp(-abs(vC.y)*3.4)+exp(-abs(vC.y)*26.)*exp(-abs(vC.x)*3.4))*(1.-r);
      vec3 c=vK.rgb*(halo*.62+core*1.6)+vec3(1.,.93,.75)*core*1.2*star+vK.rgb*rays*2.4*star;float al=0.;
      if(uWorld>.5){float disc=smoothstep(.27,.23,r);al=sat2(disc+halo*.42+rays*star);c=mix(vK.rgb*vec3(.95,.62,.40),vec3(1.25,.92,.45),core)*al;}
      gl_FragColor=vec4(c,al);}`.replace('void main', 'float sat2(float x){return clamp(x,0.,1.);}void main') }), max);
  const id = new THREE.Matrix4(); for (let i = 0; i < max; i++) m.setMatrixAt(i, id);
  m.frustumCulled = false; m.renderOrder = 8; m.count = 0;
  return {
    mesh: m, begin() { m.count = 0; },
    add(x, y, z, size, col, k = 1, star = 0) { const i = m.count; if (i >= max) return; a.setXYZW(i, x, y, z, size); c.setXYZW(i, col.r * k, col.g * k, col.b * k, star); m.count++; },
    end() { a.needsUpdate = c.needsUpdate = true; },
  };
}
export function makeRibbon(len, width, col, inkCol) {
  const n = len, pos = new Float32Array(n * 6), uv = new Float32Array(n * 4), idx = [];
  for (let i = 0; i < n; i++) { uv.set([i / (n - 1), -1, i / (n - 1), 1], i * 4); if (i < n - 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
  const uni = { ...U, uC: { value: new THREE.Color(col) }, uK: { value: new THREE.Color(inkCol) }, uA: { value: 1 } };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: uni, ...BLEND,
    vertexShader: `${VERT}varying vec2 vC;varying float vF;void main(){vC=uv;vF=smoothstep(6.5,1.5,position.z);gl_Position=projectionMatrix*viewMatrix*vec4(bend(position),1.);}`,
    fragmentShader: `${FRAG}uniform vec3 uC,uK;uniform float uA;varying vec2 vC;varying float vF;void main(){float e=clamp(1.-abs(vC.y),0.,1.),t=clamp(1.-vC.x,0.,1.)*clamp(vF,0.,1.);
      vec3 c=uC*pow(e,1.6)*t*t*.9*uA+vec3(1.,.8,.5)*pow(e,7.)*t*t*t*.5*uA;float al=0.;
      if(uWorld>.5){float b=vn(vec2(vC.y*9.,vC.x*5.-uTime*2.))*.65+vn(vec2(vC.y*23.,vC.x*8.-uTime*4.))*.35;float dry=1.-t;al=smoothstep(0.,.16,e*.9+.12-dry*.75-(b-.3)*(.35+dry))*sqrt(t)*uA*.6;c=uK*al;}
      gl_FragColor=vec4(c,al);}` }));
  mesh.frustumCulled = false; mesh.renderOrder = 7;
  const hist = [];
  return {
    mesh, uni, clear() { hist.length = 0; },
    // points are stored in track space so the ribbon stretches with speed
    update(x, y, d, camD, cam) {
      if (!hist.length || d - hist[0].d > 0.55 || d < hist[0].d) { hist.unshift({ x, y, d }); if (hist.length > n) hist.pop(); } else { hist[0].x = x; hist[0].y = y; hist[0].d = d; }
      for (let i = 0; i < n; i++) {
        const h = hist[Math.min(i, hist.length - 1)], q = hist[Math.min(i + 1, hist.length - 1)], w = width * (1 - i / n * 0.7);
        // widen across the direction of travel as the camera sees it
        const z = -(h.d - camD), dx = h.x - cam.x, dy = h.y - cam.y, dz = z - cam.z, tx = q.x - h.x, ty = q.y - h.y, tz = h.d - q.d || 1;
        let nx = ty * dz - tz * dy, ny = tz * dx - tx * dz, nz = tx * dy - ty * dx; const l = Math.hypot(nx, ny, nz) || 1; nx *= w / l; ny *= w / l; nz *= w / l;
        const j = i * 6; pos[j] = h.x - nx; pos[j + 1] = h.y - ny; pos[j + 2] = z - nz; pos[j + 3] = h.x + nx; pos[j + 4] = h.y + ny; pos[j + 5] = z + nz;
      }
      g.attributes.position.needsUpdate = true;
    },
  };
}
