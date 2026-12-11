/**
 * Pendulum-chain physics for Cubism physics3.json files.
 * Independent implementation of the published physics3.json semantics:
 * inputs (parameter → translation/angle) drive a chain of particles; outputs read
 * particle translations/angles back into parameters.
 */

interface Vec {
  x: number;
  y: number;
}
type Kind = 'X' | 'Y' | 'Angle';

interface Input {
  index: number;
  weight: number;
  kind: Kind;
  reflect: boolean;
}
interface Output {
  index: number;
  vertex: number;
  scale: number;
  weight: number;
  kind: Kind;
  reflect: boolean;
}
interface Particle {
  initial: Vec;
  mobility: number;
  delay: number;
  acceleration: number;
  radius: number;
  position: Vec;
  last: Vec;
  lastGravity: Vec;
  velocity: Vec;
}
interface Setting {
  inputs: Input[];
  outputs: Output[];
  particles: Particle[];
  normPos: { min: number; def: number; max: number };
  normAngle: { min: number; def: number; max: number };
  /** previous / current output values for fixed-step interpolation */
  prev: Float32Array;
  curr: Float32Array;
}

export interface ParamAccess {
  ids: string[];
  values: Float32Array;
  min: Float32Array;
  max: Float32Array;
  def: Float32Array;
}

const AIR_RESISTANCE = 5.0;
const THRESHOLD = 0.001;
const MAX_WEIGHT = 100;

const directionToRadian = (from: Vec, to: Vec) => {
  let r = Math.atan2(to.y, to.x) - Math.atan2(from.y, from.x);
  while (r < -Math.PI) r += Math.PI * 2;
  while (r > Math.PI) r -= Math.PI * 2;
  return r;
};

export function normalizeParameterValue(
  value: number,
  pMin: number,
  pMax: number,
  nMin: number,
  nMax: number,
  nDef: number,
  reflect: boolean,
): number {
  const maxV = Math.max(pMax, pMin);
  const minV = Math.min(pMax, pMin);
  value = Math.min(maxV, Math.max(minV, value));
  const minN = Math.min(nMin, nMax);
  const maxN = Math.max(nMin, nMax);
  const mid = minV + (maxV - minV) / 2;
  const d = value - mid;
  let result: number;
  if (d > 0) {
    const pl = maxV - mid;
    result = pl !== 0 ? d * ((maxN - nDef) / pl) + nDef : nDef;
  } else if (d < 0) {
    const pl = minV - mid;
    result = pl !== 0 ? d * ((minN - nDef) / pl) + nDef : nDef;
  } else result = nDef;
  return reflect ? result : -result;
}

export class Physics {
  private settings: Setting[] = [];
  gravity: Vec = { x: 0, y: -1 };
  wind: Vec = { x: 0, y: 0 };
  strength = 1;
  private fps = 60;
  private acc = 0;
  private params!: ParamAccess;

  constructor(json: any, params: ParamAccess) {
    this.params = params;
    const meta = json.Meta ?? {};
    const vec = (v: any) => ({ x: v?.X ?? v?.x ?? 0, y: v?.Y ?? v?.y ?? 0 });
    if (meta.EffectiveForces?.Gravity) this.gravity = vec(meta.EffectiveForces.Gravity);
    if (meta.EffectiveForces?.Wind) this.wind = vec(meta.EffectiveForces.Wind);
    if (typeof meta.Fps === 'number' && meta.Fps > 0) this.fps = meta.Fps;
    const indexOf = new Map(params.ids.map((id, i) => [id, i]));
    for (const s of json.PhysicsSettings ?? []) {
      const inputs: Input[] = [];
      for (const i of s.Input ?? []) {
        const idx = indexOf.get(i.Source?.Id);
        if (idx === undefined) continue;
        inputs.push({ index: idx, weight: (i.Weight ?? 0) / MAX_WEIGHT, kind: i.Type, reflect: !!i.Reflect });
      }
      const outputs: Output[] = [];
      for (const o of s.Output ?? []) {
        const idx = indexOf.get(o.Destination?.Id);
        if (idx === undefined) continue;
        outputs.push({ index: idx, vertex: o.VertexIndex, scale: o.Scale ?? 1, weight: (o.Weight ?? 0) / MAX_WEIGHT, kind: o.Type, reflect: !!o.Reflect });
      }
      const particles: Particle[] = (s.Vertices ?? []).map((v: any) => ({
        initial: { x: 0, y: 0 },
        mobility: v.Mobility ?? 1,
        delay: v.Delay ?? 1,
        acceleration: v.Acceleration ?? 1,
        radius: v.Radius ?? 0,
        position: { x: 0, y: 0 },
        last: { x: 0, y: 0 },
        lastGravity: { x: 0, y: 1 },
        velocity: { x: 0, y: 0 },
      }));
      for (let i = 1; i < particles.length; i++) {
        particles[i].initial = { x: 0, y: particles[i - 1].initial.y + particles[i].radius };
        particles[i].position = { ...particles[i].initial };
        particles[i].last = { ...particles[i].initial };
      }
      const n = s.Normalization ?? {};
      this.settings.push({
        inputs,
        outputs,
        particles,
        normPos: { min: n.Position?.Minimum ?? -10, def: n.Position?.Default ?? 0, max: n.Position?.Maximum ?? 10 },
        normAngle: { min: n.Angle?.Minimum ?? -10, def: n.Angle?.Default ?? 0, max: n.Angle?.Maximum ?? 10 },
        prev: new Float32Array(outputs.length),
        curr: new Float32Array(outputs.length),
      });
    }
  }

  get settingCount() {
    return this.settings.length;
  }

  reset() {
    for (const s of this.settings) {
      for (const p of s.particles) {
        p.position = { ...p.initial };
        p.last = { ...p.initial };
        p.velocity = { x: 0, y: 0 };
        p.lastGravity = { x: 0, y: 1 };
      }
    }
  }

  /** Let the chains settle (call after load so hair does not swing at startup). */
  stabilize(seconds = 2) {
    const steps = Math.round(seconds * this.fps);
    for (let i = 0; i < steps; i++) this.step(1 / this.fps);
  }

  /** Advance with a fixed internal step and interpolate between the last two steps. */
  evaluate(dt: number) {
    if (dt <= 0) return;
    dt = Math.min(dt, 0.25);
    const step = 1 / this.fps;
    this.acc += dt;

    while (this.acc >= step) {
      this.step(step);
      this.acc -= step;

    }
    const alpha = this.acc / step;
    const v = this.params.values;
    for (const s of this.settings) {
      for (let i = 0; i < s.outputs.length; i++) {
        const o = s.outputs[i];
        const value = s.prev[i] + (s.curr[i] - s.prev[i]) * alpha;
        this.writeOutput(o, value, v);
      }
    }
  }

  private writeOutput(o: Output, value: number, v: Float32Array) {
    const p = this.params;
    const lo = Math.min(p.min[o.index], p.max[o.index]);
    const hi = Math.max(p.min[o.index], p.max[o.index]);
    const clamped = Math.min(hi, Math.max(lo, value));
    const w = o.weight * Math.min(1, this.strength);
    if (w >= 1) v[o.index] = clamped;
    else v[o.index] = v[o.index] * (1 - w) + clamped * w;
  }

  private step(dt: number) {
    const p = this.params;
    for (const s of this.settings) {
      let tx = 0;
      let ty = 0;
      let angle = 0;
      for (const i of s.inputs) {
        const val = p.values[i.index];
        const min = p.min[i.index];
        const max = p.max[i.index];
        if (i.kind === 'X') tx += normalizeParameterValue(val, min, max, s.normPos.min, s.normPos.max, s.normPos.def, i.reflect) * i.weight;
        else if (i.kind === 'Y') ty += normalizeParameterValue(val, min, max, s.normPos.min, s.normPos.max, s.normPos.def, i.reflect) * i.weight;
        else angle += normalizeParameterValue(val, min, max, s.normAngle.min, s.normAngle.max, s.normAngle.def, i.reflect) * i.weight;
      }
      const ra = (-angle * Math.PI) / 180;
      const rx = Math.cos(ra) * tx - Math.sin(ra) * ty;
      const ry = Math.sin(ra) * tx + Math.cos(ra) * ty;
      const extra = this.strength > 1 ? this.strength : 1;
      this.updateParticles(s.particles, { x: rx, y: ry }, angle, dt, extra);
      s.prev.set(s.curr);
      for (let k = 0; k < s.outputs.length; k++) {
        const o = s.outputs[k];
        const idx = o.vertex;
        if (idx < 1 || idx >= s.particles.length) continue;
        const a = s.particles[idx].position;
        const b = s.particles[idx - 1].position;
        const t = { x: a.x - b.x, y: a.y - b.y };
        let value: number;
        if (o.kind === 'X') value = o.reflect ? -t.x : t.x;
        else if (o.kind === 'Y') value = o.reflect ? -t.y : t.y;
        else {
          let parent: Vec;
          if (idx >= 2) {
            const c = s.particles[idx - 2].position;
            parent = { x: b.x - c.x, y: b.y - c.y };
          } else parent = { x: -this.gravity.x, y: -this.gravity.y };
          value = directionToRadian(parent, t);
          if (o.reflect) value = -value;
        }
        s.curr[k] = value * o.scale;
      }
    }
  }

  private updateParticles(ps: Particle[], translation: Vec, angleDeg: number, dt: number, amplify: number) {
    if (!ps.length) return;
    ps[0].position = { x: translation.x, y: translation.y };
    const r = (angleDeg * Math.PI) / 180;
    let gx = Math.sin(r);
    let gy = Math.cos(r);
    const gl = Math.hypot(gx, gy) || 1;
    gx /= gl;
    gy /= gl;
    for (let i = 1; i < ps.length; i++) {
      const s = ps[i];
      const prev = ps[i - 1];
      const fx = gx * s.acceleration + this.wind.x;
      const fy = gy * s.acceleration + this.wind.y;
      s.last = { x: s.position.x, y: s.position.y };
      const delay = s.delay * dt * AIR_RESISTANCE;
      let dx = s.position.x - prev.position.x;
      let dy = s.position.y - prev.position.y;
      const rad = directionToRadian(s.lastGravity, { x: gx, y: gy }) / AIR_RESISTANCE;
      const c = Math.cos(rad);
      const sn = Math.sin(rad);
      const ndx = c * dx - sn * dy;
      const ndy = sn * dx + c * dy;
      dx = ndx;
      dy = ndy;
      let px = prev.position.x + dx + s.velocity.x * delay * amplify + fx * delay * delay;
      let py = prev.position.y + dy + s.velocity.y * delay * amplify + fy * delay * delay;
      let nx = px - prev.position.x;
      let ny = py - prev.position.y;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      px = prev.position.x + nx * s.radius;
      py = prev.position.y + ny * s.radius;
      if (Math.abs(px) < THRESHOLD) px = 0;
      s.position = { x: px, y: py };
      if (delay !== 0) {
        s.velocity = { x: ((px - s.last.x) / delay) * s.mobility, y: ((py - s.last.y) / delay) * s.mobility };
      }
      s.lastGravity = { x: gx, y: gy };
    }
  }
}
