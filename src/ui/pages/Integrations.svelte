<script lang="ts">
  import { Plus, Trash2, Zap, Copy, RefreshCw, ChevronDown, ChevronRight, Webhook } from '@lucide/svelte';
  import ActionEditor from '../controls/ActionEditor.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import { rules, settings, hotkeys, scenes } from '../../state/app.svelte';
  import { live } from '../../engine/engine.svelte';
  import { fire, ruleLog } from '../../engine/rules';
  import { ipc } from '../../lib/ipc';
  import { uid } from '../../lib/math';
  import { INPUTS } from '../../tracking/params';
  import type { Rule, Trigger } from '../../state/types';

  let openId = $state('');
  let copied = $state('');
  let logTick = $state(0);
  setInterval(() => logTick++, 1000);
  const base = $derived(live.outputUrl.replace(/\/output$/, ''));
  const hookUrl = (name: string) => `${base}/hook/${encodeURIComponent(name || 'my-event')}?key=${settings.webhookKey}`;

  const TRIGGERS: { value: Trigger['type']; label: string }[] = [
    { value: 'webhook', label: 'Webhook received' },
    { value: 'hotkey', label: 'Hotkey pressed' },
    { value: 'voiceStart', label: 'Started speaking' },
    { value: 'voiceStop', label: 'Silent for a while' },
    { value: 'faceLost', label: 'Face lost' },
    { value: 'faceFound', label: 'Face found' },
    { value: 'threshold', label: 'Tracking value crosses threshold' },
    { value: 'interval', label: 'Every N seconds' },
    { value: 'sceneChanged', label: 'Scene changed' },
    { value: 'apiEvent', label: 'Plugin event' },
  ];
  function makeTrigger(t: Trigger['type']): Trigger {
    switch (t) {
      case 'webhook':
        return { type: t, name: 'sub' };
      case 'hotkey':
        return { type: t, hotkeyId: hotkeys.list[0]?.id ?? '' };
      case 'voiceStop':
        return { type: t, afterMs: 5000 };
      case 'threshold':
        return { type: t, input: 'MouthOpen', op: '>', value: 0.8, holdMs: 400 };
      case 'interval':
        return { type: t, seconds: 60 };
      case 'sceneChanged':
        return { type: t, sceneId: '' };
      case 'apiEvent':
        return { type: t, name: 'my-event' };
      default:
        return { type: t } as Trigger;
    }
  }
  function add() {
    const r: Rule = { id: uid('r'), name: 'New rule', enabled: true, trigger: makeTrigger('webhook'), actions: [], cooldownMs: 1000, filter: null };
    rules.list.unshift(r);
    openId = r.id;
  }
  function copy(t: string) {
    navigator.clipboard.writeText(t);
    copied = t;
    setTimeout(() => (copied = ''), 1500);
  }
  async function regenerate() {
    settings.webhookKey = uid('k') + uid();
    await ipc.setWebhookKey(settings.webhookKey);
  }
  const describe = (t: Trigger) => {
    switch (t.type) {
      case 'webhook':
        return `webhook “${t.name}”`;
      case 'hotkey':
        return `hotkey ${hotkeys.list.find((h) => h.id === t.hotkeyId)?.name ?? '?'}`;
      case 'threshold':
        return `${t.input} ${t.op} ${t.value}`;
      case 'interval':
        return `every ${t.seconds}s`;
      case 'voiceStop':
        return `silent ${t.afterMs / 1000}s`;
      default:
        return TRIGGERS.find((x) => x.value === t.type)?.label ?? t.type;
    }
  };
</script>

<div><h1>Automation</h1><p class="muted">“When this happens → do that.” Connect stream events, your voice or face to expressions, props, animations and scenes — no code.</p></div>

<div class="card section">
  <div class="row"><Webhook size={18} /><h3 class="grow">Webhooks</h3><button class="btn sm" onclick={regenerate} title="Invalidate the old key"><RefreshCw size={13} /> New key</button></div>
  <p class="dim small">Any tool that can send an HTTP request can trigger rules: <b>Streamer.bot</b> (Twitch/YouTube subs, follows, cheers, redeems), <b>Stream Deck</b> (via a web-request action), Touch Portal, scripts. Requests are accepted only from this computer and need the key.</p>
  <div class="row"><input class="input mono" readonly value={hookUrl('sub')} /><button class="btn" onclick={() => copy(hookUrl('sub'))}><Copy size={14} />{copied === hookUrl('sub') ? 'Copied' : 'Copy'}</button></div>
  <details><summary class="small muted">Streamer.bot example</summary>
    <ol class="small dim steps">
      <li>Create an Action triggered by e.g. <i>Twitch → Subscription</i>.</li>
      <li>Add sub-action <b>Core → Network → Fetch URL</b> (or "Web request" POST) with the URL above; change <span class="mono">sub</span> to any event name.</li>
      <li>Optional JSON body, e.g. <span class="mono">{'{"user":"%user%","tier":"%tier%"}'}</span> — rules can filter on fields like <span class="mono">tier</span>.</li>
      <li>Here, add a rule with trigger “Webhook received”, name <span class="mono">sub</span>.</li>
    </ol>
  </details>
  <p class="hint">Native Twitch/YouTube sign-in is not built in yet; Streamer.bot (free) covers those events today through webhooks.</p>
</div>

<div class="row"><h2 class="grow">Rules</h2><button class="btn primary" onclick={add}><Plus size={14} /> New rule</button></div>
{#if rules.list.length}
  <div class="rules">
    {#each rules.list as r, i (r.id)}
      <div class="rule" class:off={!r.enabled}>
        <div class="top">
          <button class="btn ghost sm icon" aria-label="Expand" onclick={() => (openId = openId === r.id ? '' : r.id)}>{#if openId === r.id}<ChevronDown size={15} />{:else}<ChevronRight size={15} />{/if}</button>
          <input class="input name" bind:value={r.name} aria-label="Rule name" />
          <span class="muted small nowrap">{describe(r.trigger)} → {r.actions.length} action{r.actions.length === 1 ? '' : 's'}</span>
          <button class="btn sm icon" title="Run now" onclick={() => fire({ ...r, cooldownMs: 0, filter: null }, 'manual test')}><Zap size={14} /></button>
          <Toggle bind:checked={r.enabled} />
        </div>
        {#if openId === r.id}
          <div class="body fade-in">
            <div class="row wrap">
              <span class="label">When</span>
              <select class="input w" value={r.trigger.type} onchange={(e) => (r.trigger = makeTrigger(e.currentTarget.value as Trigger['type']))}>{#each TRIGGERS as t (t.value)}<option value={t.value}>{t.label}</option>{/each}</select>
              {#if r.trigger.type === 'webhook' || r.trigger.type === 'apiEvent'}
                <input class="input w" bind:value={r.trigger.name} placeholder="event name" />
              {:else if r.trigger.type === 'hotkey'}
                <select class="input w" bind:value={r.trigger.hotkeyId}>{#each hotkeys.list as h (h.id)}<option value={h.id}>{h.name}</option>{/each}</select>
              {:else if r.trigger.type === 'voiceStop'}
                <input class="input n" type="number" min="500" step="500" bind:value={r.trigger.afterMs} /><span class="muted small">ms</span>
              {:else if r.trigger.type === 'threshold'}
                <select class="input w" bind:value={r.trigger.input}>{#each INPUTS as p (p.id)}<option value={p.id}>{p.id}</option>{/each}</select>
                <select class="input n" bind:value={r.trigger.op}><option value=">">&gt;</option><option value="<">&lt;</option></select>
                <input class="input n" type="number" step="0.05" bind:value={r.trigger.value} />
                <span class="muted small">for</span><input class="input n" type="number" min="0" step="100" bind:value={r.trigger.holdMs} /><span class="muted small">ms</span>
              {:else if r.trigger.type === 'interval'}
                <input class="input n" type="number" min="1" bind:value={r.trigger.seconds} /><span class="muted small">seconds</span>
              {:else if r.trigger.type === 'sceneChanged'}
                <select class="input w" bind:value={r.trigger.sceneId}><option value="">Any scene</option>{#each scenes.list as s (s.id)}<option value={s.id}>{s.name}</option>{/each}</select>
              {/if}
            </div>
            {#if r.trigger.type === 'webhook' || r.trigger.type === 'apiEvent'}
              <div class="row wrap">
                <Toggle checked={!!r.filter} label="Only if a field matches" onchange={(v) => (r.filter = v ? { field: 'tier', equals: '1000' } : null)} />
                {#if r.filter}<input class="input w" bind:value={r.filter.field} placeholder="field (e.g. tier or user.name)" /><span class="muted">=</span><input class="input w" bind:value={r.filter.equals} placeholder="value" />{/if}
              </div>
              {#if r.trigger.type === 'webhook'}<div class="row"><input class="input mono small" readonly value={hookUrl(r.trigger.name)} /><button class="btn sm" onclick={() => r.trigger.type === 'webhook' && copy(hookUrl(r.trigger.name))}><Copy size={13} /></button></div>{/if}
            {/if}
            <div class="row"><span class="label">Cooldown</span><input class="input n" type="number" min="0" step="250" bind:value={r.cooldownMs} /><span class="muted small">ms between runs</span></div>
            <div class="field"><span class="label">Then</span><ActionEditor bind:actions={r.actions} /></div>
            <div class="row"><div class="grow"></div><button class="btn sm danger" onclick={() => rules.list.splice(i, 1)}><Trash2 size={13} /> Delete rule</button></div>
          </div>
        {/if}
      </div>
    {/each}
  </div>
{:else}
  <div class="empty">No rules yet. Example: <i>Webhook “sub” → expression “Happy” for 5 s → spawn “confetti” → play animation “Wave”</i>.</div>
{/if}

<div class="card">
  <h4>Recent activity</h4>
  {#key logTick}
    {#if ruleLog.length}{#each ruleLog.slice(0, 12) as l, i (i)}<div class="row small"><span class="muted mono">{new Date(l.t).toLocaleTimeString()}</span><b>{l.rule}</b><span class="muted">{l.trigger}</span></div>{/each}
    {:else}<p class="muted small">No rule has fired yet.</p>{/if}
  {/key}
</div>

<style>
  .rules {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .rule {
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--panel);
    padding: 6px 10px 6px 4px;
  }
  .rule.off {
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
  .body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px 6px 6px 34px;
  }
  .w {
    width: 200px;
  }
  .n {
    width: 90px;
  }
  .steps {
    margin: 6px 0 0;
    padding-left: 18px;
    line-height: 1.7;
  }
  summary {
    cursor: pointer;
  }
</style>
