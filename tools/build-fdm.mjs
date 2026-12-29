// JSBSim XML aerodinamik fonksiyonları + motor itki tabloları -> public/data/fdm.json
import fs from 'node:fs';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';

const ROOT = path.resolve(import.meta.dirname, '..');
const P = new XMLParser({ ignoreAttributes: false, preserveOrder: true, parseTagValue: false });
const read = (f) => P.parse(fs.readFileSync(path.join(ROOT, '.cache/jsbsim', f), 'utf8'));
const tag = (n) => Object.keys(n).find((k) => k !== ':@');
const kids = (nodes, t) => nodes.filter((n) => tag(n) === t);
const txt = (n) => (n[tag(n)] ?? []).map((c) => c['#text'] ?? '').join(' ').trim();
const find = (nodes, t) => { for (const n of nodes) { const k = tag(n); if (k === t) return n; if (Array.isArray(n[k])) { const r = find(n[k], t); if (r) return r; } } };

function table(node) {
  const c = node.table, iv = kids(c, 'independentVar'), data = kids(c, 'tableData');
  if (data.length !== 1) throw new Error('3B tablo desteklenmiyor');
  const rows = txt(data[0]).split(/[\r\n]+/).map((l) => l.trim().split(/\s+/).map(Number)).filter((r) => r.length && !Number.isNaN(r[0]));
  if (iv.length === 1) { const flat = rows.flat(); return { t1: txt(iv[0]), x: flat.filter((_, i) => i % 2 === 0), y: flat.filter((_, i) => i % 2 === 1) }; }
  const row = iv.find((n) => n[':@']['@_lookup'] === 'row'), col = iv.find((n) => n[':@']['@_lookup'] === 'column');
  const flat = rows.flat(), nc = rows[0].length, cols = flat.slice(0, nc), body = flat.slice(nc);
  if (body.length % (nc + 1)) throw new Error('tablo boyutu hatalı');
  const x = [], z = []; for (let i = 0; i < body.length; i += nc + 1) { x.push(body[i]); z.push(body.slice(i + 1, i + 1 + nc)); }
  return { t2: [txt(row), txt(col)], x, y: cols, z };
}
function expr(n) {
  const k = tag(n);
  if (k === 'property' || k === 'p') { const s = txt(n); return s.startsWith('-') ? { op: 'product', a: [{ v: -1 }, { p: s.slice(1) }] } : { p: s }; }
  if (k === 'value' || k === 'v') return { v: +txt(n) };
  if (k === 'table') return table(n);
  if (k === 'description' || k === '#text' || k === '#comment') return null;
  return { op: k, a: n[k].map(expr).filter(Boolean) };
}
const fn = (f) => { const a = f.function.map(expr).filter(Boolean); if (a.length !== 1) throw new Error('fonksiyon kökü'); return { name: f[':@']['@_name'], e: a[0] }; };

const out = { aero: {}, engine: {} };
for (const id of ['f16', 'f15', 'f22']) {
  const aero = find(read(`${id}.xml`), 'aerodynamics').aerodynamics;
  out.aero[id] = { pre: kids(aero, 'function').map(fn), axes: Object.fromEntries(kids(aero, 'axis').map((a) => [a[':@']['@_name'], kids(a.axis, 'function').map(fn)])) };
  const props = new Set(JSON.stringify(out.aero[id]).match(/(?:aero|fcs|velocities|gear|metrics)\/[\w\-/]+/g).filter((p) => !/coefficient|function/.test(p)));
  console.log(id, Object.entries(out.aero[id].axes).map(([k, v]) => `${k}:${v.length}`).join(' '), '\n  ', [...props].join(' '));
}
for (const [id, f] of [['F100', 'F100-PW-229.xml'], ['F119', 'F119-PW-1.xml']]) {
  const e = find(read(f), 'turbine_engine').turbine_engine;
  out.engine[id] = Object.fromEntries(kids(e, 'function').map((n) => [n[':@']['@_name'], table(find(n.function, 'table'))]));
}
fs.writeFileSync(path.join(ROOT, 'public/data/fdm.json'), JSON.stringify(out));
console.log('fdm.json', (fs.statSync(path.join(ROOT, 'public/data/fdm.json')).size / 1024).toFixed(0) + 'KB', Object.keys(out.engine.F100), Object.keys(out.engine.F119));
