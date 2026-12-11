<script lang="ts">
  import { save, open } from '@tauri-apps/plugin-dialog';
  import { Plus, Copy, Trash2, Download, Upload, Play, Save } from '@lucide/svelte';
  import Slider from '../controls/Slider.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import KeyRecorder from '../controls/KeyRecorder.svelte';
  import { scenes, library, items, profile, toast, newScene } from '../../state/app.svelte';
  import { live, switchScene, duplicateScene } from '../../engine/engine.svelte';
  import { ipc } from '../../lib/ipc';
  import { uid } from '../../lib/math';
  import type { Scene } from '../../state/types';
  import { defaultBackground, defaultEffects } from '../../state/types';

  const PRESETS: { name: string; color: string; bg: Partial<Scene['background']> }[] = [
    { name: 'Just chatting', color: '#8b7bff', bg: { kind: 'transparent' } },
    { name: 'Gaming', color: '#4fd1ff', bg: { kind: 'transparent' } },
    { name: 'Starting soon', color: '#ffb547', bg: { kind: 'gradient', color: '#1d1440', color2: '#4b2a7a' } },
    { name: 'BRB', color: '#ff7aa8', bg: { kind: 'gradient', color: '#151a30', color2: '#2d1b3d' } },
  ];
  const sc = $derived(scenes.list.find((s) => s.id === scenes.activeId));

  function create(p?: (typeof PRESETS)[number]) {
    const s = newScene(p?.name ?? 'Scene ' + (scenes.list.length + 1), live.model?.id ?? '');
    if (p) {
      s.color = p.color;
      Object.assign(s.background, p.bg);
    }
    scenes.list.push(s);
    switchScene(s.id);
  }
  function remove(id: string) {
    if (scenes.list.length <= 1) return toast('warning', 'Keep at least one scene');
    const i = scenes.list.findIndex((s) => s.id === id);
    scenes.list.splice(i, 1);
    if (scenes.activeId === id) switchScene(scenes.list[0].id);
  }
  function captureNow() {
    if (!sc || !profile.current) return;
    sc.transform = { ...$state.snapshot(profile.current.transform) };
    sc.modelId = live.model?.id ?? '';
    sc.expressions = [...live.activeExpressions];
    toast('success', 'Scene updated', 'Current model, position and expressions saved to this scene.');
  }
  async function exportScene(s: Scene) {
    const p = await save({ title: 'Export scene', defaultPath: `${s.name}.vriodscene.json`, filters: [{ name: 'Garden View Studio scene', extensions: ['json'] }] });
    if (!p) return;
    const used = new Set([...s.items.map((i) => i.assetId), s.background.image]);
    await ipc.writeTextFile(p, JSON.stringify({ format: 'vriod-scene', version: 1, scene: $state.snapshot(s), assets: items.assets.filter((a) => used.has(a.id)) }, null, 2));
    toast('success', 'Scene exported', 'Item files are referenced by name; copy them along if you move to another PC (or use Settings → Export everything).');
  }
  async function importScene() {
    const p = await open({ title: 'Import scene', filters: [{ name: 'Garden View Studio scene', extensions: ['json'] }] });
    if (!p || Array.isArray(p)) return;
    try {
      const j = JSON.parse(await ipc.readTextFile(p));
      if (j.format !== 'vriod-scene') throw new Error('Not a Garden View Studio scene file.');
      const s: Scene = { ...newScene(j.scene.name), ...j.scene, id: uid('s'), hotkey: '' };
      s.background = { ...defaultBackground(), ...s.background };
      s.effects = { ...defaultEffects(), ...s.effects };
      for (const a of j.assets ?? []) if (!items.assets.some((x) => x.id === a.id)) items.assets.push(a);
      if (s.modelId && !library.models.some((m) => m.id === s.modelId)) s.modelId = '';
      scenes.list.push(s);
      toast('success', 'Scene imported', s.name);
    } catch (e) {
      toast('error', 'Import failed', String(e));
    }
  }
</script>

<div><h1>Scenes</h1><p class="muted">Each scene remembers its model, position, expressions, items, background and effects. Switch instantly from the top bar or with a hotkey.</p></div>

<div class="row wrap">
  <button class="btn primary" onclick={() => create()}><Plus size={14} /> New scene</button>
  {#each PRESETS as p (p.name)}<button class="btn sm" onclick={() => create(p)}>{p.name}</button>{/each}
  <button class="btn sm" onclick={importScene}><Upload size={13} /> Import</button>
</div>

<div class="scenes">
  {#each scenes.list as s (s.id)}
    <div class="scene" class:active={s.id === scenes.activeId}>
      <input type="color" bind:value={s.color} aria-label="Scene colour" />
      <input class="input name" bind:value={s.name} aria-label="Scene name" />
      <span class="muted small ellipsis model">{library.models.find((m) => m.id === s.modelId)?.name ?? 'No model'}</span>
      <KeyRecorder bind:value={s.hotkey} />
      <button class="btn sm icon" title="Switch to" onclick={() => switchScene(s.id)}><Play size={13} /></button>
      <button class="btn sm icon" title="Duplicate" onclick={() => duplicateScene(s.id)}><Copy size={13} /></button>
      <button class="btn sm icon" title="Export" onclick={() => exportScene(s)}><Download size={13} /></button>
      <button class="btn sm icon danger" title="Delete" onclick={() => remove(s.id)}><Trash2 size={13} /></button>
    </div>
  {/each}
</div>

{#if sc}
  <div class="card section">
    <div class="row"><h3 class="grow">Current scene: {sc.name}</h3><button class="btn sm" onclick={captureNow}><Save size={13} /> Save current state</button></div>
    <p class="hint">Model moves and expression changes are remembered automatically while a scene is active.</p>
    <h4>Background</h4>
    <div class="field">
      <select class="input" bind:value={sc.background.kind}>
        <option value="transparent">Transparent (for OBS)</option><option value="color">Solid colour</option><option value="gradient">Gradient</option><option value="image">Image / item</option><option value="chroma">Chroma key (green screen)</option>
      </select>
    </div>
    {#if sc.background.kind === 'color' || sc.background.kind === 'gradient' || sc.background.kind === 'chroma'}
      <div class="row"><span class="label grow">Colour</span><input type="color" bind:value={sc.background.color} />{#if sc.background.kind === 'gradient'}<input type="color" bind:value={sc.background.color2} />{/if}</div>
    {/if}
    {#if sc.background.kind === 'image'}
      <select class="input" bind:value={sc.background.image}><option value="">Choose an item…</option>{#each items.assets.filter((a) => a.kind === 'image') as a (a.id)}<option value={a.id}>{a.name}</option>{/each}</select>
      <Slider label="Background blur" bind:value={sc.background.blur} min={0} max={30} step={1} format={(v) => v + ' px'} />
    {/if}
    <Slider label="Vignette" bind:value={sc.background.vignette} min={0} max={1} step={0.05} />
    <h4>Effects</h4>
    <p class="hint">GPU-composited filters; each one is independent. Outline and glow cost the most on large outputs.</p>
    <div class="grid2">
      <Slider label="Brightness" bind:value={sc.effects.brightness} min={0.3} max={1.8} step={0.02} />
      <Slider label="Contrast" bind:value={sc.effects.contrast} min={0.5} max={1.8} step={0.02} />
      <Slider label="Saturation" bind:value={sc.effects.saturation} min={0} max={2} step={0.02} />
      <Slider label="Hue shift" bind:value={sc.effects.hue} min={-180} max={180} step={1} format={(v) => v + '°'} />
      <Slider label="Blur" bind:value={sc.effects.blur} min={0} max={12} step={0.5} format={(v) => v + ' px'} />
    </div>
    <div class="row"><Toggle bind:checked={sc.effects.outline} label="Outline" /><input type="color" bind:value={sc.effects.outlineColor} /></div>
    {#if sc.effects.outline}<Slider label="Outline width" bind:value={sc.effects.outlineWidth} min={1} max={10} step={0.5} format={(v) => v + ' px'} />{/if}
    <div class="row"><Toggle bind:checked={sc.effects.glow} label="Glow" /><input type="color" bind:value={sc.effects.glowColor} /></div>
    {#if sc.effects.glow}<Slider label="Glow size" bind:value={sc.effects.glowSize} min={2} max={60} step={1} format={(v) => v + ' px'} />{/if}
    <Toggle bind:checked={sc.effects.shadow} label="Drop shadow" />
    <button class="btn sm ghost" onclick={() => Object.assign(sc.effects, defaultEffects())}>Reset effects</button>
  </div>
{/if}

<style>
  .scenes {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .scene {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--panel);
  }
  .scene.active {
    border-color: var(--accent-line);
    background: linear-gradient(90deg, var(--accent-soft), var(--panel) 50%);
  }
  .name {
    width: 160px;
    font-weight: 600;
  }
  .model {
    flex: 1;
  }
  input[type='color'] {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--line-2);
    border-radius: 8px;
    background: none;
    cursor: pointer;
  }
</style>
