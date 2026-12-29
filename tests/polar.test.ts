import { test } from 'vitest';
import { make, LAT, LON, DEG } from './harness';
import type { AeroOut } from '../src/physics/aero';
test.skipIf(!process.env.POLAR)('polar', () => { for (const id of process.env.POLAR!.split(',')) { const s = make(id); s.placeInAir(LAT, LON, 1000, 0, 300, 0, false, 0); const o: AeroOut = { L: 0, D: 0, Y: 0, l: 0, m: 0, n: 0 }, q = s.aeroIn.qbar * s.def.aero.S;
  for (const M of [0.3, 0.85]) console.log(`P ${id} M${M} ` + [0, 4, 8, 12, 16, 20, 24, 28, 32, 40].map((a) => { const r = [0, -15].map((e) => { s.def.aero.eval({ ...s.aeroIn, alpha: a * DEG, beta: 0, p: 0, q: 0, r: 0, alphaDot: 0, betaDot: 0, elev: e * DEG, flap: 0, mach: M, gear: 0 }, o); const m = s.momentsAboutCg(o, a * DEG, 0)[1]; return [o.L / q, o.D / q, m / q / s.def.aero.c]; }); return `${a}°:CL${r[0][0].toFixed(2)}/${r[1][0].toFixed(2)} CD${r[0][1].toFixed(3)} Cm${r[0][2].toFixed(3)}/${r[1][2].toFixed(3)}`; }).join(' | ')); } });
