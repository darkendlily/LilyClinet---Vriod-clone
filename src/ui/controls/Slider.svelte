<script lang="ts">
  interface Props {
    label?: string;
    value: number;
    min?: number;
    max?: number;
    step?: number;
    format?: (v: number) => string;
    hint?: string;
    onchange?: (v: number) => void;
  }
  let { label = '', value = $bindable(), min = 0, max = 1, step = 0.01, format = (v: number) => (Math.round(v * 100) / 100).toString(), hint = '', onchange }: Props = $props();
  const pct = $derived(((value - min) / (max - min || 1)) * 100);
</script>

<div class="slider">
  {#if label}
    <div class="top"><span class="label">{label}</span><span class="val mono">{format(value)}</span></div>
  {/if}
  <input
    type="range"
    {min}
    {max}
    {step}
    bind:value
    style="--p:{pct}%"
    oninput={() => onchange?.(value)}
    ondblclick={() => {}}
  />
  {#if hint}<div class="hint">{hint}</div>{/if}
</div>

<style>
  .slider {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .top {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .val {
    color: var(--text-2);
    font-size: 0.85em;
  }
  input[type='range'] {
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: 18px;
    background: transparent;
    margin: 0;
    cursor: pointer;
  }
  input[type='range']::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 4px;
    background: linear-gradient(90deg, var(--accent) var(--p), rgba(255, 255, 255, 0.09) var(--p));
  }
  input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 14px;
    height: 14px;
    margin-top: -5px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 0 0 3px color-mix(in oklab, var(--accent) 40%, transparent), 0 2px 6px rgba(0, 0, 0, 0.4);
    transition: transform 0.12s;
  }
  input[type='range']:hover::-webkit-slider-thumb {
    transform: scale(1.12);
  }
</style>
