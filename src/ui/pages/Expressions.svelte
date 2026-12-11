<script lang="ts">
  import { Play, Repeat, Square, Keyboard, Smile } from '@lucide/svelte';
  import Slider from '../controls/Slider.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import { hotkeys, profile, settings, toast, ui } from '../../state/app.svelte';
  import { live, setExpression, playMotion, getAdapter, exprLabel } from '../../engine/engine.svelte';
  import { uid } from '../../lib/math';

  function makeHotkey(name: string) {
    hotkeys.list.push({ id: uid('h'), name, keys: '', mode: 'toggle', actions: [{ type: 'expression', name, mode: 'toggle' }], enabled: true, modelId: live.model?.id ?? '' });
    ui.page = 'hotkeys';
    toast('info', 'Hotkey created', 'Click "Set shortcut" and press the keys you want.');
  }
  function toggleDefault(name: string) {
    const p = profile.current;
    if (!p) return;
    const i = p.defaultExpressions.indexOf(name);
    if (i >= 0) p.defaultExpressions.splice(i, 1);
    else p.defaultExpressions.push(name);
  }
  const groups = $derived([...new Set(live.motions.map((m) => m.group))]);
  const lighting = $derived(profile.current?.options.lighting);
  function ensureLighting() {
    const p = profile.current!;
    p.options.lighting ??= { intensity: 1, ambient: 0.6, color: '#ffffff', direction: [0.3, 1, 0.8] };
    p.options.cameraFov ??= 30;
    p.options.cameraDistance ??= 1;
    p.options.cameraHeight ??= 0;
  }
</script>

<div><h1>Expressions & animation</h1><p class="muted">Expressions, animations, idle behaviour and physics for the current model.</p></div>

{#if !live.model}
  <div class="empty"><Smile size={26} />Load a model first.</div>
{:else}
  <div class="card section">
    <div class="row"><h3 class="grow">Expressions</h3><span class="muted small">{live.activeExpressions.length} active</span></div>
    {#if live.expressions.length}
      <div class="list">
        {#each live.expressions as e (e)}
          {@const on = live.activeExpressions.includes(e)}
          <div class="list-item" class:active={on}>
            <Toggle checked={on} onchange={(v) => setExpression(e, v)} />
            <span class="grow">{exprLabel(e)}{#if exprLabel(e) !== e}<span class="muted small"> · {e}</span>{/if}</span>
            <label class="small muted row" title="Turn on automatically when this model loads"><input type="checkbox" checked={profile.current?.defaultExpressions.includes(e)} onchange={() => toggleDefault(e)} /> on load</label>
            <button class="btn sm" onclick={() => makeHotkey(e)}><Keyboard size={13} /> Hotkey</button>
          </div>
        {/each}
      </div>
    {:else}<p class="muted">This model has no expressions{live.model.format === 'live2d' ? ' (.exp3.json files referenced in model3.json)' : ''}.</p>{/if}
  </div>

  <div class="card section">
    <div class="row"><h3 class="grow">Animations</h3><button class="btn sm" onclick={() => getAdapter()?.stopMotions()}><Square size={13} /> Stop all</button></div>
    {#if live.motions.length}
      {#each groups as g (g)}
        <h4>{g || 'Ungrouped'}</h4>
        <div class="list">
          {#each live.motions.filter((m) => m.group === g) as m (m.id)}
            <div class="list-item">
              <span class="grow">{m.name}</span><span class="muted small">{m.duration ? m.duration.toFixed(1) + ' s' : ''}{m.loop ? ' · loops' : ''}</span>
              <button class="btn sm icon" title="Play once" onclick={() => playMotion(m.id, false)}><Play size={13} /></button>
              <button class="btn sm icon" title="Play looped" onclick={() => playMotion(m.id, true)}><Repeat size={13} /></button>
            </div>
          {/each}
        </div>
      {/each}
      <div class="field"><label for="idle">Idle animation (loops at low priority)</label>
        <select id="idle" class="input" bind:value={profile.current!.idleMotion}>
          <option value="">Automatic (first motion in an "Idle" group)</option>
          {#each live.motions as m (m.id)}<option value={m.id}>{m.group} · {m.name}</option>{/each}
        </select>
      </div>
    {:else}<p class="muted">No animations in this model.</p>{/if}
  </div>

  <div class="card section">
    <h3>Idle behaviour</h3>
    <Toggle bind:checked={settings.idle.autoBlink} label="Automatic blinking" hint="Blinks naturally whenever no tracker controls the eyes (camera off, face lost)." />
    <Slider label="Average blink interval" bind:value={settings.idle.blinkInterval} min={1.5} max={10} step={0.5} format={(v) => v + ' s'} />
    <Toggle bind:checked={settings.idle.sway} label="Idle sway" hint="Gentle head movement while no face is tracked, so the avatar never freezes." />
    <Toggle bind:checked={settings.idle.idleMotion} label="Play idle animation" />
    <p class="hint">Breathing is automatic on models with a breath parameter (Live2D) or chest bone (VRM).</p>
  </div>

  <div class="card section">
    <h3>Physics</h3>
    <Toggle bind:checked={settings.physics.enabled} label="Physics" hint={live.report?.hasPhysics ? 'Hair, clothing and accessories sway from the model\'s physics.' : 'This model has no physics data.'} />
    <Slider label="Strength" bind:value={settings.physics.strength} min={0} max={2} step={0.05} format={(v) => Math.round(v * 100) + '%'} />
    <Slider label="Wind" bind:value={settings.physics.wind} min={-1} max={1} step={0.05} />
  </div>

  {#if live.model.format === 'vrm' && profile.current}
    <div class="card section">
      <div class="row"><h3 class="grow">3D camera & lighting</h3>{#if !lighting}<button class="btn sm" onclick={ensureLighting}>Customize</button>{/if}</div>
      {#if lighting}
        <Slider label="Light intensity" bind:value={lighting.intensity} min={0} max={3} step={0.05} />
        <Slider label="Ambient light" bind:value={lighting.ambient} min={0} max={2} step={0.05} />
        <div class="row"><span class="label grow">Light colour</span><input type="color" bind:value={lighting.color} /></div>
        <Slider label="Light direction" bind:value={lighting.direction[0]} min={-2} max={2} step={0.05} />
        <Slider label="Field of view" bind:value={profile.current.options.cameraFov!} min={10} max={60} step={1} format={(v) => v + '°'} />
        <Slider label="Camera distance" bind:value={profile.current.options.cameraDistance!} min={0.4} max={3} step={0.02} />
        <Slider label="Camera height" bind:value={profile.current.options.cameraHeight!} min={-0.8} max={0.5} step={0.01} />
      {:else}<p class="muted small">Using default framing (head and shoulders) and studio lighting.</p>{/if}
    </div>
  {/if}
{/if}
