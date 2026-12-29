import fs from 'node:fs';
import { createAircraft } from '../src/physics/aircraft';
import { FlightSim } from '../src/physics/sim';
import { Autopilot } from '../src/physics/autopilot';
import type { World } from '../src/physics/types';
import { DEG, FT, KT, G0 } from '../src/core/util';
export { DEG, FT, KT, G0 };

const fdm = JSON.parse(fs.readFileSync('public/data/fdm.json', 'utf8'));
export const flat: World = { ground: () => ({ height: 0, normal: [0, 0, -1], paved: true }) };
export const LAT = 41 * DEG, LON = 29 * DEG;
/** Kuzeye doğru eğimli pist (eğim: m/m). LTFM 35R ≈ −0.008 */
export const sloped = (k: number): World => ({ ground: (la) => ({ height: la > LAT - 300 / 6371000 ? (la - LAT) * 6371000 * k : 0, normal: [-k, 0, -1], paved: true }) });
export function make(id: string, world: World = flat) { const def = createAircraft(fdm).find((a) => a.id === id)!; return new FlightSim(def, world); }
export const dist = (s: FlightSim, lat = LAT, lon = LON) => Math.hypot((s.lat - lat) * 6371000, (s.lon - lon) * 6371000 * Math.cos(lat));
export const run = (s: FlightSim, sec: number, f?: (t: number) => boolean | void) => { for (let t = 0; t < sec && !s.crashed; t += 1 / 60) { if (f?.(t) === true) return t; s.step(1 / 60); } return sec; };

/** Kalkış: tam güç, Vr'de çek, 35 ft'e kadar */
export function takeoff(id: string, flap: number, fuel?: number) {
  const s = make(id); if (fuel !== undefined) s.def.mass.fuelDefault = fuel;
  s.placeOnGround(LAT, LON, 0, flap); run(s, 2); s.controls.parking = false; s.controls.brake = 1; s.controls.throttle = 0.4; run(s, 4); s.controls.brake = 0; s.controls.throttle = 1;
  const r = { roll: 0, vlof: 0, tLof: 0, d35: 0, pitchLof: 0, drift: 0, maxPitch: 0 }; const fighter = s.def.kind === 'fighter';
  run(s, 90, (t) => {
    if (s.ias > s.def.speeds.rotate) s.controls.pitch = fighter ? (s.theta < 11 * DEG ? 0.55 : 0.05) : s.theta < 8.5 * DEG ? 0.6 : s.wow ? 0.25 : s.theta < 13 * DEG ? 0.35 : 0;
    s.controls.yaw = Math.max(-1, Math.min(1, -(s.psi) * 4)); r.maxPitch = Math.max(r.maxPitch, s.theta / DEG);
    if (!s.wow && !r.vlof && t > 5) { r.vlof = s.ias; r.roll = dist(s); r.tLof = t; r.pitchLof = s.theta / DEG; r.drift = (s.lon - LON) * 6371000 * Math.cos(LAT); }
    if (r.vlof && s.radioAlt > 35 * FT) { r.d35 = dist(s); return true; }
  });
  return { s, r };
}
/** 8 deniz mili finalden otopilotla iniş, otomatik fren */
export function landing(id: string, flap: number, wx = { windDir: 0, windKt: 0, turbulence: 0, dT: 0 }, world: World = flat, d0 = 14000) {
  const s = make(id, world), ap = new Autopilot(); s.weather = wx; const lat = LAT - d0 / 6371000, spd = s.def.speeds.approach;
  s.placeInAir(lat, LON, 300 + (d0 + 300) * Math.tan(3 * DEG) - 300 + 2, 0, spd, -3 * DEG, true, flap);
  ap.ils = { lat: LAT, lon: LON, elev: 0, hdg: 0, gs: 3 * DEG }; ap.engage(s); ap.setAthr(true, s); ap.spd = spd; ap.appArmed = true; ap.lateral = 'LOC'; ap.vertical = 'GS'; s.ap = (x, dt) => ap.update(x, dt);
  s.controls.autobrake = 2; s.controls.armSpoilers = true;
  const r = { vs: 0, ias: 0, tdDist: 0, pitch: 0, cross: 0, stop: 0, maxGs: 0, maxLoc: 0, throttle: 0, n1: 0, alpha: 0, maxOff: 0 }; let td = false;
  run(s, 330, (t) => {
    if (!td && t > 25 && s.radioAlt > 60) { r.maxGs = Math.max(r.maxGs, Math.abs(ap.dev!.gs) / DEG); r.maxLoc = Math.max(r.maxLoc, Math.abs(ap.dev!.loc) / DEG); r.throttle = s.controls.throttle; r.n1 = s.engines[0].n1; r.pitch = s.theta / DEG; r.alpha = s.alpha / DEG; }
    const e = s.events.find((x) => x.type === 'touchdown'); if (e && !td && e.type === 'touchdown') { td = true; r.vs = e.vs; r.ias = s.ias; r.tdDist = (s.lat - LAT) * 6371000; r.cross = (s.lon - LON) * 6371000 * Math.cos(LAT); s.controls.throttle = 0; s.controls.reverse = s.def.hasReverser; if (!s.def.hasReverser) s.controls.brake = 0.8; }
    if (td) { r.maxOff = Math.max(r.maxOff, Math.abs((s.lon - LON) * 6371000 * Math.cos(LAT))); if (s.gs < 30) s.controls.reverse = false; if (s.gs < 12) s.controls.brake = 0.5; if (s.gs < 2) { r.stop = (s.lat - LAT) * 6371000 - r.tdDist; return true; } }
  });
  return { s, r };
}
export function cruise(id: string, altFt: number, kias: number) {
  const s = make(id); s.placeInAir(LAT, LON, altFt * FT, 0, kias, 0, false, 0); const a0 = s.alpha / DEG, th0 = s.controls.throttle;
  let hmax = 0; const h0 = s.h, v0 = s.ias; run(s, 60, () => { hmax = Math.max(hmax, Math.abs(s.h - h0)); });
  return { s, mach: s.mach, alpha0: a0, throttle: th0, n1: s.engines[0].n1, dh: hmax, dv: s.ias - v0, ff: s.fuelFlow * 3600, phi: s.phi / DEG };
}
