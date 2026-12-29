import { clamp, interp2, approach, LBF } from '../core/util';

export interface Table2 { x: number[]; y: number[]; z: number[][] }
export interface EngineSpec {
  kind: 'turbofan' | 'afterburning';
  /** Kuru (MIL/TOGA) ve art yakıcılı deniz seviyesi statik itki [N] */
  mil: number; max?: number;
  idleTable?: Table2; milTable?: Table2; augTable?: Table2; // mach × yoğunluk irtifası [ft], JSBSim
  idleN1: number; flightIdleN1: number;
  tsfc: number; atsfc?: number; // [lb/lbf/h]
  /** Sabit hava alığı kaybı: bu Mach'tan sonra itki düşüşü */
  inlet?: [number, number];
  spoolUp: number; // idle -> tam güç yaklaşık süresi [s]
}
// Yüksek by-pass oranlı turbofan itki düşümü (T/T0): Mach × irtifa [ft]
const HBPR: Table2 = {
  x: [0, 0.2, 0.4, 0.6, 0.8, 0.9],
  y: [0, 10000, 20000, 30000, 35000, 40000, 50000],
  z: [
    [1.0, 0.77, 0.55, 0.36, 0.295, 0.235, 0.14],
    [0.87, 0.69, 0.51, 0.335, 0.275, 0.218, 0.13],
    [0.745, 0.6, 0.455, 0.305, 0.25, 0.198, 0.12],
    [0.665, 0.54, 0.415, 0.282, 0.23, 0.184, 0.112],
    [0.615, 0.51, 0.395, 0.27, 0.222, 0.177, 0.107],
    [0.6, 0.5, 0.385, 0.264, 0.218, 0.173, 0.105],
  ],
};

export class Engine {
  n1: number; ab = 0; thrust = 0; fuelFlow = 0; reverser = 0; running = true;
  constructor(public spec: EngineSpec) { this.n1 = spec.idleN1; }
  /** lever 0..1 (kuru güç), abLever 0..1 */
  update(dt: number, lever: number, abLever: number, mach: number, densAltFt: number, theta: number, airborne: boolean, revCmd: boolean) {
    const s = this.spec, idle = airborne ? s.flightIdleN1 : s.idleN1;
    this.reverser = approach(this.reverser, revCmd ? 1 : 0, dt / 1.6);
    const target = this.running ? idle + (100 - idle) * lever : 0;
    // Düşük devirde yavaş, yüksek devirde hızlı ivmelenen spool
    const n = (this.n1 - s.idleN1) / (100 - s.idleN1);
    const up = ((100 - s.idleN1) / s.spoolUp) * (0.45 + 1.7 * clamp(n, 0, 1)), down = ((100 - s.idleN1) / s.spoolUp) * 1.5;
    this.n1 += clamp((target - this.n1) * 2.2, -down, up) * dt;
    const f = clamp((this.n1 - s.idleN1) / (100 - s.idleN1), 0, 1);
    if (s.kind === 'afterburning') {
      const t2 = (t: Table2) => interp2(t.x, t.y, t.z, mach, densAltFt);
      this.ab = approach(this.ab, this.n1 > 92 ? abLever : 0, dt / 1.4);
      const inl = s.inlet ? clamp(1 - s.inlet[1] * Math.max(0, mach - s.inlet[0]), 0.3, 1) : 1, mil = inl * s.mil * t2(s.milTable!), idleT = s.mil * t2(s.idleTable!), max = inl * s.max! * t2(s.augTable!);
      const dry = idleT + (mil - idleT) * f ** 1.7;
      this.thrust = this.running ? dry + Math.max(0, max - dry) * this.ab : 0;
      const wet = Math.max(0, this.thrust - dry);
      this.fuelFlow = ((Math.max(dry, 0.05 * s.mil * (mil / s.mil)) * s.tsfc * (1 + 0.35 * mach) + wet * s.atsfc! * 1.35) / LBF) * (0.45359 / 3600);
    } else {
      const max = s.mil * interp2(HBPR.x, HBPR.y, HBPR.z, mach, densAltFt), sigma = max / s.mil;
      const n = this.n1 / 100, frac = n ** 2.4;
      const fwd = max * frac - s.mil * 0.07 * mach * sigma * (1 - frac);
      const rev = -0.38 * max * frac;
      this.thrust = this.running ? fwd + (rev - fwd) * this.reverser : 0;
      const tsfc = s.tsfc * (1 + 0.9 * mach) * Math.sqrt(theta);
      this.fuelFlow = this.running ? Math.max(0.085 * (0.35 + 0.65 * sigma), ((max * frac * tsfc) / LBF) * (0.45359 / 3600)) : 0;
    }
  }
}
