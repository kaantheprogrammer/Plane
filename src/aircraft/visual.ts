// Uçak görseli: GLB model + rig + ışıklar + art yakıcı alevi + kanat ucu buharı/iz + lastik dumanı.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Rig, type Props, type RigFile } from './rig';
import type { FlightSim } from '../physics/sim';
import type { AircraftDef } from '../physics/types';
import type { Anchor } from '../world/geo';
import { clamp, DEG, lerp, smoothstep } from '../core/util';
import { shared } from '../world/atmosphere';

type V = [number, number, number];
interface Fx { nozzles: V[]; r: number; tips: V; tail: V; beacon: V[]; strobe: V; landing: V[]; exhaust: V[] }
export const FX: Record<string, Fx> = {
  f16: { nozzles: [[0, 0, 5.38]], r: 0.44, tips: [4.8, 0, 1.2], tail: [0, 2.85, 5.92], beacon: [[0, 3.22, 5.2]], strobe: [0, 3.22, 5.2], landing: [[0, -1.25, -3.05]], exhaust: [[0, 0.02, 6]] },
  f15: { nozzles: [[-0.73, 0.08, 8.15], [0.73, 0.08, 8.15]], r: 0.47, tips: [6.3, 0.4, 4.1], tail: [1.76, 3.6, 7.75], beacon: [[-1.76, 3.68, 7.5]], strobe: [1.76, 3.68, 7.5], landing: [[0, -1.1, -3.3]], exhaust: [[-0.73, 0, 8.2], [0.73, 0, 8.2]] },
  f22: { nozzles: [[-0.57, -0.73, 7.2], [0.57, -0.73, 7.2]], r: 0.42, tips: [6.8, -0.64, 3.9], tail: [0, -0.47, 8.02], beacon: [[0, 0.55, 0.5]], strobe: [3.12, 2.6, 5.4], landing: [[0, -1.6, -3.4]], exhaust: [[-0.57, -0.7, 7.4], [0.57, -0.7, 7.4]] },
  a320: { nozzles: [], r: 0, tips: [17.38, 0.75, 2.35], tail: [0, 0.9, 18.85], beacon: [[0, 2.24, -2], [0, -2.7, -1]], strobe: [17.4, 0.8, 3.0], landing: [[-2.3, -1.6, -3.4], [2.3, -1.6, -3.4]], exhaust: [[-5.63, -2.3, -2.1], [5.63, -2.3, -2.1]] },
  b738: { nozzles: [], r: 0, tips: [17.4, 1.1, 3.75], tail: [0, 1.7, 18.1], beacon: [[0, 2.55, -1], [0, -1.62, 0]], strobe: [17.4, 1.12, 4.7], landing: [[-1.9, -0.75, -3.6], [1.9, -0.75, -3.6]], exhaust: [[-5.17, -1.25, -1.5], [5.17, -1.25, -1.5]] },
};

const glowTex = (() => { let t: THREE.Texture | null = null; return () => { if (t) return t; const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32); for (let i = 0; i <= 16; i++) { const q = i / 16, v = Math.max(0, 0.85 * Math.exp(-q * q * 60) + 0.15 * Math.exp(-q * 7) - 0.00014) * (1 - q); r.addColorStop(q, `rgba(255,255,255,${v.toFixed(4)})`); } g.fillStyle = r; g.fillRect(0, 0, 64, 64); t = new THREE.CanvasTexture(c); return t; }; })();

/** Simülatör durumunu görsel rig değişkenlerine çevir (birimler FlightGear modellerine göre) */
export function rigProps(s: FlightSim, st: { fan: number; doors: number }): Props {
  const id = s.def.id, f = s.fcs, F = s.def.fcs, g = s.gearPos, c = (i: number) => clamp(s.comp[i], 0, 1), w = s.wheelRot, e = f.elev, a = f.ail / F.ail.max, r = f.rud / F.rud.max, sb = s.speedbrake;
  const p: Props = { gear0: g, gear1: g, gear2: g, comp0: c(0), comp1: c(1), comp2: c(2), wheel0: w[0], wheel1: w[1], wheel2: w[2], fan: st.fan, slat: s.slatPos, flap: s.flapPos, speedbrake: sb, reverser: s.engines[0].reverser, landingLight: g > 0.9 ? 1 : 0, rudder: r, door0: st.doors, door1: st.doors, door2: st.doors };
  const ab = s.engines[0].ab, n1 = s.engines[0].n1;
  if (id === 'f16') { const d = a * 0.09; p.elevL = -e - d; p.elevR = e - d; p.flaperonL = -clamp(s.flapPos * 0.9 + a, -1, 1); p.flaperonR = clamp(s.flapPos * 0.9 - a, -1, 1); p.steer = s.steer / F.rud.max; p.nozzle = clamp(Math.max(ab, 1 - (n1 - 45) / 45), 0, 1); p.rudder = -r; }
  else if (id === 'f15') { p.elevL = e / (29 * DEG) + a * 0.18; p.elevR = e / (29 * DEG) - a * 0.18; p.ailL = a; p.ailR = -a; p.steer = s.steer / (45 * DEG); p.nozzle = clamp(Math.max(ab, 1 - (n1 - 45) / 40), 0, 1); p.ramp = 0; }
  else if (id === 'f22') { p.elevL = e / (15 * DEG) * 0.5 + a * 0.35; p.elevR = e / (15 * DEG) * 0.5 - a * 0.35; p.ailL = a; p.ailR = -a; p.vector = f.tvc / (20 * DEG); p.steer = 0; }
  else if (id === 'a320') {
    p.elevL = p.elevR = e / DEG; p.ailL = a * 25; p.ailR = -a * 25; p.rudder = -r * 25; p.stab = 0; p.steer = s.steer / (75 * DEG);
    for (let i = 1; i <= 5; i++) { const gs = s.spoiler * (i === 1 ? 40 : 50), br = i >= 2 && i <= 4 ? sb * 25 : 0, rl = i >= 2 ? 35 : 0; p[`spL${i}`] = clamp(Math.max(gs, br + Math.max(0, -a) * rl), 0, 50); p[`spR${i}`] = clamp(Math.max(gs, br + Math.max(0, a) * rl), 0, 50); }
  } else if (id === 'b738') {
    p.elevL = p.elevR = clamp(e / (22 * DEG), -1, 1); p.ailL = a; p.ailR = a; p.steer = s.steer / DEG;
    for (let i = 1; i <= 12; i++) { const ground = i === 1 || i === 6 || i === 7 || i === 12, left = i <= 6; p[`sp${i}`] = clamp(Math.max(s.spoiler, ground ? 0 : sb * 0.65 + Math.max(0, left ? -a : a) * 0.6), 0, 1); }
  }
  return p;
}

export class AircraftVisual {
  /** gece kokpit iç aydınlatması */ private panel = new THREE.PointLight(0xffd2a0, 0, 4, 2);
  root = new THREE.Group(); body = new THREE.Group(); private rig: Rig | null = null; private st = { fan: 0, doors: 1 }; private flames: THREE.Mesh[] = []; private lights: { s: THREE.Sprite; kind: 'nav' | 'beacon' | 'strobe' | 'landing'; base: number; col: THREE.Color }[] = []; spot: THREE.SpotLight; spotTarget = new THREE.Object3D(); private time = 0; lightsOn = true; fx: Fx; flameLight: THREE.PointLight; private flicker = 1;
  constructor(public def: AircraftDef) {
    this.fx = FX[def.id]; this.root.matrixAutoUpdate = false; this.body.position.set(-def.model.cg[0], -def.model.cg[1], -def.model.cg[2]); this.root.add(this.body);
    this.spot = new THREE.SpotLight(0xfff2dc, 0, 1400, 0.3, 0.7, 1.35); const l = this.fx.landing[0]; const nz = def.model.cg[2] - def.model.length * 0.5 - 1.5; this.spot.position.set(0, l[1], nz); this.spotTarget.position.set(0, l[1] - 9, nz - 100); this.body.add(this.spot, this.spotTarget); this.spot.target = this.spotTarget; this.flameLight = new THREE.PointLight(0xff9a55, 0, 60, 2); this.body.add(this.flameLight);
  }
  async load() {
    const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
    const [g, rig] = await Promise.all([loader.loadAsync(`./aircraft/${this.def.id}/model.glb`), fetch(`./aircraft/${this.def.id}/rig.json`).then((r) => r.json() as Promise<RigFile>)]);
    { const e = this.def.model.eye, c = this.def.model.cg; this.panel.position.set(e[0] - c[0], e[1] - c[1] + 0.25, e[2] - c[2] - 0.15); this.root.add(this.panel); }
    g.scene.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; const mat = m.material as THREE.MeshStandardMaterial; m.castShadow = !mat.transparent; m.receiveShadow = true; m.frustumCulled = false; if (mat.map) mat.map.anisotropy = 8; mat.envMapIntensity = 1; if (mat.transparent) { mat.depthWrite = false; m.renderOrder = 6; } else m.renderOrder = 3; });
    this.body.add(g.scene); this.rig = new Rig(rig, g.scene);
    const F = this.fx, add = (p: V, col: number, size: number, kind: 'nav' | 'beacon' | 'strobe' | 'landing', base: number) => { const c = new THREE.Color(col), s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color: c.clone(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); s.position.set(...p); s.scale.setScalar(size); s.renderOrder = 8; this.body.add(s); this.lights.push({ s, kind, base, col: c }); };
    const big = this.def.kind === 'airliner' ? 1.5 : 0.9; const [tx, ty, tz] = F.tips;
    add([-tx - 0.05, ty, tz], 0xff1a10, big, 'nav', 3); add([tx + 0.05, ty, tz], 0x10ff50, big, 'nav', 3); add(F.tail, 0xffffff, big * 0.8, 'nav', 2);
    for (const b of F.beacon) add(b, 0xff1505, big * 1.4, 'beacon', 5); add([-F.strobe[0], F.strobe[1], F.strobe[2]], 0xffffff, big * 2.2, 'strobe', 9); add(F.strobe, 0xffffff, big * 2.2, 'strobe', 9); for (const l of F.landing) add([l[0], l[1], l[2] - 0.15], 0xfff0d8, big * 2, 'landing', 7);
    for (const n of F.nozzles) { const m = new THREE.Mesh(flameGeo(), flameMat()); m.position.set(...n); m.renderOrder = 7; m.visible = false; m.frustumCulled = false; this.body.add(m); this.flames.push(m); }
    if (F.nozzles.length) this.flameLight.position.set(0, F.nozzles[0][1] + 0.6, F.nozzles[0][2] + 2);
    return this;
  }
  /** Sahne konumu/duruşu ve animasyon */
  update(s: FlightSim, anchor: Anchor, dt: number, night: number, cockpit: boolean) {
    this.time += dt; const b = anchor.localBasis(s.lat, s.lon, m1), R = s.R, p = anchor.geo(s.lat, s.lon, s.h, v0);
    // gövde (ileri, sağ, aşağı) NED -> model (sağ, yukarı, geri) yerel (doğu, yukarı, güney)
    m2.set(R[4], -R[5], -R[3], 0, -R[7], R[8], R[6], 0, -R[1], R[2], R[0], 0, 0, 0, 0, 1);
    this.root.matrix.multiplyMatrices(b, m2).setPosition(p); this.root.matrixWorldNeedsUpdate = true;
    const n1 = s.engines[0].n1; this.st.fan = (this.st.fan + dt * n1 * 0.9) % (Math.PI * 200); const moving = s.gearPos > 0.01 && s.gearPos < 0.99; this.st.doors = clamp(this.st.doors + (moving ? 1 : -1) * dt * 0.8, 0, 1); if (s.gearPos > 0.05 && s.gearPos < 0.95) this.st.doors = Math.max(this.st.doors, 0.98);
    this.rig?.update(rigProps(s, this.st));
    this.flicker += ((0.9 + Math.random() * 0.2) - this.flicker) * 0.5; let abm = 0;
    this.flames.forEach((f, i) => { const e = s.engines[Math.min(i, s.engines.length - 1)], ab = e.running ? e.ab : 0; abm = Math.max(abm, ab); f.visible = ab > 0.02; const L = this.def.kind === 'fighter' ? lerp(1.5, 6.5, ab) * lerp(1, 1.35, clamp(s.h / 12000, 0, 1)) : 1; f.scale.set(this.fx.r, this.fx.r, L * this.flicker); const u = (f.material as THREE.ShaderMaterial).uniforms; u.uAb.value = ab * this.flicker; u.uTime.value = this.time; u.uGain.value = lerp(2.6, 0.45, smoothstep(0, 1, night)); });
    this.flameLight.intensity = abm * 60 * lerp(1, 0.4, night); this.flameLight.visible = this.flames.length > 0;
    const blink = (per: number, on: number, ph = 0) => ((this.time + ph) % per) < on ? 1 : 0, gain = lerp(1, 0.09, night);
    for (const l of this.lights) { const k = !this.lightsOn ? 0 : l.kind === 'nav' ? 1 : l.kind === 'beacon' ? blink(1.05, 0.12) : l.kind === 'strobe' ? Math.max(blink(1.15, 0.05, 0.4), blink(1.15, 0.05, 0.24)) : s.gearPos > 0.95 ? 1 : 0; l.s.visible = k > 0 && !cockpit; (l.s.material as THREE.SpriteMaterial).color.copy(l.col).multiplyScalar(l.base * gain); }
    this.panel.intensity = cockpit ? 0.014 * smoothstep(0.3, 0.95, night) : 0; this.panel.visible = cockpit;
    this.spot.intensity = this.lightsOn && s.gearPos > 0.95 ? (this.def.kind === 'airliner' ? 900 : 420) * smoothstep(0.25, 0.9, night) : 0;
  }
  dispose() { this.root.removeFromParent(); this.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); const mt = m.material as THREE.MeshStandardMaterial; mt.map?.dispose(); mt.dispose(); } }); }
}
const m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4(), v0 = new THREE.Vector3();

let fg: THREE.BufferGeometry | null = null; const flameGeo = () => { if (!fg) { fg = new THREE.CylinderGeometry(1, 1, 1, 24, 24, true); fg.rotateX(Math.PI / 2); fg.translate(0, 0, 0.5); } return fg; };
/** Art yakıcı alevi: şok elmasları olan hacimsel görünümlü koni */
const flameMat = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uAb: { value: 0 }, uTime: { value: 0 }, uGain: { value: 1 } },
  vertexShader: `varying float vL; varying vec3 vN; varying vec3 vV; void main(){ vL=position.z; vec3 p=position; float r=mix(0.92,0.28,pow(vL,0.8))+0.07*sin(vL*24.0)*(1.0-vL); p.xy*=r; vec4 mv=modelViewMatrix*vec4(p,1.0); vN=normalize(normalMatrix*vec3(position.xy,0.0)); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`,
  fragmentShader: `varying float vL; varying vec3 vN; varying vec3 vV; uniform float uAb,uTime,uGain; void main(){ float core=pow(abs(dot(normalize(vN),vV)),1.6); float d=pow(0.5+0.5*cos(vL*26.0-0.4),5.0)*exp(-vL*2.6); float fade=pow(1.0-vL,1.5)*smoothstep(0.0,0.03,vL+0.02); float n=0.88+0.12*sin(uTime*70.0+vL*30.0); vec3 c=mix(vec3(0.25,0.34,1.0),vec3(1.0,0.42,0.14),smoothstep(0.0,0.6,vL+0.25)); vec3 col=c*core*fade*0.55+vec3(1.0,0.72,0.45)*d*core*1.5; gl_FragColor=vec4(col*uAb*uGain*n,1.0); }`,
});

/** Parçacıklar: lastik dumanı, toz, kaza dumanı/ateşi. Konumlar ECEF benzeri değil, çapa-yerel; çapa değişince kaydırılır */
export class Particles {
  points: THREE.Points; private n = 900; private p = new Float32Array(this.n * 3); private v = new Float32Array(this.n * 3); private a = new Float32Array(this.n * 4); private life = new Float32Array(this.n); private max = new Float32Array(this.n); private grow = new Float32Array(this.n); private i = 0; private mat: THREE.ShaderMaterial;
  constructor() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('aD', new THREE.BufferAttribute(this.a, 4).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { map: { value: glowTex() }, uH: { value: 800 }, uSunCol: shared.uSunCol, uAmb: shared.uAmb },
      vertexShader: `attribute vec4 aD; varying vec4 vD; uniform float uH; void main(){ vD=aD; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*mv; gl_PointSize=min(aD.x*uH/max(0.1,-mv.z),600.0); }`,
      fragmentShader: `uniform sampler2D map; varying vec4 vD; uniform vec3 uSunCol,uAmb; void main(){ vec2 q=gl_PointCoord-0.5; float r=length(q)*2.0; float al=smoothstep(1.0,0.0,r)*vD.y; if(al<0.002) discard; vec3 lit=(uSunCol*0.35+uAmb*0.5)*0.3183*vD.z; vec3 fire=vec3(1.0,0.36,0.07)*vD.w*9.0*smoothstep(0.9,0.0,r); gl_FragColor=vec4(lit+fire,al); }` });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.renderOrder = 9;
  }
  emit(pos: THREE.Vector3, vel: THREE.Vector3, size: number, grow: number, alpha: number, life: number, shade: number, fire = 0) { const i = this.i = (this.i + 1) % this.n; this.p.set([pos.x, pos.y, pos.z], i * 3); this.v.set([vel.x, vel.y, vel.z], i * 3); this.a.set([size, alpha, shade, fire], i * 4); this.life[i] = life; this.max[i] = life; this.grow[i] = grow; this.alpha0[i] = alpha; this.fire0[i] = fire; }
  private alpha0 = new Float32Array(this.n); private fire0 = new Float32Array(this.n);
  update(dt: number, h: number, wind: THREE.Vector3) { this.mat.uniforms.uH.value = h; for (let i = 0; i < this.n; i++) { if (this.life[i] <= 0) { this.a[i * 4 + 1] = 0; continue; } this.life[i] -= dt; const t = Math.max(0, this.life[i] / this.max[i]), k = Math.exp(-dt * 1.6); for (let a = 0; a < 3; a++) { const wv = a === 0 ? wind.x : a === 1 ? this.v[i * 3 + 1] : wind.z; this.v[i * 3 + a] = wv + (this.v[i * 3 + a] - wv) * k; this.p[i * 3 + a] += this.v[i * 3 + a] * dt; } this.a[i * 4] += this.grow[i] * dt; this.a[i * 4 + 1] = this.alpha0[i] * t * Math.min(1, (1 - t) * 8 + 0.2); this.a[i * 4 + 3] = this.fire0[i] * Math.max(0, t * 1.6 - 0.6); } this.points.geometry.attributes.position.needsUpdate = true; this.points.geometry.attributes.aD.needsUpdate = true; }
  shift(m: THREE.Matrix4) { const v = new THREE.Vector3(); for (let i = 0; i < this.n; i++) { v.fromArray(this.p, i * 3).applyMatrix4(m); v.toArray(this.p, i * 3); } }
}

/** Şerit iz: kanat ucu girdabı, yoğuşma izi */
export class Trail {
  mesh: THREE.Mesh; private pts: { p: THREE.Vector3; a: number; w: number; t: number }[] = []; private pos: Float32Array; private al: Float32Array; private acc = 0;
  constructor(private max: number, private life: number, private step: number, private grow: number) {
    this.pos = new Float32Array(max * 6); this.al = new Float32Array(max * 4); const g = new THREE.BufferGeometry(), idx: number[] = []; for (let i = 0; i < max - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('aA', new THREE.BufferAttribute(this.al, 2).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uSunCol: shared.uSunCol, uAmb: shared.uAmb }, vertexShader: `attribute vec2 aA; varying vec2 vA; void main(){ vA=aA; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`, fragmentShader: `varying vec2 vA; uniform vec3 uSunCol,uAmb; void main(){ float e=1.0-vA.y*vA.y; gl_FragColor=vec4((uSunCol*0.5+uAmb*0.6)*0.3183,vA.x*e*e); }` })); this.mesh.frustumCulled = false; this.mesh.renderOrder = 8;
  }
  update(dt: number, head: THREE.Vector3, alpha: number, width: number, cam: THREE.Vector3) {
    this.acc += dt; for (const p of this.pts) { p.t += dt; p.w += this.grow * dt; } while (this.pts.length && this.pts[0].t > this.life) this.pts.shift();
    if (this.pts.length === 0 || this.acc > this.step) { this.acc = 0; this.pts.push({ p: head.clone(), a: alpha, w: width, t: 0 }); if (this.pts.length > this.max - 1) this.pts.shift(); }
    const n = this.pts.length, any = this.pts.some((p) => p.a > 0.005); this.mesh.visible = any && n > 1; if (!this.mesh.visible) return; const d = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Vector3(), list = [...this.pts, { p: head, a: alpha, w: width, t: 0 }];
    for (let i = 0; i < list.length; i++) { const q = list[i], nx = list[Math.min(i + 1, list.length - 1)].p, pv = list[Math.max(i - 1, 0)].p; d.subVectors(nx, pv); c.subVectors(cam, q.p); s.crossVectors(d, c).normalize().multiplyScalar(q.w); const a = q.a * Math.max(0, 1 - q.t / this.life) * Math.min(1, (list.length - 1 - i) / 2 + 0.3); this.pos.set([q.p.x + s.x, q.p.y + s.y, q.p.z + s.z, q.p.x - s.x, q.p.y - s.y, q.p.z - s.z], i * 6); this.al.set([a, 1, a, -1], i * 4); }
    this.mesh.geometry.setDrawRange(0, (list.length - 1) * 6); this.mesh.geometry.attributes.position.needsUpdate = true; this.mesh.geometry.attributes.aA.needsUpdate = true;
  }
  shift(m: THREE.Matrix4) { for (const p of this.pts) p.p.applyMatrix4(m); }
  clear() { this.pts.length = 0; this.mesh.visible = false; }
}
