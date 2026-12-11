<script lang="ts">
  import { Camera, CameraOff, Mic, MicOff, ScanFace, Move, RotateCcw, Smile, Video, Image, Plus, X, Maximize } from '@lucide/svelte';
  import { live, startWebcam, stopWebcam, startMicrophone, stopMicrophone, calibrate, setExpression, exprLabel, goToShot, saveShot, moveCamera } from '../engine/engine.svelte';
  import { tracking, ui, profile, settings, activeScene } from '../state/app.svelte';
  import { defaultTransform } from '../models/adapter';
  import BackdropPicker from './BackdropPicker.svelte';
  import Toggle from './controls/Toggle.svelte';

  let pop = $state<'' | 'expr' | 'camera' | 'backdrop'>('');
  const cam = $derived(live.webcam?.state === 'running' || live.webcam?.state === 'starting');
  const mic = $derived(live.audio?.state === 'running');
  const sc = $derived(activeScene());

  function toggleCam() {
    tracking.webcamEnabled = !cam;
    if (cam) stopWebcam();
    else startWebcam();
  }
  function toggleMic() {
    tracking.audio.enabled = !mic;
    if (mic) stopMicrophone();
    else startMicrophone();
  }
  function toggle(p: typeof pop) {
    pop = pop === p ? '' : p;
    ui.cameraEdit = pop === 'camera';
    if (pop === 'camera') ui.editLayout = false;
  }
  function addShot() {
    const n = (sc?.shots?.length ?? 0) + 1;
    saveShot(n === 1 ? 'Close-up' : n === 2 ? 'Wide' : `Shot ${n}`);
  }
</script>

<div class="bar fade-in" role="toolbar" aria-label="Stage controls">
  {#if live.model}
    <button class="tb" class:on={cam} class:err={live.webcam?.state === 'error'} title={live.webcam?.error || (cam ? 'Turn camera tracking off' : 'Turn camera tracking on')} onclick={toggleCam}>
      {#if cam}<Camera size={17} />{:else}<CameraOff size={17} />{/if}
    </button>
    <button class="tb" class:on={mic} class:err={live.audio?.state === 'error'} title={live.audio?.error || (mic ? 'Turn microphone off' : 'Turn microphone on')} onclick={toggleMic}>
      {#if mic}<Mic size={17} />{:else}<MicOff size={17} />{/if}
    </button>
    <button class="tb" title="Recalibrate: look straight ahead with a relaxed face" disabled={!cam || !!live.calibrating} onclick={() => calibrate('neutral')}><ScanFace size={17} /></button>
    <span class="sep"></span>
    {#if live.expressions.length}
      <button class="tb" class:on={pop === 'expr' || live.activeExpressions.length > 0} title="Expressions" onclick={() => toggle('expr')}><Smile size={17} /></button>
    {/if}
    <button class="tb" class:on={ui.editLayout} title="Arrange: drag the avatar and props, scroll to zoom the avatar" onclick={() => { ui.editLayout = !ui.editLayout; if (ui.editLayout) { pop = ''; ui.cameraEdit = false; } }}><Move size={17} /></button>
    <button class="tb" title="Reset avatar position" onclick={() => profile.current && Object.assign(profile.current.transform, defaultTransform())}><RotateCcw size={17} /></button>
    <span class="sep"></span>
  {/if}
  <button class="tb" class:on={pop === 'camera'} title="Stream camera: choose what viewers see" onclick={() => toggle('camera')}><Video size={17} /></button>
  <button class="tb" class:on={pop === 'backdrop'} title="Backdrop" onclick={() => toggle('backdrop')}><Image size={17} /></button>

  {#if pop === 'expr'}
    <div class="pop fade-in">
      <div class="chips">
        {#each live.expressions as e (e)}
          <button class="chipbtn" class:on={live.activeExpressions.includes(e)} title={e} onclick={() => setExpression(e, !live.activeExpressions.includes(e))}>{exprLabel(e)}</button>
        {/each}
      </div>
    </div>
  {:else if pop === 'camera'}
    <div class="pop fade-in">
      <div class="head"><b>Stream camera</b><span class="muted small">Drag the frame to move it, drag its corner or scroll to zoom. Props outside the frame stay hidden from viewers.</span></div>
      {#if sc}
        <div class="shots">
          <button class="shot" onclick={() => moveCamera({ x: 0, y: 0, zoom: 1 })}><Maximize size={13} /> Whole set</button>
          {#each sc.shots ?? [] as s (s.id)}
            <span class="shot-wrap">
              <button class="shot" onclick={() => goToShot(s.id)}>{s.name}</button>
              <button class="x" aria-label="Delete shot" onclick={() => sc.shots && sc.shots.splice(sc.shots.indexOf(s), 1)}><X size={11} /></button>
            </span>
          {/each}
          <button class="shot add" onclick={addShot} title="Save the current camera view as a shot"><Plus size={13} /> Save shot</button>
        </div>
        {#if sc.shots?.length}
          <div class="names">
            {#each sc.shots as s (s.id)}<input class="input" bind:value={s.name} aria-label="Shot name" />{/each}
          </div>
          <p class="muted small">Switch shots from hotkeys or automation with the "Camera shot" action.</p>
        {/if}
      {/if}
      <Toggle bind:checked={settings.theme.offstage} label="Show off-camera area" hint="Room around the frame to park props you can pull in later." />
    </div>
  {:else if pop === 'backdrop'}
    <div class="pop fade-in"><BackdropPicker /></div>
  {/if}
</div>

<style>
  .bar {
    position: absolute;
    left: 50%;
    bottom: 16px;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px;
    border-radius: 999px;
    background: color-mix(in oklab, var(--raised) 80%, transparent);
    border: 1px solid var(--line-2);
    backdrop-filter: blur(14px);
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
    z-index: 6;
  }
  .tb {
    width: 38px;
    height: 38px;
    border-radius: 50%;
    border: 0;
    display: grid;
    place-items: center;
    background: transparent;
    color: var(--text-2);
    cursor: pointer;
    transition: background 0.15s, color 0.15s, transform 0.1s;
  }
  .tb:hover {
    background: rgba(255, 255, 255, 0.08);
    color: var(--text);
  }
  .tb:active {
    transform: scale(0.94);
  }
  .tb:disabled {
    opacity: 0.35;
    pointer-events: none;
  }
  .tb.on {
    background: var(--accent);
    color: #1a0b11;
  }
  .tb.err {
    background: color-mix(in oklab, var(--err) 25%, transparent);
    color: var(--err);
  }
  .sep {
    width: 1px;
    height: 22px;
    background: var(--line-2);
    margin: 0 4px;
  }
  .pop {
    position: absolute;
    bottom: 58px;
    left: 50%;
    transform: translateX(-50%);
    min-width: 320px;
    max-width: 380px;
    max-height: 60vh;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    border-radius: 18px;
    background: var(--raised);
    border: 1px solid var(--line-2);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
  }
  .head {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .chips,
  .shots {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chipbtn,
  .shot {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 11px;
    border-radius: 999px;
    border: 1px solid var(--line-2);
    background: var(--bg-2);
    color: var(--text-2);
    cursor: pointer;
    font-weight: 600;
  }
  .chipbtn.on {
    background: var(--accent-soft);
    border-color: var(--accent-line);
    color: var(--text);
  }
  .shot:hover {
    color: var(--text);
    border-color: var(--accent-line);
  }
  .shot.add {
    border-style: dashed;
  }
  .shot-wrap {
    position: relative;
    display: inline-flex;
  }
  .x {
    position: absolute;
    top: -5px;
    right: -5px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 0;
    display: none;
    place-items: center;
    background: var(--raised-2);
    color: var(--text-2);
    cursor: pointer;
    padding: 0;
  }
  .shot-wrap:hover .x {
    display: grid;
  }
  .names {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
</style>
