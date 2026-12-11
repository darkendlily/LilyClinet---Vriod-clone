<script lang="ts" generics="T extends string">
  interface Props {
    value: T;
    options: { value: T; label: string }[];
    onchange?: (v: T) => void;
  }
  let { value = $bindable(), options, onchange }: Props = $props();
</script>

<div class="seg" role="radiogroup">
  {#each options as o (o.value)}
    <button
      type="button"
      role="radio"
      aria-checked={value === o.value}
      class:active={value === o.value}
      onclick={() => {
        value = o.value;
        onchange?.(o.value);
      }}>{o.label}</button
    >
  {/each}
</div>

<style>
  .seg {
    display: inline-flex;
    padding: 3px;
    gap: 2px;
    background: var(--bg-2);
    border: 1px solid var(--line-2);
    border-radius: 10px;
    flex-wrap: wrap;
  }
  button {
    border: 0;
    background: transparent;
    height: 26px;
    padding: 0 11px;
    border-radius: 7px;
    color: var(--text-2);
    font-weight: 550;
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
  }
  button:hover {
    color: var(--text);
  }
  button.active {
    background: var(--raised-2);
    color: var(--text);
    box-shadow: 0 1px 0 rgba(255, 255, 255, 0.06) inset, 0 2px 8px rgba(0, 0, 0, 0.25);
  }
</style>
