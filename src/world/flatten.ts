// Havalimanı düzleme: gerçek pist kotlarına oturan yüzey (SRTM gürültüsünü ve sonradan yapılan meydanları düzeltir). Worker ve ana iş parçacığı ortak kullanır.
export interface FlatRunway { a: [number, number, number]; b: [number, number, number]; w: number } // [lat, lon, kot] rad/m
export interface FlatZone { lat: number; lon: number; radius: number; runways: FlatRunway[]; hull: [number, number][] } // hull: yerel metre (doğu, kuzey)
const R = 6371000;

export function makeZone(runways: FlatRunway[]): FlatZone {
  const lat = runways.reduce((s, r) => s + r.a[0] + r.b[0], 0) / (2 * runways.length), lon = runways.reduce((s, r) => s + r.a[1] + r.b[1], 0) / (2 * runways.length), c = Math.cos(lat);
  const pts = runways.flatMap((r) => [r.a, r.b].map((p) => [(p[1] - lon) * R * c, (p[0] - lat) * R] as [number, number])).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cr = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), h: [number, number][] = [];
  for (const p of pts) { while (h.length > 1 && cr(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); }
  const lo = h.length + 1; for (let i = pts.length - 2; i >= 0; i--) { while (h.length >= lo && cr(h[h.length - 2], h[h.length - 1], pts[i]) <= 0) h.pop(); h.push(pts[i]); } h.pop();
  return { lat, lon, runways, hull: h, radius: Math.max(...pts.map((p) => Math.hypot(p[0], p[1]))) + 1300 };
}
const segDist = (x: number, y: number, ax: number, ay: number, bx: number, by: number, t: { t: number }) => { const dx = bx - ax, dy = by - ay; t.t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - ax - dx * t.t, y - ay - dy * t.t); };
const T = { t: 0 };

/** Arazi yüksekliği h'yi meydan yüzeyine karıştır. sink: görsel ağ pistin biraz altında kalsın diye [m] */
export function flatten(zones: FlatZone[], lat: number, lon: number, h: number, sink = 0): number {
  for (const z of zones) {
    const y = (lat - z.lat) * R, x = (lon - z.lon) * R * Math.cos(z.lat); if (Math.abs(x) > z.radius || Math.abs(y) > z.radius) continue;
    let sw = 0, sh = 0, dmin = 1e9; const c = Math.cos(z.lat);
    for (const r of z.runways) {
      const d = segDist(x, y, (r.a[1] - z.lon) * R * c, (r.a[0] - z.lat) * R, (r.b[1] - z.lon) * R * c, (r.b[0] - z.lat) * R, T), e = Math.max(0, d - r.w / 2 - 12), w = 1 / (e * e + 0.05);
      sw += w; sh += w * (r.a[2] + (r.b[2] - r.a[2]) * T.t); dmin = Math.min(dmin, d);
    }
    // dışbükey zarfın içi tamamen düz
    let inside = z.hull.length > 2, hd = dmin; for (let i = 0; i < z.hull.length; i++) { const p = z.hull[i], q = z.hull[(i + 1) % z.hull.length]; if ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]) < 0) inside = false; hd = Math.min(hd, segDist(x, y, p[0], p[1], q[0], q[1], T)); }
    const d = inside ? 0 : hd, t = Math.max(0, Math.min(1, (d - 220) / 900)), k = 1 - t * t * (3 - 2 * t);
    if (k > 0) h = h * (1 - k) + (sh / sw - (dmin < 90 ? sink : 0)) * k;
  }
  return h;
}
