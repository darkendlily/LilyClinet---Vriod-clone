/**
 * The engine: owns the model adapter, stage, trackers and the frame loop.
 * UI reads `live` (updated ~8×/s, never per frame) and calls the exported functions.
 */
import { ipc, isTauri, on, type ModelReport } from '../lib/ipc';
import { logger } from '../lib/log';
import { clamp, uid } from '../lib/math';
import { InputHub } from './inputs';
import { MappingRunner, smartSetup, type Mapping } from './mapping';
import { AutoBehaviour, Recorder, type Recording } from './auto';
import { createAdapter } from '../models/registry';
import type { ModelAdapter, ModelParameter, MotionInfo } from '../models/adapter';
import { Stage, clampCamera, homeCamera, type AssetResolver } from '../stage/stage';
import { WebcamTracker, type TrackerStats } from '../tracking/webcam';
import { Lipsync, type AudioStats } from '../audio/lipsync';
import { CalibrationCapture, defaultCalibration, rawFeatures as rawFeaturesFor, solve, type HeadPose } from '../tracking/solver';
import { activeScene, hotkeys, items, library, loadProfile, PROFILES, profile, scenes, settings, toast, tracking, ui } from '../state/app.svelte';
import type { Action, CameraView, Effects, ItemInstance, LibraryModel, ModelProfile, Scene } from '../state/types';
import { importVts } from '../models/vtsImport';
import { defaultEffects } from '../state/types';
import { defaultTransform } from '../models/adapter';

const log = logger('engine');

export const live = $state({
  model: null as null | { id: string; name: string; format: 'live2d' | 'vrm' },
  loading: '',
  loadError: '',
  report: null as ModelReport | null,
  params: [] as ModelParameter[],
  expressions: [] as string[],
  activeExpressions: [] as string[],
  motions: [] as MotionInfo[],
  anchors: [] as string[],
  fps: 0,
  frameMs: 0,
  renderMs: 0,
  dropped: 0,
  drawCalls: 0,
  textureMb: 0,
  vertices: 0,
  cpu: 0,
  memMb: 0,
  webcam: null as TrackerStats | null,
  audio: null as AudioStats | null,
  phone: 'stopped' as string,
  providers: [] as { id: string; label: string; live: boolean; enabled: boolean }[],
  outputClients: 0,
  outputUrl: '',
  outputReport: '' as string,
  recording: false,
  recordFrames: 0,
  replaying: false,
  calibrating: '' as '' | 'neutral' | 'eyesClosed' | 'mouthOpen',
  calibrateProgress: 0,
  hotkeyErrors: {} as Record<string, string>,
  ephemeralItems: [] as ItemInstance[],
  inputs: {} as Record<string, number>,
  sources: {} as Record<string, string>,
  mappingValues: {} as Record<string, { input: number; output: number }>,
  coreInstalled: true,
  /** UI panels request detailed per-frame data only while visible */
  wantInputs: 0,
  paused: false,
});

export const hub = new InputHub();
const runner = new MappingRunner();
const auto = new AutoBehaviour();
export const recorder = new Recorder();
export let stage: Stage | null = null;
let adapter: ModelAdapter | null = null;
let loadToken = 0;
const lipsync = new Lipsync();
let webcam: WebcamTracker | null = null;
let phoneCapture: CalibrationCapture | null = null;
/** temporary parameter overrides from actions: input → {value, until, fade} */
const paramOverrides = new Map<string, { value: number; until: number; fade: number; start: number }>();
const timedExpressions = new Map<string, ReturnType<typeof setTimeout>>();
const effectTimers = new Map<string, ReturnType<typeof setTimeout>>();
let effectOverride: Partial<Effects> = {};

/** manual parameter test values (Parameters page), applied on top of mappings */
export const paramTest = new Map<string, number>();

export function getAdapter() {
  return adapter;
}
export function getWebcam() {
  return webcam;
}

// ---------------- assets ----------------
let itemsBaseUrl = '';
export const assetUrl: AssetResolver = (assetId) => {
  const a = items.assets.find((x) => x.id === assetId);
  if (!a || !itemsBaseUrl) return null;
  return { url: itemsBaseUrl + encodeURIComponent(a.file), kind: a.kind };
};

// ---------------- init ----------------
export async function initEngine(host: HTMLElement) {
  stage = new Stage(host, (w, h) => resizeAdapter(w, h), {
    onCameraChange: (c) => setCamera(c),
    isCameraEditing: () => ui.cameraEdit,
    onModelDrag: (dx, dy) => {
      const p = profile.current;
      if (!p || ui.editLayout === false) return;
      p.transform.x += dx;
      p.transform.y += dy;
      rememberTransform();
    },
    onModelWheel: (delta, rotate) => {
      const p = profile.current;
      if (!p || !ui.editLayout) return;
      if (rotate) p.transform.rotation = (p.transform.rotation + Math.sign(delta) * 2) % 360;
      else p.transform.scale = clamp(p.transform.scale * (delta > 0 ? 0.95 : 1.05), 0.05, 10);
      rememberTransform();
    },
    onItemDrag: (id, x, y) => {
      const sc = activeScene();
      const it = sc?.items.find((i) => i.id === id);
      if (it) {
        // items may live off camera, well outside the set
        it.x = clamp(x, -2.6, 2.6);
        it.y = clamp(y, -2.6, 2.6);
      }
    },
    onItemSelect: (id) => {
      if (stage) stage.selectedItem = id;
      selection.item = id;
    },
    isEditing: () => ui.editLayout,
  });
  if (isTauri) {
    itemsBaseUrl = await ipc.registerRoot(await ipc.itemsRoot());
    const info = await ipc.outputInfo();
    live.outputUrl = info.url;
    live.outputClients = info.clients;
    const core = await ipc.cubismCoreStatus();
    live.coreInstalled = core.installed;
    await ipc.setWebhookKey(settings.webhookKey);
    on<number>('output-clients', (n) => {
      live.outputClients = n;
      if (n > 0) {
        lastFull = 0; // next frame is a full one for the new client
        publishScene();
      }
    });
    on<string>('output-report', (t) => (live.outputReport = t));
    on<any>('phone-frame', onPhoneFrame);
    on<string>('phone-status', (s) => (live.phone = s));
  }
  webcam = new WebcamTracker(
    (v) => hub.write('webcam', v),
    () => tracking.calibration,
    () => tracking.solver,
  );
  hub.overrides = tracking.overrides;
  // React to scene / settings changes
  $effect.root(() => {
    $effect(() => {
      const sc = activeScene();
      if (!stage || !sc) return;
      stage.setBackground($state.snapshot(sc.background), assetUrl);
    });
    $effect(() => {
      const sc = activeScene();
      if (!stage || !sc) return;
      void effectsVersion.v;
      stage.setEffects({ ...$state.snapshot(sc.effects), ...effectOverride });
    });
    $effect(() => {
      const sc = activeScene();
      if (!stage) return;
      const list = [...$state.snapshot(sc?.items ?? []), ...$state.snapshot(live.ephemeralItems)];
      void items.assets.length;
      void selection.item;
      stage.selectedItem = selection.item;
      stage.setItems(list, assetUrl);
      publishScene();
    });
    $effect(() => {
      const p = profile.current;
      if (!adapter || !p) return;
      adapter.setTransform($state.snapshot(p.transform));
      publishScene();
    });
    $effect(() => {
      const ph = settings.physics;
      const perf = settings.performance;
      if (!adapter) return;
      void live.model;
      adapter.setOptions({
        physics: ph.enabled,
        physicsStrength: ph.strength,
        wind: ph.wind,
        maxAnisotropy: perf.anisotropy,
        ...($state.snapshot(profile.current?.options) ?? {}),
      });
      resizeAdapter(stage?.width ?? 0, stage?.height ?? 0);
    });
    $effect(() => {
      auto.interval = settings.idle.blinkInterval;
    });
    $effect(() => {
      stage?.setStudioView(settings.output.width / Math.max(1, settings.output.height), settings.theme.offstage);
    });
    $effect(() => {
      stage?.setCameraEditing(ui.cameraEdit);
    });
    $effect(() => {
      hub.overrides = $state.snapshot(tracking.overrides) as any;
    });
  });
  requestAnimationFrame(frame);
  setInterval(watchdog, 16);
  setInterval(telemetry, 125);
  setInterval(pollSystem, 2000);
  setInterval(pollMouse, 33);
  document.addEventListener('visibilitychange', () => {
    live.paused = document.hidden && settings.performance.pauseWhenHidden && live.outputClients === 0;
  });
}

export const selection = $state({ item: '' });
const effectsVersion = $state({ v: 0 });

function resizeAdapter(w: number, h: number) {
  if (!adapter || !w || !h) return;
  adapter.resize(w, h, (window.devicePixelRatio || 1) * settings.performance.renderScale);
}

// ---------------- frame loop ----------------
let last = performance.now();
let lastRender = 0;
let frames = 0;
let frameTimeAcc = 0;
let renderTimeAcc = 0;
let lastOutput = 0;
let lastFaceFound = false;
let lastVoice = false;
let voiceStopTimer = 0;

let lastRaf = 0;
let previewSkip = false;
function frame(now: number) {
  requestAnimationFrame(frame);
  lastRaf = performance.now();
  tick(now);
}

/** If the window is occluded and rAF stops, keep tracking/output alive from a timer. */
function watchdog() {
  const now = performance.now();
  if (now - lastRaf > 120) tick(now);
}

function tick(now: number) {
  const cap = settings.performance.fpsCap;
  const minGap = 1000 / Math.max(10, cap) - 1.5;
  if (now - lastRender < minGap) return;
  if (live.paused) return;
  const t0 = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  if (now - last > (1000 / Math.max(10, cap)) * 2.5 && last !== 0) live.dropped++;
  last = now;
  lastRender = now;

  // providers
  if (lipsync.stats.state === 'running') hub.write('audio', lipsync.update(dt));
  hub.write('auto', auto.update(dt, settings.idle.sway));
  hub.setEnabled('auto', true);
  const rep = recorder.sample();
  if (rep) hub.write('replay', rep);
  else if (live.replaying) {
    hub.clear('replay');
    live.replaying = false;
  }
  hub.resolve(now);
  // blink always available: when a tracker gives eyes, auto-blink stays a fallback only
  applyParamOverrides(now);
  recorder.capture((id) => hub.get(id));
  automationTick(now);

  const a = adapter;
  const p = profile.current;
  if (a && p) {
    runner.run(
      p.mappings,
      (id) => hub.get(id),
      (id) => hub.neutral(id),
      (out, v, w) => a.setParameter(out, v, w),
      dt,
    );
    for (const [id, v] of paramTest) a.setParameter(id, v, 1);
    const r0 = performance.now();
    a.update(dt);
    // while OBS renders the avatar itself, the in-app preview may draw every other frame
    previewSkip = !previewSkip;
    if (!(settings.performance.lightPreview && live.outputClients > 0 && previewSkip)) a.render();
    renderTimeAcc += performance.now() - r0;
    stage?.updateItems(now);
    if (live.outputClients > 0 && now - lastOutput >= 1000 / settings.output.fps - 1) {
      lastOutput = now;
      publishFrame(a.snapshot(), now);
    }
  } else stage?.updateItems(now);
  tickCamera(now);
  frames++;
  frameTimeAcc += performance.now() - t0;
}

let hadOverrides = false;
function applyParamOverrides(now: number) {
  if (!paramOverrides.size) {
    if (hadOverrides) {
      hub.clear('action');
      hadOverrides = false;
    }
    return;
  }
  hadOverrides = true;
  const vals: Record<string, number> = {};
  for (const [id, o] of paramOverrides) {
    if (now > o.until + o.fade * 1000) {
      paramOverrides.delete(id);
      continue;
    }
    const fin = o.fade > 0 ? clamp((now - o.start) / (o.fade * 1000), 0, 1) : 1;
    const fout = now > o.until ? 1 - clamp((now - o.until) / (o.fade * 1000 || 1), 0, 1) : 1;
    const w = Math.min(fin, fout);
    vals[id] = hub.get(id) + (o.value - hub.get(id)) * w;
  }
  hub.clear('action');
  hub.write('action', vals, now);
  hub.resolve(now);
}

let telemetryTick = 0;
function telemetry() {
  telemetryTick++;
  const secs = 0.125;
  live.fps = Math.round(frames / secs);
  live.frameMs = frames ? Math.round((frameTimeAcc / frames) * 100) / 100 : 0;
  live.renderMs = frames ? Math.round((renderTimeAcc / frames) * 100) / 100 : 0;
  frames = 0;
  frameTimeAcc = 0;
  renderTimeAcc = 0;
  if (telemetryTick % 8 === 0 && adapter) {
    const s = adapter.stats();
    live.drawCalls = s.drawCalls;
    live.textureMb = Math.round(s.textureMb);
    live.vertices = s.vertices;
    live.activeExpressions = (adapter as any).activeExpressions?.() ?? [];
  }
  if (webcam) live.webcam = { ...webcam.stats, advice: [...webcam.stats.advice] };
  live.audio = { ...lipsync.stats, vowels: { ...lipsync.stats.vowels } };
  live.providers = hub.providerStatus();
  live.recording = recorder.recording;
  live.recordFrames = recorder.frameCount;
  if (live.wantInputs > 0) {
    live.inputs = { ...hub.all() };
    const src: Record<string, string> = {};
    for (const id of hub.allIds()) src[id] = hub.source(id);
    live.sources = src;
    const mv: Record<string, { input: number; output: number }> = {};
    for (const [k, v] of runner.last) mv[k] = { ...v };
    live.mappingValues = mv;
  }
  // calibration progress
  if (live.calibrating) {
    const cap = webcam?.capture ?? phoneCapture;
    live.calibrateProgress = Math.min(1, (cap?.count ?? 0) / 45);
  }
}

async function pollSystem() {
  if (!isTauri) return;
  try {
    const s = await ipc.sysStats();
    live.cpu = Math.round(s.cpuPercent * 10) / 10;
    live.memMb = Math.round(s.memoryMb);
  } catch {
    /* ignore */
  }
}

let mouseBusy = false;
async function pollMouse() {
  if (!tracking.mouse || !isTauri || mouseBusy) return;
  mouseBusy = true;
  try {
    const c = await ipc.cursorInfo();
    hub.write('mouse', { MousePositionX: (c.x / c.w) * 2 - 1, MousePositionY: 1 - (c.y / c.h) * 2 });
  } catch {
    /* ignore */
  } finally {
    mouseBusy = false;
  }
}

// ---------------- models ----------------
export async function inspectAndAdd(path: string): Promise<LibraryModel | null> {
  const report = await ipc.inspectModel(path);
  live.report = report;
  if (report.format === 'unknown') {
    toast('error', report.issues[0]?.title ?? 'No model found', report.issues[0]?.detail);
    return null;
  }
  const existing = library.models.find((m) => m.root === report.root && m.entry === report.entry);
  if (existing) {
    existing.ok = report.ok;
    existing.issues = report.issues.length;
    return existing;
  }
  const m: LibraryModel = {
    id: uid('m'),
    name: report.name,
    format: report.format,
    root: report.root,
    entry: report.entry,
    addedAt: Date.now(),
    lastUsed: 0,
    favorite: false,
    thumb: '',
    ok: report.ok,
    issues: report.issues.filter((i) => i.severity !== 'info').length,
  };
  library.models.push(m);
  if (report.ok) {
    ipc.backupModel(report.root).then((p) => (m.backupPath = p)).catch((e) => log.warn('model backup failed', e));
  }
  return m;
}

export async function loadModel(id: string, opts: { fromScene?: boolean } = {}) {
  const m = library.models.find((x) => x.id === id);
  if (!m) {
    toast('error', 'Model not found', 'It may have been removed from the library.');
    return false;
  }
  const token = ++loadToken;
  live.loading = m.name;
  live.loadError = '';
  try {
    const report = await ipc.inspectModel(m.root + '\\' + m.entry);
    live.report = report;
    m.ok = report.ok;
    if (!report.ok) {
      const first = report.issues.find((i) => i.severity === 'error')!;
      throw new Error(`${first.title}: ${first.detail} ${first.fix}`);
    }
    const base = await ipc.registerRoot(m.root);
    const next = await createAdapter(m.format);
    next.setOptions({ maxTextureSize: settings.performance.maxTextureSize, maxAnisotropy: settings.performance.anisotropy });
    const extras = { expressions: report.extraExpressions ?? [], motions: report.extraMotions ?? [] };
    await next.load({ baseUrl: base, entry: m.entry, extras });
    if (token !== loadToken) {
      next.dispose();
      return false;
    }
    const prof = await loadProfile(m.id);
    const params = next.parameters();
    currentExtras = extras;
    if (!prof.setupDone || !prof.mappings.length) {
      const r = smartSetup(m.format, params);
      prof.mappings = r.mappings;
      prof.setupDone = true;
      if (report.vtubeConfig) {
        try {
          applyVtsImport(m, prof, next, report.vtubeConfig, await ipc.readTextFile(m.root + '\\' + report.vtubeConfig));
        } catch (e) {
          toast('warning', 'VTube Studio settings could not be imported', `${e}. Smart setup was used instead.`);
        }
      } else toast('success', 'Smart setup applied', `${r.mappings.length} parameters connected to tracking${r.perfectSync ? ' (perfect sync detected)' : ''}. Fine-tune them in Parameters.`);
    }
    // swap in
    const old = adapter;
    adapter = next;
    stage?.setAdapter(next);
    old?.dispose();
    runner.reset();
    profile.current = prof;
    next.setTransform(prof.transform);
    resizeAdapter(stage?.width ?? 0, stage?.height ?? 0);
    for (const e of prof.defaultExpressions) next.setExpression(e, 1);
    live.model = { id: m.id, name: m.name, format: m.format };
    live.params = params;
    live.expressions = next.expressions();
    live.motions = next.motions();
    live.anchors = next.anchors();
    m.lastUsed = Date.now();
    settings.startup.lastModelId = m.id;
    const sc = activeScene();
    if (sc && !opts.fromScene) {
      sc.modelId = m.id;
      sc.transform = null;
      sc.expressions = [...prof.defaultExpressions];
    }
    if (settings.idle.idleMotion) {
      const idle = prof.idleMotion || live.motions.find((x) => /idle/i.test(x.group))?.id;
      if (idle) next.playMotion(idle, { loop: true, priority: 1 });
    }
    publishScene();
    setTimeout(() => captureThumb(m), 400);
    log.info(`loaded ${m.format} model ${m.name}`);
    return true;
  } catch (e) {
    if (token !== loadToken) return false;
    const msg = (e as Error).message;
    live.loadError = msg;
    if (/Cubism Core/i.test(msg)) live.coreInstalled = false;
    toast('error', `Could not load ${m.name}`, msg);
    return false;
  } finally {
    if (token === loadToken) live.loading = '';
  }
}

export function unloadModel() {
  adapter?.dispose();
  adapter = null;
  stage?.setAdapter(null);
  profile.current = null;
  live.model = null;
  live.params = [];
  live.expressions = [];
  live.motions = [];
  publishScene();
}

async function captureThumb(m: LibraryModel) {
  if (!adapter || !isTauri) return;
  try {
    adapter.render();
    const src = adapter.canvas;
    const c = document.createElement('canvas');
    const size = 256;
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const s = Math.min(src.width, src.height);
    ctx.drawImage(src, (src.width - s) / 2, 0, s, s, 0, 0, size, size);
    m.thumb = await ipc.saveThumb(m.id, c.toDataURL('image/png'));
  } catch (e) {
    log.warn('thumbnail failed', e);
  }
}

let currentExtras: { expressions: string[]; motions: string[] } = { expressions: [], motions: [] };


/** Apply a VTube Studio .vtube.json to a model profile (mappings, hotkeys, physics, default expressions). */
function applyVtsImport(m: LibraryModel, prof: ModelProfile, a: ModelAdapter, file: string, text: string) {
  const r = importVts(text, m.id, a.expressions(), a.motions().map((x) => ({ id: x.id, name: x.name })), a.parameters().map((p) => p.id));
  if (r.mappings.length) prof.mappings = r.mappings;
  // replace hotkeys imported earlier for this model, keep everything else
  hotkeys.list = [...hotkeys.list.filter((h) => !(h.modelId === m.id && (h.source === 'vts' || h.name.startsWith('↗ ')))), ...r.hotkeys];
  prof.expressionLabels = { ...(prof.expressionLabels ?? {}), ...r.labels };
  if (r.physicsStrength !== null) {
    prof.options.physicsStrength = r.physicsStrength;
    settings.physics.strength = r.physicsStrength;
  }
  if (r.activeExpressions.length) prof.defaultExpressions = r.activeExpressions;
  const notes = [
    `${r.mappings.length} parameter mappings and ${r.hotkeys.length} hotkeys imported from ${file}.`,
    r.remappedBareKeys ? `${r.remappedBareKeys} single-key hotkeys (like "1" or "Q") now use Ctrl+Shift+key so they don't fire while you type in other apps. Change them in Hotkeys.` : '',
    r.skipped.length ? `${r.skipped.length} items had no equivalent (listed in Diagnostics → Logs).` : '',
  ].filter(Boolean);
  for (const s of r.skipped) log.info('VTube Studio import skipped: ' + s);
  toast('success', 'VTube Studio settings imported', notes.join(' '));
}

export async function importVtsSettings() {
  const m = live.model ? library.models.find((x) => x.id === live.model!.id) : null;
  const p = profile.current;
  if (!m || !p || !adapter) return;
  const file = live.report?.vtubeConfig;
  if (!file) {
    toast('warning', 'No VTube Studio settings found', 'There is no .vtube.json file in this model folder.');
    return;
  }
  try {
    applyVtsImport(m, p, adapter, file, await ipc.readTextFile(m.root + '\\' + file));
    runner.reset();
  } catch (e) {
    toast('error', 'Import failed', String(e));
  }
}

/** Display name for an expression (creator's name when known, else the file name). */
export function exprLabel(name: string): string {
  return profile.current?.expressionLabels?.[name] || name;
}

export function rerunSmartSetup() {
  const p = profile.current;
  if (!adapter || !p || !live.model) return;
  const r = smartSetup(live.model.format, adapter.parameters());
  p.mappings = r.mappings;
  runner.reset();
  toast('success', 'Smart setup applied', `${r.mappings.length} mappings created. ${r.unmatched.length} model parameters are left for physics/expressions.`);
}

export function resetMappingFilters() {
  runner.reset();
}

function rememberTransform() {
  const sc = activeScene();
  const p = profile.current;
  if (sc && p) sc.transform = { ...p.transform };
}

// ---------------- tracking ----------------
export async function startWebcam() {
  if (!webcam) return;
  hub.setEnabled('webcam', true);
  await webcam.start($state.snapshot(tracking.camera));
}
export async function stopWebcam() {
  await webcam?.stop();
  hub.clear('webcam');
}
export async function startMicrophone() {
  await lipsync.start($state.snapshot(tracking.audio));
}
export async function stopMicrophone() {
  await lipsync.stop();
  hub.clear('audio');
}
export function setMicGain(g: number) {
  lipsync.setGain(g);
}
export function updateAudioSettings() {
  Object.assign(lipsync.settings, $state.snapshot(tracking.audio));
}
export async function startPhone() {
  try {
    await ipc.phoneStart(tracking.phone.ip);
    live.phone = 'waiting';
  } catch (e) {
    toast('error', 'Phone tracking could not start', String(e));
  }
}
export async function stopPhone() {
  await ipc.phoneStop().catch(() => {});
  hub.clear('phone');
  live.phone = 'stopped';
}

function onPhoneFrame(f: { blend: Record<string, number>; head: number[] | null }) {
  const h = f.head ?? [0, 0, 0, 0, 0, 0];
  // iFacialMocap: head#rx,ry,rz (deg), tx,ty,tz
  const head: HeadPose = { yaw: -h[1], pitch: -h[0], roll: h[2], x: h[3] * 100, y: h[4] * 100, z: h[5] * 100 };
  const b = (n: string) => f.blend[n] ?? 0;
  if (phoneCapture) phoneCapture.add(rawFeaturesFor(b, head));
  const v = solve(b, head, tracking.phone.calibration, tracking.phone.solver);
  for (const k in f.blend) v[k] = f.blend[k];
  hub.write('phone', v);
}


/** Guided calibration. Steps: neutral (required), eyesClosed, mouthOpen (optional). */
export async function calibrate(step: 'neutral' | 'eyesClosed' | 'mouthOpen', source: 'webcam' | 'phone' = 'webcam') {
  const cap = new CalibrationCapture();
  if (source === 'webcam') {
    if (!webcam || webcam.state !== 'running') {
      toast('warning', 'Start the webcam first', 'Calibration needs live tracking.');
      return false;
    }
    webcam.capture = cap;
  } else phoneCapture = cap;
  live.calibrating = step;
  live.calibrateProgress = 0;
  const started = performance.now();
  await new Promise<void>((res) => {
    const check = () => (cap.count >= 45 || performance.now() - started > 5000 ? res() : setTimeout(check, 100));
    setTimeout(check, 300);
  });
  if (webcam) webcam.capture = null;
  phoneCapture = null;
  live.calibrating = '';
  if (cap.count < 10) {
    toast('error', 'Calibration failed', 'Your face was not detected long enough. Check lighting and that your face is in view, then try again.');
    return false;
  }
  const c = source === 'webcam' ? tracking.calibration : tracking.phone.calibration;
  const avg = cap.average()!;
  if (step === 'neutral') {
    Object.assign(c, { yaw: avg.yaw, pitch: avg.pitch, roll: avg.roll, x: avg.x, y: avg.y, z: avg.z, eyeOpenL: avg.openL, eyeOpenR: avg.openR, browL: avg.browL, browR: avg.browR, smile: avg.smile });
    // keep closed level below open level
    c.eyeClosedL = Math.min(c.eyeClosedL, c.eyeOpenL - 0.2);
    c.eyeClosedR = Math.min(c.eyeClosedR, c.eyeOpenR - 0.2);
  } else if (step === 'eyesClosed') {
    c.eyeClosedL = Math.min(avg.openL, c.eyeOpenL - 0.15);
    c.eyeClosedR = Math.min(avg.openR, c.eyeOpenR - 0.15);
  } else {
    c.mouthMax = Math.max(0.2, cap.max('jaw') * 0.92);
  }
  runner.reset();
  toast('success', 'Calibrated', step === 'neutral' ? 'Your neutral pose is now the centre.' : step === 'eyesClosed' ? 'Blink range updated.' : 'Mouth range updated.');
  return true;
}

export function resetCalibration(source: 'webcam' | 'phone' = 'webcam') {
  const c = defaultCalibration();
  if (source === 'webcam') Object.assign(tracking.calibration, c);
  else Object.assign(tracking.phone.calibration, c);
}

// ---------------- recording ----------------
export function startRecording() {
  recorder.begin(hub.allIds().filter((id) => !id.startsWith('Voice') || id === 'VoiceVolume'));
}
export function stopRecording(): Recording {
  return recorder.end();
}
export function playRecording(r: Recording) {
  recorder.play(r);
  live.replaying = true;
}
export function stopReplay() {
  recorder.stopReplay();
  hub.clear('replay');
  live.replaying = false;
}

// ---------------- actions ----------------
export async function runActions(actions: Action[], ctx: { pressed?: boolean } = {}) {
  for (const a of actions) {
    try {
      if (a.type === 'wait') {
        await new Promise((r) => setTimeout(r, clamp(a.ms, 0, 60000)));
        continue;
      }
      runAction(a, ctx);
    } catch (e) {
      log.warn(`action ${a.type} failed`, e);
    }
  }
}

function runAction(a: Action, ctx: { pressed?: boolean }) {
  const ad = adapter;
  switch (a.type) {
    case 'expression': {
      if (!ad) return;
      const active = live.activeExpressions.includes(a.name) || ((ad as any).activeExpressions?.() ?? []).includes(a.name);
      const on = a.mode === 'on' ? true : a.mode === 'off' ? false : ctx.pressed !== undefined ? ctx.pressed : !active;
      setExpression(a.name, on);
      clearTimeout(timedExpressions.get(a.name));
      if (on && a.seconds) timedExpressions.set(a.name, setTimeout(() => setExpression(a.name, false), a.seconds * 1000));
      break;
    }
    case 'clearExpressions':
      for (const e of live.expressions) setExpression(e, false);
      break;
    case 'motion':
      if (ad && !ad.playMotion(a.id, { loop: a.loop, priority: 3 })) toast('warning', 'Motion not available', a.id);
      break;
    case 'stopMotions':
      ad?.stopMotions();
      break;
    case 'scene':
      switchScene(a.id);
      break;
    case 'item':
      itemAction(a.itemId, a.mode, a.seconds);
      break;
    case 'clearItems':
      live.ephemeralItems = [];
      break;
    case 'param': {
      const now = performance.now();
      paramOverrides.set(a.input, { value: a.value, start: now, until: now + a.seconds * 1000, fade: a.fade });
      break;
    }
    case 'model':
      loadModel(a.modelId);
      break;
    case 'resetTransform':
      if (profile.current) Object.assign(profile.current.transform, defaultTransform());
      break;
    case 'calibrate':
      calibrate('neutral');
      break;
    case 'toggleTracking':
      if (webcam?.state === 'running') stopWebcam();
      else startWebcam();
      break;
    case 'cameraShot':
      if (!goToShot(a.shotId, a.seconds)) toast('warning', 'Camera shot not found', 'It belongs to another scene or was deleted.');
      break;
    case 'effect': {
      const sc = activeScene();
      if (!sc) return;
      if (a.seconds) {
        effectOverride = { ...effectOverride, [a.key]: a.value };
        effectsVersion.v++;
        clearTimeout(effectTimers.get(a.key));
        effectTimers.set(
          a.key,
          setTimeout(() => {
            const { [a.key]: _, ...rest } = effectOverride as any;
            effectOverride = rest;
            effectsVersion.v++;
          }, a.seconds * 1000),
        );
        stage?.setEffects({ ...$state.snapshot(sc.effects), ...effectOverride });
      } else (sc.effects as any)[a.key] = a.value;
      break;
    }
  }
}

export function setExpression(name: string, on: boolean) {
  adapter?.setExpression(name, on ? 1 : 0);
  const i = live.activeExpressions.indexOf(name);
  if (on && i < 0) live.activeExpressions.push(name);
  if (!on && i >= 0) live.activeExpressions.splice(i, 1);
  const sc = activeScene();
  if (sc) {
    const j = sc.expressions.indexOf(name);
    if (on && j < 0) sc.expressions.push(name);
    if (!on && j >= 0) sc.expressions.splice(j, 1);
  }
  emitEvent('expression', { name, active: on });
}

export function playMotion(id: string, loop = false) {
  return adapter?.playMotion(id, { loop, priority: 3 }) ?? false;
}

function itemAction(itemId: string, mode: 'toggle' | 'show' | 'hide' | 'spawn', seconds?: number) {
  const sc = activeScene();
  const inst = sc?.items.find((i) => i.id === itemId || i.assetId === itemId);
  if (mode === 'spawn' || !inst) {
    const asset = items.assets.find((a) => a.id === itemId) ?? (inst ? items.assets.find((a) => a.id === inst.assetId) : undefined);
    if (!asset) return;
    const e: ItemInstance = inst
      ? { ...$state.snapshot(inst), id: uid('e'), visible: true }
      : { id: uid('e'), assetId: asset.id, name: asset.name, visible: true, x: (Math.random() - 0.5) * 1.2, y: (Math.random() - 0.3) * 0.8, scale: 0.8, rotation: 0, opacity: 1, flip: false, layer: 'front', order: 10, pin: null, animation: 'none', lifetime: 0 };
    live.ephemeralItems.push(e);
    const life = seconds ?? e.lifetime;
    if (life > 0) setTimeout(() => (live.ephemeralItems = live.ephemeralItems.filter((x) => x.id !== e.id)), life * 1000);
    return;
  }
  inst.visible = mode === 'show' ? true : mode === 'hide' ? false : !inst.visible;
  if (inst.visible && (seconds ?? inst.lifetime) > 0) {
    setTimeout(() => (inst.visible = false), (seconds ?? inst.lifetime) * 1000);
  }
}

// ---------------- output frames ----------------
/**
 * Send only parameters that changed since the last frame (rounded to 1e-4), and nothing at all when the
 * avatar and camera are still. A full frame goes out every 2 s so newly connected OBS sources catch up.
 */
let lastSent: Record<string, number> = {};
let lastFull = 0;
let lastCamKey = '';
function publishFrame(snap: Record<string, number>, now: number) {
  const full = now - lastFull > 2000;
  const delta: Record<string, number> = {};
  let n = 0;
  for (const k in snap) {
    const v = Math.round(snap[k] * 1e4) / 1e4;
    if (full || lastSent[k] !== v) {
      delta[k] = v;
      lastSent[k] = v;
      n++;
    }
  }
  // part opacities only appear while they differ from 1 — tell the page when one returns to 1
  for (const k in lastSent) {
    if (!(k in snap)) {
      if (k.charCodeAt(0) === 35 /* # */) {
        delta[k] = 1;
        n++;
      }
      delete lastSent[k];
    }
  }
  const camKey = `${cam.x.toFixed(4)},${cam.y.toFixed(4)},${cam.zoom.toFixed(4)}`;
  if (!n && camKey === lastCamKey && !full) return;
  if (full) lastFull = now;
  lastCamKey = camKey;
  ipc.outputPublish(JSON.stringify({ t: 'f', v: delta, c: cam, full }), false).catch(() => {});
}

// ---------------- camera ----------------
/** current (possibly animating) camera; the active scene stores where it rests */
let cam: CameraView = homeCamera();
let camTween: { from: CameraView; to: CameraView; start: number; dur: number } | null = null;

function tickCamera(now: number) {
  const sc = activeScene();
  if (camTween) {
    const k = Math.min(1, (now - camTween.start) / camTween.dur);
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    const { from, to } = camTween;
    cam = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, zoom: from.zoom + (to.zoom - from.zoom) * e };
    if (k >= 1) {
      camTween = null;
      if (sc) sc.camera = { ...to };
    }
  } else if (sc?.camera) {
    const c = sc.camera;
    if (c.x !== cam.x || c.y !== cam.y || c.zoom !== cam.zoom) cam = { x: c.x, y: c.y, zoom: c.zoom };
  }
  stage?.setCamera(cam);
  // keep OBS following the camera even when no model is loaded
  if (!adapter && live.outputClients > 0 && now - lastOutput >= 1000 / settings.output.fps - 1) {
    lastOutput = now;
    ipc.outputPublish(JSON.stringify({ t: 'f', v: {}, c: cam }), false).catch(() => {});
  }
}

/** Move the camera immediately (stage frame drag, sliders). */
export function setCamera(c: CameraView) {
  camTween = null;
  const sc = activeScene();
  const v = clampCamera(c);
  if (sc) sc.camera = v;
  cam = v;
}

/** Smoothly move the camera to a view (shots, hotkeys). */
export function moveCamera(to: CameraView, seconds = 0.6) {
  const target = clampCamera(to);
  if (seconds <= 0) return setCamera(target);
  camTween = { from: { ...cam }, to: target, start: performance.now(), dur: seconds * 1000 };
}

export function goToShot(shotId: string, seconds?: number) {
  const shot = activeScene()?.shots?.find((s) => s.id === shotId || s.name === shotId);
  if (!shot) return false;
  moveCamera(shot, seconds ?? 0.6);
  return true;
}

export function saveShot(name: string) {
  const sc = activeScene();
  if (!sc) return null;
  sc.shots ??= [];
  const shot = { id: uid('c'), name, x: cam.x, y: cam.y, zoom: cam.zoom };
  sc.shots.push(shot);
  return shot;
}

/** Place new props where files were dropped on the stage (on or off camera). Returns false if outside the stage. */
export function placeAssetsAt(assetIds: string[], clientX: number, clientY: number): boolean {
  const sc = activeScene();
  if (!stage || !sc) return false;
  const p = stage.clientToWorld(clientX, clientY);
  if (!p.inside) return false;
  assetIds.forEach((assetId, k) => {
    const a = items.assets.find((x) => x.id === assetId);
    if (!a) return;
    const inst: ItemInstance = { id: uid('i'), assetId, name: a.name, visible: true, x: clamp(p.x + k * 0.08, -2.6, 2.6), y: clamp(p.y - k * 0.08, -2.6, 2.6), scale: 0.8, rotation: 0, opacity: 1, flip: false, layer: 'front', order: sc.items.length + 1, pin: null, animation: 'none', lifetime: 0 };
    sc.items.push(inst);
    selection.item = inst.id;
  });
  return true;
}

/** Add a prop just outside the camera frame so it is ready but not on stream. */
export function parkOffCamera(assetId: string) {
  const sc = activeScene();
  const a = items.assets.find((x) => x.id === assetId);
  if (!sc || !a) return null;
  const half = 1 / cam.zoom;
  // stay inside what the streamer can see, with room for the prop itself
  const vb = stage?.visibleBounds() ?? { minX: -2.4, maxX: 2.4, minY: -2.4, maxY: 2.4 };
  const pad = 0.16;
  const roomRight = vb.maxX - pad - (cam.x + half);
  const roomLeft = cam.x - half - (vb.minX + pad);
  const useRight = roomRight >= roomLeft;
  const gap = Math.min(0.32, Math.max(0.12, (useRight ? roomRight : roomLeft) / 2));
  const x = useRight ? Math.min(vb.maxX - pad, cam.x + half + gap) : Math.max(vb.minX + pad, cam.x - half - gap);
  // stack below props already parked on that side
  const parked = sc.items.filter((i) => (useRight ? i.x > cam.x + half : i.x < cam.x - half)).length;
  const y = clamp(cam.y + half * 0.75 - parked * 0.42, vb.minY + pad, vb.maxY - pad);
  const inst: ItemInstance = { id: uid('i'), assetId, name: a.name, visible: true, x, y, scale: 0.8, rotation: 0, opacity: 1, flip: false, layer: 'front', order: sc.items.length + 1, pin: null, animation: 'none', lifetime: 0 };
  sc.items.push(inst);
  selection.item = inst.id;
  return inst;
}

export function currentCamera(): CameraView {
  return { ...cam };
}

// ---------------- scenes ----------------
export async function switchScene(id: string) {
  const sc = scenes.list.find((s) => s.id === id);
  if (!sc) return;
  const prev = scenes.activeId;
  scenes.activeId = id;
  settings.startup.lastSceneId = id;
  live.ephemeralItems = [];
  if (sc.modelId && sc.modelId !== live.model?.id && library.models.some((m) => m.id === sc.modelId)) {
    await loadModel(sc.modelId, { fromScene: true });
  }
  if (adapter) {
    for (const e of live.expressions) adapter.setExpression(e, sc.expressions.includes(e) ? 1 : 0);
    live.activeExpressions = [...sc.expressions];
  }
  if (sc.transform && profile.current) Object.assign(profile.current.transform, sc.transform);
  camTween = null;
  sc.camera ??= homeCamera();
  cam = { ...sc.camera };
  publishScene();
  if (prev !== id) emitEvent('scene', { id, name: sc.name });
}

export function duplicateScene(id: string): Scene | null {
  const sc = scenes.list.find((s) => s.id === id);
  if (!sc) return null;
  const copy: Scene = { ...$state.snapshot(sc), id: uid('s'), name: sc.name + ' copy', hotkey: '' } as Scene;
  copy.items = copy.items.map((i) => ({ ...i, id: uid('i') }));
  scenes.list.push(copy);
  return copy;
}

// ---------------- output ----------------
let publishTimer: ReturnType<typeof setTimeout> | null = null;
export function publishScene() {
  if (!isTauri) return;
  if (publishTimer) return;
  publishTimer = setTimeout(async () => {
    publishTimer = null;
    const sc = activeScene();
    const m = live.model ? library.models.find((x) => x.id === live.model!.id) : null;
    let base = '';
    if (m) base = await ipc.registerRoot(m.root).catch(() => '');
    const msg = {
      t: 'scene',
      model: m ? { format: m.format, baseUrl: base, entry: m.entry, id: m.id, extras: currentExtras } : null,
      transform: profile.current ? $state.snapshot(profile.current.transform) : null,
      options: { physics: false, autoBreath: false, maxAnisotropy: settings.performance.anisotropy, maxTextureSize: settings.performance.maxTextureSize },
      items: [...$state.snapshot(sc?.items ?? []), ...$state.snapshot(live.ephemeralItems)],
      assets: Object.fromEntries(items.assets.map((a) => [a.id, assetUrl(a.id)])),
      background: sc ? $state.snapshot(sc.background) : null,
      effects: sc ? { ...$state.snapshot(sc.effects), ...effectOverride } : defaultEffects(),
      output: $state.snapshot(settings.output),
      camera: cam,
    };
    ipc.outputPublish(JSON.stringify(msg), true).catch(() => {});
  }, 50);
}

// ---------------- automation (rules) ----------------
type Listener = (name: string, payload: any) => void;
const listeners = new Set<Listener>();
export function onEngineEvent(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function emitEvent(name: string, payload: any = {}) {
  for (const l of listeners) {
    try {
      l(name, payload);
    } catch (e) {
      log.warn('event listener failed', e);
    }
  }
}

function automationTick(now: number) {
  const found = hub.get('FaceFound') > 0.5;
  if (found !== lastFaceFound && hub.isLive('webcam', now)) {
    lastFaceFound = found;
    emitEvent(found ? 'faceFound' : 'faceLost');
  }
  const voice = hub.get('VoiceActive') > 0.5;
  if (voice && !lastVoice) {
    emitEvent('voiceStart');
    voiceStopTimer = 0;
  }
  if (!voice && lastVoice) voiceStopTimer = now;
  lastVoice = voice;
  if (voiceStopTimer && !voice) emitEvent('voiceSilence', { ms: now - voiceStopTimer });
  emitEvent('tick', { now });
}

export function webcamVideo() {
  return webcam?.videoElement ?? null;
}

export function applyPerformanceProfile(p: keyof typeof PROFILES) {
  const d = PROFILES[p];
  settings.performance.profile = p;
  settings.performance.fpsCap = d.fpsCap;
  settings.performance.renderScale = d.renderScale;
  settings.performance.anisotropy = d.anisotropy;
  tracking.camera.trackFps = d.trackFps;
  resizeAdapter(stage?.width ?? 0, stage?.height ?? 0);
}

export function getMappingsFor(output: string): Mapping[] {
  return profile.current?.mappings.filter((m) => m.output === output) ?? [];
}
