<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { open } from '@tauri-apps/plugin-dialog';
  import { ImagePlus, Trash2, Plus, Sparkles, Eye, EyeOff, Pin, Copy } from '@lucide/svelte';
  import Slider from '../controls/Slider.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import { items, toast, activeScene, ui } from '../../state/app.svelte';
  import { assetUrl, live, runActions, selection, parkOffCamera } from '../../engine/engine.svelte';
  import { startPropDrag } from '../propDrag';
  import { ipc, isTauri } from '../../lib/ipc';
  import { uid } from '../../lib/math';
  import type { ItemInstance } from '../../state/types';

  const sc = $derived(activeScene());
  const sel = $derived(sc?.items.find((i) => i.id === selection.item));
  let dragOver = $state(false);
  let unlisten: (() => void) | null = null;

  async function importPaths(paths: string[]) {
    for (const p of paths) {
      try {
        const file = await ipc.importItemFile(p);
        const ext = file.split('.').pop()!.toLowerCase();
        items.assets.push({ id: uid('a'), name: p.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''), file, kind: ext === 'webm' || ext === 'mp4' ? 'video' : 'image', addedAt: Date.now() });
      } catch (e) {
        toast('error', 'Could not import item', String(e));
      }
    }
  }
  async function pick() {
    const f = await open({ multiple: true, title: 'Import items', filters: [{ name: 'Images & video', extensions: ['png', 'apng', 'gif', 'webp', 'jpg', 'jpeg', 'webm', 'mp4'] }] });
    if (f) await importPaths(Array.isArray(f) ? f : [f]);
  }
  onMount(async () => {
    if (!isTauri) return;
    const { getCurrentWebview } = await import('@tauri-apps/api/webview');
    unlisten = await getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === 'over' || e.payload.type === 'enter') dragOver = true;
      else if (e.payload.type === 'leave') dragOver = false;
      else if (e.payload.type === 'drop') {
        dragOver = false;
        importPaths(e.payload.paths);
      }
    });
  });
  onDestroy(() => unlisten?.());

  function addToScene(assetId: string) {
    if (parkOffCamera(assetId)) ui.editLayout = true;
  }
  async function removeAsset(id: string) {
    const a = items.assets.find((x) => x.id === id);
    if (!a) return;
    items.assets.splice(items.assets.indexOf(a), 1);
    if (sc) sc.items = sc.items.filter((i) => i.assetId !== id);
    await ipc.deleteItemFile(a.file).catch(() => {});
  }
  function pinToggle(i: ItemInstance) {
    if (i.pin) {
      i.pin = null;
      return;
    }
    const anchor = live.anchors.find((n) => /head|face|hair/i.test(n)) ?? live.anchors[0];
    if (!anchor) return toast('warning', 'Load a model to pin items to it');
    i.pin = { anchor, followRotation: true };
    i.x = 0;
    i.y = 0.15;
  }
</script>

<div><h1>Items & props</h1><p class="muted">Drag a prop onto the stage to place it, on camera or off. Images, animated GIF/APNG/WebP and WebM videos; drop files anywhere on this page to add them.</p></div>

<div class="card section" class:drag={dragOver}>
  <div class="row"><h3 class="grow">Library</h3><button class="btn primary sm" onclick={pick}><ImagePlus size={14} /> Import</button></div>
  {#if items.assets.length}
    <div class="assets">
      {#each items.assets as a (a.id)}
        {@const u = assetUrl(a.id)}
        <div class="asset" role="button" tabindex="-1" title="Drag onto the stage to place it — on or off camera" onpointerdown={(e) => startPropDrag(e, a.id, u?.kind === 'image' ? u.url : undefined)}>
          <div class="pv">
            {#if u && a.kind === 'video'}<video src={u.url} muted loop autoplay playsinline></video>{:else if u}<img src={u.url} alt="" loading="lazy" />{/if}
          </div>
          <div class="ellipsis small nm" title={a.name}>{a.name}</div>
          <div class="row tools">
            <button class="btn sm grow" onclick={() => addToScene(a.id)} title="Park it just off camera, ready to drag into the frame"><Plus size={13} /> Off camera</button>
            <button class="btn sm icon" title="Spawn for 5 seconds" onclick={() => runActions([{ type: 'item', itemId: a.id, mode: 'spawn', seconds: 5 }])}><Sparkles size={13} /></button>
            <button class="btn sm icon danger" title="Delete" onclick={() => removeAsset(a.id)}><Trash2 size={13} /></button>
          </div>
        </div>
      {/each}
    </div>
  {:else}
    <div class="empty"><ImagePlus size={26} />Drop PNG, GIF, APNG, WebP or WebM files here, or press Import.</div>
  {/if}
</div>

{#if sc}
  <div class="card section">
    <div class="row"><h3 class="grow">In scene “{sc.name}”</h3><span class="muted small">Select an item, or turn on Arrange and click it on the stage</span></div>
    {#if sc.items.length}
      <div class="list">
        {#each [...sc.items].sort((a, b) => b.order - a.order) as i (i.id)}
          <button class="list-item" class:active={selection.item === i.id} onclick={() => (selection.item = i.id)}>
            <span class="grow ellipsis" style="text-align:left">{i.name}</span>
            {#if i.pin}<Pin size={13} />{/if}
            <span class="badge">{i.layer === 'back' ? 'Behind' : 'Front'}</span>
            <span role="button" tabindex="0" class="btn ghost sm icon" onclick={(e) => { e.stopPropagation(); i.visible = !i.visible; }} onkeydown={() => {}}>{#if i.visible}<Eye size={13} />{:else}<EyeOff size={13} />{/if}</span>
          </button>
        {/each}
      </div>
    {:else}<p class="muted small">No items in this scene.</p>{/if}
  </div>

  {#if sel}
    <div class="card section fade-in">
      <div class="row"><input class="input grow" bind:value={sel.name} aria-label="Item name" />
        <button class="btn sm" onclick={() => { const c = { ...$state.snapshot(sel), id: uid('i'), x: sel.x + 0.1 }; sc.items.push(c); selection.item = c.id; }}><Copy size={13} /></button>
        <button class="btn sm danger" onclick={() => { sc.items = sc.items.filter((x) => x.id !== sel.id); selection.item = ''; }}><Trash2 size={13} /></button>
      </div>
      <div class="grid2">
        <Slider label={sel.pin ? 'Offset X' : 'Position X'} bind:value={sel.x} min={-1.5} max={1.5} step={0.005} />
        <Slider label={sel.pin ? 'Offset Y' : 'Position Y'} bind:value={sel.y} min={-1.5} max={1.5} step={0.005} />
        <Slider label="Scale" bind:value={sel.scale} min={0.05} max={5} step={0.01} format={(v) => v.toFixed(2) + '×'} />
        <Slider label="Rotation" bind:value={sel.rotation} min={-180} max={180} step={1} format={(v) => v + '°'} />
        <Slider label="Opacity" bind:value={sel.opacity} min={0} max={1} step={0.01} format={(v) => Math.round(v * 100) + '%'} />
        <Slider label="Layer order" bind:value={sel.order} min={0} max={50} step={1} format={(v) => String(v)} />
      </div>
      <div class="grid2">
        <div class="field"><label for="layer">Layer</label><select id="layer" class="input" bind:value={sel.layer}><option value="front">In front of model</option><option value="back">Behind model</option></select></div>
        <div class="field"><label for="anim">Animation</label><select id="anim" class="input" bind:value={sel.animation}><option value="none">None</option><option value="bob">Bob</option><option value="sway">Sway</option><option value="pulse">Pulse</option><option value="spin">Spin</option></select></div>
      </div>
      <Toggle bind:checked={sel.flip} label="Flip horizontally" />
      <Slider label="Hide automatically after" bind:value={sel.lifetime} min={0} max={60} step={1} format={(v) => (v ? v + ' s' : 'Never')} hint="Used when the item is shown by a hotkey or automation." />
      <div class="divider"></div>
      <Toggle checked={!!sel.pin} label="Pin to model" hint="The item follows a part of the model (art mesh for Live2D, bone for VRM)." onchange={() => pinToggle(sel)} />
      {#if sel.pin}
        <div class="field"><label for="anchor">Attach to</label>
          <select id="anchor" class="input" bind:value={sel.pin.anchor}>{#each live.anchors as a (a)}<option value={a}>{a}</option>{/each}</select>
        </div>
        <Toggle bind:checked={sel.pin.followRotation} label="Rotate with it" />
      {/if}
    </div>
  {/if}
{/if}

<style>
  .drag {
    border-color: var(--accent);
    box-shadow: 0 0 0 4px var(--accent-soft);
  }
  .assets {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 8px;
  }
  .asset {
    cursor: grab;
    touch-action: none;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg-2);
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .pv {
    aspect-ratio: 1.3;
    border-radius: 8px;
    display: grid;
    place-items: center;
    overflow: hidden;
    background-color: #14141c;
    background-image: linear-gradient(45deg, #1b1b25 25%, transparent 25%), linear-gradient(-45deg, #1b1b25 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1b1b25 75%), linear-gradient(-45deg, transparent 75%, #1b1b25 75%);
    background-size: 14px 14px;
    background-position: 0 0, 0 7px, 7px -7px, -7px 0;
  }
  .pv img,
  .pv video {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }
  .nm {
    padding: 0 2px;
    font-weight: 600;
  }
  .tools {
    gap: 4px;
  }
  .list-item {
    border: 0;
    background: transparent;
    width: 100%;
  }
</style>
