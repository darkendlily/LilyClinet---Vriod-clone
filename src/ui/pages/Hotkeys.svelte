<script lang="ts">
  import { Plus, Trash2, Zap, ChevronDown, ChevronRight, TriangleAlert, Copy } from '@lucide/svelte';
  import KeyRecorder from '../controls/KeyRecorder.svelte';
  import ActionEditor from '../controls/ActionEditor.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import { hotkeys, library } from '../../state/app.svelte';
  import { live } from '../../engine/engine.svelte';
  import { findConflicts, normalizeKeys, triggerHotkey } from '../../engine/hotkeys.svelte';
  import { uid } from '../../lib/math';

  let openId = $state('');
  let filter = $state<'all' | 'model'>('all');
  const conflicts = $derived.by(() => {
    JSON.stringify(hotkeys.list.map((h) => [h.keys, h.enabled]));
    return findConflicts();
  });
  const errs = $derived(live.hotkeyErrors);
  const list = $derived(hotkeys.list.filter((h) => filter === 'all' || !h.modelId || h.modelId === live.model?.id));

  function add() {
    const h = { id: uid('h'), name: 'New hotkey', keys: '', mode: 'press' as const, actions: [], enabled: true, modelId: '' };
    hotkeys.list.unshift(h);
    openId = h.id;
  }
</script>

<div class="row"><div class="grow"><h1>Hotkeys</h1><p class="muted">Global shortcuts — they work while a game or another app is focused.</p></div></div>
<div class="row">
  <button class="btn primary" onclick={add}><Plus size={14} /> New hotkey</button>
  <div class="grow"></div>
  <select class="input" style="width:200px" bind:value={filter}><option value="all">All hotkeys</option><option value="model">Usable with this model</option></select>
</div>

{#if conflicts.length || Object.keys(errs).length}
  <div class="card warnc">
    <div class="row"><TriangleAlert size={16} /><h3>Shortcut problems</h3></div>
    {#each conflicts as c, i (i)}<p class="small"><span class="mono">{c.keys}</span> — {c.owners.join(', ')}: {c.reason}</p>{/each}
    {#each Object.entries(errs) as [k, e] (k)}<p class="small"><span class="mono">{k}</span> — {e} Pick another combination.</p>{/each}
  </div>
{/if}

{#if list.length}
  <div class="hks">
    {#each list as h, i (h.id)}
      <div class="hk" class:off={!h.enabled}>
        <div class="top">
          <button class="btn ghost sm icon" aria-label="Expand" onclick={() => (openId = openId === h.id ? '' : h.id)}>{#if openId === h.id}<ChevronDown size={15} />{:else}<ChevronRight size={15} />{/if}</button>
          <input class="input name" bind:value={h.name} aria-label="Hotkey name" />
          <KeyRecorder bind:value={h.keys} error={h.keys ? errs[normalizeKeys(h.keys)] : ''} />
          <select class="input mode" bind:value={h.mode} title="Press: run once. Toggle: expressions/items switch on and off. Hold: active only while held.">
            <option value="press">Press</option><option value="toggle">Toggle</option><option value="hold">Hold</option>
          </select>
          <button class="btn sm icon" title="Test now" onclick={() => triggerHotkey(h)}><Zap size={14} /></button>
          <Toggle bind:checked={h.enabled} />
        </div>
        {#if openId === h.id}
          <div class="body fade-in">
            <div class="row">
              <div class="field grow"><label for="sc-{h.id}">Available</label>
                <select id="sc-{h.id}" class="input" bind:value={h.modelId}><option value="">With every model</option>{#each library.models as m (m.id)}<option value={m.id}>Only with {m.name}</option>{/each}</select>
              </div>
            </div>
            <div class="field"><span class="label">Actions (run in order)</span><ActionEditor bind:actions={h.actions} /></div>
            <div class="row">
              <div class="grow"></div>
              <button class="btn sm" onclick={() => hotkeys.list.splice(i + 1, 0, { ...$state.snapshot(h), id: uid('h'), keys: '', name: h.name + ' copy' })}><Copy size={13} /> Duplicate</button>
              <button class="btn sm danger" onclick={() => hotkeys.list.splice(hotkeys.list.indexOf(h), 1)}><Trash2 size={13} /> Delete</button>
            </div>
          </div>
        {:else if h.actions.length}
          <div class="acts muted small">{h.actions.map((a) => a.type === 'expression' ? `${a.mode} ${a.name}` : a.type === 'item' ? `${a.mode} item` : a.type).join(' → ')}</div>
        {/if}
      </div>
    {/each}
  </div>
{:else}
  <div class="empty">No hotkeys yet. Create one, or use "Hotkey" next to an expression in Expressions.</div>
{/if}

<style>
  .hks {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .hk {
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--panel);
    padding: 6px 10px 6px 4px;
  }
  .hk.off {
    opacity: 0.55;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .name {
    flex: 1;
    min-width: 0;
    background: transparent;
    border-color: transparent;
    font-weight: 600;
  }
  .name:hover,
  .name:focus {
    border-color: var(--line-2);
    background: var(--bg-2);
  }
  .mode {
    width: 96px;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px 6px 6px 34px;
  }
  .acts {
    padding: 2px 0 2px 36px;
  }
  .warnc {
    border-color: color-mix(in oklab, var(--warn) 40%, transparent);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .warnc :global(svg) {
    color: var(--warn);
  }
</style>
