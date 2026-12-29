export const DEG = Math.PI / 180;
export const KT = 0.514444;
export const FT = 0.3048;
export const LBF = 4.4482216;
export const LB = 0.45359237;
export const G0 = 9.80665;

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Hedefe sabit hızla yaklaş */
export const approach = (x: number, target: number, step: number) => (x < target ? Math.min(target, x + step) : Math.max(target, x - step));
export const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
export const wrap360 = (d: number) => ((d % 360) + 360) % 360;

export function interp1(x: number[], y: number[], v: number): number {
  const n = x.length;
  if (v <= x[0]) return y[0];
  if (v >= x[n - 1]) return y[n - 1];
  let i = 1; while (x[i] < v) i++;
  return y[i - 1] + ((y[i] - y[i - 1]) * (v - x[i - 1])) / (x[i] - x[i - 1]);
}
export function interp2(xs: number[], ys: number[], z: number[][], x: number, y: number): number {
  const nx = xs.length, ny = ys.length;
  const cx = clamp(x, xs[0], xs[nx - 1]), cy = clamp(y, ys[0], ys[ny - 1]);
  let i = 1; while (i < nx - 1 && xs[i] < cx) i++;
  let j = 1; while (j < ny - 1 && ys[j] < cy) j++;
  const tx = (cx - xs[i - 1]) / (xs[i] - xs[i - 1]), ty = (cy - ys[j - 1]) / (ys[j] - ys[j - 1]);
  const a = z[i - 1], b = z[i];
  return (a[j - 1] * (1 - ty) + a[j] * ty) * (1 - tx) + (b[j - 1] * (1 - ty) + b[j] * ty) * tx;
}
