import { ipc } from '../lib/ipc';
import { uid } from '../lib/math';
import { items, toast } from '../state/app.svelte';
import type { ItemAsset } from '../state/types';

const VIDEO = ['webm', 'mp4'];

/** Copy files into the item library and register them as assets. Returns the new assets. */
export async function importItemPaths(paths: string[]): Promise<ItemAsset[]> {
  const added: ItemAsset[] = [];
  for (const p of paths) {
    try {
      const file = await ipc.importItemFile(p);
      const ext = file.split('.').pop()!.toLowerCase();
      const asset: ItemAsset = {
        id: uid('a'),
        name: p.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''),
        file,
        kind: VIDEO.includes(ext) ? 'video' : 'image',
        addedAt: Date.now(),
      };
      items.assets.push(asset);
      added.push(asset);
    } catch (e) {
      toast('error', 'Could not import ' + p.split(/[\\/]/).pop(), String(e));
    }
  }
  return added;
}
