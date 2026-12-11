import type { AdapterOptions, LoadSource, ModelAdapter, ModelParameter, ModelTransform, MotionInfo } from '../adapter';
import { defaultTransform } from '../adapter';
import { cubismCore, loadCubismCore, type CoreModel, type CubismCore } from './core';
import { WorkerModel } from './workerModel';
import { Live2DRenderer } from './renderer';
import { Physics } from './physics';
import { ExpressionData, ExpressionMixer, MotionData, MotionPlayer, Pose, type ModelTargets } from './motion';

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');

async function fetchOk(url: string, what: string, signal?: AbortSignal): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(url, { signal });
  } catch (e) {
    throw new Error(`Could not read ${what} (${(e as Error).message}).`);
  }
  if (!r.ok) throw new Error(`Could not read ${what}: ${r.status} ${await r.text().catch(() => '')}`.trim());
  return r;
}
async function fetchJson(url: string, what: string, signal?: AbortSignal) {
  const text = await (await fetchOk(url, what, signal)).text();
  try {
    return JSON.parse(text.replace(/^﻿/, ''));
  } catch (e) {
    throw new Error(`${what} is not valid JSON: ${(e as Error).message}`);
  }
}

export class Live2DAdapter implements ModelAdapter {
  readonly format = 'live2d' as const;
  readonly canvas: HTMLCanvasElement;
  private renderer: Live2DRenderer;
  private core!: CubismCore;
  private model: CoreModel | null = null;
  private moc: any = null;
  private defaults!: Float32Array;
  private base!: Float32Array;
  private baseWeight!: Float32Array;
  private paramIndex = new Map<string, number>();
  private partIndex = new Map<string, number>();
  private physics: Physics | null = null;
  private pose: Pose | null = null;
  private exprData = new Map<string, ExpressionData>();
  private mixer = new ExpressionMixer();
  private motionsData = new Map<string, { info: MotionInfo; url: string; fadeIn?: number; fadeOut?: number; data?: MotionData }>();
  private player = new MotionPlayer();
  private eyeBlinkIds: number[] = [];
  private lipSyncIds: number[] = [];
  private transform: ModelTransform = defaultTransform();
  private opts: AdapterOptions = {
    physics: true,
    physicsStrength: 1,
    wind: 0,
    autoBreath: true,
    maxAnisotropy: 8,
    maxTextureSize: 0,
    msaa: 4,
    lighting: { intensity: 1, ambient: 0.6, color: '#ffffff', direction: [0.3, 1, 0.8] },
    cameraFov: 30,
    cameraDistance: 1,
    cameraHeight: 0,
  };
  private time = 0;
  /** true when the Core runs in a background worker */
  threaded = false;
  private applied = false;
  private mvp = new Float32Array(9);
  private unitsHeight = 1;
  private center = { x: 0, y: 0 };
  private anchorRef = new Map<string, number>();
  private baseOpacities!: Float32Array;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'model-canvas';
    this.renderer = new Live2DRenderer(this.canvas);
  }

  async load(src: LoadSource, signal?: AbortSignal) {
    const forced = (globalThis as any).__VRIOD_CORE_URL__ as string | undefined;
    const status = cubismCore() || forced ? null : await import('../../lib/ipc').then((m) => m.ipc.cubismCoreStatus()).catch(() => null);
    const coreUrl = forced ?? status?.url ?? new URL('/core/live2dcubismcore.min.js', location.href).toString();
    this.core = await loadCubismCore(coreUrl);
    const settings = await fetchJson(src.baseUrl + enc(src.entry), src.entry, signal);
    const dir = src.entry.includes('/') ? src.entry.slice(0, src.entry.lastIndexOf('/') + 1) : '';
    const url = (rel: string) => src.baseUrl + enc(dir + rel);
    const refs = settings.FileReferences ?? {};
    if (!refs.Moc) throw new Error('model3.json has no Moc reference. Re-export the model from Cubism Editor.');
    const mocBuf = await (await fetchOk(url(refs.Moc), refs.Moc, signal)).arrayBuffer();
    const latest = this.core.Version.csmGetLatestMocVersion?.();
    const fileVer = new Uint8Array(mocBuf)[4];
    if (latest !== undefined && fileVer > latest) {
      throw new Error(`This model needs a newer Cubism Core (model moc3 version ${fileVer}, installed Core supports up to ${latest}). Install the latest Cubism SDK for Web Core.`);
    }
    // Preferred: deform the model in a background thread so heavy rigs never stall tracking/UI.
    let model: CoreModel;
    try {
      model = await WorkerModel.create(coreUrl, mocBuf.slice(0));
      this.threaded = true;
    } catch (e) {
      console.warn('[live2d] background thread unavailable, using the main thread:', (e as Error).message);
      this.moc = this.core.Moc.fromArrayBuffer(mocBuf);
      if (!this.moc) throw new Error(`Cubism Core rejected ${refs.Moc}. The file is damaged or made with an incompatible Cubism Editor version.`);
      const m = this.core.Model.fromMoc(this.moc);
      if (!m) throw new Error('Cubism Core could not create the model instance (out of memory?).');
      model = m;
    }
    this.model = model;
    const p = model.parameters;
    p.ids.forEach((id, i) => this.paramIndex.set(id, i));
    model.parts.ids.forEach((id, i) => this.partIndex.set(id, i));
    this.defaults = new Float32Array(p.defaultValues);
    this.base = new Float32Array(p.count);
    this.baseWeight = new Float32Array(p.count);
    this.baseOpacities = new Float32Array(model.parts.opacities);

    // textures (parallel, decoded off the main thread by createImageBitmap)
    const texList: string[] = refs.Textures ?? [];
    const bitmaps = await Promise.all(
      texList.map(async (t) => {
        const blob = await (await fetchOk(url(t), `texture ${t}`, signal)).blob();
        try {
          const opts: ImageBitmapOptions = { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' };
          const cap = this.opts.maxTextureSize;
          if (cap > 0) {
            // read the PNG header instead of decoding the image twice
            const h = new DataView(await blob.slice(16, 24).arrayBuffer());
            const w = h.getUint32(0);
            const hh = h.getUint32(4);
            const big = Math.max(w, hh);
            if (big > cap) {
              const k = cap / big;
              Object.assign(opts, { resizeWidth: Math.round(w * k), resizeHeight: Math.round(hh * k), resizeQuality: 'high' });
            }
          }
          return await createImageBitmap(blob, opts);
        } catch {
          throw new Error(`Texture ${t} could not be decoded. Re-save it as a standard RGBA PNG.`);
        }
      }),
    );
    for (const b of bitmaps) await this.renderer.uploadTexture(b, this.opts.maxAnisotropy);

    for (const g of settings.Groups ?? []) {
      const ids = (g.Ids ?? []).map((id: string) => this.paramIndex.get(id)).filter((x: number | undefined) => x !== undefined) as number[];
      if (g.Name === 'EyeBlink') this.eyeBlinkIds = ids;
      if (g.Name === 'LipSync') this.lipSyncIds = ids;
    }
    if (!this.eyeBlinkIds.length) this.eyeBlinkIds = ['ParamEyeLOpen', 'ParamEyeROpen'].map((i) => this.paramIndex.get(i)).filter((x) => x !== undefined) as number[];
    if (!this.lipSyncIds.length) this.lipSyncIds = ['ParamMouthOpenY'].map((i) => this.paramIndex.get(i)).filter((x) => x !== undefined) as number[];

    const optional = async (rel: string | undefined, what: string) => {
      if (!rel) return null;
      try {
        return await fetchJson(url(rel), what, signal);
      } catch (e) {
        console.warn(`[live2d] skipped ${what}: ${(e as Error).message}`);
        return null;
      }
    };
    const access = { ids: p.ids, values: p.values, min: p.minimumValues, max: p.maximumValues, def: p.defaultValues };
    const physJson = await optional(refs.Physics, 'physics file');
    if (physJson) this.physics = new Physics(physJson, access);
    const poseJson = await optional(refs.Pose, 'pose file');
    if (poseJson) {
      this.pose = new Pose(poseJson, this.partIndex, this.paramIndex);
      this.pose.init(p.values, model.parts.opacities);
      this.baseOpacities.set(model.parts.opacities);
    }
    await Promise.all(
      (refs.Expressions ?? []).map(async (e: any, i: number) => {
        const j = await optional(e.File, `expression ${e.Name ?? e.File}`);
        if (j) this.exprData.set(e.Name || e.File || `Expression ${i + 1}`, new ExpressionData(j, this.paramIndex));
      }),
    );
    // Loose expression files next to the model (VTube Studio picks these up too). Named by file stem.
    await Promise.all(
      (src.extras?.expressions ?? []).map(async (rel) => {
        const stem = rel.split('/').pop()!.replace(/\.exp3\.json$/i, '');
        if (this.exprData.has(stem)) return;
        try {
          const j = await fetchJson(src.baseUrl + enc(rel), `expression ${stem}`, signal);
          this.exprData.set(stem, new ExpressionData(j, this.paramIndex));
        } catch (e) {
          console.warn(`[live2d] skipped loose expression: ${(e as Error).message}`);
        }
      }),
    );
    (src.extras?.motions ?? []).forEach((rel, i) => {
      const name = rel.split('/').pop()!.replace(/\.motion3\.json$/i, '');
      this.motionsData.set(`Extra/${i}`, { info: { id: `Extra/${i}`, group: 'Extra', name, duration: 0, loop: false }, url: src.baseUrl + enc(rel) });
    });
    for (const [group, list] of Object.entries<any[]>(refs.Motions ?? {})) {
      list.forEach((m, i) => {
        const id = `${group}/${i}`;
        const name = (m.File as string).split('/').pop()!.replace(/\.motion3\.json$/i, '');
        this.motionsData.set(id, { info: { id, group, name, duration: 0, loop: false }, url: url(m.File), fadeIn: m.FadeInTime, fadeOut: m.FadeOutTime });
      });
    }
    // Preload motion metadata (small files) so the UI can show durations.
    await Promise.all(
      [...this.motionsData.values()].map(async (m) => {
        const j = await fetchJson(m.url, `motion ${m.info.name}`, signal).catch((e) => {
          console.warn(`[live2d] skipped motion: ${(e as Error).message}`);
          return null;
        });
        if (j) {
          m.data = new MotionData(j);
          m.info.duration = m.data.duration;
          m.info.loop = m.data.loop;
        }
      }),
    );

    this.renderer.setModel(this.core, model);
    const ci = model.canvasinfo;
    this.unitsHeight = ci.CanvasHeight / ci.PixelsPerUnit;
    this.center = { x: (ci.CanvasWidth / 2 - ci.CanvasOriginX) / ci.PixelsPerUnit, y: (ci.CanvasOriginY - ci.CanvasHeight / 2) / ci.PixelsPerUnit };
    model.update();
    this.physics?.stabilize(1.5);
    model.update();
    this.renderer.sync();
    const d = model.drawables;
    for (let i = 0; i < d.count; i++) this.anchorRef.set(d.ids[i], this.anchorAngleRaw(i));
  }

  parameters(): ModelParameter[] {
    const m = this.model;
    if (!m) return [];
    const p = m.parameters;
    return p.ids.map((id, i) => ({ id, name: id, min: p.minimumValues[i], max: p.maximumValues[i], default: p.defaultValues[i] }));
  }
  setParameter(id: string, value: number, weight = 1) {
    const i = this.paramIndex.get(id);
    if (i === undefined) return;
    if (this.baseWeight[i] === 0) {
      this.base[i] = value;
      this.baseWeight[i] = weight;
    } else {
      // additive layering of several sources on the same parameter
      this.base[i] = this.base[i] + (value - this.base[i]) * weight;
      this.baseWeight[i] = Math.max(this.baseWeight[i], weight);
    }
  }
  getParameter(id: string) {
    const i = this.paramIndex.get(id);
    return i === undefined || !this.model ? 0 : this.model.parameters.values[i];
  }
  expressions() {
    return [...this.exprData.keys()];
  }
  setExpression(name: string, weight: number) {
    const d = this.exprData.get(name);
    if (d) this.mixer.set(name, d, weight);
  }
  motions() {
    return [...this.motionsData.values()].map((m) => m.info);
  }
  playMotion(id: string, opts?: { loop?: boolean; priority?: number; fadeIn?: number }) {
    const m = this.motionsData.get(id);
    if (!m?.data) return false;
    return this.player.play(id, m.data, { loop: opts?.loop, priority: opts?.priority, fadeIn: opts?.fadeIn ?? m.fadeIn, fadeOut: m.fadeOut });
  }
  stopMotions() {
    this.player.stopAll();
  }
  anchors() {
    return this.model ? [...this.model.drawables.ids] : [];
  }
  private centroid(i: number) {
    const v = this.model!.drawables.vertexPositions[i];
    let x = 0;
    let y = 0;
    const n = v.length / 2;
    for (let k = 0; k < v.length; k += 2) {
      x += v[k];
      y += v[k + 1];
    }
    return { x: x / n, y: y / n };
  }
  private anchorAngleRaw(i: number) {
    const v = this.model!.drawables.vertexPositions[i];
    if (v.length < 4) return 0;
    const k = Math.floor(v.length / 4) * 2;
    return Math.atan2(v[k + 1] - v[1], v[k] - v[0]);
  }
  anchorPosition(name: string) {
    const m = this.model;
    if (!m) return null;
    const i = m.drawables.ids.indexOf(name);
    if (i < 0) return null;
    const c = this.centroid(i);
    const M = this.mvp;
    const cx = M[0] * c.x + M[3] * c.y + M[6];
    const cy = M[1] * c.x + M[4] * c.y + M[7];
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    let angle = ((this.anchorAngleRaw(i) - (this.anchorRef.get(name) ?? 0)) * 180) / Math.PI;
    if (this.transform.flip) angle = -angle;
    return { x: ((cx + 1) / 2) * w, y: ((1 - cy) / 2) * h, angle: angle - this.transform.rotation };
  }
  setTransform(t: ModelTransform) {
    this.transform = { ...t };
  }
  setOptions(o: Partial<AdapterOptions>) {
    Object.assign(this.opts, o);
    if (this.physics) {
      this.physics.strength = this.opts.physicsStrength;
      this.physics.wind = { x: this.opts.wind, y: 0 };
    }
  }

  update(dt: number) {
    const m = this.model;
    if (!m) return;
    this.time += dt;
    const v = m.parameters.values;
    // 1) base values from tracking/mapping (unset params return to their default)
    for (let i = 0; i < v.length; i++) {
      v[i] = this.baseWeight[i] > 0 ? this.defaults[i] + (this.base[i] - this.defaults[i]) * Math.min(1, this.baseWeight[i]) : this.defaults[i];
    }
    this.base.fill(0);
    this.baseWeight.fill(0);
    m.parts.opacities.set(this.baseOpacities);
    if (this.opts.autoBreath) {
      const b = this.paramIndex.get('ParamBreath');
      if (b !== undefined) v[b] = 0.5 + 0.5 * Math.sin((this.time * Math.PI * 2) / 3.4);
    }
    const targets: ModelTargets = {
      paramIndex: this.paramIndex,
      partIndex: this.partIndex,
      values: v,
      partOpacities: m.parts.opacities,
      eyeBlinkIds: this.eyeBlinkIds,
      lipSyncIds: this.lipSyncIds,
    };
    this.player.update(dt, targets);
    this.mixer.update(dt, v);
    if (this.physics && this.opts.physics) this.physics.evaluate(dt);
    this.pose?.update(dt, v, m.parts.opacities);
    this.clampParams();
    m.update();
    this.renderer.sync();
    this.applied = true;
  }

  private clampParams() {
    const p = this.model!.parameters;
    const v = p.values;
    for (let i = 0; i < v.length; i++) {
      const lo = p.minimumValues[i];
      const hi = p.maximumValues[i];
      if (v[i] < lo) v[i] = lo;
      else if (v[i] > hi) v[i] = hi;
    }
  }

  private computeMvp() {
    const w = this.canvas.width || 1;
    const h = this.canvas.height || 1;
    const t = this.transform;
    // clip = T + A * R * F * S * (p - center); rotation happens in square (pixel) space, A fixes aspect
    const s = (2 / this.unitsHeight) * 0.95 * t.scale;
    const r = (-t.rotation * Math.PI) / 180;
    const c = Math.cos(r);
    const sn = Math.sin(r);
    const f = t.flip ? -1 : 1;
    const ax = h / w;
    const m = this.mvp;
    m[0] = c * f * s * ax;
    m[1] = sn * f * s;
    m[2] = 0;
    m[3] = -sn * s * ax;
    m[4] = c * s;
    m[5] = 0;
    m[6] = -(m[0] * this.center.x + m[3] * this.center.y) + t.x;
    m[7] = -(m[1] * this.center.x + m[4] * this.center.y) + t.y;
    m[8] = 1;
  }

  render() {
    if (!this.model) return;
    if (!this.applied) this.model.update();
    this.computeMvp();
    this.renderer.render(this.mvp, this.transform.flip);
  }

  resize(width: number, height: number, pixelRatio: number) {
    const w = Math.max(1, Math.round(width * pixelRatio));
    const h = Math.max(1, Math.round(height * pixelRatio));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  snapshot() {
    const out: Record<string, number> = {};
    const m = this.model;
    if (!m) return out;
    const p = m.parameters;
    for (let i = 0; i < p.count; i++) out[p.ids[i]] = p.values[i];
    const parts = m.parts;
    for (let i = 0; i < parts.count; i++) if (parts.opacities[i] !== 1) out['#' + parts.ids[i]] = parts.opacities[i];
    return out;
  }

  applySnapshot(values: Record<string, number>) {
    const m = this.model;
    if (!m) return;
    const v = m.parameters.values;
    m.parts.opacities.fill(1);
    for (const k in values) {
      if (k.charCodeAt(0) === 35 /* # */) {
        const i = this.partIndex.get(k.slice(1));
        if (i !== undefined) m.parts.opacities[i] = values[k];
      } else {
        const i = this.paramIndex.get(k);
        if (i !== undefined) v[i] = values[k];
      }
    }
    m.update();
    this.renderer.sync();
    this.applied = true;
  }

  activeExpressions() {
    return this.mixer.activeNames();
  }

  stats() {
    const m = this.model;
    let vertices = 0;
    if (m) for (let i = 0; i < m.drawables.count; i++) vertices += m.drawables.vertexCounts[i];
    return { drawCalls: this.renderer.drawCalls, textureMb: this.renderer.textureBytes / 1048576, vertices };
  }

  dispose() {
    this.renderer.dispose();
    this.model?.release();
    this.moc?._release?.();
    this.model = null;
    this.canvas.remove();
  }
}
