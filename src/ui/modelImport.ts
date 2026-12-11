import { open } from '@tauri-apps/plugin-dialog';
import { inspectAndAdd, loadModel } from '../engine/engine.svelte';
import { ui, toast } from '../state/app.svelte';
import { isTauri } from '../lib/ipc';

/** Pick a model folder or file, run the health check, add to the library and load it. */
export async function importModelDialog(kind: 'folder' | 'file' = 'folder') {
  if (!isTauri) return toast('warning', 'Importing needs the desktop app');
  const picked = await open(
    kind === 'folder'
      ? { directory: true, title: 'Select the Live2D model folder (contains .model3.json) or a folder with a .vrm' }
      : { title: 'Select a .vrm or .model3.json file', filters: [{ name: 'Models', extensions: ['vrm', 'json'] }] },
  );
  if (!picked || Array.isArray(picked)) return;
  await importModelPath(picked);
}

export async function importModelPath(path: string) {
  const m = await inspectAndAdd(path);
  if (!m) {
    ui.page = 'models';
    return;
  }
  if (!m.ok) {
    ui.page = 'models';
    toast('warning', `${m.name} has problems`, 'See the health report in Models for what to fix.');
    return;
  }
  await loadModel(m.id);
}
