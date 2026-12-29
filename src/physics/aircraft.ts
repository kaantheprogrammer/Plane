import { DEG, LBF, smoothstep } from '../core/util';
import { TableAero, TransportAero, type AeroData, type AeroIn, type AeroOut, type TransportCoeffs } from './aero';
import type { EngineSpec, Table2 } from './engine';
import type { AircraftDef, GearSpec, V3 } from './types';

export interface FdmFile { aero: Record<string, AeroData>; engine: Record<string, Record<string, { t2: [string, string]; x: number[]; y: number[]; z: number[][] }>> }

/** Model koordinatı (X sağ, Y yukarı, Z geri) -> CG'ye göre gövde ekseni (ileri, sağ, aşağı) */
const body = (cg: V3, p: V3): V3 => [cg[2] - p[2], p[0] - cg[0], cg[1] - p[1]];
const slug = 1.35581795; // slug·ft² -> kg·m²

export function createAircraft(fdm: FdmFile): AircraftDef[] {
  const t2 = (e: string, k: string): Table2 => fdm.engine[e][k];
  const afterburner = (e: string, milLbf: number, maxLbf: number, tsfc: number, atsfc: number, spool: number): EngineSpec => ({
    kind: 'afterburning', mil: milLbf * LBF, max: maxLbf * LBF, idleTable: t2(e, 'IdleThrust'), milTable: t2(e, 'MilThrust'), augTable: t2(e, 'AugThrust'), idleN1: 40, flightIdleN1: 42, tsfc, atsfc, spoolUp: spool,
  });
  const turbofan = (lbf: number, tsfc: number, spool: number): EngineSpec => ({ kind: 'turbofan', mil: lbf * LBF, idleN1: 20, flightIdleN1: 30, tsfc, spoolUp: spool });
  const gear = (cg: V3, nose: V3, main: V3, n: Omit<GearSpec, 'pos'>, m: Omit<GearSpec, 'pos'>): [GearSpec, GearSpec, GearSpec] => [
    { ...n, pos: body(cg, nose) }, { ...m, pos: body(cg, [-main[0], main[1], main[2]]) }, { ...m, pos: body(cg, main) },
  ];
  const hull = (cg: V3, pts: [string, V3][]) => pts.flatMap(([name, p]) => (p[0] ? [{ name, pos: body(cg, p) }, { name, pos: body(cg, [-p[0], p[1], p[2]]) }] : [{ name, pos: body(cg, p) }]));
  const extra = (cdGear: number, cdSb: number, S: number) => (i: AeroIn, q: number, o: AeroOut) => { o.D += q * S * (cdGear * i.gear + cdSb * i.speedbrake); };

  // ------------------------------------------------------------------ F-16C Block 50
  const f16cg: V3 = [0, -0.05, -0.31];
  const f16: AircraftDef = {
    id: 'f16', name: 'F-16C Fighting Falcon', short: 'F-16C', kind: 'fighter', desc: 'Tek motorlu, statik olarak kararsız, fly-by-wire çok rollü savaş uçağı. Aerodinamiği NASA TP-1538 rüzgâr tüneli verisidir.',
    aero: new TableAero(fdm.aero.f16, { S: 300, b: 30, c: 11.32, flapMix: 0.698, sbRad: 1.047, lefRad: 0.436 }),
    mass: { empty: 8936, payload: 350, fuelMax: 3160, fuelDefault: 2600, mtow: 19187 },
    inertia: { m: 9300, xx: 9496 * slug, yy: 55814 * slug, zz: 63100 * slug, xz: 982 * slug },
    aeroRef: [-0.0889, 0, -0.2286], engines: [{ spec: { ...afterburner('F100', 17155, 29100, 0.74, 2.05, 3.4), inlet: [1.45, 0.42] as [number, number] }, pos: [-4.5, 0, -0.05] }],
    gear: gear(f16cg, [0, -1.92, -3.02], [1.22, -1.8, 0.56], { k: 2.4e5, c: 2.4e4, stroke: 0.25, steer: 32 * DEG, brake: 0, maxLoad: 2.6e5 }, { k: 3.6e5, c: 4.2e4, stroke: 0.28, steer: 0, brake: 0.42, maxLoad: 4.2e5 }),
    hull: hull(f16cg, [['nose', [0, -0.35, -7.3]], ['belly', [0, -0.88, -2.5]], ['belly', [0, -0.75, 1]], ['tail', [0, -0.42, 5.4]], ['wing', [4.75, 0, 1.5]], ['belly', [0.6, -1.2, 2.8]]]),
    fcs: { kind: 'fighter', elev: { min: -25 * DEG, max: 25 * DEG, rate: 60 * DEG }, ail: { max: 21.5 * DEG, rate: 80 * DEG }, rud: { max: 30 * DEG, rate: 120 * DEG }, nzMax: 9, nzMin: -3, alphaMax: 25.5 * DEG, rollRate: 290 * DEG, tau: 0.05 },
    flaps: [{ name: 'OTO', pos: 0, slat: 0, vfe: 9999 }], autoFlaps: true, gearTime: 5, vle: 300, vmo: 800, mmo: 2.05,
    model: { cg: f16cg, eye: [0, 0.78, -4.0], chase: 19, length: 15 }, hasReverser: false, hasSpoilers: false,
    speeds: { rotate: 140, approach: 155, cruise: 420 },
    info: [['Motor', 'F110-GE-129 · 129 kN (AB)'], ['Azami hız', 'Mach 2,0'], ['Kalkış ağırlığı', '19.187 kg'], ['g sınırı', '+9 / −3'], ['Uzunluk', '15,0 m']],
  };

  // ------------------------------------------------------------------ F-15C
  const f15cg: V3 = [0, 0.12, 1.35];
  const f15: AircraftDef = {
    id: 'f15', name: 'F-15C Eagle', short: 'F-15C', kind: 'fighter', desc: 'Çift motorlu hava üstünlük uçağı. Dikey tırmanışta hızlanabilen itki/ağırlık oranı ve düşük kanat yükü.',
    aero: new TableAero(fdm.aero.f15, { S: 608, b: 42.83, c: 15.95, flapMix: 0, sbRad: 0.785, lefRad: 0,
      // JSBSim tablosunda yalnız M0.5 ve M1.4 sütunu var: ses altında M0.5 verisi geçerli kabul edilir
      machMap: (m) => (m < 0.95 ? Math.min(m, 0.5) : 0.5 + (m - 0.95) * 2),
      extra: (i, q, o) => { o.L *= 1 + 0.24 * smoothstep(0.1, 0.25, i.alpha); o.D *= 1 - 0.24 * smoothstep(0.02, 0.12, i.alpha); o.D += q * 56.5 * 0.013 * smoothstep(0.88, 1.2, i.mach); extra(0.022, 0.055, 56.5)(i, q, o); o.L += q * 56.5 * 0.18 * i.flap; o.D += q * 56.5 * 0.03 * i.flap; o.l += q * 56.5 * 13.05 * 0.055 * i.ail * Math.max(0.2, 1 - Math.max(0, i.alpha) * 1.8); } // diferansiyel stabilatör katkısı
      }),
    mass: { empty: 12973, payload: 700, fuelMax: 6103, fuelDefault: 4600, mtow: 30845 },
    inertia: { m: 15400, xx: 28700 * slug, yy: 165100 * slug, zz: 187900 * slug, xz: 520 * slug },
    aeroRef: [0.26, 0, 0.114], engines: [-0.72, 0.72].map((y) => ({ spec: { ...afterburner('F100', 14590, 23770, 0.73, 2.0, 3.6), inlet: [1.6, 0.3] as [number, number] }, pos: [-5.5, y, 0.05] as V3 })),
    gear: gear(f15cg, [0, -1.96, -3.28], [1.56, -2.05, 2.0], { k: 2.0e5, c: 2.3e4, stroke: 0.3, steer: 45 * DEG, brake: 0, maxLoad: 4.2e5 }, { k: 5.6e5, c: 6.6e4, stroke: 0.32, steer: 0, brake: 0.42, maxLoad: 6.8e5 }),
    hull: hull(f15cg, [['nose', [0, -0.2, -9]], ['belly', [0, -0.9, -2]], ['belly', [1, -0.7, 2]], ['tail', [0.7, -0.55, 7.4]], ['wing', [6.25, 0.6, 3.5]]]),
    fcs: { kind: 'fighter', elev: { min: -26 * DEG, max: 15 * DEG, rate: 46 * DEG }, ail: { max: 20 * DEG, rate: 100 * DEG }, rud: { max: 30 * DEG, rate: 105 * DEG }, nzMax: 9, nzMin: -3, alphaMax: 30 * DEG, rollRate: 220 * DEG, tau: 0.05 },
    flaps: [{ name: 'KAPALI', pos: 0, slat: 0, vfe: 9999 }, { name: 'AÇIK', pos: 1, slat: 0, vfe: 250 }], gearTime: 5.5, vle: 300, vmo: 800, mmo: 2.5,
    model: { cg: f15cg, eye: [0, 1.38, -4.45], chase: 24, length: 19.4 }, hasReverser: false, hasSpoilers: false,
    speeds: { rotate: 135, approach: 155, cruise: 450 },
    info: [['Motor', '2 × F100-PW-220 · 106 kN (AB)'], ['Azami hız', 'Mach 2,5'], ['Kalkış ağırlığı', '30.845 kg'], ['g sınırı', '+9 / −3'], ['Uzunluk', '19,4 m']],
  };

  // ------------------------------------------------------------------ F-22A
  const f22cg: V3 = [0, -0.45, 1.69];
  const f22: AircraftDef = {
    id: 'f22', name: 'F-22A Raptor', short: 'F-22A', kind: 'fighter', desc: 'Beşinci nesil hayalet avcı. İtki yönlendirme ile yüksek hücum açısı, art yakıcısız ses üstü seyir.',
    aero: new TableAero(fdm.aero.f22, { S: 840, b: 44.49, c: 23.06, flapMix: 0, sbRad: 1, lefRad: 0.5 }),
    mass: { empty: 19700, payload: 900, fuelMax: 8200, fuelDefault: 6000, mtow: 38000 },
    inertia: { m: 25500, xx: 56005 * slug, yy: 280766 * slug, zz: 354090 * slug, xz: 713 * slug },
    aeroRef: [0.714, 0, -0.35], engines: [-0.55, 0.55].map((y) => ({ spec: { ...afterburner('F119', 26000, 35000, 0.8, 1.95, 3.0), inlet: [1.7, 0.25] as [number, number] }, pos: [-6.5, y, 0] as V3 })),
    gear: gear(f22cg, [0, -2.59, -3.49], [1.65, -2.58, 2.28], { k: 3.2e5, c: 3.8e4, stroke: 0.3, steer: 45 * DEG, brake: 0, maxLoad: 7e5 }, { k: 8.8e5, c: 1.05e5, stroke: 0.35, steer: 0, brake: 0.42, maxLoad: 1.1e6 }),
    hull: hull(f22cg, [['nose', [0, -0.6, -8.8]], ['belly', [0, -1.5, -2]], ['belly', [1.2, -1.3, 3]], ['tail', [0.6, -1.0, 8.4]], ['wing', [6.7, -0.5, 4.5]]]),
    fcs: { kind: 'fighter', elev: { min: -30 * DEG, max: 30 * DEG, rate: 60 * DEG }, ail: { max: 25 * DEG, rate: 90 * DEG }, rud: { max: 30 * DEG, rate: 80 * DEG }, tvc: 20 * DEG, nzMax: 9, nzMin: -3, alphaMax: 42 * DEG, rollRate: 270 * DEG, tau: 0.05 },
    flaps: [{ name: 'OTO', pos: 0, slat: 0, vfe: 9999 }], autoFlaps: true, gearTime: 5, vle: 300, vmo: 800, mmo: 2.25,
    model: { cg: f22cg, eye: [0, 0.48, -5.05], chase: 24, length: 18.9 }, hasReverser: false, hasSpoilers: false,
    speeds: { rotate: 140, approach: 148, cruise: 480 },
    info: [['Motor', '2 × F119-PW-100 · 156 kN (AB)'], ['Azami hız', 'Mach 2,25'], ['Süper seyir', 'Mach 1,8'], ['Kalkış ağırlığı', '38.000 kg'], ['Uzunluk', '18,9 m']],
  };

  // ------------------------------------------------------------------ A320neo
  const lateral = { CYb: -0.9, Clb: -0.08, Clp: -0.46, Clr: 0.1, Clda: 0.075, Cnb: 0.14, Cnp: -0.03, Cnr: -0.22, Cnda: -0.003, Cndr: -0.105, Cldr: 0.012, CYdr: 0.2 };
  const aA320: TransportCoeffs = {
    S: 122.6, b: 35.8, c: 4.19, CL0: 0.21, CLa: 5.1, CLmaxClean: 1.48, sweepCos: 0.906, CD0: 0.0192, k: 0.0365, CDgear: 0.018, mdd0: 0.862,
    flaps: { pos: [0, 0.25, 0.375, 0.5, 1], dCL: [0, 0.33, 0.52, 0.68, 0.96], CLmax: [1.48, 2.05, 2.35, 2.52, 2.78], dCD: [0, 0.012, 0.024, 0.036, 0.074], dCm: [0, -0.02, -0.035, -0.05, -0.07] },
    spoilerCL: -0.22, spoilerCD: 0.04, brakeCL: 0.22, brakeCD: 0.075, Cm0: 0.06, Cma: -1.15, Cmq: -26, Cmad: -8, Cmde: -1.25, CLde: 0.35, ...lateral,
  };
  const a320cg: V3 = [0, -0.95, -2.2];
  const a320: AircraftDef = {
    id: 'a320', name: 'Airbus A320neo', short: 'A320neo', kind: 'airliner', desc: 'Dar gövdeli yolcu uçağı. Airbus “normal law” fly-by-wire: g komutlu çubuk, otomatik trim ve uçuş zarfı korumaları.',
    aero: new TransportAero(aA320),
    mass: { empty: 44300, payload: 14000, fuelMax: 18730, fuelDefault: 6000, mtow: 79000 },
    inertia: { m: 64000, xx: 1.25e6, yy: 3.15e6, zz: 4.3e6, xz: 1.0e5 },
    aeroRef: [0, 0, 0], engines: [-5.63, 5.63].map((y) => ({ spec: turbofan(27120, 0.36, 7.0), pos: [2.5, y, 1.3] as V3 })),
    gear: gear(a320cg, [0, -4.34, -13.65], [3.86, -4.39, -1.13], { k: 3.2e5, c: 4.2e4, stroke: 0.4, steer: 75 * DEG, brake: 0, maxLoad: 9e5 }, { k: 1.1e6, c: 1.75e5, stroke: 0.46, steer: 0, brake: 0.42, maxLoad: 2.1e6 }),
    hull: hull(a320cg, [['nose', [0, -1.6, -17.8]], ['belly', [0, -2.65, -6]], ['belly', [0, -2.65, 4]], ['tail', [0, -1.49, 11]], ['wing', [17.6, 0.3, 2.8]], ['engine', [5.63, -3.55, -5.5]]]),
    fcs: { kind: 'airbus', elev: { min: -30 * DEG, max: 17 * DEG, rate: 40 * DEG }, ail: { max: 25 * DEG, rate: 45 * DEG }, rud: { max: 25 * DEG, rate: 40 * DEG }, nzMax: 2.5, nzMin: -1, alphaMax: 17 * DEG, rollRate: 15 * DEG, tau: 0.09 },
    flaps: [{ name: '0', pos: 0, slat: 0, vfe: 9999 }, { name: '1+F', pos: 0.25, slat: 0.67, vfe: 215 }, { name: '2', pos: 0.375, slat: 0.8, vfe: 200 }, { name: '3', pos: 0.5, slat: 0.8, vfe: 185 }, { name: 'FULL', pos: 1, slat: 1, vfe: 177 }],
    gearTime: 11, vle: 280, vmo: 350, mmo: 0.82, model: { cg: a320cg, eye: [-0.53, 0.66, -16.05], chase: 52, length: 37.6 }, hasReverser: true, hasSpoilers: true,
    speeds: { rotate: 138, approach: 136, cruise: 290 },
    info: [['Motor', '2 × CFM LEAP-1A26 · 121 kN'], ['Seyir', 'Mach 0,78'], ['Kalkış ağırlığı', '79.000 kg'], ['Menzil', '6.300 km'], ['Kanat açıklığı', '35,8 m']],
  };

  // ------------------------------------------------------------------ B737-800
  const aB738: TransportCoeffs = {
    S: 124.6, b: 35.8, c: 3.96, CL0: 0.2, CLa: 5.0, CLmaxClean: 1.4, sweepCos: 0.906, CD0: 0.0202, k: 0.0385, CDgear: 0.019, mdd0: 0.858,
    flaps: {
      pos: [0, 0.125, 0.2, 0.3, 0.4, 0.5, 0.7, 0.8, 1], dCL: [0, 0.15, 0.22, 0.34, 0.45, 0.52, 0.6, 0.68, 0.92], CLmax: [1.4, 1.68, 1.75, 1.85, 1.93, 2.0, 2.1, 2.2, 2.42],
      dCD: [0, 0.007, 0.01, 0.015, 0.022, 0.03, 0.045, 0.06, 0.092], dCm: [0, -0.01, -0.015, -0.025, -0.03, -0.035, -0.045, -0.05, -0.07],
    },
    spoilerCL: -0.22, spoilerCD: 0.04, brakeCL: 0.25, brakeCD: 0.075, Cm0: 0.06, Cma: -1.2, Cmq: -25, Cmad: -8, Cmde: -1.3, CLde: 0.36, ...lateral,
  };
  const b738cg: V3 = [0, -0.35, -1.0];
  const b738: AircraftDef = {
    id: 'b738', name: 'Boeing 737-800', short: 'B737-800', kind: 'airliner', desc: 'Dünyanın en yaygın yolcu uçaklarından. Klasik kumanda: lövye doğrudan yüzeylere bağlı, trim pilotun işi.',
    aero: new TransportAero(aB738),
    mass: { empty: 41413, payload: 15000, fuelMax: 20890, fuelDefault: 7000, mtow: 79016 },
    inertia: { m: 63500, xx: 1.2e6, yy: 3.2e6, zz: 4.2e6, xz: 1.0e5 },
    aeroRef: [0, 0, 0], engines: [-5.17, 5.17].map((y) => ({ spec: turbofan(26300, 0.395, 6.5), pos: [2.5, y, 0.95] as V3 })),
    gear: gear(b738cg, [0, -2.84, -15.5], [2.87, -3.01, 0.29], { k: 3.0e5, c: 4e4, stroke: 0.36, steer: 78 * DEG, brake: 0, maxLoad: 9e5 }, { k: 1.15e6, c: 1.75e5, stroke: 0.42, steer: 0, brake: 0.42, maxLoad: 2.1e6 }),
    hull: hull(b738cg, [['nose', [0, -0.6, -18.8]], ['belly', [0, -1.4, -6]], ['belly', [0, -1.4, 5]], ['tail', [0, -1.03, 10.5]], ['wing', [17.6, 1.0, 4]], ['engine', [5.17, -2.15, -5]]]),
    fcs: { kind: 'boeing', elev: { min: -22 * DEG, max: 18 * DEG, rate: 40 * DEG }, ail: { max: 25 * DEG, rate: 45 * DEG }, rud: { max: 26 * DEG, rate: 40 * DEG }, nzMax: 2.5, nzMin: -1, alphaMax: 18 * DEG, rollRate: 15 * DEG, tau: 0.09 },
    flaps: [['0', 0, 0, 9999], ['1', 0.125, 0.6, 250], ['2', 0.2, 0.6, 250], ['5', 0.3, 0.6, 250], ['10', 0.4, 0.8, 210], ['15', 0.5, 0.8, 200], ['25', 0.7, 1, 190], ['30', 0.8, 1, 175], ['40', 1, 1, 162]].map(([n, p, s, v]) => ({ name: n as string, pos: p as number, slat: s as number, vfe: v as number })),
    gearTime: 9, vle: 270, vmo: 340, mmo: 0.82, model: { cg: b738cg, eye: [-0.52, 1.2, -17.15], chase: 54, length: 39.5 }, hasReverser: true, hasSpoilers: true,
    speeds: { rotate: 140, approach: 148, cruise: 280 },
    info: [['Motor', '2 × CFM56-7B26 · 117 kN'], ['Seyir', 'Mach 0,785'], ['Kalkış ağırlığı', '79.016 kg'], ['Menzil', '5.400 km'], ['Kanat açıklığı', '35,8 m']],
  };
  return [f16, a320, b738, f15, f22];
}
