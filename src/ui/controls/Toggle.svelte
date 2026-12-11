<script lang="ts">
  interface Props {
    checked: boolean;
    label?: string;
    hint?: string;
    disabled?: boolean;
    onchange?: (v: boolean) => void;
  }
  let { checked = $bindable(), label = '', hint = '', disabled = false, onchange }: Props = $props();
</script>

<label class="toggle" class:disabled>
  <span class="text">
    {#if label}<span class="t">{label}</span>{/if}
    {#if hint}<span class="hint">{hint}</span>{/if}
  </span>
  <input type="checkbox" bind:checked {disabled} onchange={() => onchange?.(checked)} />
  <span class="track"><span class="knob"></span></span>
</label>

<style>
  .toggle {
    display: flex;
    align-items: center;
    gap: 12px;
    cursor: pointer;
    min-height: 28px;
  }
  .toggle.disabled {
    opacity: 0.5;
    cursor: default;
  }
  .text {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .t {
    font-weight: 550;
  }
  input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  .track {
    width: 36px;
    height: 20px;
    border-radius: 20px;
    background: rgba(255, 255, 255, 0.12);
    position: relative;
    transition: background 0.18s var(--ease);
    flex: none;
  }
  .knob {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #fff;
    transition: transform 0.18s var(--ease);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
  }
  input:checked + .track {
    background: var(--accent);
  }
  input:checked + .track .knob {
    transform: translateX(16px);
  }
  input:focus-visible + .track {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
</style>
