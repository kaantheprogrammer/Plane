import { expect } from 'vitest';
import { make, takeoff, landing, cruise, run, LAT, LON, DEG, FT, KT, G0 } from './harness';
import type { AeroOut } from '../src/physics/aero';
const f = (x: number, d = 1) => x.toFixed(d);
const show = (o: object) => Object.entries(o).map(([k, v]) => `${k}=${typeof v === 'number' ? f(v, 2) : v}`).join(' ');

function signs(id: string) {
  const s = make(id); s.placeInAir(LAT, LON, 2000, 0, s.def.kind === 'fighter' ? 300 : 220, 0, false, 0);
  const i = { ...s.aeroIn }, o: AeroOut = { L: 0, D: 0, Y: 0, l: 0, m: 0, n: 0 }, e = (k: 'elev' | 'ail' | 'rud' | 'alpha' | 'beta') => { const j = { ...i }; s.def.aero.eval(j, o); const m0 = s.momentsAboutCg(o, j.alpha, j.beta); (j as any)[k] += 0.05; s.def.aero.eval(j, o); const m1 = s.momentsAboutCg(o, j.alpha, j.beta); return m1.map((v, n) => (v - m0[n]) / 0.05 / (i.qbar * s.def.aero.S)); };
  const r = { Cmde: e('elev')[1], Clda: e('ail')[0], Cnda: e('ail')[2], Cndr: e('rud')[2], Cldr: e('rud')[0], Cma: e('alpha')[1], Cnb: e('beta')[2], Clb: e('beta')[0] };
  console.log(`[${id}] işaretler ${Object.entries(r).map(([k, v]) => `${k}=${v.toFixed(3)}`).join(' ')}`);
  expect(r.Cmde).toBeLessThan(0); expect(r.Clda).toBeGreaterThan(0); expect(r.Cndr).toBeLessThan(0); expect(r.Cnb).toBeGreaterThan(0);
}
function rest(id: string) {
  const s = make(id); s.placeOnGround(LAT, LON, 0, 0); const h0 = s.h, p0 = s.theta; run(s, 6);
  console.log(`[${id}] yerde: dh=${f((s.h - h0) * 100, 2)}cm pitch=${f(p0 / DEG, 2)}->${f(s.theta / DEG, 2)}° comp=${s.comp.map((c) => f(c, 2))} hız=${f(s.gs, 3)}`);
  expect(s.crashed).toBeNull(); expect(Math.abs(s.h - h0)).toBeLessThan(0.05); expect(s.gs).toBeLessThan(0.05);
}
export function airliner(id: string) {
  signs(id); rest(id);
  const toFlap = id === 'a320' ? 1 : 3, ldFlap = id === 'a320' ? 4 : 7;
  { const s = make(id); s.placeInAir(LAT, LON, 1000, 0, 200, 0, false, 0); const v = s.def.flaps.map((d) => { s.flapPos = d.pos; return `${d.name}:${f(s.stallKias(), 0)}`; }); console.log(`[${id}] ${f(s.mass / 1000)}t Vs1g ${v.join(' ')}`); }
  const c = cruise(id, 35000, id === 'a320' ? 262 : 264); console.log(`[${id}] FL350 seyir M=${f(c.mach, 3)} α=${f(c.alpha0, 2)}° gaz=${f(c.throttle, 2)} N1=${f(c.n1)} yakıt=${f(c.ff, 0)}kg/h 60s: dh=${f(c.dh)}m dv=${f(c.dv)}kt φ=${f(c.phi, 2)}`);
  const t = takeoff(id, toFlap); console.log(`[${id}] kalkış ${show(t.r)}`);
  { const s = t.s; s.controls.gear = false; s.controls.flap = 0; s.ap = null; s.controls.pitch = 0; run(s, 25); const v0 = s.vsFpm; console.log(`[${id}] 25s sonra ias=${f(s.ias)} pitch=${f(s.theta / DEG)} vs=${f(v0, 0)}fpm φ=${f(s.phi / DEG)} çöktü=${s.crashed}`); expect(s.crashed).toBeNull(); }
  const l = landing(id, ldFlap); console.log(`[${id}] iniş ${show(l.r)} ${l.s.crashed ?? ''}`);
  const lw = landing(id, ldFlap, { windDir: 60, windKt: 18, turbulence: 0.6, dT: 0 }); console.log(`[${id}] iniş (18kt yan rüzgâr+türbülans) ${show(lw.r)} ${lw.s.crashed ?? ''}`);
  { // manuel yatış: 25° dönüşte irtifa ve dönüş hızı
    const s = make(id); s.placeInAir(LAT, LON, 3000, 0, 250, 0, false, 0); let pmax = 0; run(s, 12, () => { s.controls.roll = s.phi < 25 * DEG ? 1 : 0; pmax = Math.max(pmax, s.w[0] / DEG); }); s.controls.roll = 0; const h0 = s.h, p0 = s.psi; run(s, 20); const om = ((s.psi - p0) / DEG + 360) % 360 / 20;
    console.log(`[${id}] yatış: pmax=${f(pmax)}°/s φ=${f(s.phi / DEG)} dönüş=${f(om, 2)}°/s (teorik ${f((G0 * Math.tan(s.phi)) / s.V / DEG, 2)}) dh=${f(s.h - h0)}m β=${f(s.beta / DEG, 2)}`);
  }
  { // stall: gaz rölantide sürekli çek
    const s = make(id); s.placeInAir(LAT, LON, 4000, 0, 200, 0, false, 0); s.controls.throttle = 0; let vmin = 999, amax = 0; run(s, 70, () => { s.controls.pitch = 1; vmin = Math.min(vmin, s.ias); amax = Math.max(amax, s.alpha / DEG); }); console.log(`[${id}] çubuk geride: Vmin=${f(vmin)}kt (Vs ${f(s.stallKias())}) αmax=${f(amax)}° (αstall ${f((s.def.aero.alphaStall?.(0, s.mach) ?? 0) / DEG)}) φ=${f(s.phi / DEG)} vs=${f(s.vsFpm, 0)} θ=${f(s.theta / DEG)}`);
  }
  expect(l.s.crashed).toBeNull(); expect(lw.s.crashed).toBeNull(); expect(t.r.vlof).toBeGreaterThan(110);
}
export function fighter(id: string) {
  signs(id); rest(id);
  { const s = make(id); s.placeInAir(LAT, LON, 1000, 0, 250, 0, false, 0); s.flapPos = 1; console.log(`[${id}] ${f(s.mass / 1000)}t Vmin(α lim)=${f(s.stallKias(), 0)}kt`); }
  const c = cruise(id, 30000, 300); console.log(`[${id}] FL300 M=${f(c.mach, 2)} α=${f(c.alpha0, 2)}° gaz=${f(c.throttle, 2)} yakıt=${f(c.ff, 0)}kg/h dh=${f(c.dh)}m dv=${f(c.dv)} φ=${f(c.phi, 2)}`);
  const t = takeoff(id, 0); console.log(`[${id}] kalkış ${show(t.r)}`);
  { const s = t.s; s.controls.gear = false; s.controls.pitch = 0; run(s, 15); console.log(`[${id}] +15s ias=${f(s.ias)} θ=${f(s.theta / DEG)} çöktü=${s.crashed}`); }
  const l = landing(id, s0(id)); console.log(`[${id}] iniş ${show(l.r)} ${l.s.crashed ?? ''}`);
  { const s = make(id); s.placeInAir(LAT, LON, 3000, 0, 400, 0, false, 0); s.controls.throttle = 0.8; let p = 0; let t90 = 0; run(s, 3, (tt) => { s.controls.roll = 1; p = Math.max(p, s.w[0] / DEG); if (!t90 && s.phi > 90 * DEG) t90 = tt; }); console.log(`[${id}] yuvarlanma ${f(p, 0)}°/s, 90° = ${f(t90, 2)}s`); }
  { const s = make(id); s.placeInAir(LAT, LON, 3000, 0, 450, 0, false, 0); s.controls.throttle = 1; let g = 0, a = 0, tg = 0; run(s, 4, (tt) => { s.controls.pitch = 1; g = Math.max(g, s.nz); if (!tg && s.nz > 8) tg = tt; a = Math.max(a, s.alpha / DEG); }); console.log(`[${id}] tam çekiş: nz=${f(g)} (8g'ye ${f(tg, 2)}s) αmax=${f(a)}°`); expect(g).toBeLessThan(9.9); expect(g).toBeGreaterThan(7.5); }
  { // sürekli dönüş: 1500 m, tam AB, hız sabit kalacak g
    const s = make(id); s.placeInAir(LAT, LON, 1500, 0, 420, 0, false, 0); s.controls.throttle = 1; s.setEuler(80 * DEG, s.theta, 0); let om = 0;
    s.ap = () => { const nzWant = Math.min(8.8, Math.max(3, 6 + (s.ias - 400) * 0.05)); const need = Math.acos(Math.min(0.95, Math.max(1 / nzWant - s.gamma * 0.6, 0.02))); return { nz: nzWant, phi: need }; };
    let p0 = 0; run(s, 45, (tt) => { if (tt > 25 && !p0) p0 = 1; if (tt > 25) om += Math.hypot(...s.w) / 60; }); console.log(`[${id}] sürekli dönüş ≈ ${f(om / 20 / DEG)}°/s nz=${f(s.nz)} ias=${f(s.ias)} h=${f(s.h, 0)}`);
  }
  { // azami hız 11 km AB
    const s = make(id); s.placeInAir(LAT, LON, 11500, 0, 350, 0, false, 0); s.controls.throttle = 1; s.def.mass.fuelMax = 1e9; s.fuel = 4000; let last = 0; run(s, 240, () => { s.fuel = 4000; last = s.mach; s.ap = () => ({ nz: Math.max(0, Math.min(2, 1 + (11500 - s.h) * 0.002 - s.vs * 0.02)), phi: 0 }); }); console.log(`[${id}] 11,5 km AB: M=${f(last, 2)} h=${f(s.h, 0)}`);
    const s2 = make(id); s2.placeInAir(LAT, LON, 500, 0, 450, 0, false, 0); s2.controls.throttle = 1; const rate = { v: 0 }; s2.ap = () => ({ nz: s2.theta < 60 * DEG ? 3.5 : Math.cos(s2.theta), phi: 0 }); run(s2, 25, () => { rate.v = Math.max(rate.v, s2.vsFpm); }); console.log(`[${id}] tırmanma ${f(rate.v, 0)} fpm, 25s'de h=${f(s2.h, 0)}m`);
  }
  expect(l.s.crashed).toBeNull(); expect(t.s.crashed).toBeNull();
}
const s0 = (id: string) => (id === 'f15' ? 1 : 0);
void KT; void FT;
