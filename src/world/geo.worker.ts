// Arka plan işleri: yükseklik karosu çözme, arazi ağı üretimi, OSM bina ağı üretimi.
import { PbfReader } from 'pbf';
import { VectorTile, classifyRings } from '@mapbox/vector-tile';
import earcut from 'earcut';
import { flatten, type FlatZone } from './flatten';

const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F), D2R = Math.PI / 180, N = 32;
const ctx = self as unknown as { postMessage(m: unknown, t?: Transferable[]): void; onmessage: ((e: MessageEvent) => void) | null };
let zones: FlatZone[] = [];
const lonOf = (x: number, z: number) => ((x / 2 ** z) * 360 - 180) * D2R, latOf = (y: number, z: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z)));
const ecef = (lat: number, lon: number, h: number) => { const s = Math.sin(lat), c = Math.cos(lat), n = A / Math.sqrt(1 - E2 * s * s); return [(n + h) * c * Math.cos(lon), (n + h) * c * Math.sin(lon), (n * (1 - E2) + h) * s]; };

const cache = new Map<string, Promise<Float32Array | null>>();
const canvas = new OffscreenCanvas(256, 256), g2 = canvas.getContext('2d', { willReadFrequently: true })!;
async function retry(url: string, n = 3): Promise<Response | null> {
  for (let i = 0; i < n; i++) { try { const r = await fetch(url); if (r.ok) return r; if (r.status === 404 || r.status === 403) return null; } catch { /* ağ hatası: tekrar dene */ } await new Promise((r) => setTimeout(r, 400 * 2 ** i)); }
  return null;
}
function elevation(z: number, x: number, y: number): Promise<Float32Array | null> {
  const key = `${z}/${x}/${y}`; let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const r = await retry(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`); if (!r) return null;
      const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      g2.drawImage(bmp, 0, 0); const d = g2.getImageData(0, 0, 256, 256).data, out = new Float32Array(65536);
      for (let i = 0; i < 65536; i++) out[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
      bmp.close(); return out;
    })();
    cache.set(key, p); if (cache.size > 220) cache.delete(cache.keys().next().value!);
    void p.then((v) => { if (!v) cache.delete(key); });
  }
  return p;
}
const bilinear = (d: Float32Array, u: number, v: number) => {
  const x = Math.max(0, Math.min(254.999, u * 256 - 0.5)), y = Math.max(0, Math.min(254.999, v * 256 - 0.5)), i = x | 0, j = y | 0, fx = x - i, fy = y - j, k = j * 256 + i;
  return (d[k] * (1 - fx) + d[k + 1] * fx) * (1 - fy) + (d[k + 256] * (1 - fx) + d[k + 257] * fx) * fy;
};

async function mesh(id: number, z: number, x: number, y: number) {
  const ez = Math.max(0, Math.min(13, z - 2)), sh = z - ez, ex = x >> sh, ey = y >> sh, d = await elevation(ez, ex, ey), sc = 1 / 2 ** sh, ox = (x - (ex << sh)) * sc, oy = (y - (ey << sh)) * sc;
  const near = zones.filter((q) => { const la = latOf(y + 0.5, z), lo = lonOf(x + 0.5, z), half = (Math.PI * A * Math.cos(la)) / 2 ** z; return Math.abs(la - q.lat) * A < q.radius + half * 1.2 && Math.abs(lo - q.lon) * A * Math.cos(la) < q.radius + half * 1.2; });
  const c = ecef(latOf(y + 0.5, z), lonOf(x + 0.5, z), 0), M = N + 1, S = N + 3, H = new Float32Array(S * S), W = new Float32Array(S * S), lats = new Float64Array(S), lons = new Float64Array(S);
  for (let i = 0; i < S; i++) { lats[i] = latOf(y + (i - 1) / N, z); lons[i] = lonOf(x + (i - 1) / N, z); }
  let lo = 1e9, hi = -1e9;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const raw = d ? bilinear(d, ox + ((i - 1) / N) * sc, oy + ((j - 1) / N) * sc) : 0; let h = Math.max(0, raw); if (near.length) h = flatten(near, lats[j], lons[i], h, 0.35);
    const zone = Math.abs(h - Math.max(0, raw)) > 0.02, /* düzleme ağırlığı: pistten uzaktaki deniz, meydan bölgesinde de deniz kalsın */ coast = zone && raw <= 0.5 && (h - flatten(near, lats[j], lons[i], Math.max(0, raw) - 100, 0.35)) / 100 > 0.12;
    H[j * S + i] = h; W[j * S + i] = coast ? 0.4 : zone ? 0 : raw > 1.5 ? 0.25 + 0.15 * Math.max(0, Math.min(1, (3 - raw) / 1.5)) : 0.4 + 0.6 * Math.max(0, Math.min(1, -raw / 3)); /* 0: meydan (asla su değil), 0.25: kara, 0.4: deniz seviyesi, 1: deniz */ if (i && j && i < S - 1 && j < S - 1) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
  }
  const cnt = M * M + 4 * M, pos = new Float32Array(cnt * 3), nor = new Int16Array(cnt * 4), wat = new Uint8Array(cnt); const dy = (Math.PI * 2 * A * Math.cos(lats[1])) / 2 ** z / N;
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
    const k = j * M + i, q = (j + 1) * S + i + 1, la = lats[j + 1], ln = lons[i + 1], p = ecef(la, ln, H[q]); pos[k * 3] = p[0] - c[0]; pos[k * 3 + 1] = p[1] - c[1]; pos[k * 3 + 2] = p[2] - c[2];
    let ge = (H[q + 1] - H[q - 1]) / (2 * dy), gn = (H[q - S] - H[q + S]) / (2 * dy); const l = 1 / Math.hypot(ge, gn, 1); ge *= -l; gn *= -l; // yerel normal (doğu, kuzey, yukarı)
    const sl = Math.sin(la), cl = Math.cos(la), so = Math.sin(ln), co = Math.cos(ln);
    nor[k * 4] = 32767 * (-so * ge - sl * co * gn + cl * co * l); nor[k * 4 + 1] = 32767 * (co * ge - sl * so * gn + cl * so * l); nor[k * 4 + 2] = 32767 * (cl * gn + sl * l); wat[k] = W[q] * 255;
  }
  // Etek: LOD çatlaklarını gizler
  const drop = Math.max(3, dy * N * 0.02), up = [c[0], c[1], c[2]].map((v) => v / Math.hypot(...c)); let k = M * M;
  for (let s = 0; s < 4; s++) for (let i = 0; i < M; i++, k++) { const src = s === 0 ? i : s === 1 ? (M - 1) * M + i : s === 2 ? i * M : i * M + M - 1; for (let a = 0; a < 3; a++) pos[k * 3 + a] = pos[src * 3 + a] - up[a] * drop; for (let a = 0; a < 4; a++) nor[k * 4 + a] = nor[src * 4 + a]; wat[k] = wat[src]; }
  ctx.postMessage({ type: 'mesh', id, pos, nor, wat, center: c, lo, hi, ok: !!d }, [pos.buffer, nor.buffer, wat.buffer]);
}

let tileUrl: Promise<string | null> | null = null;
async function buildings(id: number, x: number, y: number) {
  tileUrl ??= retry('https://tiles.openfreemap.org/planet').then(async (r) => (r ? (await r.json()).tiles[0] : null));
  const url = await tileUrl, z = 14, fail = () => ctx.postMessage({ type: 'buildings', id, n: 0 }); if (!url) { tileUrl = null; return fail(); }
  const r = await retry(url.replace('{z}', '14').replace('{x}', `${x}`).replace('{y}', `${y}`)); if (!r) return fail();
  const vt = new VectorTile(new PbfReader(new Uint8Array(await r.arrayBuffer()))), elev = await elevation(12, x >> 2, y >> 2);
  const c = ecef(latOf(y + 0.5, z), lonOf(x + 0.5, z), 0), P: number[] = [], Nn: number[] = [], UV: number[] = [], C: number[] = [], I: number[] = [];
  const zl = zones.filter((q) => Math.abs(q.lat - latOf(y + 0.5, z)) * A < q.radius + 3000 && Math.abs(q.lon - lonOf(x + 0.5, z)) * A * Math.cos(q.lat) < q.radius + 3000);
  const height = (la: number, lo: number, tx: number, ty: number) => flatten(zl, la, lo, Math.max(0, elev ? bilinear(elev, ((x & 3) + tx) / 4, ((y & 3) + ty) / 4) : 0));
  const rwSeg = zl.flatMap((q) => q.runways), onRunway = (la: number, lo: number) => rwSeg.some((s) => { const k = A * Math.cos(la), ax = (s.a[1] - lo) * k, ay = (s.a[0] - la) * A, bx = (s.b[1] - lo) * k, by = (s.b[0] - la) * A, dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))); return Math.hypot(ax + dx * t, ay + dy * t) < s.w / 2 + 40; });
  const layer = vt.layers.building;
  if (layer) for (let f = 0; f < layer.length; f++) {
    const ft = layer.feature(f), ex = ft.extent, pr = ft.properties, col = typeof pr.colour === 'string' && /^#[0-9a-f]{6}$/i.test(pr.colour) ? parseInt(pr.colour.slice(1), 16) : 0;
    if (ft.type !== 3) continue;
    for (const poly of classifyRings(ft.loadGeometry())) {
      const ring = poly[0]; if (ring.length < 4) continue; const cx = ring.reduce((s, p) => s + p.x, 0) / ring.length, cy = ring.reduce((s, p) => s + p.y, 0) / ring.length; if (cx < 0 || cy < 0 || cx >= ex || cy >= ex) continue;
      const la0 = latOf(y + cy / ex, z), lo0 = lonOf(x + cx / ex, z); if (rwSeg.length && onRunway(la0, lo0)) continue;
      const seed = Math.abs(Math.sin(cx * 12.9898 + cy * 78.233) * 43758.5453) % 1, area = Math.abs(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2) * ((Math.PI * 2 * A * Math.cos(la0)) / 2 ** z / ex) ** 2; if (area < 25) continue;
      let top = +(pr.render_height ?? 0); const bot = +(pr.render_min_height ?? 0); if (top <= 5) top = area > 6000 ? 11 : 6 + seed * 9; // yükseklik bilinmiyorsa makul tahmin
      const g = height(la0, lo0, cx / ex, cy / ex), h0 = bot > 0 ? g + bot : g - 4, h1 = g + Math.max(top, bot + 2.5), up = ecef(la0, lo0, 1).map((v, i) => v - ecef(la0, lo0, 0)[i]);
      const shade = 0.72 + seed * 0.28, cr = col ? (col >> 16) / 255 : shade, cg = col ? ((col >> 8) & 255) / 255 : shade * (0.95 + 0.05 * seed), cb = col ? (col & 255) / 255 : shade * (0.86 + 0.12 * ((seed * 7) % 1));
      const flat: number[] = [], holes: number[] = [], base = P.length / 3;
      poly.forEach((rg, ri) => {
        if (ri) holes.push(flat.length / 2); let run = 0; const q = rg.slice(0, -1);
        q.forEach((p) => { flat.push(p.x, p.y); const e = ecef(latOf(y + p.y / ex, z), lonOf(x + p.x / ex, z), h1); P.push(e[0] - c[0], e[1] - c[1], e[2] - c[2]); Nn.push(...up); UV.push(-1, seed); C.push(cr * 0.8, cg * 0.8, cb * 0.8); });
        for (let i = 0; i < q.length; i++) { // duvarlar
          const p = q[i], s = q[(i + 1) % q.length], la = [latOf(y + p.y / ex, z), latOf(y + s.y / ex, z)], lo = [lonOf(x + p.x / ex, z), lonOf(x + s.x / ex, z)];
          const a = ecef(la[0], lo[0], h0), b = ecef(la[1], lo[1], h0), len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); if (len < 0.2) continue;
          const d = b.map((v, k) => (v - a[k]) / len), n = [up[1] * d[2] - up[2] * d[1], up[2] * d[0] - up[0] * d[2], up[0] * d[1] - up[1] * d[0]] /* dış halka saat yönünde: dışarısı solda */, w = P.length / 3, H = h1 - h0;
          for (const [e, u, v] of [[a, run, 0], [b, run + len, 0], [b, run + len, H], [a, run, H]] as [number[], number, number][]) { P.push(e[0] - c[0] + up[0] * v, e[1] - c[1] + up[1] * v, e[2] - c[2] + up[2] * v); Nn.push(...n); UV.push(u, v + (bot > 0 ? 4 : 0)); C.push(cr, cg, cb); }
          I.push(w, w + 2, w + 1, w, w + 3, w + 2); run += len;
        }
      });
      // köşe indeksleri: çatı köşeleri halka başına duvarlardan önce eklenir; eşle
      const map: number[] = []; { let at = base; poly.forEach((rg) => { const m = rg.length - 1; for (let i = 0; i < m; i++) map.push(at + i); at += m; for (let i = 0; i < m; i++) { const p = rg[i], s = rg[(i + 1) % m]; const la = latOf(y + p.y / ex, z), a = ecef(la, lonOf(x + p.x / ex, z), h0), b = ecef(latOf(y + s.y / ex, z), lonOf(x + s.x / ex, z), h0); if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) >= 0.2) at += 4; } }); }
      const tri = earcut(flat, holes); for (let i = 0; i < tri.length; i += 3) { const [a, b, d] = [tri[i], tri[i + 1], tri[i + 2]], z2 = (flat[b * 2] - flat[a * 2]) * (flat[d * 2 + 1] - flat[a * 2 + 1]) - (flat[b * 2 + 1] - flat[a * 2 + 1]) * (flat[d * 2] - flat[a * 2]); if (z2 < 0) I.push(map[a], map[b], map[d]); else I.push(map[a], map[d], map[b]); }
      if (P.length > 2.4e6) break;
    }
  }
  // Gece sokak ışıkları: yol çizgileri boyunca noktalar
  const LP: number[] = [], LC: number[] = [], roads = vt.layers.transportation;
  if (roads) for (let f = 0; f < roads.length && LP.length < 36000; f++) {
    const ft = roads.feature(f), k = String(ft.properties.class); if (ft.type !== 2 || !/motorway|trunk|primary|secondary|tertiary|minor|service/.test(k)) continue; const big = /motorway|trunk|primary/.test(k), stepM = big ? 38 : k === 'service' ? 90 : 55;
    for (const ln of ft.loadGeometry()) { let carry = stepM * 0.5; for (let i = 1; i < ln.length; i++) { const p = ln[i - 1], q = ln[i], mpu = (Math.PI * 2 * A * Math.cos(latOf(y + 0.5, z))) / 2 ** z / ft.extent, L = Math.hypot(q.x - p.x, q.y - p.y) * mpu; for (; carry < L; carry += stepM) { const t = carry / L, tx = (p.x + (q.x - p.x) * t) / ft.extent, ty = (p.y + (q.y - p.y) * t) / ft.extent; if (tx < 0 || ty < 0 || tx > 1 || ty > 1) continue; const la = latOf(y + ty, z), lo = lonOf(x + tx, z), e = ecef(la, lo, height(la, lo, tx, ty) + 8); LP.push(e[0] - c[0], e[1] - c[1], e[2] - c[2]); LC.push(big ? 1 : 0.55); } carry -= L; } }
  }
  const pos = new Float32Array(P), nor = new Float32Array(Nn), uv = new Float32Array(UV), colr = new Float32Array(C), idx = new Uint32Array(I), lp = new Float32Array(LP), lc = new Float32Array(LC);
  ctx.postMessage({ type: 'buildings', id, n: idx.length, pos, nor, uv, col: colr, idx, center: c, lp, lc }, [pos.buffer, nor.buffer, uv.buffer, colr.buffer, idx.buffer, lp.buffer, lc.buffer]);
}

ctx.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  if (m.type === 'zones') zones = m.zones;
  else if (m.type === 'mesh') await mesh(m.id, m.z, m.x, m.y);
  else if (m.type === 'elev') { const d = await elevation(m.z, m.x, m.y), copy = d ? d.slice() : null; ctx.postMessage({ type: 'elev', id: m.id, d: copy }, copy ? [copy.buffer] : []); }
  else if (m.type === 'buildings') await buildings(m.id, m.x, m.y).catch((err) => { console.warn('bina karosu', err); ctx.postMessage({ type: 'buildings', id: m.id, n: 0 }); });
};
