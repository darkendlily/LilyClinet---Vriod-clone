<script lang="ts">
  import { open } from '@tauri-apps/plugin-dialog';
  import { Play, Square, Zap, Eye, EyeOff, Smile, Sticker, Keyboard, SlidersHorizontal, ImagePlus, X } from '@lucide/svelte';
  import Slider from './controls/Slider.svelte';
  import { hotkeys, settings, items, ui, activeScene } from '../state/app.svelte';
  import { live, setExpression, playMotion, runActions, getAdapter, selection, exprLabel, assetUrl, parkOffCamera } from '../engine/engine.svelte';
  import { triggerHotkey } from '../engine/hotkeys.svelte';
  import { startPropDrag, justDragged } from './propDrag';
  import { importItemPaths } from './itemImport';

  type Tab = 'expr' | 'props' | 'keys' | 'tune';
  let tab = $state<Tab>('expr');
  const sc = $derived(activeScene());
  const quick = $derived(hotkeys.list.filter((h) => h.enabled && (!h.modelId || h.modelId === live.model?.id)));
  const TABS: { id: Tab; label: string; icon: any }[] = [
    { id: 'expr', label: 'Expressions', icon: Smile },
    { id: 'props', label: 'Props', icon: Sticker },
    { id: 'keys', label: 'Hotkeys', icon: Keyboard },
    { id: 'tune', label: 'Tune', icon: SlidersHorizontal },
  ];

  async function addFiles() {
    const f = await open({ multiple: true, title: 'Add props', filters: [{ name: 'Images & video', extensions: ['png', 'apng', 'gif', 'webp', 'jpg', 'jpeg', 'webm', 'mp4'] }] });
    if (f) await importItemPaths(Array.isArray(f) ? f : [f]);
  }
  function park(assetId: string) {
    if (justDragged()) return;
    if (parkOffCamera(assetId)) ui.editLayout = true;
  }
</script>

<aside class="dock">
  <div class="tabs" role="tablist">
    {#each TABS as t (t.id)}
      <button role="tab" aria-selected={tab === t.id} class:active={tab === t.id} title={t.label} onclick={() => (tab = t.id)}>
        <t.icon size={16} /><span>{t.label}</span>
      </button>
    {/each}
  </div>

  <div class="panel">
    {#if tab === 'expr'}
      {#if live.expressions.length}
        <div class="sub"><h4 class="grow">Expressions</h4>{#if live.activeExpressions.length}<button class="btn ghost sm" onclick={() => runActions([{ type: 'clearExpressions' }])}>Clear</button>{/if}</div>
        <div class="chips">
          {#each live.expressions as e (e)}
            <button class="chip-btn" class:on={live.activeExpressions.includes(e)} title={e} onclick={() => setExpression(e, !live.activeExpressions.includes(e))}>{exprLabel(e)}</button>
          {/each}
        </div>
      {:else}<p class="muted small">{live.model ? 'This model has no expressions.' : 'Load a model to see its expressions.'}</p>{/if}
      {#if live.motions.length}
        <div class="sub"><h4 class="grow">Animations</h4><button class="btn ghost sm icon" title="Stop all" onclick={() => getAdapter()?.stopMotions()}><Square size={13} /></button></div>
        <div class="list">
          {#each live.motions as m (m.id)}
            <button class="row-btn" onclick={() => playMotion(m.id)}><Play size={13} /><span class="grow ellipsis">{m.name}</span></button>
          {/each}
        </div>
      {/if}
    {:else if tab === 'props'}
      <div class="sub"><h4 class="grow">Library</h4><button class="btn ghost sm" onclick={addFiles}><ImagePlus size={14} /> Add</button></div>
      {#if items.assets.length}
        <p class="hint">Drag onto the stage: inside the frame is on stream, outside stays hidden. Click to park off camera.</p>
        <div class="tray">
          {#each items.assets as a (a.id)}
            {@const u = assetUrl(a.id)}
            <button class="thumb" title={a.name} onpointerdown={(e) => startPropDrag(e, a.id, u?.kind === 'image' ? u.url : undefined)} onclick={() => park(a.id)}>
              {#if u?.kind === 'video'}<video src={u.url} muted loop autoplay playsinline></video>{:else if u}<img src={u.url} alt="" loading="lazy" draggable="false" />{/if}
            </button>
          {/each}
        </div>
      {:else}
        <div class="empty small">Drop images or videos here from Explorer, or press Add.</div>
      {/if}
      {#if sc && sc.items.length}
        <div class="sub"><h4 class="grow">In this scene</h4></div>
        <div class="list">
          {#each sc.items as it (it.id)}
            <div class="row-btn" class:active={selection.item === it.id}>
              <button class="name ellipsis" onclick={() => { selection.item = it.id; ui.editLayout = true; }}>{it.name}</button>
              <button class="ic" aria-label="Show or hide" onclick={() => (it.visible = !it.visible)}>{#if it.visible}<Eye size={14} />{:else}<EyeOff size={14} />{/if}</button>
              <button class="ic danger" aria-label="Remove from scene" onclick={() => sc && (sc.items = sc.items.filter((x) => x.id !== it.id))}><X size={14} /></button>
            </div>
          {/each}
        </div>
      {/if}
    {:else if tab === 'keys'}
      {#if quick.length}
        <div class="chips">
          {#each quick as h (h.id)}
            <button class="chip-btn" title={h.keys || 'No shortcut'} onclick={() => triggerHotkey(h)}><Zap size={12} />{h.name.replace(/^↗\s*/, '')}{#if h.keys}<kbd>{h.keys}</kbd>{/if}</button>
          {/each}
        </div>
      {:else}<p class="muted small">No hotkeys yet.</p>{/if}
      <button class="btn sm ghost" onclick={() => (ui.page = 'hotkeys')}>Edit hotkeys</button>
    {:else}
      <div class="col" style="gap:14px">
        <Slider label="Physics strength" bind:value={settings.physics.strength} min={0} max={2} step={0.05} format={(v) => Math.round(v * 100) + '%'} />
        <Slider label="Wind" bind:value={settings.physics.wind} min={-1} max={1} step={0.05} />
        {#if sc}
          <Slider label="Brightness" bind:value={sc.effects.brightness} min={0.4} max={1.6} step={0.02} />
          <Slider label="Saturation" bind:value={sc.effects.saturation} min={0} max={2} step={0.02} />
        {/if}
      </div>
    {/if}
  </div>
</aside>

<style>
  .dock {
    width: 300px;
    flex: none;
    display: flex;
    flex-direction: column;
    background: linear-gradient(180deg, color-mix(in oklab, var(--panel) 92%, white 3%), var(--panel));
    border: 1px solid var(--line);
    border-radius: var(--r-lg);
    overflow: hidden;
  }
  .tabs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 2px;
    padding: 6px;
    border-bottom: 1px solid var(--line);
  }
  .tabs button {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 7px 0 6px;
    border: 0;
    border-radius: 10px;
    background: transparent;
    color: var(--muted);
    font-size: 0.72em;
    font-weight: 650;
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
  }
  .tabs button:hover {
    color: var(--text);
    background: rgba(255, 255, 255, 0.04);
  }
  .tabs button.active {
    color: var(--text);
    background: var(--accent-soft);
  }
  .tabs button.active :global(svg) {
    color: var(--accent);
  }
  .panel {
    flex: 1;
    overflow: auto;
    padding: 12px 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .sub {
    display: flex;
    align-items: center;
    margin-top: 4px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 12px;
    border-radius: 999px;
    border: 1px solid var(--line-2);
    background: var(--bg-2);
    color: var(--text-2);
    font-weight: 600;
    cursor: pointer;
    transition: background 0.12s, border-color 0.12s, color 0.12s;
  }
  .chip-btn:hover {
    color: var(--text);
    border-color: rgba(255, 255, 255, 0.18);
  }
  .chip-btn.on {
    background: var(--accent-soft);
    border-color: var(--accent-line);
    color: var(--text);
  }
  kbd {
    font-family: var(--font);
    font-size: 0.75em;
    color: var(--muted);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .row-btn {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 0 8px;
    border-radius: 9px;
    border: 0;
    background: transparent;
    color: var(--text-2);
    cursor: pointer;
    text-align: left;
    font-weight: 550;
  }
  .row-btn:hover {
    background: rgba(255, 255, 255, 0.04);
    color: var(--text);
  }
  .row-btn.active {
    background: var(--accent-soft);
  }
  .name {
    flex: 1;
    min-width: 0;
    text-align: left;
    border: 0;
    background: none;
    color: inherit;
    cursor: pointer;
    padding: 6px 0;
  }
  .ic {
    width: 26px;
    height: 26px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--muted);
    display: grid;
    place-items: center;
    cursor: pointer;
  }
  .ic:hover {
    background: rgba(255, 255, 255, 0.06);
    color: var(--text);
  }
  .ic.danger:hover {
    color: var(--err);
  }
  .tray {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }
  .thumb {
    aspect-ratio: 1;
    padding: 4px;
    border-radius: 10px;
    border: 1px solid var(--line);
    cursor: grab;
    touch-action: none;
    background-color: #14141c;
    background-image: linear-gradient(45deg, #1b1b25 25%, transparent 25%), linear-gradient(-45deg, #1b1b25 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1b1b25 75%), linear-gradient(-45deg, transparent 75%, #1b1b25 75%);
    background-size: 12px 12px;
    background-position: 0 0, 0 6px, 6px -6px, -6px 0;
    display: grid;
    place-items: center;
    overflow: hidden;
    transition: border-color 0.12s, transform 0.12s var(--ease);
  }
  .thumb:hover {
    border-color: var(--accent-line);
    transform: translateY(-1px);
  }
  .thumb img,
  .thumb video {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    pointer-events: none;
  }
</style>
