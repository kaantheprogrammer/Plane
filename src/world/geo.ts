// WGS84 + Web Mercator yardımcıları. Sahne ekseni: x doğu, y yukarı, z güney (çapa noktasında teğet düzlem).
import * as THREE from 'three';
export const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F), D2R = Math.PI / 180;

export function ecef(lat: number, lon: number, h: number, out: number[] = []): number[] {
  const s = Math.sin(lat), c = Math.cos(lat), N = A / Math.sqrt(1 - E2 * s * s);
  out[0] = (N + h) * c * Math.cos(lon); out[1] = (N + h) * c * Math.sin(lon); out[2] = (N * (1 - E2) + h) * s; return out;
}
export const tileX = (lon: number, z: number) => ((lon / D2R + 180) / 360) * 2 ** z;
export const tileY = (lat: number, z: number) => ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * 2 ** z;
export const tileLon = (x: number, z: number) => ((x / 2 ** z) * 360 - 180) * D2R;
export const tileLat = (y: number, z: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z)));

/** Kayan başlangıç noktası: ECEF <-> yerel sahne dönüşümü (JS çift duyarlık) */
export class Anchor {
  lat = 0; lon = 0; o = [0, 0, 0];
  /** satırlar: doğu, yukarı, güney */
  r = [1, 0, 0, 0, 1, 0, 0, 0, 1]; version = 0;
  set(lat: number, lon: number) {
    this.lat = lat; this.lon = lon; ecef(lat, lon, 0, this.o); this.version++;
    const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon);
    this.r = [-so, co, 0, cl * co, cl * so, sl, sl * co, sl * so, -cl];
  }
  /** ECEF nokta -> sahne */
  toScene(p: ArrayLike<number>, out = new THREE.Vector3()) {
    const x = p[0] - this.o[0], y = p[1] - this.o[1], z = p[2] - this.o[2], r = this.r;
    return out.set(r[0] * x + r[1] * y + r[2] * z, r[3] * x + r[4] * y + r[5] * z, r[6] * x + r[7] * y + r[8] * z);
  }
  geo(lat: number, lon: number, h: number, out = new THREE.Vector3()) { return this.toScene(ecef(lat, lon, h, tmp), out); }
  /** ECEF eksenli, merkezi c olan nesnenin sahne matrisi */
  matrix(c: ArrayLike<number>, m: THREE.Matrix4) { const r = this.r, p = this.toScene(c, v3); return m.set(r[0], r[1], r[2], p.x, r[3], r[4], r[5], p.y, r[6], r[7], r[8], p.z, 0, 0, 0, 1); }
  /** Verilen noktadaki yerel ENU eksenlerinin sahne dönüşü (x doğu, y yukarı, z güney) */
  localBasis(lat: number, lon: number, m: THREE.Matrix4) {
    const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon), r = this.r;
    const b = [[-so, co, 0], [cl * co, cl * so, sl], [sl * co, sl * so, -cl]], e = b.map((v) => [r[0] * v[0] + r[1] * v[1] + r[2] * v[2], r[3] * v[0] + r[4] * v[1] + r[5] * v[2], r[6] * v[0] + r[7] * v[1] + r[8] * v[2]]);
    return m.set(e[0][0], e[1][0], e[2][0], 0, e[0][1], e[1][1], e[2][1], 0, e[0][2], e[1][2], e[2][2], 0, 0, 0, 0, 1);
  }
}
const tmp = [0, 0, 0], v3 = new THREE.Vector3();
