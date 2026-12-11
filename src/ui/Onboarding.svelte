<script lang="ts">
  import { onMount } from 'svelte';
  import { Cpu, Camera, ScanFace, Box, Mic, MonitorUp, Keyboard, Check, Copy, Wand2 } from '@lucide/svelte';
  import { settings, tracking, ui, hotkeys, toast } from '../state/app.svelte';
  import { live, startWebcam, calibrate, startMicrophone, applyPerformanceProfile, setExpression } from '../engine/engine.svelte';
  import { WebcamTracker } from '../tracking/webcam';
  import { Lipsync } from '../audio/lipsync';
  import { importModelDialog } from './modelImport';
  import { ipc, isTauri } from '../lib/ipc';
  import { uid } from '../lib/math';
  import CameraPreview from './CameraPreview.svelte';

  const steps = [
    { id: 'hw', label: 'Hardware', icon: Cpu },
    { id: 'camera', label: 'Camera', icon: Camera },
    { id: 'calibrate', label: 'Calibrate', icon: ScanFace },
    { id: 'model', label: 'Model', icon: Box },
    { id: 'mouth', label: 'Mouth & expressions', icon: Mic },
    { id: 'output', label: 'Streaming', icon: MonitorUp },
    { id: 'hotkeys', label: 'Hotkeys', icon: Keyboard },
  ];
  let step = $state(0);
  let cameras = $state<MediaDeviceInfo[]>([]);
  let mics = $state<MediaDeviceInfo[]>([]);
  let gpu = $state('');
  let ram = $state(0);
  let calibrated = $state<Record<string, boolean>>({});
  let copied = $state(false);

  onMount(async () => {
    cameras = await WebcamTracker.listCameras().catch(() => []);
    mics = await Lipsync.listMicrophones().catch(() => []);
    const gl = document.createElement('canvas').getContext('webgl2');
    const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
    gpu = dbg ? String(gl!.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'Unknown GPU';
    if (isTauri) ram = Math.round((await ipc.sysStats()).totalMemoryMb / 1024);
    // device labels need camera/mic permission; ask once (Windows/WebView2 shows the prompt)
    const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).catch(() => null);
    probe?.getTracks().forEach((t) => t.stop());
    cameras = await WebcamTracker.listCameras().catch(() => []);
    mics = await Lipsync.listMicrophones().catch(() => []);
  });

  const integrated = $derived(/intel|uhd|iris|vega \d|radeon\(tm\) graphics|microsoft basic/i.test(gpu));
  const cores = navigator.hardwareConcurrency || 4;
  const recommended = $derived(integrated || cores <= 4 ? 'low' : 'balanced');

  async function oneClick() {
    applyPerformanceProfile(recommended as 'low' | 'balanced');
    if (cameras[0]) tracking.camera.deviceId = cameras[0].deviceId;
    tracking.webcamEnabled = true;
    tracking.audio.enabled = mics.length > 0;
    if (mics[0]) tracking.audio.deviceId = mics[0].deviceId;
    await startWebcam();
    if (tracking.audio.enabled) startMicrophone();
    toast('success', 'Recommended setup applied', `${recommended === 'low' ? 'Low-power' : 'Balanced'} profile, first camera and microphone.`);
    step = 2;
  }

  function finish() {
    settings.onboarded = true;
    ui.onboarding = false;
  }

  function createDefaultHotkeys() {
    let n = 1;
    for (const e of live.expressions.slice(0, 9)) {
      hotkeys.list.push({ id: uid('h'), name: e, keys: `Ctrl+Shift+${n++}`, mode: 'toggle', actions: [{ type: 'expression', name: e, mode: 'toggle' }], enabled: true, modelId: live.model?.id ?? '' });
    }
    hotkeys.list.push({ id: uid('h'), name: 'Clear expressions', keys: 'Ctrl+Shift+0', mode: 'press', actions: [{ type: 'clearExpressions' }], enabled: true, modelId: '' });
    hotkeys.list.push({ id: uid('h'), name: 'Recalibrate', keys: 'Ctrl+Shift+C', mode: 'press', actions: [{ type: 'calibrate' }], enabled: true, modelId: '' });
    toast('success', 'Hotkeys created', 'Ctrl+Shift+1…9 toggle expressions, Ctrl+Shift+0 clears, Ctrl+Shift+C recalibrates.');
  }

  async function doCal(s: 'neutral' | 'eyesClosed' | 'mouthOpen') {
    if (await calibrate(s)) calibrated[s] = true;
  }
</script>

<div class="wizard-bg">
  <div class="wizard fade-in">
    <aside>
      <div class="title"><Wand2 size={18} /> Setup</div>
      {#each steps as s, i (s.id)}
        <button class="step" class:active={i === step} class:done={i < step} onclick={() => (step = i)}>
          <span class="num">{#if i < step}<Check size={13} />{:else}{i + 1}{/if}</span>{s.label}
        </button>
      {/each}
      <div class="grow"></div>
      <button class="btn ghost sm" onclick={finish}>Skip setup</button>
    </aside>
    <main>
      {#if step === 0}
        <h1>Welcome to Garden View Studio</h1>
        <p class="dim">Let's get your avatar on stream in a few minutes. Everything runs locally — your camera image never leaves this computer.</p>
        <div class="grid2">
          <div class="card flat"><h4>Graphics</h4><p>{gpu || 'Detecting…'}</p></div>
          <div class="card flat"><h4>Processor</h4><p>{cores} threads{ram ? ` · ${ram} GB RAM` : ''}</p></div>
          <div class="card flat"><h4>Cameras</h4><p>{cameras.length ? cameras.map((c) => c.label || 'Camera').join(', ') : 'None found'}</p></div>
          <div class="card flat"><h4>Microphones</h4><p>{mics.length ? `${mics.length} found` : 'None found'}</p></div>
        </div>
        <div class="card reco">
          <div class="grow">
            <h3>Recommended setup</h3>
            <p class="muted small">{recommended === 'low' ? 'Low-power profile (integrated graphics or few CPU cores detected)' : 'Balanced profile at 60 fps'}, first camera and microphone, tracking on.</p>
          </div>
          <button class="btn primary" onclick={oneClick}>Use recommended</button>
        </div>
      {:else if step === 1}
        <h1>Camera</h1>
        <p class="dim">Pick the camera facing you. A 720p camera at 30 fps is plenty; good lighting matters more than resolution.</p>
        <div class="field"><label for="ob-cam">Camera</label>
          <select id="ob-cam" class="input" bind:value={tracking.camera.deviceId}>{#each cameras as c (c.deviceId)}<option value={c.deviceId}>{c.label || 'Camera'}</option>{/each}</select>
        </div>
        <div class="row"><button class="btn primary" onclick={() => { tracking.webcamEnabled = true; startWebcam(); }}>{live.webcam?.state === 'running' ? 'Restart tracking' : 'Start tracking'}</button>
          <span class="chip {live.webcam?.faceFound ? 'ok' : live.webcam?.state === 'error' ? 'err' : 'warn'}"><span class="dot"></span>{live.webcam?.state === 'running' ? (live.webcam.faceFound ? 'Face detected' : 'Looking for your face…') : live.webcam?.state ?? 'off'}</span>
        </div>
        {#if live.webcam?.error}<p class="err">{live.webcam.error}</p>{/if}
        <CameraPreview height={240} />
        {#each live.webcam?.advice ?? [] as a (a)}<p class="hint">• {a}</p>{/each}
      {:else if step === 2}
        <h1>Calibrate your face</h1>
        <p class="dim">Calibration teaches Garden View Studio your neutral pose and your face's range, which removes most "my model is always looking up / eyes never close" problems.</p>
        <div class="cal">
          <button class="btn {calibrated.neutral ? 'on' : 'primary'}" onclick={() => doCal('neutral')} disabled={!!live.calibrating}>1 · Neutral face {#if calibrated.neutral}<Check size={14} />{/if}</button>
          <button class="btn {calibrated.eyesClosed ? 'on' : ''}" onclick={() => doCal('eyesClosed')} disabled={!!live.calibrating}>2 · Eyes closed {#if calibrated.eyesClosed}<Check size={14} />{/if}</button>
          <button class="btn {calibrated.mouthOpen ? 'on' : ''}" onclick={() => doCal('mouthOpen')} disabled={!!live.calibrating}>3 · Mouth open {#if calibrated.mouthOpen}<Check size={14} />{/if}</button>
        </div>
        <p class="hint">Each step records about 2 seconds. Only step 1 is required. You can recalibrate any time from Tracking or with a hotkey.</p>
      {:else if step === 3}
        <h1>Your model</h1>
        <p class="dim">Import a Live2D model folder (with a <span class="mono">.model3.json</span>) or a <span class="mono">.vrm</span> avatar. Garden View Studio checks it, explains any problems, and connects tracking automatically.</p>
        <div class="row">
          <button class="btn primary" onclick={() => importModelDialog('folder')}>Import folder</button>
          <button class="btn" onclick={() => importModelDialog('file')}>Import file (.vrm)</button>
        </div>
        {#if live.model}<div class="card flat row"><Check size={16} /> <b>{live.model.name}</b> loaded · {live.params.length} parameters</div>{/if}
        {#if !live.coreInstalled}
          <div class="card flat"><h3>Live2D needs Cubism Core</h3><p class="muted small">Live2D's runtime is licensed separately and can't be bundled. Download the Cubism SDK for Web from live2d.com, then in Models choose <b>Install Cubism Core</b> and pick <span class="mono">Core/live2dcubismcore.min.js</span>. VRM models work without it.</p><button class="btn sm" onclick={() => (ui.page = 'models')}>Open Models</button></div>
        {/if}
      {:else if step === 4}
        <h1>Mouth & expressions</h1>
        <p class="dim">Microphone lipsync opens the mouth when you speak, combined with the camera. A noise gate keeps background noise from moving it.</p>
        <div class="field"><label for="ob-mic">Microphone</label>
          <select id="ob-mic" class="input" bind:value={tracking.audio.deviceId}>{#each mics as m (m.deviceId)}<option value={m.deviceId}>{m.label || 'Microphone'}</option>{/each}</select>
        </div>
        <div class="row"><button class="btn" onclick={() => { tracking.audio.enabled = true; startMicrophone(); }}>{live.audio?.state === 'running' ? 'Restart microphone' : 'Start microphone'}</button>
          <div class="meter grow"><i style="width:{Math.round((live.audio?.volume ?? 0) * 100)}%"></i></div>
        </div>
        <p class="hint">Say something: the bar should move while you talk and stay empty when you're silent. Adjust the gate in Tracking → Microphone if needed.</p>
        {#if live.expressions.length}
          <h4>Try an expression</h4>
          <div class="row wrap">{#each live.expressions.slice(0, 10) as e (e)}<button class="btn sm {live.activeExpressions.includes(e) ? 'on' : ''}" onclick={() => setExpression(e, !live.activeExpressions.includes(e))}>{e}</button>{/each}</div>
        {/if}
      {:else if step === 5}
        <h1>Stream output</h1>
        <p class="dim">The cleanest way into OBS or Streamlabs is a <b>Browser Source</b>: perfect transparency, no plugin, no chroma key.</p>
        <ol class="dim steps">
          <li>In OBS: Sources → <b>+</b> → <b>Browser</b>.</li>
          <li>Paste this URL and set width/height to {settings.output.width}×{settings.output.height}.</li>
          <li>Tick nothing else; Garden View Studio keeps the background transparent.</li>
        </ol>
        <div class="row"><input class="input mono" readonly value={live.outputUrl} /><button class="btn" onclick={() => { navigator.clipboard.writeText(live.outputUrl); copied = true; }}><Copy size={14} />{copied ? 'Copied' : 'Copy'}</button></div>
        <p class="hint">More options (resolution, frame rate, chroma key, transparent window) are on the Stream output page.</p>
      {:else}
        <h1>Hotkeys</h1>
        <p class="dim">Hotkeys work while you're in a game. Each can run several actions — e.g. an expression plus a prop plus an animation. Toggle mode switches on/off, Hold mode is active only while held.</p>
        <button class="btn" onclick={createDefaultHotkeys} disabled={!live.model}>Create starter hotkeys for this model</button>
        <p class="hint">Edit them any time in Hotkeys — conflicts with other apps are detected automatically.</p>
      {/if}
      <div class="grow"></div>
      <footer>
        <button class="btn ghost" disabled={step === 0} onclick={() => step--}>Back</button>
        <div class="grow"></div>
        {#if step < steps.length - 1}<button class="btn primary" onclick={() => step++}>Next</button>{:else}<button class="btn primary" onclick={finish}>Finish</button>{/if}
      </footer>
    </main>
  </div>
</div>

<style>
  .wizard-bg {
    position: fixed;
    inset: 0;
    z-index: 90;
    background: rgba(4, 4, 10, 0.7);
    backdrop-filter: blur(8px);
    display: grid;
    place-items: center;
  }
  .wizard {
    width: min(980px, calc(100vw - 48px));
    height: min(640px, calc(100vh - 48px));
    display: flex;
    background: var(--panel);
    border: 1px solid var(--line-2);
    border-radius: 22px;
    overflow: hidden;
    box-shadow: 0 40px 100px rgba(0, 0, 0, 0.6);
  }
  aside {
    width: 230px;
    padding: 20px 14px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    background: var(--bg-2);
    border-right: 1px solid var(--line);
  }
  .title {
    display: flex;
    gap: 8px;
    align-items: center;
    font-weight: 700;
    padding: 0 8px 14px;
  }
  .step {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 36px;
    padding: 0 8px;
    border: 0;
    border-radius: 9px;
    background: transparent;
    color: var(--text-2);
    font-weight: 550;
    cursor: pointer;
    text-align: left;
  }
  .step.active {
    background: var(--accent-soft);
    color: var(--text);
  }
  .num {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-size: 0.8em;
    font-weight: 700;
    background: var(--raised-2);
  }
  .step.done .num {
    background: var(--ok);
    color: #062;
  }
  .step.active .num {
    background: var(--accent);
    color: #0b0a14;
  }
  main {
    flex: 1;
    padding: 28px 32px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    overflow: auto;
  }
  .grow {
    flex: 1;
  }
  footer {
    display: flex;
    gap: 8px;
  }
  .reco {
    display: flex;
    align-items: center;
    gap: 16px;
    border-color: var(--accent-line);
    background: linear-gradient(135deg, var(--accent-soft), transparent);
  }
  .cal {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .err {
    color: var(--err);
  }
  .steps {
    margin: 0;
    padding-left: 20px;
    line-height: 1.8;
  }
</style>
