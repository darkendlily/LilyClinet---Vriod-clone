<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { save, open } from '@tauri-apps/plugin-dialog';
  import { Plus, Trash2, Copy, ChevronDown, ChevronRight, Wand2, Download, Upload, FlaskConical } from '@lucide/svelte';
  import Slider from '../controls/Slider.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import { profile, toast } from '../../state/app.svelte';
  import { live, rerunSmartSetup, resetMappingFilters, paramTest, importVtsSettings } from '../../engine/engine.svelte';
  import { newMapping, transform, type Mapping } from '../../engine/mapping';
  import { INPUTS } from '../../tracking/params';
  import { hub } from '../../engine/engine.svelte';
  import { ipc } from '../../lib/ipc';
  import { uid } from '../../lib/math';

  let openId = $state('');
  let tab = $state<'mappings' | 'test'>('mappings');
  let testValues = $state<Record<string, number>>({});
  onMount(() => live.wantInputs++);
  onDestroy(() => {
    live.wantInputs--;
    paramTest.clear();
  });

  const inputs = $derived([...INPUTS.map((i) => i.id), ...hub.custom.keys()]);
  const params = $derived(live.params);
  const mapped = $derived(new Set(profile.current?.mappings.map((m) => m.output) ?? []));

  function add() {
    const p = profile.current;
    if (!p) return;
    const out = params.find((x) => !mapped.has(x.id)) ?? params[0];
    const m = newMapping('FaceAngleX', out?.id ?? '', { outMin: out?.min ?? 0, outMax: out?.max ?? 1 });
    p.mappings.unshift(m);
    openId = m.id;
  }
  function setOutput(m: Mapping, id: string) {
    m.output = id;
    const p = params.find((x) => x.id === id);
    if (p) {
      m.outMin = p.min;
      m.outMax = p.max;
    }
  }
  function setInput(m: Mapping, id: string) {
    m.input = id;
    const d = INPUTS.find((x) => x.id === id) ?? hub.custom.get(id);
    if (d) {
      m.inMin = d.min;
      m.inMax = d.max;
      m.symmetric = d.min < 0 && d.max > 0;
    }
  }
  function curvePath(m: Mapping) {
    const pts: string[] = [];
    const lo = Math.min(m.outMin, m.outMax);
    const hi = Math.max(m.outMin, m.outMax);
    for (let i = 0; i <= 40; i++) {
      const x = m.inMin + ((m.inMax - m.inMin) * i) / 40;
      const y = transform(m, x, hub.neutral(m.input));
      pts.push(`${(i / 40) * 200},${80 - ((y - lo) / (hi - lo || 1)) * 80}`);
    }
    return 'M' + pts.join('L');
  }
  async function exportMappings() {
    const p = profile.current;
    if (!p) return;
    const path = await save({ title: 'Export parameter setup', defaultPath: `${live.model?.name ?? 'model'}-parameters.json`, filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!path) return;
    await ipc.writeTextFile(path, JSON.stringify({ format: 'vriod-mappings', version: 1, model: live.model?.name, mappings: $state.snapshot(p.mappings) }, null, 2));
    toast('success', 'Parameter setup exported');
  }
  async function importMappings() {
    const p = profile.current;
    if (!p) return;
    const path = await open({ title: 'Import parameter setup', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!path || Array.isArray(path)) return;
    try {
      const j = JSON.parse(await ipc.readTextFile(path));
      if (j.format !== 'vriod-mappings' || !Array.isArray(j.mappings)) throw new Error('Not a Garden View Studio parameter export.');
      const known = new Set(params.map((x) => x.id));
      const list: Mapping[] = j.mappings.map((m: Mapping) => ({ ...newMapping(m.input, m.output), ...m, id: uid('m') }));
      const missing = list.filter((m) => !known.has(m.output)).length;
      p.mappings = list;
      resetMappingFilters();
      toast(missing ? 'warning' : 'success', 'Parameter setup imported', missing ? `${missing} mapping(s) target parameters this model doesn't have; they are kept but do nothing.` : undefined);
    } catch (e) {
      toast('error', 'Import failed', String(e));
    }
  }
</script>

<div class="row">
  <div class="grow"><h1>Parameters</h1><p class="muted">Connect tracking inputs to your model. Move your face and watch the bars.</p></div>
</div>

{#if !profile.current}
  <div class="empty">Load a model to edit its parameters.</div>
{:else}
  <div class="row wrap">
    <button class="btn primary" onclick={add}><Plus size={14} /> Add mapping</button>
    <button class="btn" onclick={rerunSmartSetup} title="Analyse the model and rebuild recommended mappings"><Wand2 size={14} /> Smart setup</button>
    {#if live.report?.vtubeConfig}<button class="btn" onclick={importVtsSettings} title="Import mappings, hotkeys and physics from {live.report.vtubeConfig}"><Upload size={14} /> From VTube Studio</button>{/if}
    <button class="btn" onclick={exportMappings}><Download size={14} /> Export</button>
    <button class="btn" onclick={importMappings}><Upload size={14} /> Import</button>
    <div class="grow"></div>
    <div class="seg-lite">
      <button class:active={tab === 'mappings'} onclick={() => (tab = 'mappings')}>Mappings</button>
      <button class:active={tab === 'test'} onclick={() => (tab = 'test')}><FlaskConical size={13} /> Test parameters</button>
    </div>
  </div>

  {#if tab === 'mappings'}
    <div class="maps">
      {#each profile.current.mappings as m, i (m.id)}
        {@const lv = live.mappingValues[m.id]}
        {@const outLo = Math.min(m.outMin, m.outMax)}
        {@const outHi = Math.max(m.outMin, m.outMax)}
        <div class="map" class:disabled={!m.enabled} class:open={openId === m.id}>
          <div class="summary">
            <button class="btn ghost sm icon" aria-label="Expand" onclick={() => (openId = openId === m.id ? '' : m.id)}>{#if openId === m.id}<ChevronDown size={15} />{:else}<ChevronRight size={15} />{/if}</button>
            <span class="io mono">{m.input}</span>
            <div class="meter mini"><i style="width:{lv ? Math.max(0, Math.min(100, ((lv.input - m.inMin) / (m.inMax - m.inMin || 1)) * 100)) : 0}%"></i></div>
            <span class="arrow">→</span>
            <span class="io mono out" class:missing={!params.some((p) => p.id === m.output)}>{m.output}</span>
            <div class="meter mini"><i style="width:{lv ? Math.max(0, Math.min(100, ((lv.output - outLo) / (outHi - outLo || 1)) * 100)) : 0}%"></i></div>
            <input type="checkbox" title="Enabled" bind:checked={m.enabled} />
          </div>
          {#if openId === m.id}
            <div class="editor fade-in">
              <div class="grid2">
                <div class="field"><label for="in-{m.id}">Input</label>
                  <select id="in-{m.id}" class="input" value={m.input} onchange={(e) => setInput(m, e.currentTarget.value)}>{#each inputs as id (id)}<option value={id}>{id}</option>{/each}</select>
                </div>
                <div class="field"><label for="out-{m.id}">Model parameter</label>
                  <select id="out-{m.id}" class="input" value={m.output} onchange={(e) => setOutput(m, e.currentTarget.value)}>
                    {#each params as p (p.id)}<option value={p.id}>{p.id}{mapped.has(p.id) && p.id !== m.output ? ' •' : ''}</option>{/each}
                  </select>
                </div>
              </div>
              <div class="ranges">
                <div class="field"><label for="a-{m.id}">Input range</label><div class="row"><input id="a-{m.id}" class="input" type="number" step="0.1" bind:value={m.inMin} /><input class="input" type="number" step="0.1" bind:value={m.inMax} /></div></div>
                <div class="field"><label for="b-{m.id}">Output range</label><div class="row"><input id="b-{m.id}" class="input" type="number" step="0.1" bind:value={m.outMin} /><input class="input" type="number" step="0.1" bind:value={m.outMax} /></div></div>
              </div>
              <div class="curve-row">
                <svg viewBox="-4 -4 208 88" class="curve" aria-label="Response curve">
                  <rect x="0" y="0" width="200" height="80" rx="4" />
                  <path d={curvePath(m)} />
                  {#if lv}<circle cx={Math.max(0, Math.min(200, ((lv.input - m.inMin) / (m.inMax - m.inMin || 1)) * 200))} cy={80 - ((lv.output - outLo) / (outHi - outLo || 1)) * 80} r="4" />{/if}
                </svg>
                <div class="col grow">
                  <div class="field"><label for="c-{m.id}">Response curve</label>
                    <select id="c-{m.id}" class="input" bind:value={m.curve}>
                      <option value="linear">Linear</option><option value="easeIn">Ease in (subtle near centre)</option><option value="easeOut">Ease out (sensitive near centre)</option><option value="easeInOut">S-curve</option><option value="power">Power</option>
                    </select>
                  </div>
                  {#if m.curve === 'power'}<Slider label="Exponent" bind:value={m.curveK} min={0.2} max={4} step={0.05} />{/if}
                  <Toggle bind:checked={m.symmetric} label="Mirror curve around centre" />
                </div>
              </div>
              <Slider label="Smoothing" bind:value={m.smoothing} min={0} max={100} step={1} format={(v) => (v === 0 ? 'Off' : String(v))} hint="Adaptive (One-Euro): steady when still, responsive when moving fast." />
              <Slider label="Dead zone" bind:value={m.deadZone} min={0} max={Math.max(0.5, (m.inMax - m.inMin) / 4)} step={(m.inMax - m.inMin) / 400 || 0.01} hint="Small movements around the neutral value are ignored." />
              <Slider label="Weight" bind:value={m.weight} min={0} max={1} step={0.01} format={(v) => Math.round(v * 100) + '%'} />
              <div class="row wrap">
                <Toggle bind:checked={m.invert} label="Invert" />
                <Toggle bind:checked={m.clamp} label="Clamp to range" />
                <div class="grow"></div>
                <button class="btn sm" onclick={() => profile.current!.mappings.splice(i + 1, 0, { ...$state.snapshot(m), id: uid('m') })}><Copy size={13} /> Duplicate</button>
                <button class="btn sm danger" onclick={() => profile.current!.mappings.splice(i, 1)}><Trash2 size={13} /> Delete</button>
              </div>
            </div>
          {/if}
        </div>
      {/each}
    </div>
    {#if live.params.length}
      {@const unmapped = live.params.filter((p) => !mapped.has(p.id))}
      <details class="card"><summary class="muted">{unmapped.length} parameters not driven by tracking (physics, expressions, animations)</summary>
        <div class="unm">{#each unmapped as p (p.id)}<span class="chip mono">{p.id}</span>{/each}</div>
      </details>
    {/if}
  {:else}
    <div class="card section">
      <p class="hint">Drag a slider to hold that parameter at a value (overrides tracking while this page is open). Useful to check what a parameter does.</p>
      {#each params as p (p.id)}
        <div class="trow">
          <span class="mono small ellipsis" title={p.id}>{p.id}</span>
          <input type="range" min={p.min} max={p.max} step={(p.max - p.min) / 200} value={testValues[p.id] ?? p.default}
            oninput={(e) => { const v = Number(e.currentTarget.value); testValues[p.id] = v; paramTest.set(p.id, v); }} />
          <span class="mono small">{(testValues[p.id] ?? p.default).toFixed(2)}</span>
          <button class="btn ghost sm" disabled={!(p.id in testValues)} onclick={() => { delete testValues[p.id]; paramTest.delete(p.id); }}>Release</button>
        </div>
      {/each}
    </div>
  {/if}
{/if}

<style>
  .maps {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .map {
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--panel);
  }
  .map.open {
    border-color: var(--line-2);
  }
  .map.disabled {
    opacity: 0.5;
  }
  .summary {
    display: grid;
    grid-template-columns: 28px 1fr 60px 16px 1fr 60px 18px;
    align-items: center;
    gap: 8px;
    padding: 6px 10px 6px 4px;
  }
  .io {
    font-size: 0.86em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .out {
    color: color-mix(in oklab, var(--accent) 50%, white);
  }
  .out.missing {
    color: var(--err);
    text-decoration: line-through;
  }
  .arrow {
    color: var(--muted);
  }
  .mini {
    height: 5px;
  }
  .editor {
    padding: 4px 14px 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    border-top: 1px solid var(--line);
    padding-top: 12px;
  }
  .ranges {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .curve-row {
    display: flex;
    gap: 14px;
    align-items: flex-start;
  }
  .curve {
    width: 210px;
    flex: none;
  }
  .curve rect {
    fill: var(--bg-2);
    stroke: var(--line-2);
  }
  .curve path {
    fill: none;
    stroke: var(--accent);
    stroke-width: 2;
  }
  .curve circle {
    fill: #fff;
    stroke: var(--accent);
    stroke-width: 2;
  }
  .seg-lite {
    display: inline-flex;
    gap: 2px;
    padding: 3px;
    border-radius: 10px;
    border: 1px solid var(--line-2);
    background: var(--bg-2);
  }
  .seg-lite button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 0;
    background: transparent;
    height: 26px;
    padding: 0 10px;
    border-radius: 7px;
    color: var(--text-2);
    cursor: pointer;
    font-weight: 550;
  }
  .seg-lite button.active {
    background: var(--raised-2);
    color: var(--text);
  }
  .unm {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 10px;
  }
  .trow {
    display: grid;
    grid-template-columns: 170px 1fr 50px 70px;
    gap: 10px;
    align-items: center;
  }
  .trow input[type='range'] {
    width: 100%;
    accent-color: var(--accent);
  }
  summary {
    cursor: pointer;
  }
</style>
