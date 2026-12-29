// Küresel arazi: dörtlü ağaç LOD + Esri uydu görüntüsü + AWS/Mapzen yükseklik verisi.
import * as THREE from 'three';
import { Anchor, D2R, ecef, tileLat, tileLon, tileX, tileY } from './geo';
import { flatten, type FlatZone } from './flatten';
import { patchMaterial, shared } from './atmosphere';
import type { Ground, V3 } from '../physics/types';

const N = 32, M = N + 1;
const IMG = (z: number, x: number, y: number) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
const enum S { None, Loading, Ready, Failed }

class Tile {
  state = S.None; mesh: THREE.Mesh | null = null; kids: Tile[] | null = null; used = 0; split = false; drawable = false; radius: number; center: number[]; lo = 0; hi = 0; img: ImageBitmap | null = null; night: THREE.IUniform | null = null; geo: THREE.BufferGeometry | null = null; mc: number[] | null = null; pr = 0;
  constructor(public z: number, public x: number, public y: number) { const a = tileLat(y + 0.5, z), b = tileLon(x + 0.5, z); this.center = ecef(a, b, 0); const c = ecef(tileLat(y, z), tileLon(x, z), 0), d = ecef(tileLat(y + 1, z), tileLon(x + 1, z), 0); this.radius = Math.max(Math.hypot(c[0] - this.center[0], c[1] - this.center[1], c[2] - this.center[2]), Math.hypot(d[0] - this.center[0], d[1] - this.center[1], d[2] - this.center[2])) + (z < 3 ? 3e6 : 0); }
}

export class Terrain {
  group = new THREE.Group(); quality = 1; maxZ = 18; loadedLeaf = 0; wantLeaf = 0; zones: FlatZone[] = [];
  private root = [new Tile(0, 0, 0)]; private workers: Worker[]; private jobs = new Map<number, (m: any) => void>(); private jid = 1; private inflight = 0; private queue: Tile[] = []; private uploads: Tile[] = []; private all = new Set<Tile>(); private frame = 0;
  private index: THREE.BufferAttribute; private uv: THREE.BufferAttribute; private frustum = new THREE.Frustum(); private sph = new THREE.Sphere(); private elev = new Map<string, { d: Float32Array | null; used: number }>(); private blank: THREE.Texture; private dark: THREE.Texture; private av = -1; private mat: THREE.MeshLambertMaterial; private maxAniso = 8;
  constructor(private anchor: Anchor, private renderer: THREE.WebGLRenderer) {
    this.workers = [0, 1].map(() => { const w = new Worker(new URL('./geo.worker.ts', import.meta.url), { type: 'module' }); w.onmessage = (e) => { const f = this.jobs.get(e.data.id); this.jobs.delete(e.data.id); f?.(e.data); }; return w; });
    const idx: number[] = []; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * M + i; idx.push(a, a + M, a + 1, a + 1, a + M, a + M + 1); }
    const edge = (s: number, i: number) => (s === 0 ? i : s === 1 ? (M - 1) * M + i : s === 2 ? i * M : i * M + M - 1); for (let s = 0; s < 4; s++) for (let i = 0; i < N; i++) { const a = edge(s, i), b = edge(s, i + 1), k = M * M + s * M + i; if (s === 0 || s === 3) idx.push(a, b, k, b, k + 1, k); else idx.push(a, k, b, b, k, k + 1); }
    this.index = new THREE.BufferAttribute(new Uint16Array(idx), 1); const uv = new Float32Array((M * M + 4 * M) * 2); for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { uv[(j * M + i) * 2] = i / N; uv[(j * M + i) * 2 + 1] = j / N; } for (let s = 0; s < 4; s++) for (let i = 0; i < M; i++) { const a = edge(s, i), k = M * M + s * M + i; uv[k * 2] = uv[a * 2]; uv[k * 2 + 1] = uv[a * 2 + 1]; } this.uv = new THREE.BufferAttribute(uv, 2);
    this.blank = new THREE.DataTexture(new Uint8Array([70, 84, 60, 255]), 1, 1); this.blank.colorSpace = THREE.SRGBColorSpace; this.blank.needsUpdate = true; this.dark = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); this.dark.needsUpdate = true; this.maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy()); this.mat = new THREE.MeshLambertMaterial(); this.group.matrixAutoUpdate = false;
  }
  private call(msg: any, w = this.jid % this.workers.length, transfer: Transferable[] = []): Promise<any> { const id = this.jid++; return new Promise((ok) => { this.jobs.set(id, ok); this.workers[w].postMessage({ ...msg, id }, transfer); }); }
  buildings(x: number, y: number) { return this.call({ type: 'buildings', x, y }); }
  setZones(z: FlatZone[]) { this.zones = z; for (const w of this.workers) w.postMessage({ type: 'zones', zones: z }); }
  /** Bölge değişince o bölgedeki hazır karoları yeniden üret */
  invalidate(lat: number, lon: number, r: number) { const c = ecef(lat, lon, 0); for (const t of [...this.all]) if (t.z >= 7 && Math.hypot(t.center[0] - c[0], t.center[1] - c[1], t.center[2] - c[2]) < r + t.radius) { this.dispose(t); } }

  // NASA Black Marble (VIIRS) gece ışıkları: z8 karolar, alt karolara uv kaydırmasıyla dağıtılır
  private nights = new Map<string, { t: THREE.Texture | null; w: THREE.IUniform[]; used: number }>();
  private nightTex(t: Tile, u: THREE.IUniform) {
    const s = Math.max(0, t.z - 8), z = t.z - s, x = t.x >> s, y = t.y >> s, k = `${z}/${y}/${x}`; let n = this.nights.get(k);
    if (!n) { const e = n = { t: null as THREE.Texture | null, w: [] as THREE.IUniform[], used: 0 }; this.nights.set(k, e); void fetch(`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/${k}.png`).then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => createImageBitmap(b)).then((b) => { const q = new THREE.Texture(b); q.flipY = false; q.colorSpace = THREE.SRGBColorSpace; q.minFilter = THREE.LinearFilter; q.generateMipmaps = false; q.needsUpdate = true; e.t = q; for (const v of e.w) v.value = q; e.w.length = 0; }).catch(() => undefined); }
    n.used = this.frame; if (n.t) u.value = n.t; else n.w.push(u);
  }
  private makeMat(tex: THREE.Texture, t: Tile) {
    const m = this.mat.clone(); m.map = tex; const s0 = Math.max(0, t.z - 8), sc = 1 / 2 ** s0, uN: THREE.IUniform = t.night = { value: this.dark }, uNuv = { value: new THREE.Vector3((t.x - ((t.x >> s0) << s0)) * sc, (t.y - ((t.y >> s0) << s0)) * sc, sc) }; this.nightTex(t, uN);
    patchMaterial(m, 'terrain', (s) => {
      Object.assign(s.uniforms, shared, { uNTex: uN, uNuv });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aWater; varying float vWater; varying vec3 vWPos; varying vec3 vWN;').replace('#include <fog_vertex>', 'vWater=aWater; vWPos=(modelMatrix*vec4(position,1.0)).xyz; vWN=mat3(modelMatrix)*normal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
uniform vec3 uSunDir,uSunCol,uAmb,uHorizon,uZenith; uniform float uTime,uNight,uCloudCov,uCloudAlt; uniform sampler2D uCloudTex; uniform vec2 uCloudOff,uGeoOff; uniform sampler2D uNTex; uniform vec3 uNuv; varying float vWater; varying vec3 vWPos; varying vec3 vWN;
float h21(vec2 p){ p=fract(p*vec2(123.34,345.45)); p+=dot(p,p+34.345); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float cloudShadow(vec3 p){ if(uCloudCov<0.01||uSunDir.y<0.03) return 1.0; vec2 q=p.xz+uSunDir.xz/uSunDir.y*(uCloudAlt-p.y)+uCloudOff; float d=texture2D(uCloudTex,q/36000.0).r*0.65+texture2D(uCloudTex,q/9000.0).g*0.35; return 1.0-0.62*smoothstep(1.0-uCloudCov,1.0-uCloudCov+0.16,d); }`)
        .replace('#include <map_fragment>', `vec4 tx=texture2D(map,vMapUv); float dist=length(vViewPosition); vec3 bc=tx.rgb;
float lum=dot(bc,vec3(0.3,0.59,0.11)); bc=mix(vec3(lum),bc,0.96)*0.92*pow(max(lum,0.004),-0.2);
float blue=smoothstep(0.0,0.02,tx.b-tx.r*1.08+0.004)*smoothstep(0.075,0.03,lum); vec3 tb=textureLod(map,vMapUv,5.0).rgb, tf=texture2D(map,vMapUv,3.0).rgb; /* ölçüm: 32-64 piksellik ortalamada denizde mavi/kırmızı ≥1.14, kıyı kentlerinde ≤1.07 */ float lb=dot(tb,vec3(0.3,0.59,0.11)), sea=smoothstep(0.31,0.39,vWater)*max(smoothstep(1.06,1.15,tb.b/max(tb.r,0.002)),smoothstep(1.2,1.5,tf.b/max(tf.r,0.002)))*smoothstep(0.5,0.3,lb);
float wat=clamp(max(max(clamp((vWater-0.4)/0.6,0.0,1.0)*smoothstep(0.16,0.05,lb),sea),blue*step(0.9985,normalize(vWN).y)*smoothstep(0.12,0.24,vWater)),0.0,1.0); bc=mix(bc,mix(tb,vec3(0.008,0.026,0.036),0.6*sea),wat);
if(dist<2600.0){ vec2 g=vWPos.xz; float n=vn(g*0.9)*0.5+vn(g*3.7)*0.3+vn(g*0.17)*0.45; bc*=mix(1.0,0.72+0.45*n,(1.0-wat)*smoothstep(2600.0,300.0,dist)*0.75); }
float zn=1.0-smoothstep(0.02,0.22,vWater); if(zn>0.0){ float l2=dot(bc,vec3(0.3,0.59,0.11)); vec3 q=mix(vec3(l2)*vec3(1.03,1.0,0.95),bc,0.5)*1.25+vec3(0.030,0.034,0.013)*(1.0-smoothstep(0.02,0.07,l2)); bc=mix(bc,q,zn); } /* meydan içi: uydu görüntüsünün yeşil tonunu dengele */
diffuseColor.rgb=bc;`)
        .replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\nfloat cs=cloudShadow(vWPos); reflectedLight.directDiffuse*=cs;')
        .replace('#include <opaque_fragment>', `outgoingLight+=diffuseColor.rgb*uAmb*0.3183*(0.55+0.45*normalize(vWN).y);
if(uNight>0.02){ vec3 nl=texture2D(uNTex,uNuv.xy+vMapUv*uNuv.z).rgb; float b=max(0.0,dot(nl,vec3(0.4,0.4,0.2))-0.012)*(1.0-wat); if(b>0.0002){ float urb=smoothstep(0.03,0.14,lum)*(0.5+1.3*smoothstep(0.0,0.05,lum)*(1.0-smoothstep(0.02,0.09,tx.g-tx.r*0.98)));
  vec2 g=vWPos.xz+uGeoOff; mat2 J=mat2(dFdx(g),dFdy(g)); float fa=max(length(J[0]),length(J[1])), fi=max(min(length(J[0]),length(J[1])),1e-3); float lv=max(0.0,log2(pow(fa,0.55)*pow(fi,0.45)*7.0/42.0)); mat2 Ji=inverse(J+mat2(1e-5,0,0,1e-5)); vec3 sum=vec3(0.0);
  for(int k=0;k<2;k++){ float L=floor(lv)+float(k), wk=k==0?1.0-fract(lv):fract(lv); float cs_=42.0*exp2(L); vec2 c1=g/cs_, i1=floor(c1); vec2 o1=vec2(h21(i1+L*7.0),h21(i1+17.3+L*3.0))*0.7+0.15; vec2 px=Ji*((c1-i1-o1)*cs_); float rad=max(0.85,1.6/fi); float pt=exp(-dot(px,px)/(rad*rad))*step(h21(i1+5.1),(0.07+b*0.62)*(0.2+1.9*vn(g/520.0)*vn(g/2300.0+5.0)*1.5))*min(1.0,1.3/rad); float hh=h21(i1+9.7); sum+=wk*pt*mix(vec3(1.0,0.58,0.25),vec3(0.86,0.93,1.0),step(0.8,hh))*(0.35+1.1*h21(i1+2.2)); }
  float glow=0.0028*(0.5+vn(g/310.0)*vn(g/97.0+3.0)*2.4); vec3 cl=vec3(1.0); float sp=1.0; cl=sum*0.42+vec3(1.0,0.62,0.30)*glow; b=min(b,0.9)*(0.4+b);
  outgoingLight+=cl*sp*urb*b*uNight*1.5; } }
if(wat>0.02){ vec3 V=normalize(cameraPosition-vWPos); vec2 w=vWPos.xz; float t=uTime, fd=1.0/(1.0+dist*0.0009); vec2 w2=mat2(0.8,0.6,-0.6,0.8)*w; vec2 gr=(vec2(vn(w*0.028+vec2(t*0.12,0.0)),vn(w*0.028+vec2(9.1,-t*0.12)))-0.5)*0.035+(vec2(vn(w2*0.105+vec2(t*0.3,2.0)),vn(w2*0.105+vec2(5.7,t*0.26)))-0.5)*0.075+(vec2(vn(w*0.34+t*0.8),vn(w*0.34-t*0.7+5.0))-0.5)*0.10*fd+(vec2(vn(w2*1.05+t*1.6),vn(w2*1.05-t*1.4+3.0))-0.5)*0.07*fd*fd*fd; vec3 Nn=normalize(vec3(gr.x,1.0,gr.y)); float nv=max(dot(Nn,V),0.02), F=0.02+0.98*pow(1.0-nv,5.0); vec3 R=reflect(-V,Nn); R.y=abs(R.y); vec3 sk=mix(uHorizon,uZenith,smoothstep(0.0,0.55,R.y)); vec3 Hh=normalize(V+uSunDir); float a=0.018+0.05*(1.0-fd), nh=max(dot(Nn,Hh),0.0), D=a*a/(3.14159*pow(nh*nh*(a*a-1.0)+1.0,2.0)); vec3 deep=(diffuseColor.rgb*0.55+vec3(0.004,0.013,0.02))*(uSunCol*max(uSunDir.y,0.0)*cs+uAmb)*0.3183; vec3 wc=deep*(1.0-F)+sk*F+uSunCol*cs*min(D*0.25*F/max(nv,0.1),60.0)*step(0.0,uSunDir.y); outgoingLight=mix(outgoingLight,wc,wat); }
#include <opaque_fragment>`);
    });
    return m;
  }

  // ------------------------------------------------------------------- yükleme
  private load(t: Tile) {
    t.state = S.Loading; this.inflight++; let pending = 2; const done = () => { if (--pending) return; this.inflight--; if (t.state === S.Loading) { if (t.geo && t.img) this.uploads.push(t); else { t.state = S.Failed; t.used = this.frame; } } };
    void fetch(IMG(t.z, t.x, t.y)).then(async (r) => { if (!r.ok) throw 0; const b = await r.blob(); if (t.z > 13 && b.size < 2600 && b.size > 2400) throw 0; /* "veri yok" karosu */ t.img = await createImageBitmap(b, { colorSpaceConversion: 'none' }); }).catch(() => undefined).finally(done);
    void this.call({ type: 'mesh', z: t.z, x: t.x, y: t.y }).then((m) => { const g = new THREE.BufferGeometry(); g.setIndex(this.index); g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(m.nor, 4, true)); g.setAttribute('uv', this.uv); g.setAttribute('aWater', new THREE.BufferAttribute(m.wat, 1, true)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), t.radius + m.hi + 50); t.geo = g; t.mc = m.center; t.lo = m.lo; t.hi = m.hi; }).finally(done);
  }
  private upload(t: Tile) {
    if (t.state !== S.Loading) { t.img?.close(); t.geo?.dispose(); return; }
    const tex = new THREE.Texture(t.img!); tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = this.maxAniso; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.needsUpdate = true; this.renderer.initTexture(tex); t.img!.close(); t.img = null;
    const m = new THREE.Mesh(t.geo!, this.makeMat(tex, t)); m.matrixAutoUpdate = false; m.receiveShadow = t.z >= 14; m.visible = false; this.anchor.matrix(t.mc!, m.matrix); m.matrixWorldNeedsUpdate = true; t.mesh = m; t.state = S.Ready; t.used = this.frame; this.group.add(m);
  }
  private dispose(t: Tile) { if (t.mesh) { this.group.remove(t.mesh); const m = t.mesh.material as THREE.MeshLambertMaterial; m.map?.dispose(); m.dispose(); t.geo?.deleteAttribute('uv'); t.geo?.setIndex(null); t.geo?.dispose(); } t.mesh = null; t.geo = null; t.state = S.None; this.all.delete(t); }

  // ------------------------------------------------------------------- LOD seçimi
  update(cam: THREE.PerspectiveCamera, camEcef: number[], height: number) {
    this.frame++;
    if (this.av !== this.anchor.version) { this.av = this.anchor.version; for (const t of this.all) if (t.mesh) { this.anchor.matrix(t.mc!, t.mesh.matrix); t.mesh.matrixWorldNeedsUpdate = true; } }
    for (let i = 0; i < 6 && this.uploads.length; i++) this.upload(this.uploads.shift()!);
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), THREE.WebGLCoordinateSystem, cam.reversedDepth);
    const px = height / (2 * Math.tan((cam.fov * D2R) / 2)), err = 1.45 / this.quality, camR = Math.hypot(camEcef[0], camEcef[1], camEcef[2]), hor = Math.sqrt(Math.max(0, camR * camR - 6.355e6 ** 2)) + 3.2e5;
    this.queue.length = 0; this.wantLeaf = 0; this.loadedLeaf = 0;
    const visit = (t: Tile): void => {
      const d = Math.hypot(camEcef[0] - t.center[0], camEcef[1] - t.center[1], camEcef[2] - t.center[2]), dist = Math.max(30, d - t.radius); t.used = this.frame;
      if (t.z > 3 && dist > hor) { t.split = false; t.drawable = true; t.pr = -1; return; }
      this.anchor.toScene(t.center, this.sph.center); this.sph.radius = t.radius * 1.05 + 1500; const inF = this.frustum.intersectsSphere(this.sph), texel = (40075016 * Math.cos(tileLat(t.y + 0.5, t.z))) / 2 ** t.z / 256;
      t.split = t.z < 3 || (t.z < this.maxZ && (texel / Math.max(dist, 60)) * px > err * (inF ? 1 : 3.5)); t.pr = inF ? 1 : 0.2;
      if (t.split) { t.kids ??= [0, 1, 2, 3].map((k) => new Tile(t.z + 1, t.x * 2 + (k & 1), t.y * 2 + (k >> 1))); let all = true, failed = true; for (const k of t.kids) { visit(k); if (!k.drawable) all = false; if (k.state !== S.Failed) failed = false; } if (failed) { t.split = false; } t.drawable = all || t.state === S.Ready; if (!all) t.split = false; if (t.z % 3 === 0 || !all) this.want(t, t.z % 3 === 0 || t.z > 14 ? dist : dist * 3); }
      else { this.wantLeaf++; if (t.state === S.Ready) this.loadedLeaf++; this.want(t, dist); t.drawable = t.state === S.Ready || (!!t.kids && t.kids.every((k) => k.state === S.Ready)); if (t.state !== S.Ready && t.drawable) { t.split = true; for (const k of t.kids!) { k.used = this.frame; k.split = false; k.drawable = true; } } }
    };
    for (const t of this.all) if (t.mesh) t.mesh.visible = false;
    for (const r of this.root) visit(r);
    const draw = (t: Tile) => { if (t.split && t.kids) for (const k of t.kids) draw(k); else if (t.mesh) t.mesh.visible = true; }; for (const r of this.root) draw(r);
    this.queue.sort((a, b) => a.pr - b.pr); for (const t of this.queue) { if (this.inflight >= 28) break; this.all.add(t); this.load(t); }
    if (this.frame % 120 === 0) this.evict();
  }
  private want(t: Tile, dist: number) { if (t.state === S.None || (t.state === S.Failed && this.frame - t.used > 1800)) { t.pr = dist / (t.pr || 0.2) / (1 + (18 - t.z) * 0.15); this.queue.push(t); } }
  private evict() { const ready = [...this.all].filter((t) => t.state === S.Ready); const cap = 620; if (ready.length > cap) { ready.sort((a, b) => a.used - b.used); for (const t of ready.slice(0, ready.length - cap)) if (this.frame - t.used > 60) this.dispose(t); } if (this.elev.size > 40) for (const [k] of [...this.elev].sort((a, b) => a[1].used - b[1].used).slice(0, this.elev.size - 40)) this.elev.delete(k); }
  get progress() { return this.wantLeaf ? this.loadedLeaf / this.wantLeaf : 0; }
  get stats() { return { tiles: this.all.size, inflight: this.inflight, queue: this.queue.length }; }

  // ------------------------------------------------------------------- fizik için yükseklik
  private grid(z: number, x: number, y: number) { const k = `${z}/${x}/${y}`; let e = this.elev.get(k); if (!e) { e = { d: null, used: this.frame }; this.elev.set(k, e); void this.call({ type: 'elev', z, x, y }).then((m) => { if (m.d) e!.d = m.d; else this.elev.delete(k); }); } e.used = this.frame; return e.d; }
  async preloadElevation(lat: number, lon: number) { const z = 13, x = Math.floor(tileX(lon, z)), y = Math.floor(tileY(lat, z)); for (let n = 0; n < 300; n++) { if (this.grid(z, x, y)) return true; await new Promise((r) => setTimeout(r, 40)); } return false; }
  rawHeight(lat: number, lon: number): number {
    for (const z of [13, 9]) { const fx = tileX(lon, z), fy = tileY(lat, z), x = Math.floor(fx), y = Math.floor(fy), d = this.grid(z, x, y); if (!d) continue; const u = Math.max(0, Math.min(254.999, (fx - x) * 256 - 0.5)), v = Math.max(0, Math.min(254.999, (fy - y) * 256 - 0.5)), i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * 256 + i; return (d[k] * (1 - a) + d[k + 1] * a) * (1 - b) + (d[k + 256] * (1 - a) + d[k + 257] * a) * b; }
    return 0;
  }
  height(lat: number, lon: number) { return flatten(this.zones, lat, lon, Math.max(0, this.rawHeight(lat, lon))); }
  ground(lat: number, lon: number, paved: (lat: number, lon: number) => boolean): Ground {
    const h = this.height(lat, lon), e = 1.2e-6, hn = this.height(lat + e, lon), he = this.height(lat, lon + e / Math.cos(lat)), dn = (hn - h) / (e * 6371000), de = (he - h) / (e * 6371000), l = 1 / Math.hypot(dn, de, 1);
    return { height: h, normal: [-dn * l, -de * l, -l] as V3, paved: paved(lat, lon), water: h <= 0 && this.rawHeight(lat, lon) < -0.5 };
  }
}
