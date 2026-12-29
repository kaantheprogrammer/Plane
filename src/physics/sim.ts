import { clamp, approach, lerp, wrap360, DEG, FT, KT, G0 } from '../core/util';
import { isa, casFromMach, tasFromCas, type Air } from './atmosphere';
import type { AeroIn, AeroOut } from './aero';
import { Engine } from './engine';
import { Fcs, type ApCommand } from './fcs';
import { defaultControls, type AircraftDef, type Controls, type V3, type Weather, type World } from './types';

const A_E = 6378137, E2 = 6.69437999014e-3, OMEGA = 7.292115e-5;
const STEP = 1 / 240;
export type SimEvent = { type: 'touchdown'; vs: number; g: number; wheel: number } | { type: 'crash'; reason: string } | { type: 'tailstrike' } | { type: 'scrape' };

/** 6 serbestlik dereceli uçuş modeli. Durum: jeodezik konum, NED hız, gövde->NED kuaternion, gövde açısal hızı. SI birimleri. */
export class FlightSim {
  lat = 0; lon = 0; h = 0;
  v: V3 = [0, 0, 0]; q: [number, number, number, number] = [1, 0, 0, 0]; w: V3 = [0, 0, 0];
  controls: Controls = defaultControls();
  engines: Engine[]; fcs = new Fcs(); ap: ((s: FlightSim, dt: number) => ApCommand | null) | null = null;
  weather: Weather = { windDir: 0, windKt: 0, turbulence: 0, dT: 0 };
  fuel = 0; mass = 0; I = { xx: 1, yy: 1, zz: 1, xz: 0 };
  // yapılandırma
  flapPos = 0; slatPos = 0; gearPos = 1; speedbrake = 0; spoiler = 0;
  comp: V3 = [0, 0, 0]; load: V3 = [0, 0, 0]; slipping: V3 = [0, 0, 0]; steer = 0; wheelRot: V3 = [0, 0, 0]; wheelSpeed: V3 = [0, 0, 0];
  wow = false; noseWow = false; crashed: string | null = null; events: SimEvent[] = [];
  // türetilen büyüklükler
  V = 0; alpha = 0; beta = 0; mach = 0; qbar = 0; cas = 0; phi = 0; theta = 0; psi = 0; gamma = 0; track = 0; gs = 0; vs = 0;
  nz = 1; ny = 0; nx = 0; nzAero = 1; radioAlt = 0; groundH = 0; onPaved = true; stall = 0; air: Air = { T: 288, p: 101325, rho: 1.225, a: 340 };
  engineMoment: V3 = [0, 0, 0]; gearMoment: V3 = [0, 0, 0]; aeroIn: AeroIn; wind: V3 = [0, 0, 0]; time = 0; oat = 15; thrustTotal = 0; fuelFlow = 0; tailstrike = false; autobrakeOn = false; private abLevel = 0;
  R: number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1]; // gövde -> NED
  private o: AeroOut = { L: 0, D: 0, Y: 0, l: 0, m: 0, n: 0 };
  private aDot = 0; private bDot = 0; private acc = 0; private half = 0; private gust: V3 = [0, 0, 0]; private pg = 0; private seed = 12345;
  private wasDown = [true, true, true]; private stick: [number, number][] = [[0, 0], [0, 0], [0, 0]];

  constructor(public def: AircraftDef, public world: World) {
    this.engines = def.engines.map((e) => new Engine(e.spec));
    this.fuel = def.mass.fuelDefault;
    this.aeroIn = { alpha: 0, beta: 0, V: 0, mach: 0, qbar: 0, p: 0, q: 0, r: 0, alphaDot: 0, betaDot: 0, h: 100, elev: 0, ail: 0, rud: 0, flap: 0, slat: 0, gear: 1, speedbrake: 0, spoiler: 0, tvc: 0, thrustNorm: 0 };
    this.updateMass();
  }
  private updateMass() {
    const d = this.def; this.mass = d.mass.empty + d.mass.payload + this.fuel;
    const k = this.mass / d.inertia.m; this.I.xx = d.inertia.xx * k; this.I.yy = d.inertia.yy * (0.4 + 0.6 * k); this.I.zz = d.inertia.zz * (0.4 + 0.6 * k); this.I.xz = d.inertia.xz * k;
  }
  setEuler(phi: number, th: number, psi: number) {
    const c1 = Math.cos(phi / 2), s1 = Math.sin(phi / 2), c2 = Math.cos(th / 2), s2 = Math.sin(th / 2), c3 = Math.cos(psi / 2), s3 = Math.sin(psi / 2);
    this.q = [c1 * c2 * c3 + s1 * s2 * s3, s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3]; this.attitude();
  }
  private attitude() {
    const [w, x, y, z] = this.q, R = this.R;
    R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - w * z); R[2] = 2 * (x * z + w * y);
    R[3] = 2 * (x * y + w * z); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - w * x);
    R[6] = 2 * (x * z - w * y); R[7] = 2 * (y * z + w * x); R[8] = 1 - 2 * (x * x + y * y);
    this.phi = Math.atan2(R[7], R[8]); this.theta = Math.asin(clamp(-R[6], -1, 1)); this.psi = Math.atan2(R[3], R[0]);
  }
  /** Gövde vektörü -> NED */
  toNed(b: V3): V3 { const R = this.R; return [R[0] * b[0] + R[1] * b[1] + R[2] * b[2], R[3] * b[0] + R[4] * b[1] + R[5] * b[2], R[6] * b[0] + R[7] * b[1] + R[8] * b[2]]; }
  toBody(n: V3): V3 { const R = this.R; return [R[0] * n[0] + R[3] * n[1] + R[6] * n[2], R[1] * n[0] + R[4] * n[1] + R[7] * n[2], R[2] * n[0] + R[5] * n[1] + R[8] * n[2]]; }

  /** Rüzgâr ekseni aerodinamik kuvvet/momentini CG etrafında gövde momentine çevir */
  momentsAboutCg(o: AeroOut, a: number, b: number): V3 {
    const F = this.bodyForce(o, a, b), r = this.def.aeroRef;
    return [o.l + r[1] * F[2] - r[2] * F[1], o.m + r[2] * F[0] - r[0] * F[2], o.n + r[0] * F[1] - r[1] * F[0]];
  }
  private bodyForce(o: AeroOut, a: number, b: number): V3 {
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    return [-o.D * ca * cb - o.Y * ca * sb + o.L * sa, -o.D * sb + o.Y * cb, -o.D * sa * cb - o.Y * sa * sb - o.L * ca];
  }

  // ---------------------------------------------------------------- başlangıç durumları
  private resetCommon() {
    this.fcs.reset(); this.crashed = null; this.tailstrike = false; this.autobrakeOn = false; this.abLevel = 0; this.events = []; this.w = [0, 0, 0]; this.gearMoment = [0, 0, 0]; this.aDot = this.bDot = 0; this.gust = [0, 0, 0]; this.time = 0;
    this.fuel = this.def.mass.fuelDefault; this.updateMass(); this.speedbrake = this.spoiler = 0; this.steer = 0; this.nz = this.nzAero = 1; this.acc = 0;
    for (const e of this.engines) { e.ab = 0; e.reverser = 0; e.running = true; }
  }
  placeOnGround(lat: number, lon: number, hdg: number, flap: number) {
    this.resetCommon(); this.controls = { ...defaultControls(), flap, parking: true };
    this.lat = lat; this.lon = lon; this.v = [0, 0, 0]; this.gearPos = 1;
    const d = this.def.flaps[flap]; this.flapPos = d.pos; this.slatPos = d.slat;
    // Statik dengede yükseklik ve burun açısı
    const g = this.def.gear, W = this.mass * G0, xn = g[0].pos[0], xm = g[1].pos[0], Nn = (W * -xm) / (xn - xm), Nm = (W - Nn) / 2;
    const dn = g[0].pos[2] - Nn / g[0].k, dm = g[1].pos[2] - Nm / g[1].k;
    const th = Math.atan2(dn - dm, xn - xm);
    this.setEuler(0, th, hdg);
    const gh = this.world.ground(lat, lon).height;
    this.h = gh + dm * Math.cos(th) - xm * Math.sin(th);
    for (const e of this.engines) e.n1 = e.spec.idleN1;
    this.wasDown = [true, true, true]; this.derive();
  }
  /** Havada dengelenmiş (trim) başlangıç. gamma: uçuş yolu açısı [rad] */
  placeInAir(lat: number, lon: number, alt: number, hdg: number, casKt: number, gamma: number, gear: boolean, flap: number) {
    this.resetCommon(); this.controls = { ...defaultControls(), flap, gear };
    this.lat = lat; this.lon = lon; this.h = alt; this.gearPos = gear ? 1 : 0; this.wasDown = [false, false, false];
    const d = this.def.flaps[flap]; this.flapPos = d.pos; this.slatPos = d.slat;
    const V = tasFromCas(casKt * KT, alt, this.weather.dT), W = this.mass * G0;
    this.w = [0, 0, 0]; let a = 0.05, el = 0, T = W * 0.1;
    for (let n = 0; n < 60; n++) {
      this.setEuler(0, gamma + a, hdg);
      this.windAt(false); this.v = [V * Math.cos(gamma) * Math.cos(hdg) + this.wind[0], V * Math.cos(gamma) * Math.sin(hdg) + this.wind[1], -V * Math.sin(gamma)];
      this.fcs.elev = el; this.derive(); this.schedule(10);
      const i = this.aeroIn, o = this.o, f = this.def.fcs; this.fillAero();
      const ev = () => { this.def.aero.eval(i, o); return { L: o.L, D: o.D, M: this.momentsAboutCg(o, i.alpha, i.beta)[1] }; };
      i.elev = el; const b0 = ev(); i.elev = el + 0.02; const b1 = ev(); i.elev = el; i.alpha = a + 0.01; const b2 = ev();
      let mt = 0; for (const e of this.def.engines) mt += (e.pos[2] * T) / this.engines.length;
      const errL = W * Math.cos(gamma) - T * Math.sin(a) - b0.L, errM = -(b0.M + mt);
      const la = (b2.L - b0.L) / 0.01, le = (b1.L - b0.L) / 0.02, ma = (b2.M - b0.M) / 0.01, me = (b1.M - b0.M) / 0.02, det = la * me - le * ma;
      const da = (errL * me - errM * le) / det, de = (la * errM - ma * errL) / det;
      a = clamp(a + clamp(da, -0.03, 0.03), -0.1, 0.5); el = clamp(el + clamp(de, -0.08, 0.08), f.elev.min, f.elev.max);
      T = (b0.D + W * Math.sin(gamma)) / Math.cos(a);
    }
    this.fcs.elev = el; this.fcs.trim = -el;
    // Gerekli itkiyi veren gaz kolu
    const densAlt = this.densityAltFt(), th = this.air.T / 288.15;
    const thrustAt = (lev: number) => { let s = 0; for (const e of this.engines) { const [dry, ab] = this.lever(lev); e.n1 = e.spec.flightIdleN1 + (100 - e.spec.flightIdleN1) * dry; e.ab = ab; e.update(1e-6, dry, ab, this.mach, densAlt, th, true, false); s += e.thrust; } return s; };
    let lo = 0, hi = 1; for (let n = 0; n < 30; n++) { const m = (lo + hi) / 2; if (thrustAt(m) < T) lo = m; else hi = m; }
    this.controls.throttle = (lo + hi) / 2; thrustAt(this.controls.throttle);
    this.derive();
  }
  /** Gaz kolu -> [kuru güç, art yakıcı]; savaş uçağında %80 üstü art yakıcı bölgesi */
  lever(t: number): [number, number] {
    if (this.def.kind === 'fighter') return [clamp(t / 0.8, 0, 1), t > 0.805 ? clamp((t - 0.8) / 0.2, 0.08, 1) : 0];
    return [clamp(t, 0, 1), 0];
  }
  densityAltFt() { return (44330.8 * (1 - (this.air.rho / 1.225) ** 0.234969)) / FT; }

  // ---------------------------------------------------------------- ana döngü
  step(dt: number) {
    if (this.crashed) return;
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= STEP && !this.crashed) { this.sub(STEP); this.acc -= STEP; }
  }
  private rnd() { this.seed = (this.seed * 1664525 + 1013904223) | 0; const a = (this.seed >>> 8) / 16777216; this.seed = (this.seed * 1664525 + 1013904223) | 0; const b = (this.seed >>> 8) / 16777216; return Math.sqrt(-2 * Math.log(a + 1e-9)) * Math.cos(6.2831853 * b); }
  private windAt(gust: boolean, dt = 0) {
    const w = this.weather, ag = Math.max(this.h - this.groundH, 0);
    // Yer sınır tabaka + irtifayla artan rüzgâr
    const prof = clamp((Math.max(ag, 2) / 10) ** 0.14, 0.7, 1.9) * (1 + clamp(ag / 9000, 0, 1) * 0.8), U = w.windKt * KT * prof, d = w.windDir * DEG;
    if (gust && w.turbulence > 0) {
      const V = Math.max(this.V, 20), sig = w.turbulence * (0.8 + U * 0.09) * clamp(ag / 40, 0.25, 1) * (ag > 3500 ? 0.55 : 1), L = clamp(ag * 1.2, 60, 530), tau = L / V, k = Math.sqrt((2 * dt) / tau);
      for (let i = 0; i < 3; i++) this.gust[i] += (-this.gust[i] / tau) * dt + sig * (i === 2 ? 0.7 : 1) * k * this.rnd();
      const tp = (this.def.aero.b * 1.3) / V; this.pg += (-this.pg / tp) * dt + ((sig * 0.5) / this.def.aero.b) * Math.sqrt((2 * dt) / tp) * this.rnd();
    } else if (w.turbulence === 0) { this.gust = [0, 0, 0]; this.pg = 0; }
    this.wind = [-U * Math.cos(d) + this.gust[0], -U * Math.sin(d) + this.gust[1], this.gust[2]];
  }
  /** Konumdan/hızdan türeyen tüm büyüklükler */
  private derive() {
    const g = this.world.ground(this.lat, this.lon); this.groundH = g.height; this.onPaved = g.paved;
    isa(this.h, this.weather.dT, this.air);
    const va: V3 = [this.v[0] - this.wind[0], this.v[1] - this.wind[1], this.v[2] - this.wind[2]], b = this.toBody(va);
    this.V = Math.hypot(b[0], b[1], b[2]); this.alpha = this.V > 1 ? Math.atan2(b[2], b[0]) : 0; this.beta = this.V > 1 ? Math.asin(clamp(b[1] / this.V, -1, 1)) : 0;
    this.mach = this.V / this.air.a; this.qbar = 0.5 * this.air.rho * this.V * this.V; this.cas = casFromMach(this.mach, this.air.p);
    this.gs = Math.hypot(this.v[0], this.v[1]); this.vs = -this.v[2]; this.gamma = this.gs > 1 ? Math.atan2(this.vs, this.gs) : 0; this.track = this.gs > 1 ? Math.atan2(this.v[1], this.v[0]) : this.psi;
    this.radioAlt = Math.max(0, this.h - this.groundH - this.def.gear[1].pos[2]); this.oat = this.air.T - 273.15;
  }
  private fillAero() {
    const i = this.aeroIn;
    i.alpha = this.alpha; i.beta = this.beta; i.V = this.V; i.mach = this.mach; i.qbar = this.qbar; i.p = this.w[0] + this.pg; i.q = this.w[1]; i.r = this.w[2]; i.alphaDot = this.aDot; i.betaDot = this.bDot;
    i.h = Math.max(0, this.h - this.groundH); i.elev = this.fcs.elev; i.ail = this.fcs.ail; i.rud = this.fcs.rud; i.tvc = this.fcs.tvc; i.flap = this.flapPos; i.slat = this.slatPos; i.gear = this.gearPos; i.speedbrake = this.speedbrake; i.spoiler = this.spoiler;
    i.thrustNorm = this.engines[0].thrust / this.engines[0].spec.mil;
  }
  /** Flap, slat, iniş takımı, spoyler hareketleri */
  private schedule(dt: number) {
    const d = this.def, c = this.controls;
    c.flap = clamp(Math.round(c.flap), 0, d.flaps.length - 1);
    const fd = d.flaps[c.flap]; let fp = fd.pos, sp = fd.slat;
    if (d.autoFlaps) { // F-16/F-22: hücum kenarı flapları α ile, firar kenarı flapları takım/hız ile
      sp = this.wow ? 0 : clamp((this.alpha / DEG) * 1.38 / 25 + 0.06 - (this.mach > 0.9 ? 0.12 : 0), 0, 1);
      fp = this.controls.gear && this.cas < 210 * KT ? 1 : clamp((250 * KT - this.cas) / (60 * KT), 0, 1) * (this.controls.gear ? 1 : 0.4);
    }
    const rate = d.kind === 'fighter' ? 1 / 3 : 1 / 26; this.flapPos = approach(this.flapPos, fp, rate * dt); this.slatPos = approach(this.slatPos, sp, (d.kind === 'fighter' ? 1 / 0.8 : 1 / 14) * dt);
    if (!(this.wow && !c.gear)) this.gearPos = approach(this.gearPos, c.gear ? 1 : 0, dt / d.gearTime);
    const idle = c.throttle < 0.08, spd = Math.max(Math.abs(this.wheelSpeed[1]), Math.abs(this.wheelSpeed[2]));
    const dump = d.hasSpoilers && this.wow && idle && (c.armSpoilers || c.reverse) && spd > 18;
    this.spoiler = approach(this.spoiler, dump || (this.spoiler > 0 && this.wow && idle && spd > 5) ? 1 : 0, dt / 0.9);
    this.speedbrake = approach(this.speedbrake, c.speedbrake, dt / (d.kind === 'fighter' ? 1.2 : 1.6));
  }
  private sub(dt: number) {
    const d = this.def, c = this.controls; this.time += dt;
    this.windAt(true, dt); const a0 = this.alpha, b0 = this.beta; this.derive();
    if (this.V > 15) { const k = dt / 0.06; this.aDot += (clamp((this.alpha - a0) / dt, -3, 3) - this.aDot) * k; this.bDot += (clamp((this.beta - b0) / dt, -3, 3) - this.bDot) * k; } else this.aDot = this.bDot = 0;
    this.schedule(dt); this.updateMass();
    // Motorlar
    const [dry, ab] = this.lever(c.throttle), da = this.densityAltFt(), th = this.air.T / 288.15; let T = 0, My = 0, Mz = 0, ff = 0;
    const rev = c.reverse && d.hasReverser && this.wow;
    for (let i = 0; i < this.engines.length; i++) {
      const e = this.engines[i], p = d.engines[i].pos; if (this.fuel <= 0) e.running = false;
      e.update(dt, rev ? Math.max(dry, clamp((this.gs - 25) / 12, 0, 1) * 0.72) : dry, ab, this.mach, da, th, !this.wow, rev); T += e.thrust; My += p[2] * e.thrust; Mz -= p[1] * e.thrust; ff += e.fuelFlow;
    }
    this.thrustTotal = T; this.engineMoment = [0, My, Mz]; this.fuelFlow = ff; this.fuel = Math.max(0, this.fuel - ff * dt);
    // Kontrol sistemi 120 Hz
    this.fillAero(); this.half ^= 1; if (this.half) this.fcs.update(this, dt * 2, this.ap?.(this, dt * 2) ?? null);
    this.fillAero(); const o = this.o; d.aero.eval(this.aeroIn, o);
    this.stall = d.aero.stallSigma?.(this.aeroIn) ?? clamp((this.alpha / DEG - 24) / 10, 0, 1);
    const F = this.bodyForce(o, this.alpha, this.beta), M = this.momentsAboutCg(o, this.alpha, this.beta);
    if (this.stall > 0.25 && this.V > 20) M[0] += this.qbar * d.aero.S * d.aero.b * 0.012 * this.stall * Math.sin(this.time * 1.7); // stall'da kanat düşmesi
    F[0] += T; M[1] += My; M[2] += Mz;
    this.nzAero = -F[2] / (this.mass * G0);
    const mg = [M[0], M[1], M[2]]; this.groundForces(F, M, dt);
    for (let i = 0; i < 3; i++) this.gearMoment[i] += (M[i] - mg[i] - this.gearMoment[i]) * Math.min(1, dt / 0.06);
    if (this.crashed) return;
    const m = this.mass; this.nx = F[0] / (m * G0); this.ny = F[1] / (m * G0); this.nz += (-F[2] / (m * G0) - this.nz) * Math.min(1, dt / 0.05);
    // Öteleme (NED; Coriolis + taşıma hızı dâhil)
    const f = this.toNed([F[0] / m, F[1] / m, F[2] / m]), sl = Math.sin(this.lat), cl = Math.cos(this.lat), Rn = A_E / Math.sqrt(1 - E2 * sl * sl), Rm = (Rn * (1 - E2)) / (1 - E2 * sl * sl);
    const [vn, ve, vd] = this.v, g = G0 * (A_E / (A_E + this.h)) ** 2, tl = sl / Math.max(cl, 1e-4), rE = Rn + this.h, rN = Rm + this.h;
    const Ox = 2 * OMEGA * cl + ve / rE, Oy = -vn / rN, Oz = -(2 * OMEGA * sl + (ve * tl) / rE);
    this.v = [vn + (f[0] - Oy * vd + Oz * ve) * dt, ve + (f[1] - Oz * vn + Ox * vd) * dt, vd + (f[2] + g - Ox * ve + Oy * vn) * dt];
    this.lat += (this.v[0] / rN) * dt; this.lon += (this.v[1] / (rE * Math.max(cl, 1e-4))) * dt; this.h -= this.v[2] * dt;
    // Dönme
    const { xx, yy, zz, xz } = this.I, [p, q, r] = this.w, hx = xx * p - xz * r, hy = yy * q, hz = zz * r - xz * p;
    const L = M[0] - (q * hz - r * hy), N = M[2] - (p * hy - q * hx), det = xx * zz - xz * xz;
    this.w = [p + ((zz * L + xz * N) / det) * dt, q + ((M[1] - (r * hx - p * hz)) / yy) * dt, r + ((xz * L + xx * N) / det) * dt];
    const tr = this.toBody([this.v[1] / rE, -this.v[0] / rN, (-this.v[1] * tl) / rE]), P = this.w[0] - tr[0], Q = this.w[1] - tr[1], Rr = this.w[2] - tr[2], [a, b, cc, dd] = this.q, hd = dt / 2;
    const nq = [a - (b * P + cc * Q + dd * Rr) * hd, b + (a * P + cc * Rr - dd * Q) * hd, cc + (a * Q + dd * P - b * Rr) * hd, dd + (a * Rr + b * Q - cc * P) * hd], nl = 1 / Math.hypot(nq[0], nq[1], nq[2], nq[3]);
    this.q = [nq[0] * nl, nq[1] * nl, nq[2] * nl, nq[3] * nl]; this.attitude();
  }

  // ---------------------------------------------------------------- yer tepkileri
  private groundForces(F: V3, M: V3, dt: number) {
    const d = this.def, c = this.controls; this.wow = false; this.noseWow = false;
    const reach = d.model.length; if (this.h - this.groundH > reach) { this.comp = [0, 0, 0]; this.load = [0, 0, 0]; this.slipping = [0, 0, 0]; this.wasDown = [false, false, false]; for (let i = 0; i < 3; i++) this.wheelSpeed[i] *= 1 - dt * 0.4; this.rotWheels(dt); return; }
    const rn = 6371000 + this.h, cl = Math.cos(this.lat), steerMax = lerp(d.gear[0].steer, 7 * DEG, clamp((this.gs - 5) / 25, 0, 1));
    // Otomatik fren: temastan sonra hedef yavaşlamayı tutar
    if (this.autobrakeOn) {
      if (c.throttle > 0.3 || this.gs < 4 || c.brake > 0.1) { this.autobrakeOn = false; this.abLevel = 0; }
      else this.abLevel = clamp(this.abLevel + ([0, 1.4, 2.2, 3.4][c.autobrake] + this.nx * G0) * 0.35 * dt, 0, 1);
    }
    this.steer = approach(this.steer, c.yaw * steerMax, dt * 0.9);
    const contact = (pos: V3) => {
      const n = this.toNed(pos), g = this.world.ground(this.lat + n[0] / rn, this.lon + n[1] / (rn * cl)), [wx, wy, wz] = this.w;
      const vb: V3 = [wy * pos[2] - wz * pos[1], wz * pos[0] - wx * pos[2], wx * pos[1] - wy * pos[0]], vr = this.toNed(vb), v: V3 = [this.v[0] + vr[0], this.v[1] + vr[1], this.v[2] + vr[2]];
      const pen = (g.height - (this.h - n[2])) * -g.normal[2]; // normal boyunca gömülme
      return { g, v, pen, vn: v[0] * g.normal[0] + v[1] * g.normal[1] + v[2] * g.normal[2] };
    };
    const apply = (pos: V3, f: V3) => { const b = this.toBody(f); F[0] += b[0]; F[1] += b[1]; F[2] += b[2]; M[0] += pos[1] * b[2] - pos[2] * b[1]; M[1] += pos[2] * b[0] - pos[0] * b[2]; M[2] += pos[0] * b[1] - pos[1] * b[0]; };
    if (this.gearPos > 0.97) for (let i = 0; i < 3; i++) {
      const g = d.gear[i], k = contact(g.pos);
      if (k.pen <= 0) { this.comp[i] = 0; this.load[i] = 0; this.slipping[i] = 0; this.wasDown[i] = false; this.wheelSpeed[i] *= 1 - dt * 0.4; continue; }
      const n = k.g.normal; let N = g.k * k.pen - g.c * k.vn * (k.vn > 0 ? 1.6 : 1); if (k.pen > g.stroke) N += g.k * 5 * (k.pen - g.stroke);
      N = Math.max(0, N); this.comp[i] = k.pen / g.stroke; this.load[i] = N; if (i) this.wow = true; else this.noseWow = true;
      if (N > g.maxLoad) { this.crash('İniş takımı aşırı yükten kırıldı'); return; }
      // Tekerlek yönü (yer düzleminde)
      const st = i === 0 ? this.steer : 0, hd = this.toNed([Math.cos(st), Math.sin(st), 0]), hn = hd[0] * n[0] + hd[1] * n[1] + hd[2] * n[2];
      const fx: V3 = [hd[0] - hn * n[0], hd[1] - hn * n[1], hd[2] - hn * n[2]], fl = Math.hypot(...fx); fx[0] /= fl; fx[1] /= fl; fx[2] /= fl;
      const sx: V3 = [n[1] * fx[2] - n[2] * fx[1], n[2] * fx[0] - n[0] * fx[2], n[0] * fx[1] - n[1] * fx[0]]; // sol/sağ yanal
      const vl = k.v[0] * fx[0] + k.v[1] * fx[1] + k.v[2] * fx[2], vs = k.v[0] * sx[0] + k.v[1] * sx[1] + k.v[2] * sx[2];
      const mu = k.g.paved ? 0.8 : 0.5, roll = k.g.paved ? 0.014 : 0.07;
      let br = i === 0 ? 0 : Math.max(c.brake, i === 1 ? c.brakeL : c.brakeR, c.parking ? 1 : 0);
      if (i && this.autobrakeOn) br = Math.max(br, this.abLevel);
      const muLong = roll + br * g.brake * (k.g.paved ? 1 : 0.6);
      const sk = this.stick[i], slow = Math.abs(vl) < 0.6 && Math.abs(vs) < 0.6; // durağan sürtünme: çok yavaşken lastik yere tutunur (yay)
      if (slow) { sk[0] = clamp(sk[0] + vl * dt, -0.02, 0.02); sk[1] = clamp(sk[1] + vs * dt, -0.02, 0.02); } else sk[0] = sk[1] = 0;
      let fl1 = -N * muLong * clamp(vl / 0.35 + sk[0] / 0.02, -1, 1);
      const slip = Math.atan2(vs, Math.abs(vl) + 0.6); let fs = -N * mu * clamp(Math.sin(1.5 * Math.atan(9 * slip)) + (slow ? sk[1] / 0.025 : 0), -1, 1);
      const lim = N * mu, tot = Math.hypot(fl1, fs); if (tot > lim) { fl1 *= lim / tot; fs *= lim / tot; }
      apply(g.pos, [n[0] * N + fx[0] * fl1 + sx[0] * fs, n[1] * N + fx[1] * fl1 + sx[1] * fs, n[2] * N + fx[2] * fl1 + sx[2] * fs]);
      // Teker döndürme: temasla hızlanır -> ilk anda kayma (duman/ses)
      const dw = vl - this.wheelSpeed[i]; this.wheelSpeed[i] += dw * Math.min(1, dt / 0.09); this.slipping[i] = clamp((Math.abs(dw) - 4) / 25 + (Math.abs(vs) - 2.5) / 6, 0, 1);
      if (!this.wasDown[i]) { this.wasDown[i] = true; if (i && c.autobrake && this.gs > 30 && c.throttle < 0.3) this.autobrakeOn = true;
        if (this.time > 0.5) this.events.push({ type: 'touchdown', vs: -k.vn, g: N / (this.mass * G0), wheel: i }); }
    }
    this.rotWheels(dt);
    for (const hp of d.hull) {
      const k = contact(hp.pos); if (k.pen <= 0) continue;
      const speed = Math.hypot(...k.v), tail = hp.name === 'tail';
      if (k.vn < -3.5 || k.g.water || (k.vn < -1.5 && !tail && speed > 30) || (hp.name === 'wing' && speed > 45) || (hp.name === 'nose' && speed > 12)) { this.crash(k.g.water ? 'Suya çarpma' : tail ? 'Kuyruk yere çarptı' : hp.name === 'wing' ? 'Kanat ucu yere çarptı' : 'Araziye çarpma'); return; }
      if (tail) { if (!this.tailstrike) { this.tailstrike = true; this.events.push({ type: 'tailstrike' }); } } else if (this.time % 0.2 < dt) this.events.push({ type: 'scrape' });
      const n = k.g.normal, N = Math.max(0, this.mass * 60 * k.pen - this.mass * 6 * k.vn), sp = Math.max(speed, 0.4), mu = 0.42; apply(hp.pos, [n[0] * N - (N * mu * k.v[0]) / sp, n[1] * N - (N * mu * k.v[1]) / sp, n[2] * N - (N * mu * k.v[2]) / sp]);
    }
    if (this.h < this.groundH - 3) this.crash('Araziye çarpma');
  }
  private rotWheels(dt: number) { const R = this.def.kind === 'fighter' ? 0.36 : 0.56; for (let i = 0; i < 3; i++) this.wheelRot[i] = (this.wheelRot[i] + (this.wheelSpeed[i] / R) * dt) % (Math.PI * 2); }
  private crash(reason: string) { this.crashed = reason; this.events.push({ type: 'crash', reason }); }

  // ---------------------------------------------------------------- göstergeler
  get ias() { return this.cas / KT; }
  get altFt() { return this.h / FT; }
  get hdgDeg() { return wrap360(this.psi / DEG); }
  get vsFpm() { return this.vs / FT * 60; }
  get grossKg() { return this.mass; }
  /** Mevcut kütle ve konfigürasyonda 1g stall hızı [kt] */
  stallKias(): number {
    const i: AeroIn = { ...this.aeroIn, q: 0, alphaDot: 0, h: 500, flap: this.flapPos, slat: this.slatPos, gear: this.gearPos, mach: 0.2, qbar: 1000, V: 40, speedbrake: 0, spoiler: 0 }, o: AeroOut = { L: 0, D: 0, Y: 0, l: 0, m: 0, n: 0 }; let best = 0;
    for (let a = 4; a <= Math.min(this.def.fcs.alphaMax / DEG + 1, 26); a += 0.5) { i.alpha = a * DEG; this.def.aero.eval(i, o); best = Math.max(best, o.L); }
    return Math.sqrt((this.mass * G0) / (best / 1000) / (0.5 * 1.225)) / KT;
  }
}
