<script lang="ts">
  import { Star, FolderOpen, Box, Plus, Copy } from '@lucide/svelte';
  import { library, scenes, ui } from '../state/app.svelte';
  import { live, loadModel, switchScene, duplicateScene } from '../engine/engine.svelte';
  import { importModelDialog } from './modelImport';
  import { newScene } from '../state/app.svelte';

  const models = $derived([...library.models].sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.lastUsed - a.lastUsed).slice(0, 12));
</script>

<aside class="dock">
  <div class="card">
    <div class="card-head"><h4 class="grow">Models</h4><button class="btn ghost sm icon" title="Import model" onclick={() => importModelDialog()}><FolderOpen size={15} /></button></div>
    {#if models.length}
      <div class="models">
        {#each models as m (m.id)}
          <button class="model" class:active={live.model?.id === m.id} onclick={() => loadModel(m.id)} title={m.name} disabled={!!live.loading}>
            {#if m.thumb}<img src={m.thumb} alt="" />{:else}<div class="ph"><Box size={22} /></div>{/if}
            <span class="ellipsis">{m.name}</span>
            {#if m.favorite}<i class="fav"><Star size={11} fill="currentColor" /></i>{/if}
            <i class="fmt">{m.format === 'vrm' ? '3D' : '2D'}</i>
          </button>
        {/each}
      </div>
      <button class="btn sm ghost" onclick={() => (ui.page = 'models')}>Manage library</button>
    {:else}
      <div class="empty small">No models yet<button class="btn sm" onclick={() => importModelDialog()}>Import</button></div>
    {/if}
  </div>
  <div class="card">
    <div class="card-head"><h4 class="grow">Scenes</h4>
      <button class="btn ghost sm icon" title="Duplicate current scene" onclick={() => { const c = duplicateScene(scenes.activeId); if (c) switchScene(c.id); }}><Copy size={15} /></button>
      <button class="btn ghost sm icon" title="New scene" onclick={() => { const s = newScene('Scene ' + (scenes.list.length + 1), live.model?.id ?? ''); scenes.list.push(s); switchScene(s.id); }}><Plus size={15} /></button>
    </div>
    <div class="list">
      {#each scenes.list as s (s.id)}
        <button class="list-item" class:active={scenes.activeId === s.id} onclick={() => switchScene(s.id)}>
          <i class="sw" style="background:{s.color}"></i>
          <span class="grow ellipsis" style="text-align:left">{s.name}</span>
          {#if s.hotkey}<span class="badge">{s.hotkey}</span>{/if}
        </button>
      {/each}
    </div>
  </div>
</aside>

<style>
  .dock {
    width: 260px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow: auto;
  }
  .models {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin-bottom: 8px;
  }
  .model {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 6px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg-2);
    cursor: pointer;
    text-align: left;
    font-weight: 550;
    font-size: 0.88em;
    transition: border-color 0.15s, transform 0.15s var(--ease);
  }
  .model:hover {
    border-color: var(--line-2);
    transform: translateY(-1px);
  }
  .model.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .model img,
  .ph {
    width: 100%;
    aspect-ratio: 1;
    border-radius: 8px;
    object-fit: cover;
    background: var(--raised);
  }
  .ph {
    display: grid;
    place-items: center;
    color: var(--muted);
  }
  .fav {
    position: absolute;
    top: 10px;
    left: 10px;
    color: var(--warn);
  }
  .fmt {
    position: absolute;
    top: 10px;
    right: 10px;
    font-style: normal;
    font-size: 0.7em;
    font-weight: 800;
    padding: 1px 5px;
    border-radius: 5px;
    background: rgba(0, 0, 0, 0.55);
  }
  .sw {
    width: 9px;
    height: 9px;
    border-radius: 3px;
  }
  .list-item {
    border: 0;
    background: transparent;
    width: 100%;
  }
</style>
