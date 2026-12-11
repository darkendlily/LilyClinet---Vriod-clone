/**
 * Imports a VTube Studio model settings file (<model>.vtube.json) so creators can move an existing
 * setup to Vriod: parameter mappings, expression/animation hotkeys, physics strength and the
 * expressions that were active. Only fields with a clear equivalent are imported; everything else is
 * listed in `skipped` so the user knows what to redo by hand.
 */
import { newMapping, type Mapping } from '../engine/mapping';
import { inputDef } from '../tracking/params';
import { uid } from '../lib/math';
import type { Action, Hotkey } from '../state/types';

export interface VtsImport {
  mappings: Mapping[];
  hotkeys: Hotkey[];
  physicsStrength: number | null;
  wind: number | null;
  activeExpressions: string[];
  /** expression file stem → the name the creator gave its hotkey */
  labels: Record<string, string>;
  skipped: string[];
  /** hotkeys whose bare key (e.g. "1") was given Ctrl+Shift so it doesn't fire while typing in other apps */
  remappedBareKeys: number;
}

const stem = (file: string) => file.split(/[\\/]/).pop()!.replace(/\.(exp3|motion3)\.json$/i, '');

/** VTube Studio key names → accelerator parts. */
export function vtsKey(k: string): string | null {
  if (!k) return null;
  if (/^N[0-9]$/.test(k)) return k.slice(1);
  if (/^(Keypad|Numpad)[0-9]$/.test(k)) return 'Num' + k.slice(-1);
  if (/^Alpha[0-9]$/.test(k)) return k.slice(-1);
  if (/^[A-Z]$/.test(k)) return k;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(k)) return k;
  const map: Record<string, string> = {
    LeftControl: 'Ctrl', RightControl: 'Ctrl', Control: 'Ctrl', LeftShift: 'Shift', RightShift: 'Shift', Shift: 'Shift',
    LeftAlt: 'Alt', RightAlt: 'Alt', Alt: 'Alt', LeftWindows: 'Super', RightWindows: 'Super', Space: 'Space', Tab: 'Tab',
    Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
    UpArrow: 'Up', DownArrow: 'Down', LeftArrow: 'Left', RightArrow: 'Right', Minus: 'Minus', Equals: 'Equal',
  };
  return map[k] ?? null;
}

export function importVts(text: string, modelId: string, knownExpressions: string[], knownMotions: { id: string; name: string }[], modelParams: string[]): VtsImport {
  let j: any;
  try {
    j = JSON.parse(text.replace(/^﻿/, ''));
  } catch (e) {
    throw new Error('The VTube Studio settings file is not valid JSON: ' + (e as Error).message);
  }
  if (!Array.isArray(j.ParameterSettings)) throw new Error('This is not a VTube Studio model settings file (no ParameterSettings).');
  const out: VtsImport = { mappings: [], hotkeys: [], physicsStrength: null, wind: null, activeExpressions: [], skipped: [], remappedBareKeys: 0, labels: {} };
  const params = new Set(modelParams);

  for (const p of j.ParameterSettings) {
    const output = p.OutputLive2D as string;
    if (!output) continue;
    if (!params.has(output)) {
      out.skipped.push(`Mapping "${p.Name}" → ${output}: the model has no such parameter`);
      continue;
    }
    let input = (p.Input as string) || '';
    if (!input) {
      if (p.UseBreathing) input = 'Time';
      else if (p.UseBlinking) input = 'AutoBlink';
      else {
        out.skipped.push(`Mapping "${p.Name}": no input set in VTube Studio`);
        continue;
      }
    }
    if (!inputDef(input)) {
      out.skipped.push(`Mapping "${p.Name}": input ${input} is not available in Vriod`);
      continue;
    }
    out.mappings.push(
      newMapping(input, output, {
        inMin: Number(p.InputRangeLower ?? 0),
        inMax: Number(p.InputRangeUpper ?? 1),
        outMin: Number(p.OutputRangeLower ?? 0),
        outMax: Number(p.OutputRangeUpper ?? 1),
        clamp: !!(p.ClampInput || p.ClampOutput),
        smoothing: Math.max(0, Math.min(100, Number(p.Smoothing ?? 0))),
        note: p.Name ? `From VTube Studio: ${p.Name}` : 'From VTube Studio',
      }),
    );
  }

  for (const h of j.Hotkeys ?? []) {
    let action: Action | null = null;
    switch (h.Action) {
      case 'ToggleExpression': {
        const name = stem(h.File ?? '');
        if (!knownExpressions.includes(name)) {
          out.skipped.push(`Hotkey "${h.Name}": expression ${h.File} not found`);
          break;
        }
        action = { type: 'expression', name, mode: 'toggle', seconds: h.DeactivateAfterSeconds ? Number(h.DeactivateAfterSecondsAmount) : undefined };
        if (h.Name && !out.labels[name]) out.labels[name] = String(h.Name).trim();
        break;
      }
      case 'RemoveAllExpressions':
        action = { type: 'clearExpressions' };
        break;
      case 'TriggerAnimation': {
        const name = stem(h.File ?? '');
        const m = knownMotions.find((x) => x.name === name);
        if (!m) {
          out.skipped.push(`Hotkey "${h.Name}": animation ${h.File} not found`);
          break;
        }
        action = { type: 'motion', id: m.id };
        break;
      }
      case 'ChangeIdleAnimation': {
        if (!h.File) {
          action = { type: 'stopMotions' };
          break;
        }
        const m = knownMotions.find((x) => x.name === stem(h.File));
        if (!m) {
          out.skipped.push(`Hotkey "${h.Name}": animation ${h.File} not found`);
          break;
        }
        action = { type: 'motion', id: m.id, loop: true };
        break;
      }
      case 'StopAllAnimations':
        action = { type: 'stopMotions' };
        break;
      case 'ResetModelPosition':
        action = { type: 'resetTransform' };
        break;
      case 'CalibrateCam':
        action = { type: 'calibrate' };
        break;
      default:
        out.skipped.push(`Hotkey "${h.Name}": action ${h.Action} has no Vriod equivalent yet`);
    }
    if (!action) continue;
    const parts = [h.Triggers?.Trigger1, h.Triggers?.Trigger2, h.Triggers?.Trigger3].map((k: string) => vtsKey(k ?? '')).filter(Boolean) as string[];
    const mods = parts.filter((p) => ['Ctrl', 'Alt', 'Shift', 'Super'].includes(p));
    const keys = parts.filter((p) => !mods.includes(p));
    const bare = keys.length > 0 && mods.length === 0 && !/^F\d+$/.test(keys[0]);
    if (bare) out.remappedBareKeys++;
    const accel = keys.length ? [...(bare ? ['Ctrl', 'Shift'] : [...new Set(mods)]), keys[0]].join('+') : '';
    out.hotkeys.push({
      id: uid('h'),
      name: h.Name || (action.type === 'expression' ? action.name : action.type),
      keys: accel,
      mode: h.DeactivateAfterKeyUp ? 'hold' : action.type === 'expression' ? 'toggle' : 'press',
      actions: [action],
      enabled: h.IsActive !== false,
      modelId,
      source: 'vts',
    });
  }

  const ph = j.PhysicsSettings;
  if (ph) {
    // VTube Studio: 50 = the model's authored strength
    if (typeof ph.PhysicsStrength === 'number') out.physicsStrength = Math.max(0, Math.min(2, ph.PhysicsStrength / 50));
    if (typeof ph.WindStrength === 'number') out.wind = Math.max(-1, Math.min(1, ph.WindStrength / 100));
  }
  for (const e of j.SavedActiveExpressions ?? []) {
    const name = stem(typeof e === 'string' ? e : (e.File ?? e.Expression ?? ''));
    if (knownExpressions.includes(name)) out.activeExpressions.push(name);
  }
  return out;
}
