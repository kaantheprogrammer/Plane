import { clamp, DEG, FT, KT, wrap180, wrap360, G0 } from '../core/util';
import type { ApCommand } from './fcs';
import type { FlightSim } from './sim';

export interface IlsTarget { lat: number; lon: number; elev: number; hdg: number; gs: number } // eşik konumu [rad], [m], gerçek istikamet [rad], süzülüş [rad]
export interface IlsDev { loc: number; gs: number; dist: number; valid: boolean } // [rad], [rad], [m]

/** Pist eşiğine göre ILS sapmaları (gerçek geometriden) */
export function ilsDeviation(t: IlsTarget, lat: number, lon: number, h: number): IlsDev {
  const R = 6371000, dn = (lat - t.lat) * R, de = (lon - t.lon) * R * Math.cos(t.lat);
  const along = -(dn * Math.cos(t.hdg) + de * Math.sin(t.hdg)), cross = -dn * Math.sin(t.hdg) + de * Math.cos(t.hdg);
  const locD = along + 3000, gsD = along + 300; // localizer pistin sonunda, glideslope tekerlek değme noktasında
  const drop = (along * along) / (2 * R); // yer eğriliği
  return { loc: Math.atan2(cross, locD), gs: gsD > 60 ? Math.atan2(h - t.elev + drop, gsD) - t.gs : 0, dist: along, valid: along > -2500 && Math.abs(Math.atan2(cross, locD)) < 35 * DEG };
}

export class Autopilot {
  on = false; athr = false; retard = false;
  lateral: 'HDG' | 'LOC' = 'HDG'; vertical: 'ALT' | 'VS' | 'GS' | 'FLARE' = 'ALT';
  hdg = 0; alt = 3000; vs = 0; spd = 250; appArmed = false; ils: IlsTarget | null = null; dev: IlsDev | null = null;
  private iT = 0; private gI = 0; private lI = 0; private gH = NaN; private gRate = 0;
  engage(s: FlightSim) {
    this.on = true; this.lateral = 'HDG'; this.hdg = Math.round(s.hdgDeg); this.gI = 0; this.lI = 0;
    if (Math.abs(s.vsFpm) < 300) { this.vertical = 'ALT'; this.alt = Math.round(s.altFt / 100) * 100; } else { this.vertical = 'VS'; this.vs = Math.round(s.vsFpm / 100) * 100; }
  }
  setAthr(on: boolean, s: FlightSim) { this.athr = on; this.retard = false; this.iT = s.controls.throttle; }
  update = (s: FlightSim, dt: number): ApCommand | null => {
    if (this.ils) this.dev = ilsDeviation(this.ils, s.lat, s.lon, s.h);
    if (this.athr) this.throttle(s, dt);
    // Zemin yükselme hızı (eğimli pist): pale, zemine göre alçalma hızıyla yapılır
    if (s.radioAlt < 150 && !Number.isNaN(this.gH)) this.gRate += (clamp((s.groundH - this.gH) / dt, -4, 4) - this.gRate) * Math.min(1, dt / 0.5); else this.gRate = 0; this.gH = s.groundH;
    if (!this.on) return null;
    const V = Math.max(s.V, 40), fighter = s.def.kind === 'fighter', maxBank = (fighter ? 45 : 25) * DEG;
    if (this.appArmed && this.dev?.valid) {
      if (this.lateral !== 'LOC' && Math.abs(this.dev.loc) < 2.2 * DEG && Math.abs(wrap180(s.track / DEG - this.ils!.hdg / DEG)) < 100) this.lateral = 'LOC';
      if (this.lateral === 'LOC' && this.vertical !== 'GS' && this.vertical !== 'FLARE' && Math.abs(this.dev.gs) < 0.25 * DEG && this.dev.dist > 0) { this.vertical = 'GS'; this.gI = 0; }
    }
    // Yanal
    let trk = this.hdg * DEG;
    if (this.lateral === 'LOC' && this.ils && this.dev) {
      const cross = Math.tan(this.dev.loc) * (this.dev.dist + 3000);
      this.lI = clamp(this.lI + cross * dt * 0.00001, -0.05, 0.05);
      trk = this.ils.hdg - clamp(cross * 0.0011 + this.lI, -0.6, 0.6);
      trk = wrap360(trk / DEG) * DEG;
    }
    const ref = this.lateral === 'LOC' ? s.track : s.psi, err = wrap180((trk - ref) / DEG) * DEG;
    const phi = s.wow ? 0 : clamp(Math.atan((V / G0) * err * (fighter ? 0.32 : 0.22)), -maxBank, maxBank);
    // Dikey: istenen dikey hız -> uçuş yolu -> g
    let vs = 0; const lim = (fighter ? 6000 : 2200) * FT / 60;
    if (this.vertical === 'ALT') vs = clamp((this.alt * FT - s.h) * (fighter ? 0.16 : 0.09), -lim, lim);
    else if (this.vertical === 'VS') { vs = this.vs * FT / 60; if (Math.abs(this.alt * FT - s.h) < Math.abs(vs) * 9 && Math.sign(this.alt * FT - s.h) === Math.sign(vs)) this.vertical = 'ALT'; }
    else if (this.ils && this.dev) {
      const herr = Math.tan(this.dev.gs) * (this.dev.dist + 300); this.gI = clamp(this.gI + herr * dt * 0.004, -0.6, 0.6);
      vs = -s.gs * Math.tan(this.ils.gs) - clamp(herr * 0.12 + this.gI, -3, 3);
      const fl = fighter ? 7 : 14;
      if (s.radioAlt < fl || this.vertical === 'FLARE') { this.vertical = 'FLARE'; vs = this.gRate - Math.max(fighter ? 0.8 : 0.55, s.radioAlt * (fighter ? 0.32 : 0.24)); this.retard = this.athr; }
    }
    if (s.wow) {
      // Yerde: localizer'a göre merkez hattını tut (burun tekeri/dümen)
      if (this.lateral === 'LOC' && this.ils && this.dev && s.gs > 3) { const cross = Math.tan(this.dev.loc) * (this.dev.dist + 3000), want = this.ils.hdg - clamp(cross * 0.012, -0.12, 0.12); s.controls.yaw = clamp(wrap180((want - s.psi) / DEG) * DEG * 5 - s.w[2] * 1.5, -1, 1); }
      return { theta: 0, phi: 0 };
    }
    const gd = clamp((vs - s.vs) / V, -0.12, 0.12), nzT = Math.cos(s.gamma) / Math.max(Math.cos(s.phi), 0.5);
    const k = this.vertical === 'FLARE' ? 1.0 : 0.55, dn = fighter && s.gearPos < 0.5 ? 1.2 : 0.35;
    return { nz: clamp(nzT + (gd * k * V) / G0, nzT - dn, nzT + dn), phi, align: this.vertical === 'FLARE' && s.radioAlt < 6 ? this.ils!.hdg : undefined };
  };
  private lastE = 0;
  private throttle(s: FlightSim, dt: number) {
    if (s.wow || this.retard) { s.controls.throttle = Math.max(0, s.controls.throttle - dt * 0.25); this.iT = s.controls.throttle; return; }
    const e = this.spd * KT - s.cas, de = (e - this.lastE) / dt; this.lastE = e;
    const g = 0.022, max = s.def.kind === 'fighter' ? 0.8 : 0.96;
    this.iT = clamp(this.iT + e * dt * 0.0045, 0.02, max);
    s.controls.throttle += clamp(clamp(this.iT + e * g + clamp(de, -2, 2) * 0.03, 0.0, max) - s.controls.throttle, -dt * 0.18, dt * 0.18);
  }
}
