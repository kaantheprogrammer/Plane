import type { AeroModel } from './aero';
import type { EngineSpec } from './engine';

export type V3 = [number, number, number];
export interface GearSpec {
  /** Ağırlık merkezine göre lastik temas noktası (gövde ekseni: ileri, sağ, aşağı) [m], takım serbestken */
  pos: V3;
  k: number; c: number; // yay [N/m], sönüm [N·s/m]
  stroke: number; steer: number; // [m], [rad]
  brake: number; // azami fren sürtünmesi katsayısı
  maxLoad: number; // kırılma yükü [N]
}
export type FcsKind = 'fighter' | 'airbus' | 'boeing';
export interface FcsSpec {
  kind: FcsKind;
  /** azami saptırma [rad] ve hız [rad/s] */
  elev: { min: number; max: number; rate: number }; ail: { max: number; rate: number }; rud: { max: number; rate: number };
  tvc?: number;
  nzMax: number; nzMin: number; alphaMax: number; // [g], [rad]
  rollRate: number; // [rad/s]
  /** eyleyici zaman sabiti [s] */
  tau: number;
}
export interface FlapDetent { name: string; pos: number; slat: number; vfe: number } // vfe [kt]
export interface AircraftDef {
  id: string; name: string; short: string; kind: 'fighter' | 'airliner'; desc: string;
  aero: AeroModel;
  /** Kütle [kg]; boş, yakıt kapasitesi, varsayılan yük/yakıt */
  mass: { empty: number; payload: number; fuelMax: number; fuelDefault: number; mtow: number };
  /** Referans kütlede eylemsizlik [kg·m²] */
  inertia: { m: number; xx: number; yy: number; zz: number; xz: number };
  /** Aero referans noktası ve motorlar: CG'ye göre gövde ekseni [m] */
  aeroRef: V3; engines: { spec: EngineSpec; pos: V3 }[];
  gear: [GearSpec, GearSpec, GearSpec]; // burun, sol, sağ
  hull: { name: string; pos: V3 }[]; // yapısal temas noktaları
  fcs: FcsSpec; flaps: FlapDetent[]; autoFlaps?: boolean;
  gearTime: number; vle: number; vmo: number; mmo: number; // [s], [kt], [kt], Mach
  /** 3B model: CG'nin model koordinatı (X sağ, Y yukarı, Z geri) ve pilot gözü */
  model: { cg: V3; eye: V3; chase: number; length: number };
  hasReverser: boolean; hasSpoilers: boolean;
  speeds: { rotate: number; approach: number; cruise: number }; // [kt] rehber değerler
  info: [string, string][];
}
export interface Controls {
  pitch: number; roll: number; yaw: number; // -1..1 (pitch + = burun yukarı)
  throttle: number; // 0..1; savaş uçağında > 0.8 art yakıcı
  flap: number; // kademe indeksi
  gear: boolean; speedbrake: number; // 0..1
  brake: number; brakeL: number; brakeR: number; parking: boolean;
  reverse: boolean; armSpoilers: boolean; autobrake: number; // 0..3
}
export const defaultControls = (): Controls => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0, flap: 0, gear: true, speedbrake: 0, brake: 0, brakeL: 0, brakeR: 0, parking: false, reverse: false, armSpoilers: true, autobrake: 0 });

export interface Ground { height: number; normal: V3; paved: boolean; water?: boolean } // yükseklik [m], normal (kuzey, doğu, aşağı)
export interface World { ground(lat: number, lon: number): Ground }
export interface Weather { windDir: number; windKt: number; turbulence: number; dT: number }
