// Fiziksel atmosfer (Hillaire 2020 yöntemi): geçirgenlik + çoklu saçılma + gökyüzü + hava perspektifi LUT'ları.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export const SUN_E = 20; // atmosfer dışı güneş aydınlığı (sahne birimi)
export const AERIAL_KM = 160, SLICES = 32;

const COMMON = /* glsl */ `
precision highp float; precision highp sampler2D;
const float PI = 3.14159265359; const float Rg = 6360.0; const float Rt = 6460.0;
uniform float uMie; uniform float uHazeH;
struct Med { vec3 sR; float sM; vec3 ext; };
Med medium(float h){ h=max(h,0.0); float dr=exp(-h/8.0), dm=exp(-h/uHazeH)*uMie, dz=max(0.0,1.0-abs(h-25.0)/15.0); Med m; m.sR=vec3(5.802,13.558,33.1)*1e-3*dr; m.sM=3.996e-3*dm; m.ext=m.sR+vec3(4.44e-3*dm)+vec3(0.650,1.881,0.085)*1e-3*dz; return m; }
float raySphere(vec3 o, vec3 d, float r){ float b=dot(o,d), c=dot(o,o)-r*r, h=b*b-c; if(h<0.0) return -1.0; h=sqrt(h); float t=-b-h; return t>0.0?t:(-b+h>0.0?-b+h:-1.0); }
vec2 transUV(float r, float mu){ float H=sqrt(Rt*Rt-Rg*Rg), rho=sqrt(max(0.0,r*r-Rg*Rg)), d=max(0.0,-r*mu+sqrt(max(0.0,r*r*(mu*mu-1.0)+Rt*Rt))), dmin=Rt-r, dmax=rho+H; return vec2((d-dmin)/(dmax-dmin), rho/H); }
float phR(float c){ return 3.0/(16.0*PI)*(1.0+c*c); }
float phM(float c){ const float g=0.8; float k=3.0/(8.0*PI)*(1.0-g*g)/(2.0+g*g); return k*(1.0+c*c)/pow(1.0+g*g-2.0*g*c,1.5); }
`;
const SCATTER = /* glsl */ `
uniform sampler2D uTrans; uniform sampler2D uMulti; uniform vec3 uSunDir; uniform vec3 uGround;
vec3 sunT(vec3 p){ float r=length(p), mu=dot(p,uSunDir)/r; vec3 t=texture(uTrans,transUV(r,mu)).rgb; float hz=-sqrt(max(0.0,1.0-(Rg/r)*(Rg/r))); return t*smoothstep(hz-0.0045,hz+0.0045,mu); }
vec3 multi(vec3 p){ float r=length(p), mu=dot(p,uSunDir)/r; return texture(uMulti,vec2(0.5+0.5*mu,(r-Rg)/(Rt-Rg))).rgb; }
void march(vec3 o, vec3 d, float tmax, int n, out vec3 L, out vec3 T){
  float c=dot(d,uSunDir), pr=phR(c), pm=phM(c); L=vec3(0.0); T=vec3(1.0); float prev=0.0;
  for(int i=0;i<n;i++){ float t1=(float(i)+1.0)/float(n); t1=t1*t1*tmax; float dt=t1-prev; vec3 p=o+d*(prev+dt*0.5); prev=t1;
    Med m=medium(length(p)-Rg); vec3 st=exp(-m.ext*dt); vec3 S=(m.sR*pr+vec3(m.sM*pm))*sunT(p)+(m.sR+vec3(m.sM))*multi(p); L+=T*(S-S*st)/max(m.ext,vec3(1e-7)); T*=st; } }
`;
const VERT = `out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`;
const mat = (frag: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: `in vec2 vUv; out vec4 o_;\n${frag}`, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
const target = (w: number, h: number) => { const t = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping }); t.texture.colorSpace = THREE.NoColorSpace; return t; };

/** Tüm malzemelerin paylaştığı uniformlar */
export const shared = {
  uAerial: { value: null as THREE.Texture | null }, uRes: { value: new THREE.Vector2(1, 1) }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) },
  uAmb: { value: new THREE.Color(0.2, 0.3, 0.5) }, uHorizon: { value: new THREE.Color(0.5, 0.6, 0.8) }, uZenith: { value: new THREE.Color(0.1, 0.2, 0.5) }, uNight: { value: 0 }, uTime: { value: 0 },
  uCloudTex: { value: null as THREE.Texture | null }, uCloudOff: { value: new THREE.Vector2() }, uGeoOff: { value: new THREE.Vector2() }, uCloudCov: { value: 0 }, uCloudAlt: { value: 1800 },
};
export const GLSL_AERIAL = /* glsl */ `
uniform sampler2D uAerial; uniform vec2 uRes;
vec4 aerialAt(float dist){ vec2 uv=gl_FragCoord.xy/uRes; float w=sqrt(clamp(dist/${(AERIAL_KM * 1000).toFixed(1)},0.0,1.0))*${SLICES}.0; float k=min(1.0,w); w=max(w-1.0,0.0); float a=floor(w), f=w-a; float b=min(a+1.0,${SLICES - 1}.0); vec2 u=vec2(clamp(uv.x,0.016,0.984),uv.y);
  vec4 A=texture2D(uAerial,vec2((a+u.x)/${SLICES}.0,u.y)), B=texture2D(uAerial,vec2((b+u.x)/${SLICES}.0,u.y)); vec4 r=mix(A,B,f); return mix(vec4(0.0,0.0,0.0,1.0),r,k*k); }
`;
/** Malzemeye hava perspektifi (ve isteğe bağlı ek gölgelendirme) ekle */
export function patchMaterial(m: THREE.Material, key: string, extra?: (s: { vertexShader: string; fragmentShader: string; uniforms: Record<string, THREE.IUniform> }) => void) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uAerial: shared.uAerial, uRes: shared.uRes });
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${GLSL_AERIAL}`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>\n{ vec4 ap=aerialAt(length(vViewPosition)); gl_FragColor.rgb=gl_FragColor.rgb*ap.a+ap.rgb; }`);
    extra?.(s as never);
  };
  m.customProgramCacheKey = () => key; return m;
}

export class Atmosphere {
  mie = 1; hazeH = 1.2; sunDir = new THREE.Vector3(0.3, 0.6, 0.4).normalize();
  sky: THREE.Mesh; private skyMat: THREE.ShaderMaterial;
  private trans = target(256, 64); private multi = target(32, 32); skyLut = target(192, 128); private aerial = target(32 * SLICES, 32);
  private q = new FullScreenQuad(); private mT; private mM; private mS; private mA; private dirty = true; private lastMie = -1; private busy = false; private readAt = 0;
  private g = { uMie: { value: 1 }, uHazeH: { value: 1.2 }, uTrans: { value: null as THREE.Texture | null }, uMulti: { value: null as THREE.Texture | null }, uSunDir: { value: this.sunDir }, uGround: { value: new THREE.Vector3(0.12, 0.12, 0.12) }, uCamH: { value: 0.1 }, uInvVP: { value: new THREE.Matrix4() } };
  constructor() {
    const u = this.g;
    this.mT = mat(`${COMMON} void main(){ float H=sqrt(Rt*Rt-Rg*Rg), rho=H*vUv.y, r=sqrt(rho*rho+Rg*Rg), dmin=Rt-r, dmax=rho+H, d=dmin+vUv.x*(dmax-dmin), mu=d==0.0?1.0:clamp((H*H-rho*rho-d*d)/(2.0*r*d),-1.0,1.0); vec3 s=vec3(0.0); for(int i=0;i<40;i++){ float t=(float(i)+0.5)/40.0*d; float rr=sqrt(r*r+t*t+2.0*r*t*mu); s+=medium(rr-Rg).ext; } o_=vec4(exp(-s*d/40.0),1.0); }`, u);
    this.mM = mat(`${COMMON} uniform sampler2D uTrans; uniform vec3 uGround; void main(){ float mu=vUv.x*2.0-1.0, r=Rg+vUv.y*(Rt-Rg)+0.01; vec3 sd=vec3(sqrt(max(0.0,1.0-mu*mu)),mu,0.0), o=vec3(0.0,r,0.0), L2=vec3(0.0), F=vec3(0.0);
      for(int i=0;i<8;i++) for(int j=0;j<8;j++){ float th=2.0*PI*(float(i)+0.5)/8.0, cp=1.0-2.0*(float(j)+0.5)/8.0, sp=sqrt(1.0-cp*cp); vec3 d=vec3(sp*cos(th),cp,sp*sin(th)); float tg=raySphere(o,d,Rg), tt=raySphere(o,d,Rt), tm=tg>0.0?tg:tt; vec3 T=vec3(1.0),L=vec3(0.0),f=vec3(0.0); float dt=tm/20.0;
        for(int k=0;k<20;k++){ vec3 p=o+d*(float(k)+0.5)*dt; float rr=length(p); Med m=medium(rr-Rg); vec3 st=exp(-m.ext*dt), S=m.sR+vec3(m.sM); float ms=dot(p,sd)/rr; float hz=-sqrt(max(0.0,1.0-(Rg/rr)*(Rg/rr))); vec3 sT=texture(uTrans,transUV(rr,ms)).rgb*smoothstep(hz-0.0045,hz+0.0045,ms); vec3 inv=1.0/max(m.ext,vec3(1e-7)); L+=T*(S*sT/(4.0*PI))*(1.0-st)*inv; f+=T*S*(1.0-st)*inv; T*=st; }
        if(tg>0.0){ vec3 p=o+d*tg; float ms=dot(normalize(p),sd); L+=T*texture(uTrans,transUV(Rg+0.01,ms)).rgb*max(0.0,ms)*uGround/PI; } L2+=L/64.0; F+=f/64.0; }
      o_=vec4(L2/(1.0-F),1.0); }`, u);
    this.mS = mat(`${COMMON}${SCATTER} uniform float uCamH; void main(){ float r=Rg+uCamH, hz=acos(clamp(sqrt(r*r-Rg*Rg)/r,-1.0,1.0)), zh=PI-hz; float v=vUv.y, th; if(v>0.5){ float c=(v-0.5)*2.0; th=zh*(1.0-c*c); } else { float c=1.0-v*2.0; th=zh+(PI-zh)*c*c; }
      float az=(vUv.x-0.5)*2.0*PI; vec3 sh=normalize(vec3(uSunDir.x,1e-5,uSunDir.z)); sh.y=0.0; sh=normalize(sh); vec3 rt=vec3(-sh.z,0.0,sh.x); vec3 d=normalize(vec3(0.0,cos(th),0.0)+sin(th)*(sh*cos(az)+rt*sin(az))), o=vec3(0.0,r,0.0); float tg=raySphere(o,d,Rg), tt=raySphere(o,d,Rt), tm=tg>0.0?tg:tt; vec3 L,T; march(o,d,tm,30,L,T); if(tg>0.0){ vec3 p=o+d*tg; float ms=max(0.0,dot(normalize(p),uSunDir)); L+=T*sunT(p*1.00001)*ms*uGround/PI; } o_=vec4(L*${SUN_E.toFixed(1)},1.0); }`, u);
    this.mA = mat(`${COMMON}${SCATTER} uniform float uCamH; uniform mat4 uInvVP; void main(){ float x=vUv.x*${SLICES}.0, s=floor(x); vec2 uv=vec2(x-s,vUv.y); vec4 w=uInvVP*vec4(uv*2.0-1.0,0.5,1.0); vec3 d=normalize(w.xyz/w.w); float f=(s+1.0)/${SLICES}.0, t=f*f*${AERIAL_KM.toFixed(1)}; vec3 o=vec3(0.0,Rg+uCamH,0.0); float tg=raySphere(o,d,Rg-1.0); if(tg>0.0) t=min(t,tg); vec3 L,T; march(o,d,t,8+int(s*0.5),L,T); o_=vec4(L*${SUN_E.toFixed(1)},dot(T,vec3(0.3333))); }`, u);
    this.skyMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { uSky: { value: this.skyLut.texture }, uSunDir: { value: this.sunDir }, uCamH: u.uCamH, uTrans: { value: this.trans.texture }, uDisk: { value: 1 }, uTime: shared.uTime, uMie: u.uMie, uHazeH: u.uHazeH },
      vertexShader: `out vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.0); gl_Position=p; }`,
      fragmentShader: `${COMMON} in vec3 vD; out vec4 o_; uniform sampler2D uSky,uTrans; uniform vec3 uSunDir; uniform float uCamH,uDisk;
        float h31(vec3 p){ p=fract(p*0.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
        void main(){ vec3 d=normalize(vD); float r=Rg+uCamH, zh=PI-acos(clamp(sqrt(r*r-Rg*Rg)/r,-1.0,1.0)), th=acos(clamp(d.y,-1.0,1.0)); float v=th<zh?0.5+0.5*sqrt(max(0.0,1.0-th/zh)):0.5-0.5*sqrt((th-zh)/(PI-zh));
          vec2 sh=normalize(uSunDir.xz+vec2(1e-6)), dh=normalize(d.xz+vec2(1e-6)); float az=atan(dh.y*sh.x-dh.x*sh.y,dot(dh,sh)); vec3 L=texture(uSky,vec2(az/(2.0*PI)+0.5,clamp(v,0.004,0.996))).rgb;
          float c=dot(d,uSunDir); if(th<zh){ vec3 T=texture(uTrans,transUV(r,d.y)).rgb; float disk=smoothstep(0.99998*0.99999,0.999992,c); L+=T*disk*uDisk*3000.0; vec3 q=d*220.0, id=floor(q); float st=h31(id); if(st>0.9965){ vec3 f=fract(q)-0.5; float b=smoothstep(0.32,0.0,length(f))*pow((st-0.9965)/0.0035,3.0); L+=T*vec3(0.9,0.95,1.0)*b*0.07; } float ng=smoothstep(0.05,-0.12,uSunDir.y); L+=ng*(vec3(0.0022,0.0036,0.0080)*(0.35+0.65*T)+vec3(0.0050,0.0040,0.0034)*exp(-max(d.y,0.0)*9.0)); } o_=vec4(L,1.0); }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 24, 16), this.skyMat); this.sky.frustumCulled = false; this.sky.renderOrder = -1000;
    u.uTrans.value = this.trans.texture; u.uMulti.value = this.multi.texture; shared.uAerial.value = this.aerial.texture; shared.uSunDir.value = this.sunDir;
  }
  private pass(r: THREE.WebGLRenderer, m: THREE.Material, t: THREE.WebGLRenderTarget) { this.q.material = m; r.setRenderTarget(t); this.q.render(r); }
  update(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, camH: number) {
    const old = r.getRenderTarget(), u = this.g; u.uMie.value = this.mie; u.uHazeH.value = this.hazeH; u.uCamH.value = Math.max(0.002, camH / 1000);
    if (this.dirty || this.lastMie !== this.mie * 1000 + this.hazeH) { this.pass(r, this.mT, this.trans); this.pass(r, this.mM, this.multi); this.dirty = false; this.lastMie = this.mie * 1000 + this.hazeH; }
    this.pass(r, this.mS, this.skyLut);
    const rot = new THREE.Matrix4().extractRotation(cam.matrixWorld), pr = new THREE.PerspectiveCamera(cam.fov, cam.aspect, 0.1, 10); pr.updateProjectionMatrix(); u.uInvVP.value.multiplyMatrices(rot, pr.projectionMatrixInverse); this.pass(r, this.mA, this.aerial);
    r.setRenderTarget(old);
    // Gökyüzü aydınlığını eşzamansız oku -> ortam ışığı
    const now = performance.now(); if (!this.busy && now - this.readAt > 700) { this.busy = true; this.readAt = now; const W = 192, H = 128, buf = new Uint16Array(W * H * 4); r.readRenderTargetPixelsAsync(this.skyLut, 0, 0, W, H, buf).then(() => this.integrate(buf, W, H, camH / 1000)).catch(() => undefined).finally(() => { this.busy = false; }); }
  }
  private integrate(b: Uint16Array, W: number, H: number, h: number) {
    const f = THREE.DataUtils.fromHalfFloat, r = 6360 + Math.max(0.002, h), zh = Math.PI - Math.acos(Math.sqrt(r * r - 6360 * 6360) / r), E = [0, 0, 0], hz = [0, 0, 0], zn = [0, 0, 0]; let nh = 0, nz = 0;
    for (let j = H / 2; j < H; j += 2) { const c = ((j + 0.5) / H - 0.5) * 2, th = zh * (1 - c * c), dth = zh * 2 * c * (4 / H), w = Math.max(0, Math.cos(th)) * Math.sin(th) * dth; for (let i = 0; i < W; i += 6) { const k = (j * W + i) * 4, d = (Math.PI * 2 * 6) / W; for (let a = 0; a < 3; a++) { const v = f(b[k + a]); E[a] += v * w * d; if (th > 1.35 && th < 1.55) hz[a] += v; if (th < 0.5) zn[a] += v; } if (th > 1.35 && th < 1.55) nh++; if (th < 0.5) nz++; } }
    const gl = E[0] * 0.3 + E[1] * 0.59 + E[2] * 0.11, k = 0.42; /* yerden seken ışık göğün mavisini yumuşatır */ shared.uAmb.value.setRGB((E[0] * (1 - k) + gl * k) * 1.12 + 0.0035, (E[1] * (1 - k) + gl * k) * 1.1 + 0.005, (E[2] * (1 - k) + gl * k) * 1.04 + 0.009); shared.uHorizon.value.setRGB(hz[0] / nh, hz[1] / nh, hz[2] / nh); shared.uZenith.value.setRGB(zn[0] / nz, zn[1] / nz, zn[2] / nz);
  }
  /** Kamera irtifasında güneş ışığının rengi (CPU'da optik derinlik) */
  sunColor(camH: number, out: THREE.Color) {
    const mu = this.sunDir.y, r = 6360 + Math.max(0, camH / 1000), hz = -Math.sqrt(Math.max(0, 1 - (6360 / r) ** 2)), vis = THREE.MathUtils.smoothstep(mu, hz - 0.006, hz + 0.006), d = -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + 6460 * 6460)), t = [0, 0, 0], n = 48;
    for (let i = 0; i < n; i++) { const a = i / n, b = (i + 1) / n, s0 = a * a * d, s1 = b * b * d, s = (s0 + s1) / 2, h = Math.max(0, Math.sqrt(r * r + s * s + 2 * r * s * mu) - 6360), dr = Math.exp(-h / 8), dm = Math.exp(-h / this.hazeH) * this.mie, dz = Math.max(0, 1 - Math.abs(h - 25) / 15), ds = s1 - s0; t[0] += (5.802e-3 * dr + 4.44e-3 * dm + 0.65e-3 * dz) * ds; t[1] += (13.558e-3 * dr + 4.44e-3 * dm + 1.881e-3 * dz) * ds; t[2] += (33.1e-3 * dr + 4.44e-3 * dm + 0.085e-3 * dz) * ds; }
    return out.setRGB(Math.exp(-t[0]) * vis, Math.exp(-t[1]) * vis, Math.exp(-t[2]) * vis);
  }
}
