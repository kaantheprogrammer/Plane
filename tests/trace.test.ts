import { test } from 'vitest';
import { make, run, LAT, LON, DEG } from './harness';
import { Autopilot } from '../src/physics/autopilot';
test.skipIf(!process.env.TRACE)('iz', () => {
  const id = process.env.TRACE!, s = make(id), ap = new Autopilot(), d0 = 14000; s.placeInAir(LAT - d0 / 6371000, LON, d0 * Math.tan(3 * DEG) + 17, 0, s.def.speeds.approach, -3 * DEG, true, s.def.id === 'b738' ? 7 : s.def.id === 'a320' ? 4 : 0);
  ap.ils = { lat: LAT, lon: LON, elev: 0, hdg: 0, gs: 3 * DEG }; ap.engage(s); ap.setAthr(true, s); ap.spd = s.def.speeds.approach; ap.appArmed = true; ap.lateral = 'LOC'; ap.vertical = 'GS'; s.ap = (x, dt) => ap.update(x, dt);
  let n = 0; run(s, 260, (t) => { if (n++ % (s.radioAlt < 40 ? 30 : 600) === 0) console.log(`T ${t.toFixed(1)} ra=${s.radioAlt.toFixed(1)} gsdev=${(ap.dev?.gs ?? 0) / DEG} ias=${s.ias.toFixed(1)} vs=${s.vs.toFixed(2)} th=${(s.theta / DEG).toFixed(2)} a=${(s.alpha / DEG).toFixed(2)} nz=${s.nz.toFixed(3)} el=${(s.fcs.elev / DEG).toFixed(2)} thr=${s.controls.throttle.toFixed(2)} n1=${s.engines[0].n1.toFixed(0)} ${ap.vertical} ${s.crashed ?? ''}`); return s.wow; });
});
