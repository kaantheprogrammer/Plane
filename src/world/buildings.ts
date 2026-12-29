// OpenStreetMap 3B binaları (OpenFreeMap vektör karoları) + gece sokak ışıkları.
import * as THREE from 'three';
import { Anchor, D2R, tileX, tileY } from './geo';
import type { Terrain } from './terrain';
import { patchMaterial, shared } from './atmosphere';
import { lightMaterial } from './airports';

interface BT { g: THREE.Group | null; c: number[] | null; used: number }
export class Buildings {
  group = new THREE.Group(); radius = 6500; enabled = true; private tiles = new Map<string, BT>(); private busy = 0; private av = -1; private frame = 0; private mat: THREE.Material; private lmat = lightMaterial(0.5);
  constructor(private anchor: Anchor, private terrain: Terrain) {
    this.group.matrixAutoUpdate = false; const m = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.mat = patchMaterial(m, 'building', (s) => {
      Object.assign(s.uniforms, shared); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vB; varying vec3 vBN;').replace('#include <fog_vertex>', 'vB=uv; vBN=mat3(modelMatrix)*normal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vB; varying vec3 vBN; uniform vec3 uAmb,uHorizon; uniform float uNight; float bh(vec2 p){ p=fract(p*vec2(123.34,345.45)); p+=dot(p,p+34.345); return fract(p.x*p.y); }`)
        .replace('#include <color_fragment>', `vec3 wallc=vColor.rgb*vec3(0.62,0.58,0.52); vec3 glow=vec3(0.0); float glass=0.0; if(vB.x>-0.5){ vec2 c=vec2(vB.x/3.1,(vB.y-4.0)/3.25); vec2 id=floor(c), f=fract(c); float fw=max(fwidth(c.x),fwidth(c.y)); float win=smoothstep(0.2-fw,0.2+fw,f.x)*(1.0-smoothstep(0.8-fw,0.8+fw,f.x))*smoothstep(0.28-fw,0.28+fw,f.y)*(1.0-smoothstep(0.82-fw,0.82+fw,f.y))*step(0.0,c.y); float far=smoothstep(0.35,0.9,fw); win=mix(win,0.30*step(0.0,c.y),far); glass=win; float r=bh(id+floor(vColor.rg*97.0)); wallc=mix(wallc,vec3(0.045,0.055,0.07),win*0.86); wallc*=mix(0.62,1.0,smoothstep(2.0,10.0,vB.y)); float lit=mix(step(0.66,r),0.3,far); glow=mix(vec3(1.0,0.66,0.32),vec3(0.85,0.92,1.0),step(0.9,bh(id*1.7)))*lit*win*uNight*(0.05+0.09*bh(id+3.3)); } else { wallc=vColor.rgb*mix(vec3(0.42,0.40,0.38),vec3(0.46,0.24,0.17),step(0.45,vB.y)*0.55); } diffuseColor.rgb=wallc;`)
        .replace('#include <opaque_fragment>', `outgoingLight+=diffuseColor.rgb*uAmb*0.3183*(0.6+0.4*vBN.y)+glow+glass*uHorizon*0.10;\n#include <opaque_fragment>`);
    });
  }
  update(lat: number, lon: number, agl: number, vh: number) {
    this.frame++; this.lmat.uniforms.uH.value = vh; this.group.visible = this.enabled;
    if (this.av !== this.anchor.version) { this.av = this.anchor.version; for (const t of this.tiles.values()) if (t.g) { this.anchor.matrix(t.c!, t.g.matrix); t.g.updateMatrixWorld(true); } }
    if (this.frame % 15 || !this.enabled || Math.abs(lat) > 80 * D2R) return; const z = 14, fx = tileX(lon, z), fy = tileY(lat, z), size = (40075016 * Math.cos(lat)) / 2 ** z, r = agl > 5000 ? 0 : this.radius / size, list: [number, number, number][] = [];
    for (let y = Math.floor(fy - r); y <= fy + r; y++) for (let x = Math.floor(fx - r); x <= fx + r; x++) { const d = Math.hypot(x + 0.5 - fx, y + 0.5 - fy); if (d < r + 0.5) list.push([d, x, y]); }
    list.sort((a, b) => a[0] - b[0]); for (const [, x, y] of list) { const k = `${x}/${y}`, t = this.tiles.get(k); if (t) t.used = this.frame; else if (this.busy < 2) { this.busy++; const n: BT = { g: null, c: null, used: this.frame }; this.tiles.set(k, n); void this.terrain.buildings(x, y).then((m) => { this.busy--; if (this.tiles.get(k) === n) this.add(n, m); }); } }
    for (const [k, t] of this.tiles) if (this.frame - t.used > 900) { if (t.g) { this.group.remove(t.g); t.g.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); } this.tiles.delete(k); }
  }
  clear() { for (const t of this.tiles.values()) if (t.g) { this.group.remove(t.g); t.g.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); } this.tiles.clear(); }
  get count() { return this.tiles.size; }
  private add(t: BT, m: any) {
    if (!m.center) return; const g = new THREE.Group(); g.matrixAutoUpdate = false; t.c = m.center; t.g = g;
    if (m.n) { const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.BufferAttribute(m.pos, 3)); b.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3)); b.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2)); b.setAttribute('color', new THREE.BufferAttribute(m.col, 3)); b.setIndex(new THREE.BufferAttribute(m.idx, 1)); b.computeBoundingSphere(); const k = new THREE.Mesh(b, this.mat); k.renderOrder = 2; g.add(k); }
    if (m.lp.length) { const n = m.lc.length, b = new THREE.BufferGeometry(), col = new Float32Array(n * 3), dir = new Float32Array(n * 3); for (let i = 0; i < n; i++) col.set(m.lc[i] > 0.8 ? [1, 0.72, 0.4] : [1, 0.62, 0.3], i * 3); b.setAttribute('position', new THREE.BufferAttribute(m.lp, 3)); b.setAttribute('aCol', new THREE.BufferAttribute(col, 3)); b.setAttribute('aSize', new THREE.BufferAttribute(m.lc, 1)); b.setAttribute('aDir', new THREE.BufferAttribute(dir, 3)); b.computeBoundingSphere(); const p = new THREE.Points(b, this.lmat); p.renderOrder = 5; p.onBeforeRender = () => undefined; p.name = 'street'; g.add(p); }
    this.anchor.matrix(m.center, g.matrix); this.group.add(g); g.updateMatrixWorld(true);
  }
  setNight(n: number) { for (const t of this.tiles.values()) t.g?.children.forEach((c) => { if (c.name === 'street') c.visible = n > 0.25; }); }
}
