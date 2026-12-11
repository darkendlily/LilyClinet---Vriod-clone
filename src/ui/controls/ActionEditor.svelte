<script lang="ts">
  import { Plus, Trash2, ArrowUp, ArrowDown } from '@lucide/svelte';
  import type { Action, Effects } from '../../state/types';
  import { items, library, scenes } from '../../state/app.svelte';
  import { live } from '../../engine/engine.svelte';
  import { INPUTS } from '../../tracking/params';

  interface Props {
    actions: Action[];
  }
  let { actions = $bindable() }: Props = $props();

  const TYPES: { value: Action['type']; label: string }[] = [
    { value: 'expression', label: 'Expression' },
    { value: 'clearExpressions', label: 'Clear all expressions' },
    { value: 'motion', label: 'Play animation' },
    { value: 'stopMotions', label: 'Stop animations' },
    { value: 'item', label: 'Item / prop' },
    { value: 'clearItems', label: 'Remove spawned items' },
    { value: 'scene', label: 'Switch scene' },
    { value: 'cameraShot', label: 'Camera shot' },
    { value: 'model', label: 'Load model' },
    { value: 'param', label: 'Set tracking input' },
    { value: 'effect', label: 'Visual effect' },
    { value: 'resetTransform', label: 'Reset model position' },
    { value: 'calibrate', label: 'Calibrate face' },
    { value: 'toggleTracking', label: 'Toggle webcam tracking' },
    { value: 'wait', label: 'Wait' },
  ];
  const EFFECT_KEYS: { key: keyof Effects; label: string; bool: boolean }[] = [
    { key: 'outline', label: 'Outline on/off', bool: true },
    { key: 'glow', label: 'Glow on/off', bool: true },
    { key: 'shadow', label: 'Shadow on/off', bool: true },
    { key: 'brightness', label: 'Brightness', bool: false },
    { key: 'saturation', label: 'Saturation', bool: false },
    { key: 'hue', label: 'Hue shift', bool: false },
    { key: 'blur', label: 'Blur', bool: false },
  ];

  function make(type: Action['type']): Action {
    switch (type) {
      case 'expression':
        return { type, name: live.expressions[0] ?? '', mode: 'toggle' };
      case 'motion':
        return { type, id: live.motions[0]?.id ?? '', loop: false };
      case 'scene':
        return { type, id: scenes.list[0]?.id ?? '' };
      case 'item':
        return { type, itemId: items.assets[0]?.id ?? '', mode: 'spawn', seconds: 5 };
      case 'param':
        return { type, input: 'MouthSmile', value: 1, seconds: 2, fade: 0.3 };
      case 'model':
        return { type, modelId: library.models[0]?.id ?? '' };
      case 'effect':
        return { type, key: 'glow', value: true, seconds: 3 };
      case 'cameraShot':
        return { type, shotId: allShots[0] ?? '', seconds: 0.6 };
      case 'wait':
        return { type, ms: 500 };
      default:
        return { type } as Action;
    }
  }
  // shots are matched by name in the active scene, so one action works across scenes
  const allShots = $derived([...new Set(scenes.list.flatMap((s) => (s.shots ?? []).map((x) => x.name)))]);

  function setType(i: number, t: Action['type']) {
    actions[i] = make(t);
  }
  function move(i: number, d: number) {
    const j = i + d;
    if (j < 0 || j >= actions.length) return;
    [actions[i], actions[j]] = [actions[j], actions[i]];
  }
</script>

<div class="actions">
  {#each actions as a, i (i)}
    <div class="action">
      <span class="n">{i + 1}</span>
      <select class="input type" value={a.type} onchange={(e) => setType(i, e.currentTarget.value as Action['type'])}>
        {#each TYPES as t (t.value)}<option value={t.value}>{t.label}</option>{/each}
      </select>
      <div class="fields">
        {#if a.type === 'expression'}
          <select class="input" bind:value={a.name}>
            {#each live.expressions as e (e)}<option value={e}>{e}</option>{/each}
            {#if !live.expressions.includes(a.name)}<option value={a.name}>{a.name || '(load a model to list expressions)'}</option>{/if}
          </select>
          <select class="input sm" bind:value={a.mode}>
            <option value="toggle">Toggle</option><option value="on">Turn on</option><option value="off">Turn off</option>
          </select>
          <input class="input num" type="number" min="0" step="0.5" placeholder="sec" title="Turn off automatically after N seconds (0 = stay)" bind:value={a.seconds} />
        {:else if a.type === 'motion'}
          <select class="input" bind:value={a.id}>
            {#each live.motions as m (m.id)}<option value={m.id}>{m.group} · {m.name}</option>{/each}
            {#if !live.motions.some((m) => m.id === a.id)}<option value={a.id}>{a.id || '(no animations)'}</option>{/if}
          </select>
          <label class="row small"><input type="checkbox" bind:checked={a.loop} /> loop</label>
        {:else if a.type === 'scene'}
          <select class="input" bind:value={a.id}>{#each scenes.list as s (s.id)}<option value={s.id}>{s.name}</option>{/each}</select>
        {:else if a.type === 'model'}
          <select class="input" bind:value={a.modelId}>{#each library.models as m (m.id)}<option value={m.id}>{m.name}</option>{/each}</select>
        {:else if a.type === 'item'}
          <select class="input" bind:value={a.itemId}>{#each items.assets as it (it.id)}<option value={it.id}>{it.name}</option>{/each}</select>
          <select class="input sm" bind:value={a.mode}>
            <option value="spawn">Spawn</option><option value="toggle">Toggle in scene</option><option value="show">Show</option><option value="hide">Hide</option>
          </select>
          <input class="input num" type="number" min="0" step="0.5" placeholder="sec" title="Remove after N seconds (0 = stay)" bind:value={a.seconds} />
        {:else if a.type === 'param'}
          <select class="input" bind:value={a.input}>{#each INPUTS.filter((x) => x.group !== 'ARKit') as p (p.id)}<option value={p.id}>{p.id}</option>{/each}</select>
          <input class="input num" type="number" step="0.1" title="Value" bind:value={a.value} />
          <input class="input num" type="number" min="0" step="0.5" title="Hold for seconds" bind:value={a.seconds} />
          <input class="input num" type="number" min="0" step="0.1" title="Fade seconds" bind:value={a.fade} />
        {:else if a.type === 'effect'}
          <select class="input" bind:value={a.key}>{#each EFFECT_KEYS as k (k.key)}<option value={k.key}>{k.label}</option>{/each}</select>
          {#if EFFECT_KEYS.find((k) => k.key === a.key)?.bool}
            <select class="input sm" value={String(a.value)} onchange={(e) => (a.value = e.currentTarget.value === 'true')}><option value="true">On</option><option value="false">Off</option></select>
          {:else}
            <input class="input num" type="number" step="0.1" bind:value={a.value} />
          {/if}
          <input class="input num" type="number" min="0" step="0.5" placeholder="sec" title="Revert after N seconds (0 = permanent)" bind:value={a.seconds} />
        {:else if a.type === 'cameraShot'}
          <select class="input" bind:value={a.shotId}>
            {#each allShots as n (n)}<option value={n}>{n}</option>{/each}
            {#if !allShots.includes(a.shotId)}<option value={a.shotId}>{a.shotId || '(save a shot first: stage toolbar → camera)'}</option>{/if}
          </select>
          <input class="input num" type="number" min="0" step="0.1" title="Transition seconds (0 = cut)" bind:value={a.seconds} />
        {:else if a.type === 'wait'}
          <input class="input num" type="number" min="0" step="50" bind:value={a.ms} /> <span class="muted small">ms</span>
        {/if}
      </div>
      <div class="tools">
        <button class="btn ghost sm icon" aria-label="Move up" onclick={() => move(i, -1)}><ArrowUp size={14} /></button>
        <button class="btn ghost sm icon" aria-label="Move down" onclick={() => move(i, 1)}><ArrowDown size={14} /></button>
        <button class="btn ghost sm icon danger" aria-label="Remove action" onclick={() => actions.splice(i, 1)}><Trash2 size={14} /></button>
      </div>
    </div>
  {/each}
  <button class="btn sm" onclick={() => actions.push(make('expression'))}><Plus size={14} /> Add action</button>
</div>

<style>
  .actions {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: flex-start;
  }
  .action {
    width: 100%;
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 6px;
    border-radius: 10px;
    background: var(--bg-2);
    border: 1px solid var(--line);
  }
  .n {
    width: 20px;
    text-align: center;
    color: var(--muted);
    font-weight: 700;
    font-size: 0.85em;
  }
  .type {
    width: 170px;
    flex: none;
  }
  .fields {
    flex: 1;
    display: flex;
    gap: 6px;
    align-items: center;
    min-width: 0;
  }
  .fields .input {
    min-width: 0;
  }
  .input.sm {
    width: 110px;
    flex: none;
  }
  .input.num {
    width: 72px;
    flex: none;
  }
  .tools {
    display: flex;
  }
</style>
