<script lang="ts">
  import { Plug, RotateCcw, Trash2, ShieldCheck, Ban } from '@lucide/svelte';
  import Toggle from '../controls/Toggle.svelte';
  import { plugins, settings, ui } from '../../state/app.svelte';
  import { apiView, startApi, stopApi, PERMISSIONS, disconnectPlugin } from '../../plugins/api.svelte';

  async function restart() {
    await stopApi();
    if (settings.api.enabled) await startApi();
  }
  function revoke(token: string) {
    disconnectPlugin(token);
    const i = plugins.grants.findIndex((g) => g.token === token);
    if (i >= 0) plugins.grants.splice(i, 1);
  }
  function togglePerm(g: (typeof plugins.grants)[number], id: string) {
    const i = g.permissions.indexOf(id);
    if (i >= 0) g.permissions.splice(i, 1);
    else g.permissions.push(id);
  }
</script>

<div><h1>Plugins & API</h1><p class="muted">External programs (bots, Stream Deck plugins, tools) control Garden View Studio through a local WebSocket API. Each one needs your approval and only gets the permissions you allow.</p></div>

<div class="grid2">
  <div class="card section">
    <div class="row"><Plug size={18} /><h3 class="grow">API server</h3>
      <span class="chip {apiView.running ? 'ok' : settings.api.enabled ? 'err' : ''}"><span class="dot"></span>{apiView.running ? `ws://localhost:${apiView.port}` : settings.api.enabled ? 'Not running' : 'Off'}</span>
    </div>
    {#if apiView.error}<p class="err small">{apiView.error}</p>{/if}
    {#if ui.safeMode}<p class="hint">Disabled in safe mode.</p>{/if}
    <Toggle bind:checked={settings.api.enabled} label="Enable plugin API" onchange={restart} />
    <div class="field"><label for="port">Port</label><input id="port" class="input" type="number" min="1024" max="65535" bind:value={settings.api.port} /></div>
    <Toggle bind:checked={settings.api.discovery} label="Announce on the local network" hint="Broadcasts the API port (UDP 47779) so plugins can find Garden View Studio automatically, as VTube Studio-compatible tools expect. Off by default." />
    <button class="btn sm" onclick={restart}><RotateCcw size={13} /> Apply & restart</button>
    <p class="hint">Only programs on this computer can connect. The API speaks the documented VTube Studio API message format for a subset of requests; tools written for VTube Studio may work but are not guaranteed — see the API documentation (docs/API.md) for exactly what is supported.</p>
  </div>
  <div class="card section">
    <h3>Connected now</h3>
    {#if apiView.sessions.length}
      {#each apiView.sessions as s (s.id)}
        <div class="row"><span class="chip {s.authenticated ? 'ok' : 'warn'}"><span class="dot"></span>{s.name}</span><span class="muted small grow">{s.developer}</span><span class="muted small">{s.messages} msgs</span></div>
      {/each}
    {:else}<p class="muted small">No plugins connected.</p>{/if}
  </div>
</div>

<div class="card section">
  <h3>Approved plugins</h3>
  {#if plugins.grants.length}
    {#each plugins.grants as g (g.token)}
      <div class="grant" class:off={!g.enabled}>
        <div class="row">
          {#if g.icon}<img src={'data:image/png;base64,' + g.icon} alt="" class="ic" />{:else}<div class="ic ph"><Plug size={16} /></div>{/if}
          <div class="grow"><b>{g.pluginName}</b> <span class="muted small">by {g.developer}</span><div class="muted small">Approved {new Date(g.approvedAt).toLocaleDateString()} · last seen {new Date(g.lastSeen).toLocaleString()}</div></div>
          <Toggle bind:checked={g.enabled} label={g.enabled ? 'Enabled' : 'Disabled'} onchange={(v) => !v && disconnectPlugin(g.token)} />
          <button class="btn sm danger" onclick={() => revoke(g.token)}><Trash2 size={13} /> Revoke</button>
        </div>
        <div class="perms">
          {#each PERMISSIONS as p (p.id)}
            <button class="perm" class:on={g.permissions.includes(p.id)} title={p.detail} onclick={() => togglePerm(g, p.id)}>
              {#if g.permissions.includes(p.id)}<ShieldCheck size={13} />{:else}<Ban size={13} />{/if}{p.label}
            </button>
          {/each}
        </div>
      </div>
    {/each}
  {:else}<p class="muted small">No plugin has been approved yet. When a plugin connects, Garden View Studio asks you first.</p>{/if}
</div>

<div class="card section">
  <h3>For developers</h3>
  <p class="dim small">Connect to <span class="mono">ws://localhost:{settings.api.port}</span>, request a token with <span class="mono">AuthenticationTokenRequest</span>, then authenticate each session with <span class="mono">AuthenticationRequest</span>. Read tracking inputs, inject values into custom inputs, trigger hotkeys, switch scenes, subscribe to events. A runnable Node.js example is in <span class="mono">examples/plugin-node</span>; the full reference is <span class="mono">docs/API.md</span>.</p>
</div>

<style>
  .err {
    color: var(--err);
    user-select: text;
  }
  .grant {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    border-radius: 12px;
    background: var(--bg-2);
  }
  .grant.off {
    opacity: 0.6;
  }
  .ic {
    width: 34px;
    height: 34px;
    border-radius: 9px;
    object-fit: cover;
  }
  .ph {
    display: grid;
    place-items: center;
    background: var(--raised-2);
  }
  .perms {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .perm {
    display: inline-flex;
    gap: 5px;
    align-items: center;
    height: 26px;
    padding: 0 9px;
    border-radius: 999px;
    border: 1px solid var(--line-2);
    background: transparent;
    color: var(--muted);
    cursor: pointer;
    font-size: 0.85em;
    font-weight: 600;
  }
  .perm.on {
    color: var(--ok);
    border-color: color-mix(in oklab, var(--ok) 40%, transparent);
    background: color-mix(in oklab, var(--ok) 10%, transparent);
  }
</style>
