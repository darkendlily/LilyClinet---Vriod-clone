/**
 * motion3.json / exp3.json / pose3.json runtime (independent implementation of the documented formats).
 */

const easeSine = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 0.5 - 0.5 * Math.cos(t * Math.PI));

type Pt = { t: number; v: number };
type Seg =
  | { kind: 0; p0: Pt; p1: Pt }
  | { kind: 1; p0: Pt; c1: Pt; c2: Pt; p1: Pt }
  | { kind: 2; p0: Pt; p1: Pt }
  | { kind: 3; p0: Pt; p1: Pt };

export interface Curve {
  target: 'Parameter' | 'PartOpacity' | 'Model';
  id: string;
  segments: Seg[];
}

export class MotionData {
  duration: number;
  loop: boolean;
  fadeIn: number;
  fadeOut: number;
  restricted: boolean;
  curves: Curve[] = [];

  constructor(json: any) {
    const meta = json.Meta ?? {};
    this.duration = meta.Duration ?? 0;
    this.loop = !!meta.Loop;
    this.fadeIn = meta.FadeInTime ?? 0.5;
    this.fadeOut = meta.FadeOutTime ?? 0.5;
    this.restricted = meta.AreBeziersRestricted ?? true;
    for (const c of json.Curves ?? []) {
      const s: number[] = c.Segments ?? [];
      if (s.length < 2) continue;
      const segs: Seg[] = [];
      let last: Pt = { t: s[0], v: s[1] };
      let i = 2;
      while (i < s.length) {
        const kind = s[i];
        if (kind === 1) {
          const c1 = { t: s[i + 1], v: s[i + 2] };
          const c2 = { t: s[i + 3], v: s[i + 4] };
          const p1 = { t: s[i + 5], v: s[i + 6] };
          segs.push({ kind: 1, p0: last, c1, c2, p1 });
          last = p1;
          i += 7;
        } else if (kind === 0 || kind === 2 || kind === 3) {
          const p1 = { t: s[i + 1], v: s[i + 2] };
          segs.push({ kind, p0: last, p1 } as Seg);
          last = p1;
          i += 3;
        } else break; // unknown segment type: stop rather than misread the rest
      }
      if (!segs.length) segs.push({ kind: 2, p0: last, p1: { t: Number.MAX_VALUE, v: last.v } });
      this.curves.push({ target: c.Target, id: c.Id, segments: segs });
    }
  }

  static evalCurve(c: Curve, t: number, restricted: boolean): number {
    const segs = c.segments;
    let seg = segs[segs.length - 1];
    if (t <= segs[0].p0.t) return segs[0].p0.v;
    for (const s of segs) {
      if (t <= s.p1.t) {
        seg = s;
        break;
      }
    }
    if (t >= seg.p1.t) return seg.p1.v;
    switch (seg.kind) {
      case 0: {
        const k = (t - seg.p0.t) / (seg.p1.t - seg.p0.t || 1);
        return seg.p0.v + (seg.p1.v - seg.p0.v) * Math.max(0, k);
      }
      case 2:
        return seg.p0.v;
      case 3:
        return seg.p1.v;
      case 1: {
        const { p0, c1, c2, p1 } = seg;
        let u: number;
        if (restricted) {
          u = (t - p0.t) / (p1.t - p0.t || 1);
        } else {
          // solve x(u) = t by bisection; x is monotonic for valid curves
          let lo = 0;
          let hi = 1;
          for (let k = 0; k < 24; k++) {
            const m = (lo + hi) / 2;
            if (bez(p0.t, c1.t, c2.t, p1.t, m) < t) lo = m;
            else hi = m;
          }
          u = (lo + hi) / 2;
        }
        return bez(p0.v, c1.v, c2.v, p1.v, Math.max(0, Math.min(1, u)));
      }
    }
  }
}

function bez(a: number, b: number, c: number, d: number, u: number) {
  const v = 1 - u;
  return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d;
}

export interface ModelTargets {
  paramIndex: Map<string, number>;
  partIndex: Map<string, number>;
  values: Float32Array;
  partOpacities: Float32Array;
  eyeBlinkIds: number[];
  lipSyncIds: number[];
}

interface Playing {
  data: MotionData;
  key: string;
  start: number;
  fadeIn: number;
  fadeOutStart: number | null;
  fadeOut: number;
  loop: boolean;
  priority: number;
}

export class MotionPlayer {
  private playing: Playing[] = [];
  private time = 0;

  get active() {
    return this.playing.filter((p) => p.fadeOutStart === null).map((p) => p.key);
  }

  play(key: string, data: MotionData, opts: { loop?: boolean; priority?: number; fadeIn?: number; fadeOut?: number }) {
    const priority = opts.priority ?? 2;
    const blocking = this.playing.find((p) => p.fadeOutStart === null && p.priority > priority);
    if (blocking) return false;
    for (const p of this.playing) {
      if (p.fadeOutStart === null) p.fadeOutStart = this.time;
    }
    this.playing.push({
      data,
      key,
      start: this.time,
      fadeIn: opts.fadeIn ?? data.fadeIn,
      fadeOut: opts.fadeOut ?? data.fadeOut,
      fadeOutStart: null,
      loop: opts.loop ?? data.loop,
      priority,
    });
    return true;
  }

  stopAll() {
    for (const p of this.playing) if (p.fadeOutStart === null) p.fadeOutStart = this.time;
  }

  /** returns true if any motion is still contributing */
  update(dt: number, m: ModelTargets): boolean {
    this.time += dt;
    const keep: Playing[] = [];
    for (const p of this.playing) {
      let local = this.time - p.start;
      if (p.loop && p.data.duration > 0) local %= p.data.duration;
      else if (p.data.duration > 0 && local >= p.data.duration && p.fadeOutStart === null) p.fadeOutStart = this.time;
      const fin = p.fadeIn > 0 ? easeSine((this.time - p.start) / p.fadeIn) : 1;
      let fout = 1;
      if (p.fadeOutStart !== null) {
        fout = p.fadeOut > 0 ? 1 - easeSine((this.time - p.fadeOutStart) / p.fadeOut) : 0;
        if (fout <= 0) continue;
      }
      const w = fin * fout;
      const t = p.data.duration > 0 ? Math.min(local, p.data.duration) : local;
      for (const c of p.data.curves) {
        const v = MotionData.evalCurve(c, t, p.data.restricted);
        if (c.target === 'Parameter') {
          const i = m.paramIndex.get(c.id);
          if (i !== undefined) m.values[i] = m.values[i] + (v - m.values[i]) * w;
        } else if (c.target === 'PartOpacity') {
          const i = m.partIndex.get(c.id);
          if (i !== undefined) m.partOpacities[i] = m.partOpacities[i] + (v - m.partOpacities[i]) * w;
        } else if (c.target === 'Model') {
          const ids = c.id === 'EyeBlink' ? m.eyeBlinkIds : c.id === 'LipSync' ? m.lipSyncIds : null;
          if (ids) for (const i of ids) m.values[i] = c.id === 'EyeBlink' ? m.values[i] * (1 + (v - 1) * w) : m.values[i] + v * w;
        }
      }
      keep.push(p);
    }
    this.playing = keep;
    return keep.length > 0;
  }
}

export type BlendMode = 'Add' | 'Multiply' | 'Overwrite';
export class ExpressionData {
  fadeIn: number;
  fadeOut: number;
  params: { index: number; value: number; blend: BlendMode }[] = [];
  constructor(json: any, paramIndex: Map<string, number>) {
    this.fadeIn = json.FadeInTime ?? 0.5;
    this.fadeOut = json.FadeOutTime ?? 0.5;
    for (const p of json.Parameters ?? []) {
      const i = paramIndex.get(p.Id);
      if (i === undefined) continue;
      this.params.push({ index: i, value: p.Value ?? 0, blend: (p.Blend ?? 'Add') as BlendMode });
    }
  }
}

export class ExpressionMixer {
  private weights = new Map<string, { current: number; target: number; data: ExpressionData }>();

  set(name: string, data: ExpressionData, target: number) {
    const e = this.weights.get(name);
    if (e) e.target = target;
    else this.weights.set(name, { current: 0, target, data });
  }

  weight(name: string) {
    return this.weights.get(name)?.current ?? 0;
  }

  activeNames() {
    return [...this.weights.entries()].filter(([, e]) => e.target > 0).map(([n]) => n);
  }

  update(dt: number, values: Float32Array) {
    for (const [name, e] of this.weights) {
      const fade = e.target > e.current ? e.data.fadeIn : e.data.fadeOut;
      const step = fade > 0 ? dt / fade : 1;
      e.current = e.target > e.current ? Math.min(e.target, e.current + step) : Math.max(e.target, e.current - step);
      if (e.current <= 0 && e.target <= 0) {
        this.weights.delete(name);
        continue;
      }
      const w = easeSine(e.current);
      for (const p of e.data.params) {
        const v = values[p.index];
        if (p.blend === 'Add') values[p.index] = v + p.value * w;
        else if (p.blend === 'Multiply') values[p.index] = v * (1 + (p.value - 1) * w);
        else values[p.index] = v + (p.value - v) * w;
      }
    }
  }
}

/** pose3.json: mutually exclusive part groups (e.g. arm variants) with cross-fading. */
export class Pose {
  private groups: { part: number; param: number | undefined; links: number[] }[][] = [];
  private fade: number;
  constructor(json: any, partIndex: Map<string, number>, paramIndex: Map<string, number>) {
    this.fade = json.FadeInTime ?? 0.5;
    for (const g of json.Groups ?? []) {
      const group = [];
      for (const e of g) {
        const part = partIndex.get(e.Id);
        if (part === undefined) continue;
        group.push({ part, param: paramIndex.get(e.Id), links: (e.Link ?? []).map((l: string) => partIndex.get(l)).filter((x: number | undefined) => x !== undefined) });
      }
      if (group.length) this.groups.push(group);
    }
  }

  init(values: Float32Array, opac: Float32Array) {
    for (const g of this.groups) {
      g.forEach((e, i) => {
        const v = i === 0 ? 1 : 0;
        opac[e.part] = v;
        if (e.param !== undefined) values[e.param] = v;
      });
    }
  }

  update(dt: number, values: Float32Array, opac: Float32Array) {
    for (const g of this.groups) {
      let visible = 0;
      for (let i = 0; i < g.length; i++) {
        const p = g[i].param;
        if (p !== undefined && values[p] > 0.001) {
          visible = i;
          break;
        }
      }
      let newOpacity = opac[g[visible].part];
      newOpacity = this.fade > 0 ? Math.min(1, newOpacity + dt / this.fade) : 1;
      for (let i = 0; i < g.length; i++) {
        const e = g[i];
        if (i === visible) opac[e.part] = newOpacity;
        else {
          // hide others fast enough that the background never shows through
          const phi = 0.5;
          const back = 0.15;
          let a: number;
          if (newOpacity < phi) a = (newOpacity * (phi - 1)) / phi + 1;
          else a = ((1 - newOpacity) * phi) / (1 - phi);
          const bgOpacity = (1 - a) * (1 - newOpacity);
          if (bgOpacity > back) a = 1 - back / (1 - newOpacity);
          opac[e.part] = Math.min(opac[e.part], Math.max(0, a));
        }
        for (const l of e.links) opac[l] = opac[e.part];
      }
    }
  }
}
