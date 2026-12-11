<script lang="ts">
  import type { Snippet } from 'svelte';
  import { X } from '@lucide/svelte';
  interface Props {
    title: string;
    open: boolean;
    width?: number;
    onclose?: () => void;
    children: Snippet;
    footer?: Snippet;
  }
  let { title, open = $bindable(), width = 560, onclose, children, footer }: Props = $props();
  function close() {
    open = false;
    onclose?.();
  }
</script>

{#if open}
  <div class="backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && close()} onkeydown={(e) => e.key === 'Escape' && close()}>
    <div class="modal fade-in" role="dialog" aria-modal="true" aria-label={title} style="width:min({width}px, calc(100vw - 40px))">
      <header>
        <h2>{title}</h2>
        <button class="btn ghost icon" aria-label="Close" onclick={close}><X size={18} /></button>
      </header>
      <div class="body">{@render children()}</div>
      {#if footer}<footer>{@render footer()}</footer>{/if}
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(3, 3, 8, 0.62);
    backdrop-filter: blur(6px);
    z-index: 100;
    display: grid;
    place-items: center;
  }
  .modal {
    max-height: calc(100vh - 60px);
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border: 1px solid var(--line-2);
    border-radius: 18px;
    box-shadow: 0 30px 80px rgba(0, 0, 0, 0.6);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 18px 8px;
  }
  .body {
    padding: 8px 18px 18px;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 18px;
    border-top: 1px solid var(--line);
  }
</style>
