// Kumanda yüzeyleri modelde doğru yöne mi oynuyor? (çek → irtifa yukarı, sağ yatış → sağ kanatçık yukarı, sağ pedal → dümen sağa)
import fs from 'node:fs';
import * as THREE from 'three';
import { expect, test } from 'vitest';
import { Rig, type RigFile } from '../src/aircraft/rig';
import { rigProps } from '../src/aircraft/visual';
import { make, LAT, LON } from './harness';

const load = (id: string) => JSON.parse(fs.readFileSync(`public/aircraft/${id}/rig.json`, 'utf8')) as RigFile;
/** Bir özelliğe bağlı parçaların firar kenarının (menteşenin 1 m gerisi) yer değiştirmesi */
function probe(id: string, input: Partial<{ pitch: number; roll: number; yaw: number }>, props: string[]) {
  const s = make(id); s.placeInAir(LAT, LON, 2500, 0, s.def.kind === 'fighter' ? 300 : 220, 0, false, 0); for (let i = 0; i < 30; i++) s.step(1 / 60);
  const file = load(id), root = new THREE.Group(); for (const n of file.nodes) { const o = new THREE.Object3D(); o.name = n.node; root.add(o); }
  const rig = new Rig(file, root), at = () => { rig.update(rigProps(s, { fan: 0, doors: 1 })); return new Map(file.nodes.map((n) => [n.node, root.getObjectByName(n.node)!.matrix.clone()])); };
  const a = at(); Object.assign(s.controls, input); for (let i = 0; i < 14; i++) s.step(1 / 60); const b = at();
  return file.nodes.flatMap((n) => n.seq.map((i) => file.anims[i]).filter((x) => x.type === 'rotate' && props.includes(x.prop ?? '')).map((x) => { const p = new THREE.Vector3(x.center[0], x.center[1], x.center[2] + 1), d = p.clone().applyMatrix4(b.get(n.node)!).sub(p.clone().applyMatrix4(a.get(n.node)!)); return { prop: x.prop!, side: Math.sign(x.center[0]), dx: d.x, dy: d.y }; }));
}
for (const id of ['f16', 'f15', 'f22', 'a320', 'b738']) test(`${id} kumanda yüzeyi yönleri`, () => {
  const pull = probe(id, { pitch: 1 }, ['elevL', 'elevR']); expect(pull.length).toBeGreaterThan(0); for (const e of pull) expect(e.dy, `çek ${e.prop}`).toBeGreaterThan(0.01);
  const roll = probe(id, { roll: 1 }, ['ailL', 'ailR', 'flaperonL', 'flaperonR']); expect(new Set(roll.map((e) => e.prop)).size).toBe(2); for (const e of roll) expect(e.dy * (e.prop.endsWith('R') ? 1 : -1), `sağ yatış ${e.prop}`).toBeGreaterThan(0.01);
  const yaw = probe(id, { yaw: 1 }, ['rudder']); expect(yaw.length).toBeGreaterThan(0); for (const e of yaw) expect(e.dx, 'sağ pedal').toBeGreaterThan(0.01);
});
test('animasyon tabloları artan sırada kullanılıyor', () => { for (const id of ['f22', 'b738']) { const f = load(id); new Rig(f, new THREE.Group()); for (const a of f.anims) for (let i = 1; i < (a.table?.length ?? 0); i++) expect(a.table![i][0]).toBeGreaterThanOrEqual(a.table![i - 1][0]); } });
