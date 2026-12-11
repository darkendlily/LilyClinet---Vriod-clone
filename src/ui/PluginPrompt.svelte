<script lang="ts">
  import { Plug, ShieldCheck } from '@lucide/svelte';
  import Modal from './controls/Modal.svelte';
  import { ui } from '../state/app.svelte';
  import { PERMISSIONS } from '../plugins/api.svelte';
  let open = $state(true);
  const p = $derived(ui.pluginPrompt);
  function answer(ok: boolean) {
    p?.resolve(ok);
    open = false;
  }
</script>

{#if p}
  <Modal title="Plugin wants to connect" bind:open width={500} onclose={() => answer(false)}>
    <div class="row">
      {#if p.icon}<img class="icon" src={'data:image/png;base64,' + p.icon} alt="" />{:else}<div class="icon ph"><Plug size={22} /></div>{/if}
      <div>
        <h3>{p.pluginName}</h3>
        <div class="muted">by {p.developer}</div>
      </div>
    </div>
    <p class="dim">This program on your computer is asking to control Garden View Studio through the plugin API. Only allow plugins you installed and trust.</p>
    <div class="perms">
      <h4>It will be able to</h4>
      {#each PERMISSIONS as perm (perm.id)}
        <div class="perm"><ShieldCheck size={14} /><b>{perm.label}</b><span class="muted small">{perm.detail}</span></div>
      {/each}
      <p class="hint">You can remove individual permissions, disable or revoke the plugin at any time in Plugins & API.</p>
    </div>
    {#snippet footer()}
      <button class="btn" onclick={() => answer(false)}>Deny</button>
      <button class="btn primary" onclick={() => answer(true)}>Allow</button>
    {/snippet}
  </Modal>
{/if}

<style>
  .icon {
    width: 48px;
    height: 48px;
    border-radius: 12px;
    object-fit: cover;
  }
  .ph {
    display: grid;
    place-items: center;
    background: var(--raised-2);
  }
  .perms {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .perm {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .perm :global(svg) {
    color: var(--ok);
  }
</style>
