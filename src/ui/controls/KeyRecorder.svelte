<script lang="ts">
  import { keysFromEvent } from '../../engine/hotkeys.svelte';
  interface Props {
    value: string;
    error?: string;
    onchange?: (v: string) => void;
  }
  let { value = $bindable(), error = '', onchange }: Props = $props();
  let recording = $state(false);

  function onkeydown(e: KeyboardEvent) {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      recording = false;
      return;
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      value = '';
      recording = false;
      onchange?.(value);
      return;
    }
    const k = keysFromEvent(e);
    if (k) {
      value = k;
      recording = false;
      onchange?.(value);
    }
  }
</script>

<button type="button" class="keyrec" class:rec={recording} class:err={!!error} title={error || 'Click, then press a key combination. Backspace clears, Esc cancels.'} onclick={() => (recording = !recording)} {onkeydown} onblur={() => (recording = false)}>
  {#if recording}
    <span class="pulse"></span> Press keys…
  {:else if value}
    {#each value.split('+') as k, i (i)}<kbd>{k}</kbd>{/each}
  {:else}
    <span class="muted">Set shortcut</span>
  {/if}
</button>

<style>
  .keyrec {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 120px;
    height: 30px;
    padding: 0 8px;
    border-radius: 9px;
    border: 1px dashed var(--line-2);
    background: var(--bg-2);
    cursor: pointer;
  }
  .keyrec.rec {
    border-style: solid;
    border-color: var(--accent);
    color: var(--accent);
  }
  .keyrec.err {
    border-color: var(--warn);
  }
  kbd {
    font-family: var(--font);
    font-size: 0.82em;
    font-weight: 650;
    padding: 2px 6px;
    border-radius: 5px;
    background: var(--raised-2);
    border: 1px solid var(--line-2);
    border-bottom-width: 2px;
  }
  .pulse {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
    animation: p 1s infinite;
  }
  @keyframes p {
    50% {
      opacity: 0.3;
    }
  }
</style>
