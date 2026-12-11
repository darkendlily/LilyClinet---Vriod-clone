<script lang="ts">
  import { CircleCheck, Info, TriangleAlert, CircleX, X } from '@lucide/svelte';
  import { ui, dismissToast } from '../state/app.svelte';
  const icons = { success: CircleCheck, info: Info, warning: TriangleAlert, error: CircleX };
</script>

<div class="toasts" aria-live="polite">
  {#each ui.toasts as t (t.id)}
    {@const Icon = icons[t.kind]}
    <div class="toast {t.kind} fade-in" role={t.kind === 'error' ? 'alert' : 'status'}>
      <Icon size={18} />
      <div class="grow">
        <div class="title">{t.title}</div>
        {#if t.detail}<div class="detail">{t.detail}</div>{/if}
        {#if t.action}<button class="btn sm" onclick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>{/if}
      </div>
      <button class="btn ghost sm icon" aria-label="Dismiss" onclick={() => dismissToast(t.id)}><X size={14} /></button>
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    right: 16px;
    bottom: 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 200;
    width: 380px;
  }
  .toast {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    padding: 12px;
    border-radius: 14px;
    background: color-mix(in oklab, var(--raised) 92%, transparent);
    border: 1px solid var(--line-2);
    box-shadow: var(--shadow);
    backdrop-filter: blur(10px);
  }
  .toast > :global(svg) {
    flex: none;
    margin-top: 1px;
  }
  .success > :global(svg) {
    color: var(--ok);
  }
  .info > :global(svg) {
    color: var(--info);
  }
  .warning > :global(svg) {
    color: var(--warn);
  }
  .error > :global(svg) {
    color: var(--err);
  }
  .title {
    font-weight: 650;
  }
  .detail {
    margin-top: 3px;
    color: var(--text-2);
    font-size: 0.9em;
    line-height: 1.45;
    user-select: text;
  }
  .grow {
    display: flex;
    flex-direction: column;
    gap: 4px;
    align-items: flex-start;
  }
</style>
