import * as THREE from 'three';
import { U, NOISE } from './shaders.js';

const FS = `varying vec2 v;void main(){v=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`;
const HF = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };

export class Painter {
  constructor(renderer, q) {
    this.r = renderer; this.q = q;
    this.fsScene = new THREE.Scene(); this.fsCam = new THREE.Camera();
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.tri = new THREE.Mesh(g); this.tri.frustumCulled = false; this.fsScene.add(this.tri);
    const M = (uniforms, frag) => new THREE.ShaderMaterial({ uniforms: { tNoise: U.tNoise, ...uniforms }, defines: { LINES: q.lines ? 1 : 0 }, vertexShader: FS, fragmentShader: `varying vec2 v;${NOISE}${frag}`, depthTest: false, depthWrite: false });
    const t = () => ({ value: null }), v2 = () => ({ value: new THREE.Vector2() });
    // Joins the two worlds: ink outlines, paper grain and the burning edge between them.
    this.mix = M({ tA: t(), tB: t(), dA: t(), dB: t(), wA: { value: 0 }, wB: { value: 1 }, uM: { value: 0 }, uC: v2(), px: v2(), asp: { value: 1 }, uTime: U.uTime, nf: v2() }, `
      uniform sampler2D tA,tB,dA,dB;uniform float wA,wB,uM,asp,uTime;uniform vec2 uC,px,nf;
      float lin(float d){return nf.x*nf.y/(nf.y-d*(nf.y-nf.x));}
      vec3 world(sampler2D t,sampler2D dt,float w,vec2 u){
        vec3 c=texture2D(t,u).rgb;
        #if LINES
        if(w>.5){
        vec2 wob=(vec2(vn(u*vec2(asp,1.)*38.),vn(u*vec2(asp,1.)*38.+9.))-.5)*px*2.2;vec2 q=u+wob;
        float d0=texture2D(dt,q).r,z=lin(d0);vec2 o=px*mix(1.7,.8,sat(z/110.));
        float a=texture2D(dt,q+vec2(o.x,0.)).r,b=texture2D(dt,q-vec2(o.x,0.)).r,e=texture2D(dt,q+vec2(0.,o.y)).r,f=texture2D(dt,q-vec2(0.,o.y)).r;
        float lap=max(abs(a+b-2.*d0),abs(e+f-2.*d0))*z/nf.x;float ln=smoothstep(.02,.09,lap)*(1.-smoothstep(45.,130.,z));
        c=mix(c,vec3(.022,.026,.03),ln*(.55+.4*vn(u*vec2(asp,1.)*60.)));
        vec2 g=u*vec2(asp,1.);float fib=vn(g*vec2(420.,90.))*.5+vn(g*vec2(120.,520.))*.5;c*=.93+.13*fib;c*=1.-.10*smoothstep(.5,.75,fbm(g*2.7+4.));}
        #endif
        return c;}
      void main(){vec3 a=world(tA,dA,wA,v);if(uM<=0.){gl_FragColor=vec4(a,1.);return;}
        vec2 p=(v-uC)*vec2(asp,1.);float ang=atan(p.y,p.x);float R=1.25*max(asp,1.);
        float n=fbm(p*5.+uTime*.25)*.42+vn(p*26.)*.05+.08*vn(vec2(ang*7.,uTime));float r=uM*(R+.5);float k=r-length(p)-n*min(1.,uM*4.)-.02;
        vec2 push=normalize(p+1e-4)*exp(-abs(k)*14.)*.035;
        vec3 b=world(tB,dB,wB,v-push);a=world(tA,dA,wA,v-push*.6);
        vec3 c=mix(a,b,smoothstep(0.,.012,k));c=mix(c,vec3(.03,.012,.01),smoothstep(-.10,-.0,k)*(1.-smoothstep(0.,.01,k))*.8);
        float edge=exp(-abs(k-.006)*85.),glow=exp(-abs(k)*17.);c+=(vec3(1.,.72,.3)*4.5*edge+vec3(1.,.28,.05)*.55*glow)*smoothstep(0.,.05,uM);
        gl_FragColor=vec4(c,1.);}`);
    this.bright = M({ t: t(), px: v2() }, `uniform sampler2D t;uniform vec2 px;vec3 s(vec2 o){vec3 c=min(texture2D(t,v+o*px).rgb,vec3(12.));float l=max(c.r,max(c.g,c.b));return c*smoothstep(.85,1.7,l);}
      void main(){gl_FragColor=vec4((s(vec2(-1.))+s(vec2(1.,-1.))+s(vec2(-1.,1.))+s(vec2(1.)))*.25,1.);}`);
    this.down = M({ t: t(), px: v2() }, `uniform sampler2D t;uniform vec2 px;void main(){vec3 c=texture2D(t,v).rgb*4.;c+=texture2D(t,v+px).rgb+texture2D(t,v-px).rgb+texture2D(t,v+px*vec2(1.,-1.)).rgb+texture2D(t,v+px*vec2(-1.,1.)).rgb;gl_FragColor=vec4(c/8.,1.);}`);
    this.up = M({ t: t(), px: v2() }, `uniform sampler2D t;uniform vec2 px;void main(){vec3 c=vec3(0.);c+=texture2D(t,v+px*vec2(-2.,0.)).rgb+texture2D(t,v+px*vec2(2.,0.)).rgb+texture2D(t,v+px*vec2(0.,2.)).rgb+texture2D(t,v+px*vec2(0.,-2.)).rgb;
      c+=2.*(texture2D(t,v+px).rgb+texture2D(t,v-px).rgb+texture2D(t,v+px*vec2(1.,-1.)).rgb+texture2D(t,v+px*vec2(-1.,1.)).rgb);gl_FragColor=vec4(c/12.*.92,1.);}`);
    this.up.blending = THREE.CustomBlending; this.up.blendSrc = this.up.blendDst = THREE.OneFactor; this.up.transparent = true;
    this.final = M({ t: t(), b: t(), uC: v2(), uSpeed: U.uSpeed, uRush: { value: 0 }, uTime: U.uTime, uInk: { value: 0 }, uHit: { value: 0 }, uBloom: { value: 6 / q.bloom[1] }, asp: { value: 1 } }, `
      uniform sampler2D t,b;uniform vec2 uC;uniform float uRush,uTime,uInk,uHit,asp,uBloom;
      void main(){vec2 d=v-uC;float r=length(d*vec2(asp,1.));vec3 c=vec3(0.);float amt=uRush*.085*smoothstep(.16,.95,r);float j=h21(gl_FragCoord.xy+fract(uTime)*61.);
        #if BLUR
        if(amt>.002){for(int i=0;i<5;i++){float k=(float(i)+j)/5.;c+=texture2D(t,v-d*amt*k).rgb;}c/=5.;}else c=texture2D(t,v).rgb;
        #else
        c=texture2D(t,v).rgb;
        #endif
        #if FRINGE
        float ca=(.0012+.006*uHit)*(1.-uInk*.6);c.r=mix(c.r,texture2D(t,v-d*(amt*.5+ca*3.)).r,.55);c.b=mix(c.b,texture2D(t,v-d*(amt*.5-ca*2.)).b,.55);
        #endif
        c+=texture2D(b,v).rgb*uBloom*mix(.26,.11,uInk);
        float a=atan(d.y,d.x);float sl=vn(vec2(a*46.,uTime*7.))*vn(vec2(a*110.,-uTime*11.));sl=smoothstep(.46,.75,sl)*smoothstep(.38,1.,r)*uRush;c=mix(c,mix(c+vec3(.55,.5,.75)*.55,vec3(.05),uInk),sl*mix(.7,.4,uInk));
        c=mix(c,vec3(.7,.04,.02),uHit*smoothstep(.35,1.1,r)*.55);
        c*=1.-mix(.62,.26,uInk)*smoothstep(.45,1.25,r);
        c=mix(c,vec3(1.)-exp(-(c-.8)*5.)*.2,step(.8,c));c=clamp(c,0.,1.);
        c=mix(c*12.92,1.055*pow(max(c,1e-4),vec3(1./2.4))-.055,step(.0031308,c));
        c+=(j-.5)*mix(.035,.022,uInk);gl_FragColor=vec4(c,1.);}`);
    this.final.defines = { BLUR: q.blur ? 1 : 0, FRINGE: q.blur ? 1 : 0 };
    // Phones: a colour format half the size, which matters because phone graphics are short on memory speed.
    this.small = q.tex && renderer.extensions.has('EXT_color_buffer_float') ? { format: THREE.RGBFormat, internalFormat: 'R11F_G11F_B10F' } : {}; this.frame = 0;
    this.vcam = new THREE.PerspectiveCamera(); this.rt = [];
  }
  dispose() { for (const r of this.rt) { r.depthTexture?.dispose(); r.dispose(); } this.rt = []; for (const m of [this.mix, this.bright, this.down, this.up, this.final]) m.dispose(); this.tri.geometry.dispose(); }
  resize(w, h) {
    for (const r of this.rt) { r.depthTexture?.dispose(); r.dispose(); }
    const q = this.q, mk = (a, b, o = {}) => { const r = new THREE.WebGLRenderTarget(Math.max(2, a | 0), Math.max(2, b | 0), { ...HF, ...this.small, ...o }); this.rt.push(r); return r; };
    this.rt = []; this.w = w; this.h = h;
    const depth = () => (q.lines ? { depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) } : {});
    this.A = mk(w, h, { samples: q.msaa, ...depth() });
    this.B = mk(w, h, { samples: q.msaa, ...depth() });
    this.R = q.ssr ? [mk(w >> 2, h >> 2, { depthBuffer: false }), mk(w >> 2, h >> 2, { depthBuffer: false })] : mk(w * q.refl, h * q.refl); this.M = mk(w, h, { depthBuffer: false });
    this.chain = []; for (let i = q.bloom[0]; i < q.bloom[0] + q.bloom[1]; i++) this.chain.push(mk(w >> i, h >> i, { depthBuffer: false }));
    this.mix.uniforms.px.value.set(1 / w, 1 / h).multiplyScalar(Math.max(1, h / 900)); this.mix.uniforms.asp.value = this.final.uniforms.asp.value = w / h;
  }
  pass(m, target, keep) { this.tri.material = m; this.r.autoClear = !keep; this.r.setRenderTarget(target); this.r.render(this.fsScene, this.fsCam); this.r.autoClear = true; }

  renderWorld(W, shared, cam, target) {
    const e = W.env; U.uFog.value.copy(e.fog); U.uFogTop.value.copy(e.fogTop); U.uFogDen.value = e.den; U.uSun.value.copy(e.sun); U.uWorld.value = e.world;
    W.scene.add(shared);
    const u = W.water.material.uniforms;
    if (this.q.ssr) {
      const last = this.R[e.world]; u.tRefl.value = last.texture; u.uReflM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
      this.r.setRenderTarget(target); this.r.render(W.scene, cam);
      this.down.uniforms.t.value = target.texture; this.down.uniforms.px.value.set(1.5 / this.w, 1.5 / this.h); this.pass(this.down, last); return;
    }
    // Mirror the camera below the water to get true reflections.
    const v = this.vcam, dir = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion); cam.getWorldDirection(dir);
    v.position.copy(cam.position); v.position.y *= -1; v.up.set(up.x, -up.y, up.z); v.lookAt(cam.position.x + dir.x, -(cam.position.y + dir.y), cam.position.z + dir.z);
    v.projectionMatrix.copy(cam.projectionMatrix); v.projectionMatrixInverse.copy(cam.projectionMatrixInverse); v.updateMatrixWorld();
    W.water.visible = false; const cut = this.q.far ? W.scene.children.filter((m) => m.userData.near) : []; for (const m of cut) { m.userData.full = m.count; m.count = m.userData.near; }
    this.r.setRenderTarget(this.R); this.r.render(W.scene, v); W.water.visible = true; for (const m of cut) m.count = m.userData.full;
    u.tRefl.value = this.R.texture;
    u.uReflM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);
    this.r.setRenderTarget(target); this.r.render(W.scene, cam);
  }
  // from/to are worlds; m runs 0..1 while the new world spreads out from the crane
  draw(from, to, m, shared, cam, centre, ink, rush, hit) {
    // While the world changes there are two to draw. Weaker devices take turns, one per frame.
    const turn = m > 0 ? this.frame++ : (this.frame = 0), both = m > 0 && !this.q.turns;
    if (both || !m || turn % 2) this.renderWorld(from, shared, cam, this.A);
    const u = this.mix.uniforms; u.tA.value = this.A.texture; u.dA.value = this.A.depthTexture; u.wA.value = from.env.world; u.uM.value = m; u.uC.value.copy(centre); u.nf.value.set(cam.near, cam.far);
    if (both || (m > 0 && turn % 2 === 0)) this.renderWorld(to, shared, cam, this.B);
    u.tB.value = this.B.texture; u.dB.value = this.B.depthTexture; u.wB.value = to.env.world;
    // The city needs no outlines, so outside a world change its picture can be used as it is.
    const pic = m > 0 || (from.env.world && this.q.lines) ? this.M : this.A; if (pic === this.M) this.pass(this.mix, this.M);
    const c = this.chain; this.bright.uniforms.t.value = pic.texture; this.bright.uniforms.px.value.set(this.q.bloom[0] / this.w, this.q.bloom[0] / this.h); this.pass(this.bright, c[0]);
    for (let i = 1; i < c.length; i++) { this.down.uniforms.t.value = c[i - 1].texture; this.down.uniforms.px.value.set(1 / c[i - 1].width, 1 / c[i - 1].height); this.pass(this.down, c[i]); }
    for (let i = c.length - 1; i > 0; i--) { this.up.uniforms.t.value = c[i].texture; this.up.uniforms.px.value.set(0.7 / c[i].width, 0.7 / c[i].height); this.pass(this.up, c[i - 1], true); }
    const f = this.final.uniforms; f.t.value = pic.texture; f.b.value = c[0].texture; f.uC.value.copy(centre); f.uInk.value = ink; f.uRush.value = rush; f.uHit.value = hit;
    this.pass(this.final, null);
  }
}
