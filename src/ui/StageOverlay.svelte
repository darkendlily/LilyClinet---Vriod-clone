<script lang="ts">
  import { FolderOpen, LoaderCircle, TriangleAlert, Move, RotateCcw, FlipHorizontal } from '@lucide/svelte';
  import { live } from '../engine/engine.svelte';
  import { profile, ui } from '../state/app.svelte';
  import { importModelDialog } from './modelImport';
  import { defaultTransform } from '../models/adapter';
</script>

<div class="overlay">
  {#if !live.model && !live.loading}
    <div class="center">
      <div class="empty-stage fade-in">
        <div class="ring"></div>
        <h2>No avatar loaded</h2>
        <p class="muted">Import a Live2D model folder or a VRM file to get started.</p>
        <button class="btn primary" onclick={() => importModelDialog()}><FolderOpen size={16} /> Import model</button>
        {#if live.loadError}
          <div class="err"><TriangleAlert size={15} /><span>{live.loadError}</span></div>
        {/if}
      </div>
    </div>
  {/if}
  {#if live.loading}
    <div class="loading"><LoaderCircle size={16} class="spin" /> Loading {live.loading}…</div>
  {/if}
  {#if live.calibrating}
    <div class="center">
      <div class="calib fade-in">
        <h2>{live.calibrating === 'neutral' ? 'Look straight at the screen, relaxed face' : live.calibrating === 'eyesClosed' ? 'Close your eyes gently' : 'Open your mouth wide'}</h2>
        <div class="meter"><i style="width:{Math.round(live.calibrateProgress * 100)}%"></i></div>
      </div>
    </div>
  {/if}
  {#if ui.editLayout && profile.current}
    <div class="arrange fade-in">
      <Move size={14} /><span>Drag to move · Scroll to zoom · Shift+scroll to rotate</span>
      <button class="btn sm ghost" onclick={() => profile.current && (profile.current.transform.flip = !profile.current.transform.flip)}><FlipHorizontal size={14} /> Flip</button>
      <button class="btn sm ghost" onclick={() => profile.current && Object.assign(profile.current.transform, defaultTransform())}><RotateCcw size={14} /> Reset</button>
    </div>
  {/if}
</div>

<style>
  .overlay {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .center {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
  }
  .empty-stage,
  .calib {
    pointer-events: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    text-align: center;
    max-width: 420px;
    padding: 28px;
    border-radius: 20px;
    background: color-mix(in oklab, var(--panel) 85%, transparent);
    border: 1px solid var(--line);
    backdrop-filter: blur(8px);
  }
  .calib {
    width: 420px;
  }
  .calib .meter {
    width: 100%;
  }
  .ring {
    width: 64px;
    height: 64px;
    border-radius: 50%;
    border: 2px dashed var(--accent-line);
    margin-bottom: 6px;
    background: radial-gradient(circle, var(--accent-soft), transparent 70%);
  }
  .err {
    display: flex;
    gap: 8px;
    text-align: left;
    color: var(--err);
    font-size: 0.9em;
    line-height: 1.45;
    margin-top: 6px;
    user-select: text;
  }
  .err :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .loading {
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 8px 14px;
    border-radius: 999px;
    background: var(--raised);
    border: 1px solid var(--line-2);
  }
  .arrange {
    pointer-events: auto;
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 6px 6px 14px;
    border-radius: 999px;
    background: var(--raised);
    border: 1px solid var(--accent-line);
    color: var(--text-2);
    font-size: 0.9em;
    white-space: nowrap;
  }
  :global(.spin) {
    animation: spin 1s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
