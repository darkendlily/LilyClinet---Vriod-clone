/**
 * Input hub: every tracking provider (webcam, phone, microphone, mouse, plugins, replay, automatic
 * behaviours) writes into its own slot. For each input the hub picks a provider: either the one the
 * user selected for that input, or the first live provider in priority order.
 */
import { INPUTS, inputDef } from '../tracking/params';

export type ProviderId = 'replay' | 'action' | 'plugin' | 'phone' | 'webcam' | 'audio' | 'mouse' | 'auto';
export const PROVIDER_LABEL: Record<ProviderId, string> = {
  replay: 'Recording replay',
  action: 'Hotkey actions',
  plugin: 'Plugins',
  phone: 'Phone',
  webcam: 'Webcam',
  audio: 'Microphone',
  mouse: 'Mouse',
  auto: 'Automatic',
};
const PRIORITY: ProviderId[] = ['replay', 'action', 'plugin', 'phone', 'webcam', 'audio', 'mouse', 'auto'];
const STALE_MS = 1500;

interface Slot {
  values: Record<string, number>;
  updated: number;
  enabled: boolean;
  /** per-key timestamps: plugin/action values expire individually */
  times: Record<string, number>;
}
const KEYED = new Set<ProviderId>(['plugin', 'action']);

export interface CustomInput {
  id: string;
  min: number;
  max: number;
  neutral: number;
  description: string;
  owner: string;
}

export class InputHub {
  private slots = new Map<ProviderId, Slot>();
  /** user choice per input: provider id, or undefined for automatic priority */
  overrides: Record<string, ProviderId | undefined> = {};
  custom = new Map<string, CustomInput>();
  private cache: Record<string, number> = {};
  private cacheSrc: Record<string, ProviderId | 'none'> = {};

  constructor() {
    for (const p of PRIORITY) this.slots.set(p, { values: {}, updated: 0, enabled: true, times: {} });
  }

  write(p: ProviderId, values: Record<string, number>, now = performance.now()) {
    const s = this.slots.get(p)!;
    Object.assign(s.values, values);
    for (const k in values) s.times[k] = now;
    s.updated = now;
  }
  clear(p: ProviderId) {
    const s = this.slots.get(p)!;
    s.values = {};
    s.times = {};
    s.updated = 0;
  }
  private has(p: ProviderId, id: string, now: number) {
    const s = this.slots.get(p)!;
    if (!(id in s.values)) return false;
    return !KEYED.has(p) || now - (s.times[id] ?? 0) < STALE_MS;
  }
  setEnabled(p: ProviderId, on: boolean) {
    this.slots.get(p)!.enabled = on;
  }
  isLive(p: ProviderId, now = performance.now()) {
    const s = this.slots.get(p)!;
    // "auto" and "audio" stay live even when idle
    return s.enabled && (p === 'auto' || p === 'audio' || p === 'mouse' ? s.updated > 0 : now - s.updated < STALE_MS);
  }

  /** Resolve every input once per frame. */
  resolve(now = performance.now()) {
    const ids = this.allIds();
    for (const id of ids) {
      const forced = this.overrides[id];
      let chosen: ProviderId | 'none' = 'none';
      if (forced && this.isLive(forced, now) && this.has(forced, id, now)) chosen = forced;
      else if (!forced || !this.isLive(forced, now)) {
        for (const p of PRIORITY) {
          if (this.isLive(p, now) && this.has(p, id, now)) {
            chosen = p;
            break;
          }
        }
      }
      this.cacheSrc[id] = chosen;
      this.cache[id] = chosen === 'none' ? this.neutral(id) : this.slots.get(chosen)!.values[id];
    }
    // derived input: mic + camera mouth combined
    const cam = this.cache.MouthOpen ?? 0;
    const mic = this.cache.VoiceVolume ?? 0;
    this.cache.VoiceVolumePlusMouthOpen = Math.max(cam, mic);
  }

  neutral(id: string) {
    return inputDef(id)?.neutral ?? this.custom.get(id)?.neutral ?? 0;
  }
  get(id: string) {
    return this.cache[id] ?? this.neutral(id);
  }
  source(id: string) {
    return this.cacheSrc[id] ?? 'none';
  }
  all() {
    return this.cache;
  }
  allIds() {
    return [...INPUTS.map((i) => i.id), ...this.custom.keys()];
  }
  providerStatus(now = performance.now()) {
    return PRIORITY.map((p) => ({ id: p, label: PROVIDER_LABEL[p], live: this.isLive(p, now), enabled: this.slots.get(p)!.enabled }));
  }
}
