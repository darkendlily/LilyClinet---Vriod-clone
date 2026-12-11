/**
 * Global hotkeys (work while games or other apps are focused) via the OS-level shortcut plugin.
 * Includes conflict detection: duplicates inside Vriod and shortcuts already owned by another app.
 */
import { isTauri } from '../lib/ipc';
import { logger } from '../lib/log';
import { hotkeys, scenes } from '../state/app.svelte';
import { emitEvent, live, runActions, switchScene } from './engine.svelte';
import type { Hotkey } from '../state/types';

const log = logger('hotkeys');

let registered: string[] = [];
let clearedOnce = false;
const down = new Set<string>();
let syncing: Promise<void> = Promise.resolve();

/** Normalize an accelerator so "ctrl+shift+a" and "Shift+Control+A" compare equal. */
export function normalizeKeys(k: string): string {
  const parts = k
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  const mods: string[] = [];
  let key = '';
  for (const p of parts) {
    const l = p.toLowerCase();
    if (['ctrl', 'control', 'commandorcontrol', 'cmdorctrl', 'cmd', 'command', 'super', 'meta'].includes(l)) mods.push(l.startsWith('c') && l !== 'cmd' && l !== 'command' ? 'Ctrl' : 'Super');
    else if (l === 'alt' || l === 'option') mods.push('Alt');
    else if (l === 'shift') mods.push('Shift');
    else key = p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
  }
  const order = ['Ctrl', 'Alt', 'Shift', 'Super'];
  const uniq = [...new Set(mods)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...uniq, key].filter(Boolean).join('+');
}

/** Build an accelerator string from a keyboard event (for the "press keys" recorder in the UI). */
export function keysFromEvent(e: KeyboardEvent): string | null {
  const ignore = ['Control', 'Shift', 'Alt', 'Meta'];
  if (ignore.includes(e.key)) return null;
  let key = e.code;
  if (key.startsWith('Key')) key = key.slice(3);
  else if (key.startsWith('Digit')) key = key.slice(5);
  else if (key.startsWith('Numpad')) key = 'Num' + key.slice(6);
  else if (key.startsWith('Arrow')) key = key.slice(5);
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean) as string[];
  return [...mods, key].join('+');
}

const RESERVED = new Set(['Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+A', 'Ctrl+S', 'Alt+F4', 'Alt+Tab', 'Ctrl+Alt+Delete', 'Super+L', 'Super+D', 'Ctrl+Shift+Escape', 'Super+Tab']);

export interface Conflict {
  keys: string;
  owners: string[];
  reason: string;
}

export function findConflicts(): Conflict[] {
  const map = new Map<string, string[]>();
  const add = (keys: string, owner: string) => {
    if (!keys) return;
    const k = normalizeKeys(keys);
    map.set(k, [...(map.get(k) ?? []), owner]);
  };
  for (const h of hotkeys.list) if (h.enabled) add(h.keys, `Hotkey "${h.name}"`);
  for (const s of scenes.list) add(s.hotkey, `Scene "${s.name}"`);
  const out: Conflict[] = [];
  for (const [k, owners] of map) {
    if (owners.length > 1) out.push({ keys: k, owners, reason: 'Used more than once in Vriod. Only the first one will trigger.' });
    if (RESERVED.has(k)) out.push({ keys: k, owners, reason: 'This is a common system/application shortcut; taking it over globally will break it in other apps.' });
    if (!/[+]/.test(k) && /^[A-Z0-9]$/.test(k)) out.push({ keys: k, owners, reason: 'A single letter/number without modifiers would trigger while you type in other apps.' });
  }
  return out;
}

function handler(keys: string, state: 'Pressed' | 'Released') {
  const k = normalizeKeys(keys);
  if (state === 'Pressed') {
    if (down.has(k)) return; // ignore OS auto-repeat
    down.add(k);
  } else down.delete(k);
  const scene = scenes.list.find((s) => s.hotkey && normalizeKeys(s.hotkey) === k);
  if (scene && state === 'Pressed') {
    switchScene(scene.id);
    return;
  }
  const h = hotkeys.list.find((x) => x.enabled && normalizeKeys(x.keys) === k && (!x.modelId || x.modelId === live.model?.id));
  if (!h) return;
  triggerHotkey(h, state === 'Pressed');
}

export function triggerHotkey(h: Hotkey, pressed = true) {
  if (h.mode === 'hold') runActions(h.actions, { pressed });
  else if (pressed) runActions(h.actions);
  if (pressed) emitEvent('hotkey', { id: h.id, name: h.name });
}

export function syncHotkeys() {
  syncing = syncing.then(doSync).catch((e) => log.error('hotkey registration failed', e));
  return syncing;
}

async function doSync() {
  if (!isTauri) return;
  const gs = await import('@tauri-apps/plugin-global-shortcut');
  // unregisterAll also clears shortcuts left over from before a UI reload
  if (registered.length || !clearedOnce) await gs.unregisterAll().catch(() => {});
  clearedOnce = true;
  registered = [];
  const wanted = new Set<string>();
  for (const h of hotkeys.list) if (h.enabled && h.keys) wanted.add(normalizeKeys(h.keys));
  for (const s of scenes.list) if (s.hotkey) wanted.add(normalizeKeys(s.hotkey));
  const errors: Record<string, string> = {};
  for (const k of wanted) {
    try {
      await gs.register(k, (e) => handler(k, e.state));
      registered.push(k);
    } catch (e) {
      errors[k] = /already|registered|in use/i.test(String(e)) ? 'Another application already uses this shortcut.' : `Could not register: ${e}`;
    }
  }
  live.hotkeyErrors = errors;
  log.info(`registered ${registered.length} global hotkeys`);
}
