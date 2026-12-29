// Havalimanı veritabanı, pist yüzeyleri (işaretler gölgelendiricide geometrik çizilir) ve pist ışıklandırması.
import * as THREE from 'three';
import { Anchor, D2R, ecef } from './geo';
import { flatten, makeZone, type FlatZone } from './flatten';
import { patchMaterial, shared } from './atmosphere';
import type { IlsTarget } from '../physics/autopilot';
import { FT, clamp } from '../core/util';

const R = 6371000;
export interface RunwayEnd { ident: string; lat: number; lon: number; elev: number; hdg: number; displaced: number; length: number; width: number; airport: Airport; other: RunwayEnd }
export interface Airport { icao: string; iata: string; name: string; city: string; country: string; lat: number; lon: number; elev: number; size: number; ends: RunwayEnd[]; zone: FlatZone; search: string }
type Row = [string, string, string, string, string, number, number, number, number, [string, string, number, number, number, number, number | null, number | null, number, number, number, number][]];
export const norm = (s: string) => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export class AirportDb {
  list: Airport[] = [];
  constructor(rows: Row[]) {
    for (const r of rows) {
      const ap = { icao: r[0], iata: r[1], name: r[2], city: r[3], country: r[4], lat: r[5] * D2R, lon: r[6] * D2R, elev: r[7] * FT, size: r[8], ends: [] as RunwayEnd[], search: norm(`${r[0]} ${r[1]} ${r[2]} ${r[3]}`) } as unknown as Airport;
      for (const w of r[9]) {
        const la = w[2] * D2R, lo = w[3] * D2R, lb = w[4] * D2R, lp = w[5] * D2R, dn = (lb - la) * R, de = (lp - lo) * R * Math.cos((la + lb) / 2), len = Math.hypot(dn, de), h = Math.atan2(de, dn);
        const a = { ident: w[0] || '??', lat: la, lon: lo, elev: (w[6] ?? r[7]) * FT, hdg: (h + Math.PI * 2) % (Math.PI * 2), displaced: w[9], length: len, width: clamp(w[8], 18, 80), airport: ap } as RunwayEnd, b = { ident: w[1] || '??', lat: lb, lon: lp, elev: (w[7] ?? r[7]) * FT, hdg: (h + Math.PI * 3) % (Math.PI * 2), displaced: w[10], length: len, width: a.width, airport: ap } as RunwayEnd;
        a.other = b; b.other = a; ap.ends.push(a, b);
      }
      this.list.push(ap);
    }
  }
  find(icao: string) { return this.list.find((a) => a.icao === icao); }
  near(lat: number, lon: number, dist: number) { const c = Math.cos(lat); return this.list.map((a) => ({ a, d: Math.hypot((a.lat - lat) * R, ((a.lon - lon + Math.PI * 3) % (Math.PI * 2) - Math.PI) * R * c) })).filter((x) => x.d < dist).sort((x, y) => x.d - y.d); }
  search(q: string, n = 30) { const k = norm(q.trim()); if (!k) return []; const sc = (a: Airport) => (a.icao.toLowerCase() === k || a.iata.toLowerCase() === k ? 100 : 0) + (a.search.includes(' ' + k) || a.search.startsWith(k) ? 5 : 0) + a.size * 2 + (a.country === 'TR' ? 3 : 0); return this.list.filter((a) => a.search.includes(k)).sort((a, b) => sc(b) - sc(a)).slice(0, n); }
}
export const zoneOf = (a: Airport) => (a.zone ??= makeZone(a.ends.filter((_, i) => i % 2 === 0).map((e) => ({ a: [e.lat, e.lon, e.elev], b: [e.other.lat, e.other.lon, e.other.elev], w: e.width }))));
/** Pist ucundan ileri/sağ ötelenmiş nokta */
export const along = (e: RunwayEnd, f: number, r = 0) => { const n = f * Math.cos(e.hdg) - r * Math.sin(e.hdg), x = f * Math.sin(e.hdg) + r * Math.cos(e.hdg); return { lat: e.lat + n / R, lon: e.lon + x / (R * Math.cos(e.lat)), elev: e.elev + (e.other.elev - e.elev) * clamp(f / e.length, 0, 1) }; };
export const ilsOf = (e: RunwayEnd): IlsTarget => { const p = along(e, e.displaced); return { lat: p.lat, lon: p.lon, elev: p.elev, hdg: e.hdg, gs: 3 * D2R }; };
/** Sert zemin mi: pist içi, ya da pistten uzakta kalan meydan içi (taksi yolu/apron) */
export function isPaved(list: Airport[], lat: number, lon: number): boolean {
  for (const a of list) {
    const y = (lat - a.lat) * R, x = (lon - a.lon) * R * Math.cos(a.lat); if (Math.abs(x) > 9000 || Math.abs(y) > 9000) continue; let near = 1e9;
    for (let i = 0; i < a.ends.length; i += 2) { const e = a.ends[i], dn = (lat - e.lat) * R, de = (lon - e.lon) * R * Math.cos(e.lat), f = dn * Math.cos(e.hdg) + de * Math.sin(e.hdg), r = Math.abs(-dn * Math.sin(e.hdg) + de * Math.cos(e.hdg)); if (f > -70 && f < e.length + 70) { if (r < e.width / 2 + 8) return true; near = Math.min(near, r); } }
    const z = zoneOf(a); if (near > 85 && near < 1500 && Math.hypot((lat - z.lat) * R, (lon - z.lon) * R * Math.cos(z.lat)) < z.radius - 900) return true;
  }
  return false;
}

// ----------------------------------------------------------------------------- görseller
function identTex(a: string, b: string) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 512; const g = c.getContext('2d')!; g.fillStyle = '#000'; g.fillRect(0, 0, 256, 512); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  [a, b].forEach((id, i) => { const num = id.replace(/\D/g, '') || id, let_ = id.replace(/\d/g, ''), y = i * 256; g.save(); g.translate(128, y); if (let_) { g.save(); g.translate(0, 64); g.scale(1.5, 1); g.font = '900 122px "Arial Narrow",Arial'; g.fillText(num, 0, 6); g.restore(); g.save(); g.translate(0, 192); g.scale(1.5, 1); g.font = '900 122px "Arial Narrow",Arial'; g.fillText(let_, 0, 6); g.restore(); } else { g.translate(0, 128); g.scale(1.15, 1.6); g.font = '900 150px "Arial Narrow",Arial'; g.fillText(num, 0, 8); } g.restore(); });
  const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
}
const RUNWAY_FRAG = /* glsl */ `
float WX,WY; float bw(float x,float a,float b,float w){ w=max(w,1e-4)*0.7; return smoothstep(a-w,a+w,x)*(1.0-smoothstep(b-w,b+w,x)); }
float rh(vec2 p){ p=fract(p*vec2(123.34,345.45)); p+=dot(p,p+34.345); return fract(p.x*p.y); }
float rn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(rh(i),rh(i+vec2(1,0)),f.x),mix(rh(i+vec2(0,1)),rh(i+vec2(1,1)),f.x),f.y); }
float marks(float x,float y,float W,float L,float D,float half_){ float a=abs(x), m=0.0; float t=y-D; if(t<0.0){ float c=bw(a,0.0,0.45,WX)*step(0.5,fract(y/30.0+0.25))*step(0.0,y); float k=mod(y,30.0); m=max(m,c); m=max(m,bw(abs(a-(k-20.0)*0.4),0.0,0.45,WX)*bw(k,20.0,25.0,WY)*step(0.0,y)); m=max(m,bw(t,-3.0,-1.2,WY)*step(a,W*0.5-1.0)); return m; }
  float n=W>=59.0?16.0:W>=44.0?12.0:W>=29.0?8.0:6.0; float pitch=(W*0.5-2.5)/(n*0.5); float s=a-1.2; if(s>0.0) m=max(m,bw(mod(s,pitch),pitch*0.03,pitch*0.55,WX)*bw(t,6.0,36.0,WY)*step(s,pitch*n*0.5-0.2));
  if(L>1500.0){ float aim=L>2400.0?400.0:300.0; m=max(m,bw(a,4.5*W/45.0+2.0,4.5*W/45.0+(L>2400.0?11.0:8.0),WX)*bw(t,aim,aim+(L>2400.0?60.0:45.0),WY));
    for(int i=1;i<=6;i++){ float z=float(i)*150.0; if(abs(z-aim)<40.0||z>L*0.5-D-60.0) continue; float bars=i==1?3.0:i<=3?2.0:1.0; if(i==2) bars=3.0; float q=a-(W*0.1+2.0); m=max(m,bw(mod(q,3.0),0.0,1.8,WX)*step(0.0,q)*step(q,bars*3.0-1.0)*bw(t,z,z+22.5,WY)); } }
  return m; }
`;
export class RunwayMeshes {
  group = new THREE.Group(); private built = new Map<string, { g: THREE.Group; c: number[]; lights: THREE.ShaderMaterial; papi: { e: RunwayEnd; pts: THREE.Points; pos: { lat: number; lon: number; elev: number }[] }[] }>(); private av = -1;
  constructor(private anchor: Anchor) { this.group.matrixAutoUpdate = false; }
  update(near: Airport[], lat: number, lon: number, h: number, vh: number) {
    const want = near.filter((a) => Math.hypot((a.lat - lat) * R, (a.lon - lon) * R * Math.cos(lat)) < 45000).slice(0, 8);
    for (const a of want) if (!this.built.has(a.icao)) this.build(a);
    for (const [k, v] of this.built) if (!want.some((a) => a.icao === k)) { this.group.remove(v.g); v.g.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); this.built.delete(k); }
    if (this.av !== this.anchor.version) { this.av = this.anchor.version; for (const v of this.built.values()) { this.anchor.matrix(v.c, v.g.matrix); v.g.matrixWorldNeedsUpdate = true; } }
    for (const v of this.built.values()) { v.lights.uniforms.uH.value = vh; for (const p of v.papi) { const col = p.pts.geometry.attributes.aCol as THREE.BufferAttribute; p.pos.forEach((q, i) => { const dn = (lat - q.lat) * R, de = (lon - q.lon) * R * Math.cos(q.lat), d = Math.hypot(dn, de), ang = Math.atan2(h - q.elev - (d * d) / (2 * R), d) / D2R, white = clamp((ang - [3.5, 3.17, 2.83, 2.5][i]) / 0.05 + 0.5, 0, 1); col.setXYZ(i, 1, 0.08 + 0.87 * white, 0.04 + 0.8 * white); }); col.needsUpdate = true; } }
  }
  private build(a: Airport) {
    const g = new THREE.Group(); g.matrixAutoUpdate = false; const c = ecef(a.lat, a.lon, a.elev), z = [zoneOf(a)], P: number[] = [], C: number[] = [], S: number[] = [], Dd: number[] = []; const papi: { e: RunwayEnd; pts: THREE.Points; pos: { lat: number; lon: number; elev: number }[] }[] = [];
    const pt = (q: { lat: number; lon: number }, dh: number) => { const e = ecef(q.lat, q.lon, flatten(z, q.lat, q.lon, a.elev) + dh); return [e[0] - c[0], e[1] - c[1], e[2] - c[2]]; };
    const light = (e: RunwayEnd, f: number, r: number, col: number[], size: number, dh = 0.4, dir = 0) => { P.push(...pt(along(e, f, r), dh)); C.push(...col); S.push(size); const o = pt(along(e, 0), 0), q = pt(along(e, -100), 0), l = Math.hypot(q[0] - o[0], q[1] - o[1], q[2] - o[2]); if (dir) Dd.push(((q[0] - o[0]) / l) * dir, ((q[1] - o[1]) / l) * dir, ((q[2] - o[2]) / l) * dir); else Dd.push(0, 0, 0); };
    const W = [1, 0.93, 0.78], Y = [1, 0.62, 0.12], G = [0.1, 1, 0.35], Rd = [1, 0.07, 0.03];
    for (let i = 0; i < a.ends.length; i += 2) {
      const e = a.ends[i], o = e.other, w = e.width, L = e.length, N = Math.max(8, Math.ceil(L / 60)), pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = []; const up = c.map((v) => v / Math.hypot(...c));
      for (let k = 0; k <= N; k++) for (let j = 0; j <= 4; j++) { const f = -4 + ((L + 8) * k) / N, r = (j / 4 - 0.5) * (w + 6); pos.push(...pt(along(e, f, r), 0.02)); nor.push(...up); uv.push(r, f); if (k < N && j < 4) { const q = k * 5 + j; idx.push(q, q + 1, q + 5, q + 1, q + 6, q + 5); } }
      const geo = new THREE.BufferGeometry(); geo.setIndex(idx); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      const m = new THREE.MeshLambertMaterial({ depthWrite: false, side: THREE.DoubleSide }), tex = identTex(e.ident, o.ident), seed = (e.lat * 1e5) % 1;
      patchMaterial(m, 'runway', (s) => {
        Object.assign(s.uniforms, shared, { uDim: { value: new THREE.Vector4(w, L, e.displaced, o.displaced) }, uId: { value: tex }, uSeed: { value: seed } });
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vR;').replace('#include <project_vertex>', '#include <project_vertex>\nvR=uv; { vec3 upv=normalize(normalMatrix*normal); float dl=length(mvPosition.xyz); vec4 q=projectionMatrix*vec4(mvPosition.xyz+upv*clamp(dl*0.0035-0.1,0.0,60.0),1.0); gl_Position.z=q.z/q.w*gl_Position.w; }');
        s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vR; uniform vec4 uDim; uniform sampler2D uId; uniform float uSeed; uniform vec3 uAmb;\n${RUNWAY_FRAG}`).replace('#include <map_fragment>', `
          WX=fwidth(vR.x); WY=fwidth(vR.y); float X=vR.x,Y=vR.y,W=uDim.x,L=uDim.y; float Ym=min(Y,L-Y); bool sB=Y>L*0.5; float x=sB?-X:X; float D=sB?uDim.w:uDim.z; float t=Ym-D;
          float n=rn(vR*vec2(0.35,0.06)+uSeed*50.0)*0.5+rn(vR*2.3)*0.3+rn(vR*11.0)*0.2; vec3 col=mix(vec3(0.075,0.077,0.082),vec3(0.135,0.134,0.13),n); col*=1.0-0.18*bw(mod(X+W*0.5,7.5),0.0,0.12,WX)*step(WX,0.3)-0.12*bw(mod(Y,60.0),0.0,0.2,WY)*step(WY,0.5);
          float rub=exp(-pow((abs(X)-4.2)/3.6,2.0))*smoothstep(60.0,330.0,t)*smoothstep(1150.0,520.0,t); col*=1.0-0.62*rub*(0.75+0.25*rn(vec2(X*3.0,Y*0.02)));
          float mk=max(marks(x,Ym,W,L,D,0.5),bw(abs(X),W*0.5-1.6,W*0.5-0.7,WX)); float cl=bw(abs(X),-1.0,0.45,WX)*step(fract((t-72.0)/50.0),0.6)*step(72.0,t)*step(t,L); mk=max(mk,cl);
          vec2 q=vec2((x+7.5)/15.0,(t-46.0)/20.0); if(q.x>0.0&&q.x<1.0&&q.y>0.0&&q.y<1.0) mk=max(mk,texture2D(uId,vec2(q.x,(sB?0.0:0.5)+q.y*0.5)).r*0.98);
          col=mix(col,vec3(0.74,0.74,0.71)*(0.86+0.14*n)*(1.0-0.55*rub),mk*(0.82+0.18*rn(vR*5.0)));
          float edge=abs(X)-W*0.5; if(edge>0.0||Y<0.0||Y>L) col=vec3(0.10,0.102,0.10)*(0.8+0.4*n); diffuseColor.rgb=col;`)
          .replace('#include <opaque_fragment>', 'outgoingLight+=diffuseColor.rgb*uAmb*0.3183;\n#include <opaque_fragment>');
      });
      const mesh = new THREE.Mesh(geo, m); mesh.receiveShadow = true; mesh.renderOrder = 1; mesh.frustumCulled = false; g.add(mesh);
      // Işıklar: kenar (son 600 m sarı), eksen, eşik, pist sonu, yaklaşma
      for (let f = 0; f <= L; f += 60) for (const sd of [-1, 1]) { light(e, f, sd * (w / 2 + 1.5), L - f < 600 ? Y : W, 1, 0.5, 1); light(e, f, sd * (w / 2 + 1.5), f < 600 ? Y : W, 1, 0.5, -1); }
      if (a.size >= 1 && L > 1900) for (let f = 15; f < L; f += 30) { const cc = (d: number, k: number) => (d < 300 ? Rd : d < 900 ? (k % 2 ? Rd : W) : W); light(e, f, 0.6, cc(L - f, Math.round(f / 30)), 0.55, 0.1, 1); light(e, f, 0.6, cc(f, Math.round(f / 30)), 0.55, 0.1, -1); }
      for (const [q, len] of [[e, L], [o, L]] as [RunwayEnd, number][]) {
        for (let r = -w / 2; r <= w / 2 + 0.1; r += 3) { light(q, q.displaced - 1, r, G, 1.1, 0.3, 1); if (Math.round((r + w / 2) / 3) % 2 === 0) light(q, len + 1, r, Rd, 1, 0.3, 1); }
        if (a.size >= 1 && L > 1700) {
          for (let f = 30; f <= 900; f += 30) for (let r = -2; r <= 2; r++) light(q, q.displaced - f, r * 1.1, W, f > 300 ? 1.3 : 1.1, 1 + f * 0.004, 1);
          for (const f of [150, 300, 450, 600, 750]) for (let r = 5; r <= 9 + f / 40; r += 2.6) for (const sd of [-1, 1]) if (f === 300 || r < 14) light(q, q.displaced - f, sd * r, W, 1.1, 1 + f * 0.004, 1);
          if (L > 2400) { for (let f = 30; f <= 270; f += 30) for (const sd of [-1, 1]) for (let r = 9; r < 13; r += 1.5) light(q, q.displaced - f, sd * r, Rd, 1, 1, 1); for (let f = 30; f <= 900; f += 30) for (const sd of [-1, 1]) for (let r = 9; r < 12; r += 1.5) light(q, q.displaced + f, sd * r, W, 0.6, 0.1, 1); }
        }
        if (L > 1200) { // PAPI: 4 ünite, solda
          const f = q.displaced + 300, ps = [3, 2, 1, 0].map((k) => { const p = along(q, f, -(w / 2 + 15 + k * 9)); return { lat: p.lat, lon: p.lon, elev: flatten(z, p.lat, p.lon, a.elev) + 0.8 }; }).reverse().reverse();
          const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(ps.flatMap((p) => { const v = ecef(p.lat, p.lon, p.elev); return [v[0] - c[0], v[1] - c[1], v[2] - c[2]]; }), 3)); pg.setAttribute('aCol', new THREE.Float32BufferAttribute(new Array(12).fill(1), 3)); pg.setAttribute('aSize', new THREE.Float32BufferAttribute([7, 7, 7, 7], 1)); const s0 = pt(along(q, 0), 0), s1 = pt(along(q, -100), 0), l = Math.hypot(s1[0] - s0[0], s1[1] - s0[1], s1[2] - s0[2]), dir = [(s1[0] - s0[0]) / l, (s1[1] - s0[1]) / l, (s1[2] - s0[2]) / l]; pg.setAttribute('aDir', new THREE.Float32BufferAttribute([...dir, ...dir, ...dir, ...dir], 3));
          papi.push({ e: q, pts: new THREE.Points(pg), pos: ps });
        }
      }
    }
    const mat = lightMaterial(); const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); lg.setAttribute('aCol', new THREE.Float32BufferAttribute(C, 3)); lg.setAttribute('aSize', new THREE.Float32BufferAttribute(S, 1)); lg.setAttribute('aDir', new THREE.Float32BufferAttribute(Dd, 3));
    const pts = new THREE.Points(lg, mat); pts.frustumCulled = false; pts.renderOrder = 5; g.add(pts); for (const p of papi) { p.pts.material = mat; p.pts.frustumCulled = false; p.pts.renderOrder = 5; g.add(p.pts); }
    this.anchor.matrix(c, g.matrix); this.group.add(g); g.updateMatrixWorld(true); this.built.set(a.icao, { g, c, lights: mat, papi }); this.av = -1;
  }
}
/** Nokta ışık malzemesi: yönlü, uzakta kırpışmadan küçülen, gündüz sönük */
export function lightMaterial(scale = 1) {
  return new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uH: { value: 900 }, uNight: shared.uNight, uK: { value: scale } },
    vertexShader: `attribute vec3 aCol; attribute float aSize; attribute vec3 aDir; varying vec3 vC; uniform float uH,uNight,uK; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); float d=length(mv.xyz); vec3 v=-mv.xyz/d; vec3 dr=mat3(modelViewMatrix)*aDir; float k=dot(aDir,aDir)>0.1?smoothstep(-0.02,0.12,dot(dr,v)):1.0; vec4 q=mv; q.xyz*=1.0-clamp(6.0/d,0.0,0.02); gl_Position=projectionMatrix*q; float px=0.5*uH/d*1.6*aSize; float s=clamp(px,2.2,26.0); gl_PointSize=s; float dayK=aSize>5.0?1.0:mix(0.10,1.0,uNight); float att=1.0/(1.0+pow(d/5200.0,1.6)); vC=aCol*k*dayK*uK*att*mix(6.0,2.2,uNight)*aSize/(aSize>5.0?3.5:1.0)*min(1.0,0.35+px/2.2); if(k<0.01) gl_Position=vec4(2.0,2.0,2.0,1.0); }`,
    fragmentShader: `varying vec3 vC; void main(){ float r=length(gl_PointCoord-0.5)*2.0; float a=exp(-r*r*5.0)-0.0067; if(a<0.0) discard; gl_FragColor=vec4(vC*a,1.0); }` });
}
