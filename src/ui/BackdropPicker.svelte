<script lang="ts">
  import { open } from '@tauri-apps/plugin-dialog';
  import { ImagePlus, Ban } from '@lucide/svelte';
  import Slider from './controls/Slider.svelte';
  import { activeScene, items, toast } from '../state/app.svelte';
  import { assetUrl } from '../engine/engine.svelte';
  import { importItemPaths } from './itemImport';
  import type { Background } from '../state/types';

  const sc = $derived(activeScene());
  const bg = $derived(sc?.background);
  const COLORS = ['#101018', '#1e1b2e', '#f4f1ea', '#ffd6e7', '#cde8ff', '#d9f5dd', '#2b2140', '#000000'];
  const GRADIENTS: [string, string][] = [
    ['#1d1440', '#4b2a7a'],
    ['#ff9a9e', '#fad0c4'],
    ['#a1c4fd', '#c2e9fb'],
    ['#0f2027', '#2c5364'],
    ['#f6d365', '#fda085'],
    ['#232526', '#414345'],
  ];
  const images = $derived(items.assets);

  function set(p: Partial<Background>) {
    if (sc) Object.assign(sc.background, p);
  }
  async function add() {
    const f = await open({ multiple: false, title: 'Choose a backdrop image or video', filters: [{ name: 'Images & video', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'apng', 'webm', 'mp4'] }] });
    if (!f || Array.isArray(f)) return;
    const [asset] = await importItemPaths([f]);
    if (asset) {
      set({ kind: 'image', image: asset.id });
      toast('success', 'Backdrop set', asset.name);
    }
  }
</script>

{#if sc && bg}
  <div class="picker">
    <div class="row-tiles">
      <button class="tile none" class:on={bg.kind === 'transparent'} onclick={() => set({ kind: 'transparent' })} title="Transparent (for OBS overlays)"><Ban size={16} /></button>
      <button class="tile" class:on={bg.kind === 'chroma'} style="background:#00ff00" onclick={() => set({ kind: 'chroma', color: '#00ff00' })} title="Green screen"></button>
      {#each COLORS as c (c)}
        <button class="tile" class:on={bg.kind === 'color' && bg.color === c} style="background:{c}" aria-label={c} onclick={() => set({ kind: 'color', color: c })}></button>
      {/each}
      <label class="tile custom" title="Custom colour"><input type="color" value={bg.color} oninput={(e) => set({ kind: 'color', color: e.currentTarget.value })} /></label>
    </div>
    <div class="row-tiles">
      {#each GRADIENTS as [a, b] (a + b)}
        <button class="tile wide" class:on={bg.kind === 'gradient' && bg.color === a && bg.color2 === b} style="background:linear-gradient(160deg,{a},{b})" aria-label="Gradient" onclick={() => set({ kind: 'gradient', color: a, color2: b })}></button>
      {/each}
    </div>
    <div class="imgs">
      <button class="img add" onclick={add}><ImagePlus size={18} /><span>Add image</span></button>
      {#each images as a (a.id)}
        {@const u = assetUrl(a.id)}
        <button class="img" class:on={bg.kind === 'image' && bg.image === a.id} title={a.name} onclick={() => set({ kind: 'image', image: a.id })}>
          {#if u?.kind === 'video'}<video src={u.url} muted loop autoplay playsinline></video>{:else if u}<img src={u.url} alt="" loading="lazy" />{/if}
        </button>
      {/each}
    </div>
    {#if bg.kind === 'image' || bg.kind === 'gradient' || bg.kind === 'color'}
      <div class="sliders">
        {#if bg.kind === 'image'}<Slider label="Blur" bind:value={sc.background.blur} min={0} max={30} step={1} format={(v) => v + ' px'} />{/if}
        <Slider label="Vignette" bind:value={sc.background.vignette} min={0} max={1} step={0.05} />
      </div>
    {/if}
  </div>
{/if}

<style>
  .picker {
    width: 340px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .row-tiles {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .tile {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    border: 2px solid transparent;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12);
    cursor: pointer;
    display: grid;
    place-items: center;
    color: var(--muted);
    background: var(--bg-2);
    padding: 0;
  }
  .tile.wide {
    width: 46px;
  }
  .tile.on {
    border-color: #fff;
  }
  .custom {
    overflow: hidden;
    position: relative;
    background: conic-gradient(red, yellow, lime, cyan, blue, magenta, red);
  }
  .custom input {
    opacity: 0;
    position: absolute;
    inset: 0;
    cursor: pointer;
  }
  .imgs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
    max-height: 170px;
    overflow: auto;
  }
  .img {
    aspect-ratio: 16 / 10;
    border-radius: 8px;
    overflow: hidden;
    border: 2px solid transparent;
    background: var(--bg-2);
    padding: 0;
    cursor: pointer;
  }
  .img.on {
    border-color: #fff;
  }
  .img img,
  .img video {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .img.add {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    color: var(--text-2);
    font-size: 0.75em;
    font-weight: 600;
    border: 1px dashed var(--line-2);
  }
  .sliders {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
</style>
