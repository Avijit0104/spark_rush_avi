import * as THREE from 'three';

// One set of uniforms shared by every material, so switching worlds is just changing these values.
export const U = {
  uTime: { value: 0 }, uDist: { value: 0 }, uBend: { value: 0 }, uWorld: { value: 0 },
  uFog: { value: new THREE.Color() }, uFogTop: { value: new THREE.Color() }, uFogDen: { value: 0.008 },
  uSun: { value: new THREE.Vector3(0, 1, 0) },
  uSpark: { value: new THREE.Vector3() }, uSparkI: { value: 1 }, uSpeed: { value: 0 },
};
export const LOOP = 320; // scenery repeats after this many metres, hidden by fog

export const NOISE = /* glsl */`
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p+7.3;a*=.5;}return s;}
float sat(float x){return clamp(x,0.,1.);}
`;
export const HEAD = /* glsl */`
uniform float uTime,uDist,uBend,uWorld,uFogDen,uSparkI,uSpeed;
uniform vec3 uFog,uFogTop,uSun,uSpark;
`;
export const VERT = /* glsl */`
${HEAD}
vec3 bend(vec3 p){float z=min(p.z,0.);p.x+=uBend*z*z*.00055;return p;}
float wrapZ(float t){return -(mod(t-uDist+34.,${LOOP}.)-34.);}
`;
export const FRAG = /* glsl */`
${HEAD}
${NOISE}
vec3 fogged(vec3 c,vec3 p){
  float d=length(p-cameraPosition)*uFogDen;float f=1.-exp(-d*d);
  if(uWorld>.5) f=max(f,.62*exp(-p.y*.3)*sat(d*1.7));
  return mix(c,mix(uFog,uFogTop,sat(p.y/70.)),f);
}
vec3 sparkLight(vec3 p){float r=length(p-uSpark);return vec3(1.,.55,.18)*uSparkI/(1.+r*r*.035);}
`;

// Material whose instances live on the looping track (instance z = track position).
export function mat({ vert = '', main = 'transformed', frag, loop = true, uniforms = {}, attrs = '', vary = '', ...rest }) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, ...uniforms },
    vertexShader: `${VERT}
      ${NOISE}
      ${attrs.replace(/@/g, 'attribute ')}
      ${vary}
      varying vec3 vW,vN,vL,vT;varying vec2 vUv2;varying vec3 vCol;varying vec3 vS;
      void main(){
        vec3 transformed=position;vUv2=uv;vL=position;vCol=vec3(1.);vS=vec3(1.);
        mat4 M=modelMatrix;
        #ifdef USE_INSTANCING
          M=modelMatrix*instanceMatrix;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vCol=instanceColor;
        #endif
        vS=vec3(length(M[0].xyz),length(M[1].xyz),length(M[2].xyz));
        ${vert}
        vec3 n=normal/(vS*vS);
        vN=normalize(mat3(M)*n);
        vec4 w=M*vec4(${main},1.);
        ${loop ? 'float base=M[3].z;float lz=w.z-base;vT=vec3(w.x,w.y,base+lz);w.z=wrapZ(base)+lz;' : 'vT=vec3(w.x,w.y,w.z-uDist);'}
        w.xyz=bend(w.xyz);vW=w.xyz;
        gl_Position=projectionMatrix*viewMatrix*w;
      }`,
    fragmentShader: `${FRAG}${vary}
      varying vec3 vW,vN,vL,vT;varying vec2 vUv2;varying vec3 vCol;varying vec3 vS;
      ${frag}`,
    ...rest,
  });
}
