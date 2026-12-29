// Klavye, fare ve oyun kumandası -> uçuş kumandaları
import { approach, clamp } from './core/util';
import type { FlightSim } from './physics/sim';
import type { Autopilot } from './physics/autopilot';

export type Action = 'camera' | 'pause' | 'menu' | 'restart' | 'ap' | 'athr' | 'app' | 'gear' | 'flapDown' | 'flapUp' | 'speedbrake' | 'parking' | 'lights' | 'help' | 'mouse' | 'autobrake' | 'hud' | 'ils' | 'sound';
const MAP: Record<string, Action> = { KeyC: 'camera', KeyP: 'pause', Escape: 'menu', Backspace: 'restart', KeyO: 'ap', KeyU: 'athr', KeyI: 'app', KeyG: 'gear', KeyV: 'flapDown', KeyX: 'flapUp', KeyH: 'speedbrake', KeyN: 'parking', KeyL: 'lights', F1: 'help', KeyK: 'help', KeyM: 'mouse', KeyY: 'autobrake', KeyJ: 'hud', Tab: 'ils', KeyZ: 'sound' };

export class Input {
  keys = new Set<string>(); mouseFly = false; mx = 0; my = 0; look = { yaw: 0, pitch: 0, dist: 1 }; dragging = false; enabled = false; padName = ''; private st = { p: 0, r: 0, y: 0 }; private detent = 0; private padBtn: boolean[] = []; private lastDrag = 0; private padThr = -9; private dev = false;
  constructor(el: HTMLElement, public on: (a: Action) => void) {
    window.addEventListener('keydown', (e) => { if ((e.target as HTMLElement).closest?.('input,select,textarea')) return; if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab', 'F1', 'Backspace', 'PageUp', 'PageDown'].includes(e.code) && this.enabled) e.preventDefault(); if (e.repeat) return; this.keys.add(e.code); const a = MAP[e.code]; if (a && (this.enabled || a === 'menu' || a === 'pause')) this.on(a); });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code)); window.addEventListener('blur', () => this.keys.clear());
    el.addEventListener('pointerdown', (e) => { if (e.button === 0 || e.button === 2) { this.dragging = true; el.setPointerCapture(e.pointerId); } });
    el.addEventListener('pointerup', () => { this.dragging = false; this.lastDrag = performance.now(); }); el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointermove', (e) => { this.mx = (e.clientX / innerWidth) * 2 - 1; this.my = (e.clientY / innerHeight) * 2 - 1; if (this.dragging) { this.look.yaw -= e.movementX * 0.0045; this.look.pitch = clamp(this.look.pitch - e.movementY * 0.0035, -1.45, 1.45); } });
    el.addEventListener('wheel', (e) => { this.look.dist = clamp(this.look.dist * Math.exp(e.deltaY * 0.0011), 0.3, 12); }, { passive: true });
  }
  resetStick() { this.st = { p: 0, r: 0, y: 0 }; this.padThr = -9; }
  get idleLook() { return !this.dragging && performance.now() - this.lastDrag > 2500; }
  /** Kumandaları güncelle; pilot girdisi büyükse otopilotu bırakır */
  update(s: FlightSim, ap: Autopilot, dt: number, recentre: boolean) {
    const k = (a: string, b?: string) => (this.keys.has(a) || (b !== undefined && this.keys.has(b)) ? 1 : 0), c = s.controls, fighter = s.def.kind === 'fighter';
    let p = k('ArrowDown', 'KeyS') - k('ArrowUp', 'KeyW'), r = k('ArrowRight', 'KeyD') - k('ArrowLeft', 'KeyA'), y = k('KeyE', 'Period') - k('KeyQ', 'Comma');
    const up = fighter ? 3.2 : 1.7, back = fighter ? 6 : 3.6, sm = (cur: number, t: number) => approach(cur, t, dt * (t === 0 || Math.sign(t) !== Math.sign(cur) ? back : up)); const fine = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 0.45 : 1; p *= fine; r *= fine;
    this.st.p = sm(this.st.p, p); this.st.r = sm(this.st.r, r); this.st.y = sm(this.st.y, y); let P = this.st.p, Rr = this.st.r, Y = this.st.y;
    if (this.mouseFly && !this.dragging) { const f = (v: number) => { const a = Math.max(0, Math.abs(v) - 0.04) / 0.7; return Math.sign(v) * clamp(a, 0, 1) ** 1.5; }; if (!p) P = f(this.my); if (!r) Rr = f(this.mx); }
    // Oyun kumandası / joystick
    const pad = [...(navigator.getGamepads?.() ?? [])].find((g) => g && g.connected); this.padName = pad?.id ?? '';
    if (pad) {
      const dz = (v = 0) => (Math.abs(v) < 0.09 ? 0 : Math.sign(v) * ((Math.abs(v) - 0.09) / 0.91) ** 1.6), std = pad.mapping === 'standard', b = (i: number) => pad.buttons[i]?.value ?? 0; if (Math.abs(dz(pad.axes[0])) > 0) Rr = dz(pad.axes[0]); if (Math.abs(dz(pad.axes[1])) > 0) P = dz(pad.axes[1]);
      if (std) { if (dz(pad.axes[2])) Y = dz(pad.axes[2]); this.throttle(c, (b(7) - b(6)) * dt * 0.45, fighter, dt); c.brake = Math.max(b(0) * 1, 0); if (dz(pad.axes[3])) this.look.pitch = clamp(this.look.pitch - dz(pad.axes[3]) * dt, -1.4, 1.4); }
      else if (pad.axes.length > 3) { if (dz(pad.axes[2])) Y = dz(pad.axes[2]); const t = (1 - pad.axes[3]) / 2; if (this.padThr < -5) this.padThr = t; if (Math.abs(t - this.padThr) > 0.015) { this.padThr = t; c.throttle = clamp(t, 0, 1); this.dev = true; } }
      const acts: [number, Action][] = std ? [[1, 'speedbrake'], [2, 'gear'], [3, 'camera'], [4, 'flapUp'], [5, 'flapDown'], [8, 'menu'], [9, 'pause'], [12, 'ap'], [14, 'athr'], [15, 'app']] : [[1, 'camera'], [2, 'gear'], [3, 'speedbrake'], [4, 'flapUp'], [5, 'flapDown'], [6, 'ap']]; for (const [i, a] of acts) { const dn = !!pad.buttons[i]?.pressed; if (dn && !this.padBtn[i]) this.on(a); this.padBtn[i] = dn; }
    }
    const thr = k('KeyR', 'PageUp') - k('KeyF', 'PageDown'); if (thr) { this.throttle(c, thr * dt * (fighter ? 0.42 : 0.32), fighter, dt); if (ap.athr && !s.wow) ap.setAthr(false, s); } else this.detent = 0;
    for (let i = 0; i <= 9; i++) if (this.keys.has('Digit' + i)) c.throttle = approach(c.throttle, i === 0 ? 0 : i === 9 ? 1 : i / 10, dt * 0.8);
    c.reverse = this.keys.has('KeyT') && s.wow && c.throttle < 0.1; if (!pad || pad.mapping !== 'standard') c.brake = 0; c.brake = Math.max(c.brake, k('KeyB', 'Space'));
    if (ap.on && (Math.abs(P) > 0.35 || Math.abs(Rr) > 0.35)) { ap.on = false; this.on('ap' as Action); ap.on = false; }
    c.pitch = clamp(P, -1, 1); c.roll = clamp(Rr, -1, 1); c.yaw = clamp(Y, -1, 1); if (recentre && this.idleLook) { this.look.yaw *= Math.exp(-dt * 2.5); this.look.pitch *= Math.exp(-dt * 2.5); } void this.dev;
  }
  /** Art yakıcı eşiğinde kısa duraklama */
  private throttle(c: { throttle: number }, d: number, fighter: boolean, dt: number) { if (!d) return; let t = clamp(c.throttle + d, 0, 1); if (fighter && d > 0 && c.throttle <= 0.8 && t > 0.8) { this.detent += dt; if (this.detent < 0.45) t = 0.8; else this.detent = 0; } c.throttle = t; }
}
