import { G0 } from '../core/util';

const R = 287.05287, GAMMA = 1.4, P0 = 101325, A0 = 340.294;
export interface Air { T: number; p: number; rho: number; a: number }

/** ISA (0-32 km), dT: standarttan sapma [K] */
export function isa(h: number, dT = 0, out: Air = { T: 0, p: 0, rho: 0, a: 0 }): Air {
  let T: number, p: number;
  if (h < 11000) { T = 288.15 - 0.0065 * h; p = P0 * (T / 288.15) ** 5.25588; }
  else if (h < 20000) { T = 216.65; p = 22632.06 * Math.exp((-G0 * (h - 11000)) / (R * 216.65)); }
  else { T = 216.65 + 0.001 * (h - 20000); p = 5474.89 * (T / 216.65) ** -34.1632; }
  T += dT;
  out.T = T; out.p = p; out.rho = p / (R * T); out.a = Math.sqrt(GAMMA * R * T);
  return out;
}
/** Kalibre hava hızı [m/s] (sıkıştırılabilir akış; süpersonikte Rayleigh pitot) */
export function casFromMach(mach: number, p: number): number {
  let qc: number;
  if (mach < 1) qc = p * ((1 + 0.2 * mach * mach) ** 3.5 - 1);
  else qc = p * ((166.9216 * mach ** 7) / (7 * mach * mach - 1) ** 2.5 - 1);
  const r = qc / P0;
  let m = Math.sqrt(5 * ((r + 1) ** (2 / 7) - 1));
  if (m > 1) for (let i = 0; i < 12; i++) m = 0.881285 * Math.sqrt((r + 1) * (1 - 1 / (7 * m * m)) ** 2.5);
  return m * A0;
}
export function tasFromCas(cas: number, h: number, dT = 0): number {
  const air = isa(h, dT);
  let lo = 0, hi = 900;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (casFromMach(m / air.a, air.p) < cas) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
