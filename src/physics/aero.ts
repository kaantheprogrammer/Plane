import { interp1, interp2, FT, LBF, clamp } from '../core/util';

/** Aerodinamik modele girdi. Kontrol yüzeyleri uçağın kendi veri setindeki radyan/norm işaretleriyle. */
export interface AeroIn {
  alpha: number; beta: number; V: number; mach: number; qbar: number;
  p: number; q: number; r: number; alphaDot: number; betaDot: number;
  /** aerodinamik referansın yerden yüksekliği [m] */
  h: number;
  elev: number; ail: number; rud: number;
  flap: number; slat: number; gear: number; speedbrake: number; spoiler: number;
  tvc: number; thrustNorm: number;
}
export interface AeroOut { L: number; D: number; Y: number; l: number; m: number; n: number }
export interface AeroModel { S: number; b: number; c: number; eval(i: AeroIn, o: AeroOut): void; stallSigma?(i: AeroIn): number; alphaStall?(flap: number, mach: number): number }

const PROPS = [
  'aero/qbar-psf', 'metrics/Sw-sqft', 'metrics/bw-ft', 'metrics/cbarw-ft', 'aero/alpha-rad', 'aero/beta-rad', 'aero/mag-beta-rad', 'aero/ci2vel', 'aero/bi2vel',
  'aero/alphadot-rad_sec', 'aero/betadot-rad_sec', 'aero/h_b-mac-ft', 'aero/cl-squared', 'velocities/mach', 'velocities/p-aero-rad_sec', 'velocities/q-aero-rad_sec',
  'velocities/r-aero-rad_sec', 'fcs/elevator-pos-rad', 'fcs/mag-elevator-pos-rad', 'fcs/aileron-pos-rad', 'fcs/left-aileron-pos-rad', 'fcs/rudder-pos-rad', 'fcs/lef-pos-rad',
  'fcs/flaperon-mix-rad', 'fcs/speedbrake-pos-rad', 'fcs/speedbrake-pos-norm', 'fcs/flap-pos-norm', 'gear/gear-pos-norm', 'fcs/thrust-norm', 'fcs/tvc-pos-rad',
] as const;
type Prop = (typeof PROPS)[number];
const IDX = new Map<string, number>(PROPS.map((p, i) => [p, i]));
const I = Object.fromEntries(PROPS.map((p, i) => [p, i])) as Record<Prop, number>;

export type Expr = { v: number } | { p: string } | { op: string; a: Expr[] } | { t1: string; x: number[]; y: number[] } | { t2: [string, string]; x: number[]; y: number[]; z: number[][] };
export interface AeroData { pre: { name: string; e: Expr }[]; axes: Record<string, { name: string; e: Expr }[]> }

/** JSBSim fonksiyon tablolarını derleyip çalıştıran aerodinamik model (NASA/AFWAL rüzgâr tüneli verileri) */
export class TableAero implements AeroModel {
  S: number; b: number; c: number;
  private P: Float64Array;
  private pre: (() => number)[] = [];
  private preIdx: number[] = [];
  private axes: Record<string, (() => number)[]> = {};
  private cl2 = 0;
  constructor(data: AeroData, private g: { S: number; b: number; c: number; flapMix: number; sbRad: number; lefRad: number; machMap?: (m: number) => number; extra?: (i: AeroIn, q: number, o: AeroOut) => void }) {
    // g: S[ft²], b,c [ft]
    this.S = g.S * FT * FT; this.b = g.b * FT; this.c = g.c * FT;
    const idx = new Map(IDX);
    for (const f of data.pre) { this.preIdx.push(idx.size); idx.set(f.name, idx.size); }
    this.P = new Float64Array(idx.size);
    this.P[I['metrics/Sw-sqft']] = g.S; this.P[I['metrics/bw-ft']] = g.b; this.P[I['metrics/cbarw-ft']] = g.c;
    const P = this.P;
    const at = (n: string) => { const i = idx.get(n); if (i === undefined) throw new Error('bilinmeyen özellik ' + n); return i; };
    const comp = (e: Expr): (() => number) => {
      if ('v' in e) return () => e.v;
      if ('p' in e) { const i = at(e.p); return () => P[i]; }
      if ('t1' in e) { const i = at(e.t1), { x, y } = e; return () => interp1(x, y, P[i]); }
      if ('t2' in e) { const i = at(e.t2[0]), j = at(e.t2[1]), { x, y, z } = e; return () => interp2(x, y, z, P[i], P[j]); }
      const a = e.a.map(comp);
      switch (e.op) {
        case 'product': return () => { let s = 1; for (let k = 0; k < a.length; k++) s *= a[k](); return s; };
        case 'sum': return () => { let s = 0; for (let k = 0; k < a.length; k++) s += a[k](); return s; };
        case 'difference': return () => { let s = a[0](); for (let k = 1; k < a.length; k++) s -= a[k](); return s; };
        case 'quotient': return () => a[0]() / a[1]();
        case 'abs': return () => Math.abs(a[0]());
        default: throw new Error('desteklenmeyen işlem ' + e.op);
      }
    };
    this.pre = data.pre.map((f) => comp(f.e));
    for (const [k, fs] of Object.entries(data.axes)) this.axes[k] = fs.map((f) => comp(f.e));
  }
  eval(i: AeroIn, o: AeroOut) {
    const P = this.P, V = Math.max(i.V, 1) / FT, q = i.qbar / 47.880259;
    P[I['aero/qbar-psf']] = q; P[I['aero/alpha-rad']] = i.alpha; P[I['aero/beta-rad']] = i.beta; P[I['aero/mag-beta-rad']] = Math.abs(i.beta);
    P[I['aero/ci2vel']] = this.g.c / (2 * V); P[I['aero/bi2vel']] = this.g.b / (2 * V);
    P[I['aero/alphadot-rad_sec']] = i.alphaDot; P[I['aero/betadot-rad_sec']] = i.betaDot; P[I['aero/h_b-mac-ft']] = Math.max(0, i.h) / this.b;
    P[I['aero/cl-squared']] = this.cl2; P[I['velocities/mach']] = this.g.machMap ? this.g.machMap(i.mach) : i.mach;
    P[I['velocities/p-aero-rad_sec']] = i.p; P[I['velocities/q-aero-rad_sec']] = i.q; P[I['velocities/r-aero-rad_sec']] = i.r;
    P[I['fcs/elevator-pos-rad']] = i.elev; P[I['fcs/mag-elevator-pos-rad']] = Math.abs(i.elev); P[I['fcs/aileron-pos-rad']] = i.ail; P[I['fcs/left-aileron-pos-rad']] = i.ail;
    P[I['fcs/rudder-pos-rad']] = i.rud; P[I['fcs/lef-pos-rad']] = i.slat * this.g.lefRad; P[I['fcs/flaperon-mix-rad']] = i.flap * this.g.flapMix;
    P[I['fcs/speedbrake-pos-rad']] = i.speedbrake * this.g.sbRad; P[I['fcs/speedbrake-pos-norm']] = i.speedbrake; P[I['fcs/flap-pos-norm']] = i.flap; P[I['gear/gear-pos-norm']] = i.gear;
    P[I['fcs/thrust-norm']] = i.thrustNorm; P[I['fcs/tvc-pos-rad']] = i.tvc;
    for (let k = 0; k < this.pre.length; k++) P[this.preIdx[k]] = this.pre[k]();
    const sum = (n: string) => { const a = this.axes[n]; let s = 0; if (a) for (let k = 0; k < a.length; k++) s += a[k](); return s; };
    const lift = sum('LIFT');
    P[I['aero/cl-squared']] = this.cl2 = q > 0.5 ? clamp(lift / (q * this.g.S), -3, 3) ** 2 : 0;
    o.L = lift * LBF; o.D = sum('DRAG') * LBF; o.Y = sum('SIDE') * LBF;
    const T = LBF * FT;
    o.l = sum('ROLL') * T; o.m = sum('PITCH') * T; o.n = sum('YAW') * T;
    this.g.extra?.(i, i.qbar, o);
  }
}

/** Nakliye uçağı katsayıları; yayımlanmış performans değerlerine (Vref, L/D, burun açısı) göre kalibre edilir */
export interface TransportCoeffs {
  S: number; b: number; c: number;
  CL0: number; CLa: number; CLmaxClean: number; sweepCos: number;
  CD0: number; k: number; CDgear: number; mdd0: number;
  /** flap kademeleri: norm konum -> ΔCL0, CLmax, ΔCD, ΔCm */
  flaps: { pos: number[]; dCL: number[]; CLmax: number[]; dCD: number[]; dCm: number[] };
  spoilerCL: number; spoilerCD: number; brakeCL: number; brakeCD: number;
  Cm0: number; Cma: number; Cmq: number; Cmad: number; Cmde: number; CLde: number;
  CYb: number; Clb: number; Clp: number; Clr: number; Clda: number; Cnb: number; Cnp: number; Cnr: number; Cnda: number; Cndr: number; Cldr: number; CYdr: number;
}
const SIGMA_W = 0.024; // tutunma kaybı geçiş genişliği [rad]
export class TransportAero implements AeroModel {
  S: number; b: number; c: number;
  private aStall: number[]; private aPeak: number[] = [];
  constructor(public k: TransportCoeffs) {
    this.S = k.S; this.b = k.b; this.c = k.c;
    // Her flap kademesinde tepe CL = CLmax olacak şekilde stall açısını çöz
    this.aStall = k.flaps.pos.map((_, i) => {
      let lo = 0.05, hi = 0.6, ap = 0;
      for (let n = 0; n < 40; n++) {
        const as = (lo + hi) / 2; let peak = 0;
        for (let a = 0; a < 0.5; a += 0.004) { const c = this.cl(a, as, k.CL0 + k.flaps.dCL[i], k.CLa); if (c > peak) { peak = c; ap = a; } }
        if (peak < k.flaps.CLmax[i]) lo = as; else hi = as;
      }
      this.aPeak.push(ap); return (lo + hi) / 2;
    });
  }
  private cl(a: number, as: number, cl0: number, cla: number) {
    const s = 1 / (1 + Math.exp(-(a - as) / SIGMA_W)), s2 = 1 / (1 + Math.exp((a + 0.22) / SIGMA_W));
    const sep = 1.05 * Math.sin(2 * a) + cl0 * 0.35;
    const t = Math.max(s, s2);
    return (cl0 + cla * a) * (1 - t) + sep * t;
  }
  private aCrit(tab: number[], flap: number, mach: number) { return interp1(this.k.flaps.pos, tab, flap) * (1 - 0.45 * clamp((mach - 0.35) / 0.5, 0, 1)); }
  /** Azami taşıma katsayısının hücum açısı */
  alphaStall(flap: number, mach: number) { return this.aCrit(this.aPeak, flap, mach); }
  stallSigma(i: AeroIn) { return 1 / (1 + Math.exp(-(i.alpha - this.aCrit(this.aStall, i.flap, i.mach)) / SIGMA_W)); }
  eval(i: AeroIn, o: AeroOut) {
    const k = this.k, f = k.flaps, V = Math.max(i.V, 1);
    const a = clamp(i.alpha, -Math.PI / 2, Math.PI / 2), b = i.beta, qS = i.qbar * k.S;
    const ch = k.c / (2 * V), bh = k.b / (2 * V);
    const mEff = Math.min(i.mach * k.sweepCos, 0.8), pg = 1 / Math.sqrt(1 - mEff * mEff) / (1 + 0.6 * Math.max(0, i.mach - 0.82) * 4);
    const h = Math.max(0.02, i.h / k.b), ge = (16 * h) ** 2 / (1 + (16 * h) ** 2), gl = Math.exp(-4.5 * h);
    const as = this.aCrit(this.aStall, i.flap, i.mach), sig = 1 / (1 + Math.exp(-(a - as) / SIGMA_W));
    let CL = this.cl(a, as, k.CL0 + interp1(f.pos, f.dCL, i.flap), k.CLa * pg);
    CL *= 1 + 0.12 * gl;
    const clW = CL;
    CL += k.spoilerCL * i.speedbrake; CL *= 1 - (1 - k.brakeCL) * i.spoiler; // yer spoyleri taşımayı boşaltır
    CL += k.CLde * i.elev + (3.8 * (i.q + 0.4 * i.alphaDot)) * ch * 1.6;
    const mdd = k.mdd0 - clW / 9, mcr = mdd - 0.108;
    const cdw = i.mach > mcr ? Math.min(20 * (i.mach - mcr) ** 4, 0.08) : 0;
    let CD = k.CD0 + interp1(f.pos, f.dCD, i.flap) + k.k * ge * clW * clW + cdw + k.CDgear * i.gear + k.spoilerCD * i.speedbrake + k.brakeCD * i.spoiler;
    CD += sig * 1.6 * Math.sin(a) ** 2 + 0.6 * b * b + 0.02 * Math.abs(i.elev) + 0.012 * Math.abs(i.ail);
    const clp = k.Clp * (1 - 0.85 * sig), da = k.Clda * (1 - 0.35 * clamp((i.mach - 0.4) / 0.45, 0, 1)) * (1 - 0.6 * sig);
    const lat = Math.cos(b);
    o.L = qS * CL; o.D = qS * CD; o.Y = qS * (k.CYb * Math.sin(b) * lat + k.CYdr * i.rud);
    o.l = qS * k.b * ((k.Clb - 0.06 * clW) * b + (clp * i.p + (k.Clr + 0.12 * clW) * i.r) * bh + da * i.ail + k.Cldr * i.rud);
    o.m = qS * k.c * (k.Cm0 + interp1(f.pos, f.dCm, i.flap) + k.Cma * clamp(a, -0.5, 0.5) + (k.Cmq * i.q + k.Cmad * i.alphaDot) * ch + k.Cmde * i.elev - 0.22 * sig - 0.05 * gl + 0.04 * i.speedbrake);
    o.n = qS * k.b * (k.Cnb * Math.sin(b) * lat + (k.Cnp * i.p + k.Cnr * i.r) * bh + k.Cnda * i.ail + k.Cndr * i.rud);
  }
}
