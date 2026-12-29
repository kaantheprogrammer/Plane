import { clamp, approach, G0, DEG, lerp, smoothstep } from '../core/util';
import type { AeroIn, AeroOut } from './aero';
import type { FlightSim } from './sim';

/** Otopilotun kontrol kanununa verdiği üst düzey komut */
export interface ApCommand { nz?: number; theta?: number; phi: number; /** burnu bu istikamete hizala (palede de-crab) [rad] */ align?: number }

/**
 * Uçuş kontrol sistemi.
 *  - fighter: g-komutlu FBW + hücum açısı sınırlayıcı + stabilite ekseninde yuvarlanma
 *  - airbus:  normal law (yük faktörü komutu, otomatik trim, yatış/yunuslama/α koruması)
 *  - boeing:  doğrudan kumanda + stabilizer trim + yaw damper
 * FBW iç döngüsü: aerodinamik modelin tersine çevrilmesi (NDI); eyleyici hız/konum sınırları gerçekçi.
 */
export class Fcs {
  elev = 0; ail = 0; rud = 0; tvc = 0; trim = 0;
  /** 737 için klavye dostu otomatik trim yardımcısı */
  autoTrim = true;
  alphaProt = false;
  private o: AeroOut = { L: 0, D: 0, Y: 0, l: 0, m: 0, n: 0 };
  private phiHold = 0; private thHold = 0; private hold = false; private flareT = 0;
  private iq = 0; private gRef: number | null = null;
  reset() { this.elev = this.ail = this.rud = this.tvc = this.trim = this.iq = 0; this.hold = false; this.flareT = 0; this.gRef = null; }

  update(s: FlightSim, dt: number, ap: ApCommand | null) {
    const f = s.def.fcs, c = s.controls;
    let eT = 0, aT = 0, rT = 0; // yüzey hedefleri
    const fast = s.qbar > 350 && s.V > 22;
    if (!fast) {
      // Yerde düşük hızda doğrudan bağlantı
      eT = this.stickElev(s, c.pitch); aT = c.roll * f.ail.max; rT = this.rudSign(s) * c.yaw * f.rud.max; this.iq = 0;
      if (f.kind === 'boeing') eT = clamp(eT - this.trim, f.elev.min, f.elev.max);
    } else if (f.kind === 'boeing' && !ap) {
      const r = this.boeing(s, dt); eT = r[0]; aT = r[1]; rT = r[2];
    } else {
      const r = this.fbw(s, dt, ap); eT = r[0]; aT = r[1]; rT = r[2];
    }
    const act = (x: number, t: number, rate: number, lo: number, hi: number) => {
      const d = clamp((clamp(t, lo, hi) - x) / f.tau, -rate, rate) * dt; return clamp(x + d, lo, hi);
    };
    this.elev = act(this.elev, eT, f.elev.rate, f.elev.min, f.elev.max);
    this.ail = act(this.ail, aT, f.ail.rate, -f.ail.max, f.ail.max);
    this.rud = act(this.rud, rT, f.rud.rate, -f.rud.max, f.rud.max);
    if (f.tvc) this.tvc = fast ? clamp((this.elev / f.elev.max) * f.tvc * clamp((130 - s.V) / 60, 0, 1), -f.tvc, f.tvc) : 0;
  }
  /** Burun yukarı komutu -> yükselti dümeni (veri setinde + saptırma burun aşağı) */
  private stickElev(s: FlightSim, stick: number) { const e = s.def.fcs.elev; return stick >= 0 ? stick * e.min : -stick * e.max; }
  private rudSign(_s: FlightSim) { return -1; } // veri setlerinde + dümen burnu sola

  /** Verilen gövde açısal ivmelerini sağlayacak yüzeyleri bul */
  private invert(s: FlightSim, dp: number, dq: number, dr: number): [number, number, number] {
    const a = s.aeroIn, i: AeroIn = { ...a }, o = this.o, I = s.I, w = s.w, f = s.def.fcs;
    const e0 = this.elev, a0 = this.ail, r0 = this.rud;
    i.elev = e0; i.ail = a0; i.rud = r0; i.tvc = f.tvc ? this.tvc : 0;
    const M = (): [number, number, number] => { s.def.aero.eval(i, o); return s.momentsAboutCg(o, i.alpha, i.beta); };
    const m0 = M();
    const h = 0.03;
    i.elev = e0 + h; const me = M(); i.elev = e0;
    i.ail = a0 + h; const ma = M(); i.ail = a0;
    i.rud = r0 + h; const mr = M(); i.rud = r0;
    // Gerekli toplam moment: I·ω̇ + ω×Iω - diğer momentler (itki, iniş takımı hariç)
    const [p, q, r] = w, Hx = I.xx * p - I.xz * r, Hy = I.yy * q, Hz = I.zz * r - I.xz * p;
    const nx = I.xx * dp - I.xz * dr + (q * Hz - r * Hy) - s.engineMoment[0] - m0[0];
    const ny = I.yy * dq + (r * Hx - p * Hz) - s.engineMoment[1] - s.gearMoment[1] - m0[1];
    const nz = I.zz * dr - I.xz * dp + (p * Hy - q * Hx) - s.engineMoment[2] - m0[2];
    const de = ny / Math.min(-1e-3, (me[1] - m0[1]) / h);
    // yanal 2x2
    const a11 = (ma[0] - m0[0]) / h, a12 = (mr[0] - m0[0]) / h, a21 = (ma[2] - m0[2]) / h, a22 = (mr[2] - m0[2]) / h;
    const det = a11 * a22 - a12 * a21;
    let da = 0, drd = 0;
    if (Math.abs(det) > 1) { da = (nx * a22 - nz * a12) / det; drd = (nz * a11 - nx * a21) / det; }
    if (Math.abs(r0 + drd) > f.rud.max) { drd = clamp(r0 + drd, -f.rud.max, f.rud.max) - r0; da = (nx - a12 * drd) / a11; } // yuvarlanma önceliği
    return [e0 + de, a0 + da, r0 + drd];
  }

  /** Mevcut uçuş durumunda g ve α kaldırma eğimi */
  private liftSlope(s: FlightSim) {
    const i = { ...s.aeroIn }, o = this.o; s.def.aero.eval(i, o); const l0 = o.L; i.alpha += 0.02; s.def.aero.eval(i, o);
    return Math.max((o.L - l0) / 0.02, 0.15 * s.aeroIn.qbar * s.def.aero.S) / (s.mass * G0);
  }

  private fbw(s: FlightSim, dt: number, ap: ApCommand | null): [number, number, number] {
    const f = s.def.fcs, c = s.controls, bus = f.kind === 'airbus', heavy = f.kind !== 'fighter', onGround = s.wow;
    const [p, q, r] = s.w, V = Math.max(s.V, 30), a = s.alpha, b = s.beta, ca = Math.cos(a), sa = Math.sin(a);
    const phi = s.phi, th = s.theta, cph = Math.cos(phi), cth = Math.cos(th);

    // --- Yuvarlanma
    let ps: number;
    const pitch = ap ? 0 : c.pitch, roll = ap ? 0 : c.roll;
    if (ap) ps = clamp((ap.phi - phi) * 1.1, -f.rollRate * 0.35, f.rollRate * 0.35);
    else if (bus) {
      if (Math.abs(roll) > 0.03) { ps = roll * f.rollRate; this.phiHold = clamp(phi, -33 * DEG, 33 * DEG); }
      else ps = clamp((clamp(this.phiHold, -33 * DEG, 33 * DEG) - phi) * 0.9, -f.rollRate, f.rollRate);
      const lim = 67 * DEG; if (phi > lim - 0.12) ps = Math.min(ps, (lim - phi) * 2); if (phi < -lim + 0.12) ps = Math.max(ps, (-lim - phi) * 2);
    } else {
      const aL = clamp(1 - (a / DEG - 12) / 22, 0.22, 1), qL = clamp(s.qbar / 9000, 0.3, 1);
      ps = roll * f.rollRate * aL * qL;
      if (Math.abs(roll) < 0.02 && Math.abs(phi) < 0.06 && !onGround) ps = -phi * 0.8; // kanat seviyeleme
    }
    // --- Yunuslama
    const nzAlpha = this.liftSlope(s), nz = s.nzAero;
    const comp = bus ? Math.min(1 / Math.max(cph, 0.5), 1 / Math.cos(33 * DEG)) : cph > 0.35 ? 1 / Math.max(cph, 0.5) : 1;
    const trimNz = clamp(cth * comp, 0.2, bus ? 1.2 : 2);
    let nzc: number;
    if (ap) { nzc = ap.nz ?? 1; const lim = (heavy ? 8.5 : 13) * DEG; if (s.radioAlt < 15 && s.gearPos > 0.9) nzc = Math.min(nzc, trimNz + (lim - th) * 9 - q * 1.2); } // palede kuyruk sürtme koruması
    else nzc = pitch >= 0 ? trimNz + pitch * (f.nzMax - trimNz) : trimNz + pitch * (trimNz - f.nzMin);
    // Çubuk nötrde: uçuş yolunu tut (FBW otomatik trim)
    if (!ap) {
      const holdable = Math.abs(pitch) < 0.03 && !onGround && cph > (bus ? 0.835 : 0.35);
      if (!holdable || Math.abs(nz - trimNz) > 0.12) this.gRef = null; else if (this.gRef === null) this.gRef = s.gamma;
      if (holdable && this.gRef !== null) nzc += clamp((V / G0) * 0.35 * (this.gRef - s.gamma), -0.15, 0.15);
    }
    if (bus && !ap) {
      // Yunuslama koruması +30 / -15°
      if (th > 25 * DEG) nzc = Math.min(nzc, trimNz + (30 * DEG - th) * 8);
      if (th < -10 * DEG) nzc = Math.max(nzc, trimNz + (-15 * DEG - th) * 8);
      // Flare modu: 50 ft altında hafif burun aşağı meyil
      if (s.radioAlt < 15 && s.gearPos > 0.9 && s.vs < 0) { this.flareT = Math.min(1, this.flareT + dt / 6); nzc -= 0.035 * this.flareT; } else this.flareT = 0;
    }
    const hiQ = smoothstep(4500, 14000, s.qbar); // düşük dinamik basınçta yüzey otoritesi az: bant genişliğini düşür
    const aMax = Math.min(f.alphaMax, (s.def.aero.alphaStall?.(s.flapPos, s.mach) ?? 9) - 0.3 * DEG);
    const aCmd0 = a + (nzc - nz) / nzAlpha;
    const aCmd = clamp(aCmd0, -0.17, aMax); this.alphaProt = aCmd0 > aMax && !onGround;
    const nzReach = aCmd === aCmd0 ? nzc : nz + (aCmd - a) * nzAlpha;
    let qc = (G0 / V) * (nzReach - cth * cph) + clamp((aCmd - a) * (heavy ? 1.1 : lerp(1.1, 2.6, hiQ)), -0.45, 0.45);
    // Yerde: çubuk doğrudan yunuslama hızı ister (rotasyon), nötrde burun aşağı/dengede
    if (onGround) {
      const rate = heavy ? 3.6 * DEG : 9 * DEG;
      if (ap?.theta !== undefined) qc = clamp((ap.theta - th) * 1.2, -rate, rate);
      else qc = pitch > 0.05 ? pitch * rate * (th > (heavy ? 11.5 : 13) * DEG ? 0 : 1) : s.noseWow ? -0.02 : pitch < -0.05 ? pitch * rate : heavy ? -1.6 * DEG : -2.2 * DEG;
    } else if (ap?.theta !== undefined) qc = clamp((ap.theta - th) * 1.3, -0.12, 0.12);

    const kq = heavy ? 2.6 : lerp(2.8, 5, hiQ), kp = heavy ? 2.2 : 1 / 0.28, kr = 2.2;
    const pc = ps * ca, rcRoll = ps * sa;
    // --- Yön: koordineli dönüş + β komutu (rudder pedalı)
    let bCmd = -(onGround || ap ? 0 : c.yaw) * (heavy ? 9 : 7) * DEG;
    const rTurn = (G0 / V) * cth * Math.sin(phi);
    if (ap?.align !== undefined && !onGround) bCmd = clamp(b + Math.atan2(Math.sin(s.psi - ap.align), Math.cos(s.psi - ap.align)), -12 * DEG, 12 * DEG);
    let rc = rcRoll + rTurn * ca + clamp((b - bCmd) * 1.6, -0.35, 0.35);
    if (onGround) rc = c.yaw * 0.16;
    this.iq = onGround ? 0 : clamp(this.iq + (qc - q) * dt * 0.6, -0.05, 0.05);
    return this.invert(s, clamp((pc - p) * kp, -14, 14), clamp((qc - q + this.iq) * kq, -4, 4), clamp((rc - r) * kr, -1.6, 1.6));
  }

  private boeing(s: FlightSim, dt: number): [number, number, number] {
    const f = s.def.fcs, c = s.controls, [p, q, r] = s.w, V = Math.max(s.V, 30);
    // Yapay his: yüksek hızda lövye kazancı düşer (elevator feel)
    const feel = clamp(3600 / Math.max(s.qbar, 1), 0.16, 1.05);
    const cur = this.stickElev(s, c.pitch) * feel;
    if (this.autoTrim && !s.wow) {
      // Trim yardımcısı: lövye bırakılınca yörüngeyi (uçuş yolu açısını) tutacak trimi yavaşça bul
      if (Math.abs(c.pitch) > 0.04) { this.hold = false; this.thHold = s.gamma; }
      else {
        if (!this.hold) { this.thHold = s.gamma + clamp(q, -0.05, 0.05) * 0.8; this.hold = true; }
        const cph = Math.max(Math.cos(s.phi), 0.6), err = clamp(this.thHold - s.gamma, -0.08, 0.08);
        const qT = (G0 / V) * (Math.cos(s.theta) * (1 / cph - cph)); // dönüşte burnu tut
        this.trim = clamp(this.trim + clamp(err * 1.5 + (qT - q) * 1.6, -0.12, 0.12) * dt, -0.28, 0.42);
      }
    }
    const qTurn = this.autoTrim ? (G0 / V) * Math.sin(s.phi) * Math.tan(s.phi) * Math.cos(s.theta) : 0;
    const damp = this.autoTrim && !s.wow ? clamp((q - qTurn - clamp((this.thHold - s.gamma) * (this.hold ? 0.55 : 0), -0.03, 0.03)) * 2.2 * feel, -0.16, 0.16) : 0;
    const eT = cur - this.trim + damp;
    // Kanat seviyeleme yok; yalnız doğal kararlılık + spoyler destekli aileron
    const lvl = this.autoTrim && Math.abs(c.roll) < 0.03 && Math.abs(s.phi) < 4 * DEG && !s.wow ? clamp(-s.phi * 1.2 - p * 0.6, -0.12, 0.12) : 0;
    const wheel = clamp(6200 / Math.max(s.qbar, 1), 0.5, 1), rollDamp = this.autoTrim && Math.abs(c.roll) < 0.03 && !s.wow ? clamp(-p * 2.6, -0.8, 0.8) : 0;
    const aT = clamp(c.roll * wheel + lvl + rollDamp, -1, 1) * f.ail.max;
    const rTurn = (G0 / V) * Math.cos(s.theta) * Math.sin(s.phi);
    // Yaw damper + dönüş koordinasyonu + pedal (yüksek hızda sınırlı)
    const rudLim = clamp(5200 / Math.max(s.qbar, 1), 0.12, 1);
    const rT = -c.yaw * f.rud.max * rudLim + (s.wow ? 0 : clamp((r - rTurn) * 1.1 - s.beta * 0.35 + c.roll * 0.02, -0.12, 0.12));
    return [eT, aT, rT];
  }
  trimBy(d: number) { this.trim = approach(this.trim, clamp(this.trim + d, -0.28, 0.42), 1); }
}
