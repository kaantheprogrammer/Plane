// OurAirports CSV -> public/data/airports.json (uçları bilinen, sert zeminli pistler)
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
function* csv(file) {
  const s = fs.readFileSync(path.join(ROOT, '.cache/geo', file), 'utf8'); let row = [], cur = '', q = false, head = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur.replace(/\r$/, '')); cur = ''; if (!head) head = row; else yield Object.fromEntries(head.map((h, k) => [h, row[k]])); row = []; } else cur += c;
  }
}
const n = (x) => (x === '' || x === undefined ? null : +x);
const rw = new Map();
for (const r of csv('runways.csv')) {
  if (r.closed === '1' || !/asp|con|pem|bit|tar|pcc|mac|asf|bet/i.test(r.surface) || !(+r.length_ft >= 4000)) continue;
  const v = [n(r.le_latitude_deg), n(r.le_longitude_deg), n(r.he_latitude_deg), n(r.he_longitude_deg)]; if (v.some((x) => x === null)) continue;
  const k = 111320, d = Math.hypot((v[2] - v[0]) * k, (v[3] - v[1]) * k * Math.cos(v[0] * Math.PI / 180)); if (Math.abs(d - r.length_ft * 0.3048) > 700 || d < 1000) continue;
  const a = [r.le_ident, r.he_ident, ...v.map((x) => +x.toFixed(6)), n(r.le_elevation_ft), n(r.he_elevation_ft), Math.round((n(r.width_ft) || 148) * 0.3048), Math.round((n(r.le_displaced_threshold_ft) || 0) * 0.3048), Math.round((n(r.he_displaced_threshold_ft) || 0) * 0.3048), +r.lighted];
  if (!rw.has(r.airport_ident)) rw.set(r.airport_ident, []); rw.get(r.airport_ident).push(a);
}
const out = [];
for (const a of csv('airports.csv')) {
  const r = rw.get(a.ident); if (!r || a.type === 'closed' || a.type === 'heliport') continue;
  const big = a.type === 'large_airport' ? 2 : a.type === 'medium_airport' ? 1 : 0;
  out.push([a.icao_code || a.ident, a.iata_code || '', a.name, a.municipality, a.iso_country, +(+a.latitude_deg).toFixed(4), +(+a.longitude_deg).toFixed(4), n(a.elevation_ft) ?? 0, big, r]);
}
out.sort((a, b) => b[8] - a[8]);
fs.writeFileSync(path.join(ROOT, 'public/data/airports.json'), JSON.stringify(out));
console.log(out.length, 'havalimanı', out.reduce((s, a) => s + a[9].length, 0), 'pist', (fs.statSync(path.join(ROOT, 'public/data/airports.json')).size / 1024).toFixed(0) + 'KB', '| TR:', out.filter((a) => a[4] === 'TR').length);
for (const id of ['LTFM', 'LTBA', 'LTFJ', 'LTAC', 'LTAI', 'LTBJ', 'LTAG']) console.log(id, JSON.stringify(out.find((a) => a[0] === id)?.slice(2)));
