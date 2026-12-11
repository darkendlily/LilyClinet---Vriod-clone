/**
 * Automation: "when <trigger> [and filter] then <actions>", with per-rule cooldown.
 * Triggers come from engine events, webhooks (e.g. Streamer.bot → Twitch events), hotkeys and plugins.
 */
import { on } from '../lib/ipc';
import { logger } from '../lib/log';
import { rules } from '../state/app.svelte';
import type { Rule } from '../state/types';
import { hub, onEngineEvent, runActions } from './engine.svelte';

const log = logger('rules');
const lastFired = new Map<string, number>();
const thresholdSince = new Map<string, number>();
const intervalLast = new Map<string, number>();
const silenceFired = new Set<string>();
export const ruleLog: { t: number; rule: string; trigger: string }[] = [];

function getField(obj: any, path: string): unknown {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

export function fire(r: Rule, why: string, payload?: any) {
  const now = performance.now();
  if (now - (lastFired.get(r.id) ?? -1e9) < r.cooldownMs) return false;
  if (r.filter?.field) {
    const v = getField(payload, r.filter.field);
    if (String(v ?? '') !== r.filter.equals) return false;
  }
  lastFired.set(r.id, now);
  ruleLog.unshift({ t: Date.now(), rule: r.name, trigger: why });
  if (ruleLog.length > 100) ruleLog.pop();
  log.info(`rule "${r.name}" fired (${why})`);
  runActions(r.actions);
  return true;
}

function each(cb: (r: Rule) => void) {
  for (const r of rules.list) if (r.enabled) cb(r);
}

export function initRules() {
  on<{ name: string; body: any }>('webhook', (e) => {
    each((r) => r.trigger.type === 'webhook' && r.trigger.name === e.name && fire(r, `webhook ${e.name}`, e.body));
  });
  onEngineEvent((name, p) => {
    switch (name) {
      case 'tick': {
        const now = p.now as number;
        each((r) => {
          const t = r.trigger;
          if (t.type === 'threshold') {
            const v = hub.get(t.input);
            const ok = t.op === '>' ? v > t.value : v < t.value;
            if (!ok) {
              thresholdSince.delete(r.id);
              return;
            }
            const since = thresholdSince.get(r.id) ?? now;
            thresholdSince.set(r.id, since);
            if (now - since >= t.holdMs) {
              if (fire(r, `${t.input} ${t.op} ${t.value}`)) thresholdSince.set(r.id, Infinity);
            }
          } else if (t.type === 'interval') {
            const last = intervalLast.get(r.id) ?? now;
            if (!intervalLast.has(r.id)) intervalLast.set(r.id, now);
            if (now - last >= Math.max(1, t.seconds) * 1000) {
              intervalLast.set(r.id, now);
              fire(r, `every ${t.seconds}s`);
            }
          }
        });
        break;
      }
      case 'voiceStart':
        silenceFired.clear();
        each((r) => r.trigger.type === 'voiceStart' && fire(r, 'started speaking'));
        break;
      case 'voiceSilence':
        each((r) => {
          if (r.trigger.type === 'voiceStop' && p.ms >= r.trigger.afterMs && !silenceFired.has(r.id)) {
            silenceFired.add(r.id);
            fire(r, `silent for ${r.trigger.afterMs} ms`);
          }
        });
        break;
      case 'faceLost':
      case 'faceFound':
        each((r) => r.trigger.type === name && fire(r, name === 'faceLost' ? 'face lost' : 'face found'));
        break;
      case 'hotkey':
        each((r) => r.trigger.type === 'hotkey' && r.trigger.hotkeyId === p.id && fire(r, `hotkey ${p.name}`));
        break;
      case 'scene':
        each((r) => r.trigger.type === 'sceneChanged' && (!r.trigger.sceneId || r.trigger.sceneId === p.id) && fire(r, `scene ${p.name}`));
        break;
      case 'api':
        each((r) => r.trigger.type === 'apiEvent' && r.trigger.name === p.name && fire(r, `plugin event ${p.name}`, p.data));
        break;
    }
  });
}
