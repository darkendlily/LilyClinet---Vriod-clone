export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0 || 1e-9), 0, 1);
  return t * t * (3 - 2 * t);
};
export const remap = (v: number, inMin: number, inMax: number, outMin: number, outMax: number) => {
  const d = inMax - inMin;
  const t = d === 0 ? 0 : (v - inMin) / d;
  return outMin + (outMax - outMin) * t;
};
export const deg = (rad: number) => (rad * 180) / Math.PI;
export const rad = (d: number) => (d * Math.PI) / 180;

/**
 * One-Euro filter (Casiez et al. 2012): heavy smoothing when the signal is still
 * (kills webcam jitter) and little smoothing when it moves fast (keeps latency low).
 * `minCutoff` lower → smoother at rest; `beta` higher → less lag during fast motion.
 */
export class OneEuro {
  private x?: number;
  private dx = 0;
  constructor(public minCutoff = 1.0, public beta = 0.02, public dCutoff = 1.0) {}
  private static alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  reset(v?: number) {
    this.x = v;
    this.dx = 0;
  }
  filter(v: number, dt: number): number {
    if (!Number.isFinite(v)) return this.x ?? 0;
    if (this.x === undefined || dt <= 0) {
      this.x = v;
      return v;
    }
    const dv = (v - this.x) / dt;
    const ad = OneEuro.alpha(this.dCutoff, dt);
    this.dx = this.dx + ad * (dv - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const a = OneEuro.alpha(cutoff, dt);
    this.x = this.x + a * (v - this.x);
    return this.x;
  }
}

/** Map a user-facing "smoothing" 0..100 slider to One-Euro parameters. 0 = raw. */
export function smoothingToOneEuro(smoothing: number): { minCutoff: number; beta: number } {
  const s = clamp(smoothing, 0, 100) / 100;
  // 0 → 30 Hz (practically raw), 100 → 0.3 Hz (very smooth)
  const minCutoff = 30 * Math.pow(0.01, s);
  return { minCutoff, beta: 0.05 + (1 - s) * 0.5 };
}

export type CurveType = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'power' | 'custom';

/** Response curve on t∈[0,1]. `k` shapes power curves, `points` are custom curve control values (evenly spaced). */
export function applyCurve(t: number, type: CurveType, k = 2, points?: number[]): number {
  t = clamp(t, 0, 1);
  switch (type) {
    case 'linear':
      return t;
    case 'easeIn':
      return t * t;
    case 'easeOut':
      return 1 - (1 - t) * (1 - t);
    case 'easeInOut':
      return t * t * (3 - 2 * t);
    case 'power':
      return Math.pow(t, Math.max(0.05, k));
    case 'custom': {
      if (!points || points.length < 2) return t;
      const f = t * (points.length - 1);
      const i = Math.min(points.length - 2, Math.floor(f));
      return lerp(points[i], points[i + 1], f - i);
    }
  }
}

/** Dead zone around `center`: inputs within ±dz snap to center, the rest is rescaled so there is no jump. */
export function deadZone(v: number, center: number, dz: number, min: number, max: number): number {
  if (dz <= 0) return v;
  const d = v - center;
  if (Math.abs(d) <= dz) return center;
  if (d > 0) {
    const span = max - center;
    return span <= dz ? center : center + ((d - dz) / (span - dz)) * span;
  }
  const span = center - min;
  return span <= dz ? center : center - ((-d - dz) / (span - dz)) * span;
}

/** Critically-damped spring toward a target — used for transitions and lost-face recovery. */
export function damp(current: number, target: number, lambda: number, dt: number) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function uid(prefix = ''): string {
  const a = new Uint32Array(2);
  crypto.getRandomValues(a);
  return prefix + a[0].toString(36) + a[1].toString(36);
}
