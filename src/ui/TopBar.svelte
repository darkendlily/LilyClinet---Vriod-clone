<script lang="ts">
  import { Camera, Mic, Smartphone, MonitorUp, Plug, Move, Gauge } from '@lucide/svelte';
  import { scenes, ui, tracking, settings } from '../state/app.svelte';
  import { live, switchScene, startWebcam, stopWebcam, startMicrophone, stopMicrophone } from '../engine/engine.svelte';
  import { apiView } from '../plugins/api.svelte';

  const cam = $derived(live.webcam?.state ?? 'off');
  const mic = $derived(live.audio?.state ?? 'off');
  function toggleCam() {
    if (cam === 'running' || cam === 'starting') {
      tracking.webcamEnabled = false;
      stopWebcam();
    } else {
      tracking.webcamEnabled = true;
      startWebcam();
    }
  }
  function toggleMic() {
    if (mic === 'running') {
      tracking.audio.enabled = false;
      stopMicrophone();
    } else {
      tracking.audio.enabled = true;
      startMicrophone();
    }
  }
  const cls = (s: string) => (s === 'running' ? 'ok' : s === 'error' ? 'err' : s === 'starting' ? 'warn' : '');
</script>

<header class="top">
  <div class="scenes">
    {#each scenes.list as s (s.id)}
      <button class="scene" class:active={scenes.activeId === s.id} style="--c:{s.color}" onclick={() => switchScene(s.id)} title={s.hotkey ? `Hotkey: ${s.hotkey}` : ''}>
        <i></i>{s.name}
      </button>
    {/each}
  </div>
  <div class="status">
    {#if live.loading}<span class="chip warn"><span class="dot"></span>Loading {live.loading}…</span>{/if}
    <button class="chip {cls(cam)}" onclick={toggleCam} title={live.webcam?.error || 'Webcam tracking — click to toggle'}>
      <Camera size={13} />{cam === 'running' ? (live.webcam?.faceFound ? `${live.webcam.trackFps} fps` : 'No face') : cam === 'error' ? 'Camera error' : cam === 'starting' ? 'Starting' : 'Camera off'}
    </button>
    <button class="chip {cls(mic)}" onclick={toggleMic} title={live.audio?.error || 'Microphone lipsync — click to toggle'}>
      <Mic size={13} />{#if mic === 'running'}<span class="lvl"><i style="width:{Math.round((live.audio?.volume ?? 0) * 100)}%"></i></span>{:else}{mic === 'error' ? 'Mic error' : 'Mic off'}{/if}
    </button>
    {#if tracking.phone.enabled}
      <span class="chip {live.phone === 'connected' ? 'ok' : 'warn'}"><Smartphone size={13} />{live.phone}</span>
    {/if}
    <span class="chip {live.outputClients ? 'ok' : ''}" title="OBS browser sources connected"><MonitorUp size={13} />{live.outputClients ? `OBS ×${live.outputClients}` : 'OBS'}</span>
    {#if settings.api.enabled && settings.theme.advanced}
      <span class="chip {apiView.running ? (apiView.sessions.length ? 'ok' : '') : 'err'}" title={apiView.error || 'Plugin API'}><Plug size={13} />{apiView.sessions.length}</span>
    {/if}
    {#if settings.theme.advanced}<span class="chip" title="Render frame rate"><Gauge size={13} />{live.fps}</span>{/if}
    <button class="btn sm {ui.editLayout ? 'on' : ''}" onclick={() => (ui.editLayout = !ui.editLayout)} title="Drag the model and items on the stage; scroll to zoom, Shift+scroll to rotate">
      <Move size={14} />{ui.editLayout ? 'Done' : 'Arrange'}
    </button>
  </div>
</header>

<style>
  .top {
    height: 52px;
    flex: none;
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 0 14px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-2);
  }
  .scenes {
    flex: 1;
    display: flex;
    gap: 6px;
    overflow-x: auto;
    min-width: 0;
    scrollbar-width: none;
  }
  .scene {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 30px;
    padding: 0 12px;
    border-radius: 9px;
    border: 1px solid var(--line);
    background: transparent;
    color: var(--text-2);
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .scene i {
    width: 8px;
    height: 8px;
    border-radius: 3px;
    background: var(--c);
    opacity: 0.7;
  }
  .scene:hover {
    background: rgba(255, 255, 255, 0.04);
  }
  .scene.active {
    color: var(--text);
    background: var(--raised-2);
    border-color: var(--line-2);
  }
  .scene.active i {
    opacity: 1;
    box-shadow: 0 0 10px var(--c);
  }
  .status {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  button.chip {
    cursor: pointer;
  }
  .chip.ok {
    color: var(--ok);
  }
  .chip.err {
    color: var(--err);
  }
  .chip.warn {
    color: var(--warn);
  }
  .lvl {
    width: 36px;
    height: 5px;
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.1);
    overflow: hidden;
  }
  .lvl i {
    display: block;
    height: 100%;
    background: var(--ok);
    transition: width 0.1s linear;
  }
</style>
