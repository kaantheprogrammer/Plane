// FlightGear animasyonlarının çalışma zamanı karşılığı: kontrol yüzeyleri, iniş takımı mekanizması, lüle petalleri.
import * as THREE from 'three';
type V = [number, number, number];
interface Anim { type: 'rotate' | 'translate' | 'spin' | 'locked-track'; prop?: string; center: V; axis?: V; table?: [number, number][]; factor?: number; offset?: number; min?: number; max?: number; lock?: V; track?: V; target?: string; targetCenter?: V; slave?: string; slaveCenter?: V }
interface RigNode { node: string; seq: number[]; objs: string[]; off: V; rot: [number, number, number, number] }
export interface RigFile { anims: Anim[]; nodes: RigNode[]; min: V; max: V }
export type Props = Record<string, number>;

interface N { obj: THREE.Object3D; seq: Anim[]; objs: Set<string>; base: THREE.Matrix4; m: THREE.Matrix4; locked: boolean; props: string[]; last: string }
const D = Math.PI / 180, t1 = new THREE.Matrix4(), inv = new THREE.Matrix4(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), ax = new THREE.Vector3(), u = new THREE.Vector3(), w = new THREE.Vector3();

export class Rig {
  private nodes: N[] = []; private byObj = new Map<string, N>();
  constructor(file: RigFile, root: THREE.Object3D) {
    for (const a of file.anims) a.table?.sort((p, q) => p[0] - q[0]); // bazı modeller tabloyu azalan sırada verir
    const names = new Map<string, THREE.Object3D>(); root.traverse((o) => { if (o.name) names.set(o.name, o); });
    for (const n of file.nodes) {
      const obj = names.get(n.node); if (!obj) continue; obj.matrixAutoUpdate = false;
      const seq = n.seq.map((i) => file.anims[i]), base = new THREE.Matrix4().compose(new THREE.Vector3(...n.off), new THREE.Quaternion(...n.rot), new THREE.Vector3(1, 1, 1));
      const r: N = { obj, seq, objs: new Set(n.objs), base, m: base.clone(), locked: seq.some((a) => a.type === 'locked-track'), props: [...new Set(seq.map((a) => a.prop).filter(Boolean) as string[])], last: '' };
      obj.matrix.copy(base); this.nodes.push(r); for (const o of n.objs) this.byObj.set(o, r);
    }
  }
  private rot(m: THREE.Matrix4, c: V, axis: THREE.Vector3, ang: number) { t1.makeRotationAxis(axis, ang); v1.set(...c); v2.copy(v1).applyMatrix4(t1); t1.setPosition(v1.x - v2.x, v1.y - v2.y, v1.z - v2.z); m.multiply(t1); }
  update(p: Props) {
    let moved = false;
    for (const n of this.nodes) {
      if (n.locked || !n.seq.length) continue;
      const key = n.props.map((k) => (p[k] ?? 0).toFixed(4)).join(); if (key === n.last) continue; n.last = key; moved = true;
      n.m.copy(n.base); for (const a of n.seq) this.apply(n.m, a, p, n); n.obj.matrix.copy(n.m); n.obj.matrixWorldNeedsUpdate = true;
    }
    if (moved) for (let k = 0; k < 3; k++) for (const n of this.nodes) if (n.locked) { n.m.copy(n.base); for (const a of n.seq) this.apply(n.m, a, p, n); n.obj.matrix.copy(n.m); n.obj.matrixWorldNeedsUpdate = true; }
  }
  private apply(m: THREE.Matrix4, a: Anim, p: Props, n: N) {
    if (a.type === 'locked-track') return this.track(m, a, n);
    const x = p[a.prop!] ?? 0; let v: number;
    if (a.type === 'spin') v = x * Math.sign(a.factor ?? 1) / D;
    else if (a.table) { const t = a.table; if (x <= t[0][0]) v = t[0][1]; else if (x >= t[t.length - 1][0]) v = t[t.length - 1][1]; else { let i = 1; while (t[i][0] < x) i++; v = t[i - 1][1] + ((t[i][1] - t[i - 1][1]) * (x - t[i - 1][0])) / (t[i][0] - t[i - 1][0] || 1); } }
    else { v = x * (a.factor ?? 1) + (a.offset ?? 0); if (a.min !== undefined) v = Math.max(v, a.min); if (a.max !== undefined) v = Math.min(v, a.max); }
    ax.set(...a.axis!); if (a.type === 'translate') { t1.makeTranslation(ax.x * v, ax.y * v, ax.z * v); m.multiply(t1); } else if (v) this.rot(m, a.center, ax, v * D);
  }
  /** İki uzuvlu bağlantı: hedefe kilitlenen destek/makas kolları */
  private track(m: THREE.Matrix4, a: Anim, n: N) {
    const tn = this.byObj.get(a.target!); if (!tn) return;
    inv.copy(m).invert(); const tgt = v3.set(...a.targetCenter!).applyMatrix4(tn.m).applyMatrix4(inv);
    const lock = w.set(...a.lock!).normalize(), e1 = u.set(0, 1, 0).addScaledVector(lock, -lock.y); if (e1.lengthSq() < 0.01) e1.set(0, 0, 1).addScaledVector(lock, -lock.z); e1.normalize(); const e2 = new THREE.Vector3().crossVectors(lock, e1);
    const pl = (x: number, y: number, z: number): [number, number] => [x * e1.x + y * e1.y + z * e1.z, x * e2.x + y * e2.y + z * e2.z], ang = (q: [number, number]) => Math.atan2(q[1], q[0]);
    const c = a.center, T = pl(tgt.x - c[0], tgt.y - c[1], tgt.z - c[2]), axis = lock.clone();
    if (!a.slaveCenter) { this.rot(m, c, axis, ang(T) - ang(pl(...a.track!))); return; }
    const s = a.slaveCenter, q = a.targetCenter!, e = pl(s[0] - c[0], s[1] - c[1], s[2] - c[2]), f = pl(q[0] - s[0], q[1] - s[1], q[2] - s[2]), t0 = pl(q[0] - c[0], q[1] - c[1], q[2] - c[2]);
    const r1 = Math.hypot(...e), r2 = Math.hypot(...f), d = Math.min(Math.hypot(...T), (r1 + r2) * 0.9999), side = Math.sign(e[0] * t0[1] - e[1] * t0[0]) || 1;
    const A = Math.acos(Math.max(-1, Math.min(1, (r1 * r1 + d * d - r2 * r2) / (2 * r1 * d)))), am = ang(T) - side * A, th = am - ang(e); this.rot(m, c, axis, th);
    if (a.slave && n.objs.has(a.slave)) { const el: [number, number] = [r1 * Math.cos(am), r1 * Math.sin(am)], as = Math.atan2(T[1] - el[1], T[0] - el[0]) - ang(f); this.rot(m, s, axis, as - th); }
  }
}
