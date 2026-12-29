import { expect, test } from 'vitest';
import { landing, sloped, make, run, LAT, LON, DEG } from './harness';
const wx = { windDir: 30, windKt: 12, turbulence: 0.2, dT: 0 };
for (const [id, flap] of [['a320', 4], ['b738', 7], ['f16', 0], ['f15', 1], ['f22', 0]] as [string, number][]) for (const k of [-0.009, 0.009])
  test(`${id} eğimli pist %${(k * 100).toFixed(1)}`, () => { const { s, r } = landing(id, flap, wx, sloped(k), 5000); console.log(`[${id}] eğim ${(k * 100).toFixed(1)}% temas=${r.tdDist.toFixed(0)}m vs=${r.vs.toFixed(2)} dur=${r.stop.toFixed(0)}m ${s.crashed ?? ''}`); expect(s.crashed).toBeNull(); expect(r.tdDist).toBeGreaterThan(50); expect(r.tdDist).toBeLessThan(1100); expect(r.vs).toBeLessThan(2.6); expect(r.maxOff).toBeLessThan(8); expect(r.stop).toBeGreaterThan(300); }, 60000);
// Park hâlinde eğimde kaymamalı, sallanmamalı
test('eğimde park', () => { for (const id of ['f16', 'f15', 'f22', 'a320', 'b738']) { const s = make(id, sloped(-0.009)); s.placeOnGround(LAT, LON, 0, 0); run(s, 15); const d = Math.abs(s.lat - LAT) * 6371000; console.log(`[${id}] eğimde park kayma=${d.toFixed(3)}m θ=${(s.theta / DEG).toFixed(2)}`); expect(d).toBeLessThan(0.1); } }, 30000);
