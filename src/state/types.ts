import type { Mapping } from '../engine/mapping';
import type { ModelTransform, AdapterOptions } from '../models/adapter';
import type { CameraSettings } from '../tracking/webcam';
import type { Calibration, SolverOptions } from '../tracking/solver';
import type { AudioSettings } from '../audio/lipsync';
import type { ProviderId } from '../engine/inputs';

export type PerfProfile = 'low' | 'balanced' | 'quality' | 'max';

export interface Settings {
  onboarded: boolean;
  theme: { accent: string; uiScale: number; reduceMotion: boolean; surface: 'garden' | 'midnight' | 'graphite' | 'deep'; advanced: boolean; checker: boolean; offstage: boolean };
  language: string;
  startup: { loadLastModel: boolean; startTracking: boolean; startMicrophone: boolean; lastModelId: string; lastSceneId: string };
  performance: {
    profile: PerfProfile;
    fpsCap: number;
    renderScale: number;
    anisotropy: number;
    /** 0 = original; otherwise textures are downscaled on load to this many pixels */
    maxTextureSize: number;
    pauseWhenHidden: boolean;
    /** draw the in-app preview at half rate while an OBS output is connected */
    lightPreview: boolean;
  };
  privacy: { showCameraPreview: boolean; crashReports: boolean };
  api: { enabled: boolean; port: number; discovery: boolean; vtsCompat: boolean };
  output: { fps: number; width: number; height: number; transparentWindow: boolean };
  webhookKey: string;
  physics: { enabled: boolean; strength: number; wind: number };
  idle: { autoBlink: boolean; blinkInterval: number; sway: boolean; idleMotion: boolean };
  backups: { auto: boolean; lastAuto: number };
}

export interface LibraryModel {
  id: string;
  name: string;
  format: 'live2d' | 'vrm';
  root: string;
  entry: string;
  addedAt: number;
  lastUsed: number;
  favorite: boolean;
  thumb: string;
  ok: boolean;
  issues: number;
  backupPath?: string;
}

export interface ModelProfile {
  modelId: string;
  mappings: Mapping[];
  transform: ModelTransform;
  options: Partial<AdapterOptions>;
  /** expressions that should be active when the model loads */
  defaultExpressions: string[];
  idleMotion: string;
  setupDone: boolean;
  /** friendly display names for expressions (e.g. taken from VTube Studio hotkey names) */
  expressionLabels?: Record<string, string>;
}

export interface TrackingSettings {
  webcamEnabled: boolean;
  camera: CameraSettings;
  solver: SolverOptions;
  calibration: Calibration;
  phone: { enabled: boolean; ip: string; solver: SolverOptions; calibration: Calibration };
  audio: AudioSettings;
  mouse: boolean;
  overrides: Record<string, ProviderId | undefined>;
}

export type Action =
  | { type: 'expression'; name: string; mode: 'toggle' | 'on' | 'off'; seconds?: number }
  | { type: 'clearExpressions' }
  | { type: 'motion'; id: string; loop?: boolean }
  | { type: 'stopMotions' }
  | { type: 'scene'; id: string }
  | { type: 'item'; itemId: string; mode: 'toggle' | 'show' | 'hide' | 'spawn'; seconds?: number }
  | { type: 'clearItems' }
  | { type: 'param'; input: string; value: number; seconds: number; fade: number }
  | { type: 'model'; modelId: string }
  | { type: 'resetTransform' }
  | { type: 'calibrate' }
  | { type: 'toggleTracking' }
  | { type: 'effect'; key: keyof Effects; value: number | boolean; seconds?: number }
  | { type: 'cameraShot'; shotId: string; seconds?: number }
  | { type: 'wait'; ms: number };

export interface Hotkey {
  id: string;
  name: string;
  /** Tauri accelerator, e.g. "CommandOrControl+Shift+1" */
  keys: string;
  mode: 'press' | 'toggle' | 'hold';
  actions: Action[];
  enabled: boolean;
  /** '' = every model, otherwise only while this model is loaded */
  modelId: string;
  /** where the hotkey came from, e.g. 'vts' for a VTube Studio import (re-import replaces these) */
  source?: string;
}

export interface ItemAsset {
  id: string;
  name: string;
  file: string;
  kind: 'image' | 'video';
  addedAt: number;
}

export interface ItemInstance {
  id: string;
  assetId: string;
  name: string;
  visible: boolean;
  x: number; // stage-normalized -1..1
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  flip: boolean;
  layer: 'front' | 'back';
  order: number;
  pin: { anchor: string; followRotation: boolean } | null;
  animation: 'none' | 'bob' | 'spin' | 'pulse' | 'sway';
  /** auto-remove after N seconds (0 = never) */
  lifetime: number;
}

export interface Effects {
  outline: boolean;
  outlineColor: string;
  outlineWidth: number;
  glow: boolean;
  glowColor: string;
  glowSize: number;
  brightness: number;
  contrast: number;
  saturation: number;
  hue: number;
  blur: number;
  shadow: boolean;
}

export const defaultEffects = (): Effects => ({
  outline: false,
  outlineColor: '#ffffff',
  outlineWidth: 3,
  glow: false,
  glowColor: '#8b7bff',
  glowSize: 16,
  brightness: 1,
  contrast: 1,
  saturation: 1,
  hue: 0,
  blur: 0,
  shadow: false,
});

export interface Background {
  kind: 'transparent' | 'color' | 'gradient' | 'image' | 'chroma';
  color: string;
  color2: string;
  image: string; // item asset id
  blur: number;
  vignette: number;
}

export const defaultBackground = (): Background => ({ kind: 'transparent', color: '#101018', color2: '#2a2350', image: '', blur: 0, vignette: 0 });

/** Camera: centre of the view in set coordinates (-1..1, y up) and zoom (1 = whole set). */
export interface CameraView {
  x: number;
  y: number;
  zoom: number;
}

export interface CameraShot extends CameraView {
  id: string;
  name: string;
}

export interface Scene {
  id: string;
  name: string;
  modelId: string;
  transform: ModelTransform | null;
  items: ItemInstance[];
  expressions: string[];
  background: Background;
  effects: Effects;
  hotkey: string;
  color: string;
  /** what viewers see; optional for scenes saved before cameras existed */
  camera?: CameraView;
  shots?: CameraShot[];
}

export type Trigger =
  | { type: 'webhook'; name: string }
  | { type: 'hotkey'; hotkeyId: string }
  | { type: 'voiceStart' }
  | { type: 'voiceStop'; afterMs: number }
  | { type: 'faceLost' }
  | { type: 'faceFound' }
  | { type: 'threshold'; input: string; op: '>' | '<'; value: number; holdMs: number }
  | { type: 'interval'; seconds: number }
  | { type: 'sceneChanged'; sceneId: string }
  | { type: 'apiEvent'; name: string };

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: Trigger;
  actions: Action[];
  cooldownMs: number;
  /** optional webhook field filter: body.<field> must equal value */
  filter: { field: string; equals: string } | null;
}

export interface PluginGrant {
  token: string;
  pluginName: string;
  developer: string;
  icon: string;
  approvedAt: number;
  lastSeen: number;
  enabled: boolean;
  permissions: string[];
}
