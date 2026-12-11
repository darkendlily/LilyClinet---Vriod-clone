/**
 * Reactive application state (Svelte 5 runes) and its persistence.
 * Each top-level document is saved to the Rust config store with debouncing; a history snapshot
 * is kept at most every 30 s per document so settings can be rolled back.
 */
import { ipc, isTauri } from '../lib/ipc';
import { logger } from '../lib/log';
import { uid } from '../lib/math';
import { defaultCameraSettings } from '../tracking/webcam';
import { defaultCalibration, defaultSolverOptions } from '../tracking/solver';
import { defaultAudioSettings } from '../audio/lipsync';
import type { Hotkey, ItemAsset, LibraryModel, ModelProfile, PerfProfile, PluginGrant, Rule, Scene, Settings, TrackingSettings } from './types';
import { defaultBackground, defaultEffects } from './types';
import { defaultTransform } from '../models/adapter';

const log = logger('state');

export const PROFILES: Record<PerfProfile, { label: string; hint: string; fpsCap: number; renderScale: number; anisotropy: number; trackFps: number }> = {
  low: { label: 'Battery / low power', hint: '30 fps, lighter rendering. Best for laptops on battery.', fpsCap: 30, renderScale: 0.85, anisotropy: 2, trackFps: 20 },
  balanced: { label: 'Balanced', hint: '60 fps at native resolution. Recommended while gaming.', fpsCap: 60, renderScale: 1, anisotropy: 4, trackFps: 30 },
  quality: { label: 'High quality', hint: '60 fps, supersampled and sharpest textures.', fpsCap: 60, renderScale: 1.5, anisotropy: 16, trackFps: 30 },
  max: { label: 'Maximum performance', hint: 'Uncapped frame rate for high-refresh setups. Uses the most CPU/GPU.', fpsCap: 144, renderScale: 1, anisotropy: 8, trackFps: 60 },
};

export const defaultSettings = (): Settings => ({
  onboarded: false,
  theme: { accent: '#ee8aab', uiScale: 1, reduceMotion: false, surface: 'garden', advanced: false, checker: false, offstage: true },
  language: 'en',
  startup: { loadLastModel: true, startTracking: true, startMicrophone: true, lastModelId: '', lastSceneId: '' },
  performance: { profile: 'balanced', fpsCap: 60, renderScale: 1, anisotropy: 4, maxTextureSize: 0, pauseWhenHidden: true, lightPreview: true },
  privacy: { showCameraPreview: false, crashReports: false },
  api: { enabled: true, port: 8001, discovery: false, vtsCompat: true },
  output: { fps: 60, width: 1920, height: 1080, transparentWindow: false },
  webhookKey: '',
  physics: { enabled: true, strength: 1, wind: 0 },
  idle: { autoBlink: true, blinkInterval: 4, sway: true, idleMotion: true },
  backups: { auto: true, lastAuto: 0 },
});

export const defaultTracking = (): TrackingSettings => ({
  webcamEnabled: true,
  camera: defaultCameraSettings(),
  solver: defaultSolverOptions(),
  calibration: defaultCalibration(),
  phone: { enabled: false, ip: '', solver: defaultSolverOptions(), calibration: defaultCalibration() },
  audio: defaultAudioSettings(),
  mouse: false,
  overrides: {},
});

export const newScene = (name: string, modelId = ''): Scene => ({
  id: uid('s'),
  name,
  modelId,
  transform: null,
  items: [],
  expressions: [],
  background: defaultBackground(),
  effects: defaultEffects(),
  hotkey: '',
  color: '#ee8aab',
  camera: { x: 0, y: 0, zoom: 1 },
  shots: [],
});

export const newProfile = (modelId: string): ModelProfile => ({
  modelId,
  mappings: [],
  transform: defaultTransform(),
  options: {},
  defaultExpressions: [],
  idleMotion: '',
  setupDone: false,
});

// ---------- reactive documents ----------
export const settings = $state<Settings>(defaultSettings());
export const tracking = $state<TrackingSettings>(defaultTracking());
export const library = $state<{ models: LibraryModel[]; folders: string[] }>({ models: [], folders: [] });
export const hotkeys = $state<{ list: Hotkey[] }>({ list: [] });
export const scenes = $state<{ list: Scene[]; activeId: string }>({ list: [], activeId: '' });
export const items = $state<{ assets: ItemAsset[] }>({ assets: [] });
export const rules = $state<{ list: Rule[] }>({ list: [] });
export const plugins = $state<{ grants: PluginGrant[] }>({ grants: [] });
/** profile of the currently loaded model (saved as doc "model-<id>") */
export const profile = $state<{ current: ModelProfile | null }>({ current: null });

export type Page = 'home' | 'models' | 'tracking' | 'parameters' | 'expressions' | 'hotkeys' | 'items' | 'scenes' | 'output' | 'integrations' | 'plugins' | 'settings' | 'diagnostics';

export interface Toast {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
  action?: { label: string; run: () => void };
}

export const ui = $state({
  page: 'home' as Page,
  toasts: [] as Toast[],
  startup: null as null | Awaited<ReturnType<typeof ipc.startupInfo>>,
  loaded: false,
  onboarding: false,
  safeMode: false,
  stageSize: { w: 0, h: 0 },
  editLayout: false,
  /** camera frame can be moved/zoomed on the stage */
  cameraEdit: false,
  rightPanel: true,
  leftPanel: true,
  pluginPrompt: null as null | { pluginName: string; developer: string; icon: string; resolve: (ok: boolean) => void },
});

export function toast(kind: Toast['kind'], title: string, detail?: string, action?: Toast['action']) {
  const t: Toast = { id: uid('t'), kind, title, detail, action };
  ui.toasts.push(t);
  const ttl = kind === 'error' ? 12000 : kind === 'warning' ? 8000 : 4000;
  setTimeout(() => dismissToast(t.id), ttl);
  if (kind === 'error') log.error(title + (detail ? ': ' + detail : ''));
}
export function dismissToast(id: string) {
  const i = ui.toasts.findIndex((t) => t.id === id);
  if (i >= 0) ui.toasts.splice(i, 1);
}

// ---------- persistence ----------
const lastSnapshot = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const lastWritten = new Map<string, string>();

export function saveDoc(name: string, value: unknown, immediate = false) {
  if (!isTauri || !ui.loaded) return;
  const json = JSON.stringify(value);
  if (lastWritten.get(name) === json) return;
  const run = () => {
    timers.delete(name);
    const now = Date.now();
    const snap = now - (lastSnapshot.get(name) ?? 0) > 30_000;
    if (snap) lastSnapshot.set(name, now);
    lastWritten.set(name, json);
    ipc.configWrite(name, json, snap).catch((e) => toast('error', `Could not save ${name}`, String(e)));
  };
  clearTimeout(timers.get(name));
  if (immediate) run();
  else timers.set(name, setTimeout(run, 600));
}

export async function flushSaves() {
  for (const [name, t] of timers) {
    clearTimeout(t);
    timers.delete(name);
  }
}

function merge<T extends object>(target: T, source: any) {
  if (!source || typeof source !== 'object') return;
  for (const k of Object.keys(source)) {
    const sv = source[k];
    const tv = (target as any)[k];
    if (tv && typeof tv === 'object' && !Array.isArray(tv) && sv && typeof sv === 'object' && !Array.isArray(sv)) merge(tv, sv);
    else (target as any)[k] = sv;
  }
}

async function readDoc(name: string): Promise<any | null> {
  try {
    const s = await ipc.configRead(name);
    if (s) lastWritten.set(name, s);
    return s ? JSON.parse(s) : null;
  } catch (e) {
    toast('warning', `Settings file "${name}" could not be read`, `${e}. Defaults are used; earlier versions are in Settings → Backups.`);
    return null;
  }
}

export async function loadAll() {
  if (!isTauri) {
    ui.loaded = true;
    return;
  }
  ui.startup = await ipc.startupInfo();
  ui.safeMode = ui.startup.safeMode;
  const [s, t, l, h, sc, it, r, p] = await Promise.all(['settings', 'tracking', 'library', 'hotkeys', 'scenes', 'items', 'rules', 'plugins'].map(readDoc));
  merge(settings, s);
  merge(tracking, t);
  if (l) Object.assign(library, l);
  if (h) Object.assign(hotkeys, h);
  if (sc) Object.assign(scenes, sc);
  if (it) Object.assign(items, it);
  if (r) Object.assign(rules, r);
  if (p) Object.assign(plugins, p);
  if (!settings.webhookKey) settings.webhookKey = uid('k') + uid();
  // Garden View Studio rebrand: move users still on the old default look to the lily theme
  if (settings.theme.accent === '#8b7bff' && settings.theme.surface === 'midnight') {
    settings.theme.accent = '#ee8aab';
    settings.theme.surface = 'garden';
    for (const sc of scenes.list) if (sc.color === '#8b7bff') sc.color = '#ee8aab';
  }
  for (const h of hotkeys.list) {
    if (h.name.startsWith('\u2197 ')) {
      h.name = h.name.slice(2);
      h.source ??= 'vts';
    }
  }
  if (!scenes.list.length) {
    const sc0 = newScene('Main');
    scenes.list.push(sc0);
    scenes.activeId = sc0.id;
  }
  ui.loaded = true;
  ui.onboarding = !settings.onboarded;
  // autosave reactive documents
  $effect.root(() => {
    $effect(() => saveDoc('settings', $state.snapshot(settings)));
    $effect(() => saveDoc('tracking', $state.snapshot(tracking)));
    $effect(() => saveDoc('library', $state.snapshot(library)));
    $effect(() => saveDoc('hotkeys', $state.snapshot(hotkeys)));
    $effect(() => saveDoc('scenes', $state.snapshot(scenes)));
    $effect(() => saveDoc('items', $state.snapshot(items)));
    $effect(() => saveDoc('rules', $state.snapshot(rules)));
    $effect(() => saveDoc('plugins', $state.snapshot(plugins)));
    $effect(() => {
      const p = profile.current;
      if (p) saveDoc('model-' + p.modelId, $state.snapshot(p));
    });
  });
  // daily automatic configuration backup
  if (settings.backups.auto && Date.now() - settings.backups.lastAuto > 24 * 3600 * 1000) {
    ipc.configBackup().then(() => (settings.backups.lastAuto = Date.now())).catch(() => {});
  }
}

export async function loadProfile(modelId: string): Promise<ModelProfile> {
  const doc = isTauri ? await readDoc('model-' + modelId) : null;
  const p = newProfile(modelId);
  if (doc) merge(p, doc);
  return p;
}

export function activeScene(): Scene | undefined {
  return scenes.list.find((s) => s.id === scenes.activeId);
}
