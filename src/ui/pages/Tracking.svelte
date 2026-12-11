<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { save, open } from '@tauri-apps/plugin-dialog';
  import { Play, Square, RotateCcw, Circle, Upload, Download, Smartphone } from '@lucide/svelte';
  import Segmented from '../controls/Segmented.svelte';
  import Slider from '../controls/Slider.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import CameraPreview from '../CameraPreview.svelte';
  import { tracking, toast } from '../../state/app.svelte';
  import { live, startWebcam, stopWebcam, calibrate, resetCalibration, startMicrophone, stopMicrophone, updateAudioSettings, setMicGain, startPhone, stopPhone, startRecording, stopRecording, playRecording, stopReplay } from '../../engine/engine.svelte';
  import { WebcamTracker } from '../../tracking/webcam';
  import { Lipsync } from '../../audio/lipsync';
  import { INPUTS } from '../../tracking/params';
  import { PROVIDER_LABEL, type ProviderId } from '../../engine/inputs';
  import { ipc } from '../../lib/ipc';

  let tab = $state<'webcam' | 'calibrate' | 'mic' | 'phone' | 'sources' | 'lab'>('webcam');
  let cameras = $state<MediaDeviceInfo[]>([]);
  let mics = $state<MediaDeviceInfo[]>([]);
  const RES = [
    { v: '640x480', l: '640 × 480' },
    { v: '1280x720', l: '1280 × 720 (recommended)' },
    { v: '1920x1080', l: '1920 × 1080' },
  ];
  let res = $state(`${tracking.camera.width}x${tracking.camera.height}`);

  onMount(async () => {
    live.wantInputs++;
    cameras = await WebcamTracker.listCameras().catch(() => []);
    mics = await Lipsync.listMicrophones().catch(() => []);
  });
  onDestroy(() => live.wantInputs--);

  function setRes(v: string) {
    const [w, h] = v.split('x').map(Number);
    tracking.camera.width = w;
    tracking.camera.height = h;
  }
  const w = $derived(live.webcam);
  const a = $derived(live.audio);
  const dbToPct = (db: number) => Math.max(0, Math.min(100, ((db + 90) / 90) * 100));

  const MAIN = ['FaceAngleX', 'FaceAngleY', 'FaceAngleZ', 'FacePositionX', 'EyeOpenLeft', 'EyeOpenRight', 'EyeLeftX', 'EyeLeftY', 'BrowLeftY', 'BrowRightY', 'MouthOpen', 'MouthSmile', 'CheekPuff', 'TongueOut', 'VoiceVolume'];
  const PROVIDERS: (ProviderId | '')[] = ['', 'webcam', 'phone', 'plugin', 'audio', 'mouse', 'auto'];
  let labGroup = $state<string>('Face');

  async function saveRecording() {
    const r = stopRecording();
    const p = await save({ title: 'Save tracking recording', defaultPath: `tracking-${Date.now()}.vriodrec.json`, filters: [{ name: 'Garden View Studio recording', extensions: ['json'] }] });
    if (!p) return;
    await ipc.writeTextFile(p, JSON.stringify(r));
    toast('success', 'Recording saved', `${r.frames.length} frames.`);
  }
  async function loadRecording() {
    const p = await open({ title: 'Open tracking recording', filters: [{ name: 'Garden View Studio recording', extensions: ['json'] }] });
    if (!p || Array.isArray(p)) return;
    try {
      playRecording(JSON.parse(await ipc.readTextFile(p)));
    } catch (e) {
      toast('error', 'Could not play recording', String(e));
    }
  }
</script>

<div><h1>Tracking</h1><p class="muted">Camera, phone and microphone. All processing happens on this computer; nothing is recorded or uploaded.</p></div>
<Segmented bind:value={tab} options={[{ value: 'webcam', label: 'Webcam' }, { value: 'calibrate', label: 'Calibration' }, { value: 'mic', label: 'Microphone' }, { value: 'phone', label: 'Phone' }, { value: 'sources', label: 'Sources' }, { value: 'lab', label: 'Tracking lab' }]} />

{#if tab === 'webcam'}
  <div class="card section">
    <div class="row">
      <h3 class="grow">Webcam tracking</h3>
      <span class="chip {w?.state === 'running' ? 'ok' : w?.state === 'error' ? 'err' : ''}"><span class="dot"></span>{w?.state ?? 'off'}{w?.delegate ? ` · ${w.delegate}` : ''}</span>
      {#if w?.state === 'running' || w?.state === 'starting'}
        <button class="btn sm" onclick={() => startWebcam()}><RotateCcw size={13} /> Restart</button>
        <button class="btn sm" onclick={() => { tracking.webcamEnabled = false; stopWebcam(); }}><Square size={13} /> Stop</button>
      {:else}
        <button class="btn sm primary" onclick={() => { tracking.webcamEnabled = true; startWebcam(); }}><Play size={13} /> Start</button>
      {/if}
    </div>
    {#if w?.error}<div class="errbox">{w.error}</div>{/if}
    <CameraPreview height={230} />
    <div class="grid2">
      <div class="field"><label for="cam">Camera</label>
        <select id="cam" class="input" bind:value={tracking.camera.deviceId}>
          <option value="">System default</option>
          {#each cameras as c (c.deviceId)}<option value={c.deviceId}>{c.label || 'Camera'}</option>{/each}
        </select>
      </div>
      <div class="field"><label for="res">Resolution</label>
        <select id="res" class="input" bind:value={res} onchange={() => setRes(res)}>{#each RES as r (r.v)}<option value={r.v}>{r.l}</option>{/each}</select>
      </div>
      <div class="field"><label for="fps">Camera frame rate</label>
        <select id="fps" class="input" bind:value={tracking.camera.fps}><option value={30}>30 fps</option><option value={60}>60 fps</option></select>
      </div>
      <div class="field"><label for="tfps">Tracking rate</label>
        <select id="tfps" class="input" bind:value={tracking.camera.trackFps}><option value={15}>15 / s (lightest)</option><option value={20}>20 / s</option><option value={30}>30 / s</option><option value={60}>60 / s (needs 60 fps camera)</option></select>
      </div>
    </div>
    <Toggle bind:checked={tracking.camera.gpu} label="GPU acceleration" hint="Runs the face model on the graphics card. Turn off if tracking crashes on old drivers." />
    <Slider label="Face detection confidence" bind:value={tracking.camera.detectConfidence} min={0.2} max={0.9} step={0.05} hint="Lower finds faces in poor light but may detect faces that aren't there." />
    <Slider label="Tracking confidence" bind:value={tracking.camera.trackingConfidence} min={0.2} max={0.9} step={0.05} />
    <Slider label="Return to neutral when face is lost" bind:value={tracking.camera.lostFaceReturn} min={0.2} max={4} step={0.1} format={(v) => v.toFixed(1) + ' s'} />
    <p class="hint">Camera changes apply when you press Restart.</p>
  </div>
  {#if w?.state === 'running'}
    <div class="card section">
      <h3>Diagnostics</h3>
      <div class="diag">
        <div><span>Camera</span><b>{w.resolution}</b></div>
        <div><span>Camera fps</span><b>{w.cameraFps}</b></div>
        <div><span>Tracking fps</span><b>{w.trackFps}</b></div>
        <div><span>Inference</span><b>{w.inferenceMs.toFixed(1)} ms</b></div>
        <div><span>Latency</span><b>{w.latencyMs.toFixed(0)} ms</b></div>
        <div><span>Brightness</span><b>{Math.round(w.brightness * 100)}%</b></div>
        <div><span>Face size</span><b>{Math.round(w.faceSize * 100)}%</b></div>
        <div><span>Face</span><b class={w.faceFound ? 'ok' : 'bad'}>{w.faceFound ? 'Found' : 'Lost'}</b></div>
      </div>
      {#if w.advice.length}{#each w.advice as ad (ad)}<p class="advice">• {ad}</p>{/each}{:else}<p class="ok small">Camera setup looks good.</p>{/if}
    </div>
  {/if}
{:else if tab === 'calibrate'}
  <div class="card section">
    <h3>Guided calibration</h3>
    <p class="hint">Each step records ~2 s while you hold the pose. Neutral sets the centre of every axis; the others set your eye and mouth range.</p>
    <div class="row wrap">
      <button class="btn primary" disabled={!!live.calibrating} onclick={() => calibrate('neutral')}>Neutral face</button>
      <button class="btn" disabled={!!live.calibrating} onclick={() => calibrate('eyesClosed')}>Eyes closed</button>
      <button class="btn" disabled={!!live.calibrating} onclick={() => calibrate('mouthOpen')}>Mouth wide open</button>
      <button class="btn ghost" onclick={() => resetCalibration()}><RotateCcw size={13} /> Reset</button>
    </div>
    <div class="diag">
      <div><span>Neutral yaw / pitch / roll</span><b>{tracking.calibration.yaw.toFixed(1)}° / {tracking.calibration.pitch.toFixed(1)}° / {tracking.calibration.roll.toFixed(1)}°</b></div>
      <div><span>Eye open L / R</span><b>{tracking.calibration.eyeOpenL.toFixed(2)} / {tracking.calibration.eyeOpenR.toFixed(2)}</b></div>
      <div><span>Eye closed L / R</span><b>{tracking.calibration.eyeClosedL.toFixed(2)} / {tracking.calibration.eyeClosedR.toFixed(2)}</b></div>
      <div><span>Mouth max</span><b>{tracking.calibration.mouthMax.toFixed(2)}</b></div>
    </div>
  </div>
  <div class="card section">
    <h3>Response</h3>
    <Toggle bind:checked={tracking.solver.mirror} label="Mirror" hint="Move like a mirror image (recommended). Turn off to move like someone facing you." />
    <Toggle bind:checked={tracking.solver.linkEyes} label="Link eyes" hint="Both eyes blink together, except clear winks. Removes uneven-eye flicker." />
    {#if tracking.solver.linkEyes}<Slider label="Wink threshold" bind:value={tracking.solver.winkThreshold} min={0.1} max={0.8} step={0.05} />{/if}
    <Slider label="Eye sensitivity" bind:value={tracking.solver.eyeSensitivity} min={0.5} max={2} step={0.05} format={(v) => v.toFixed(2) + '×'} />
    <Slider label="Gaze sensitivity" bind:value={tracking.solver.gazeSensitivity} min={0.3} max={3} step={0.05} format={(v) => v.toFixed(2) + '×'} />
    <Slider label="Mouth sensitivity" bind:value={tracking.solver.mouthSensitivity} min={0.5} max={2.5} step={0.05} format={(v) => v.toFixed(2) + '×'} />
    <Slider label="Eyebrow sensitivity" bind:value={tracking.solver.browSensitivity} min={0.3} max={3} step={0.05} format={(v) => v.toFixed(2) + '×'} />
    <div class="grid3">
      <Toggle bind:checked={tracking.solver.invertX} label="Invert turn" />
      <Toggle bind:checked={tracking.solver.invertY} label="Invert nod" />
      <Toggle bind:checked={tracking.solver.invertZ} label="Invert tilt" />
    </div>
    <Toggle bind:checked={tracking.solver.swapEyes} label="Swap left/right eyes" hint="If the wrong eye winks, turn this on." />
    <p class="hint">Per-parameter smoothing, dead zones and curves are in Parameters.</p>
  </div>
{:else if tab === 'mic'}
  <div class="card section">
    <div class="row">
      <h3 class="grow">Microphone lipsync</h3>
      <span class="chip {a?.state === 'running' ? 'ok' : a?.state === 'error' ? 'err' : ''}"><span class="dot"></span>{a?.state ?? 'off'}</span>
      {#if a?.state === 'running'}<button class="btn sm" onclick={() => { tracking.audio.enabled = false; stopMicrophone(); }}><Square size={13} /> Stop</button>
      {:else}<button class="btn sm primary" onclick={() => { tracking.audio.enabled = true; startMicrophone(); }}><Play size={13} /> Start</button>{/if}
    </div>
    {#if a?.error}<div class="errbox">{a.error}</div>{/if}
    <div class="field"><label for="mic">Microphone</label>
      <select id="mic" class="input" bind:value={tracking.audio.deviceId}><option value="">System default</option>{#each mics as m (m.deviceId)}<option value={m.deviceId}>{m.label || 'Microphone'}</option>{/each}</select>
    </div>
    <div class="levels">
      <div class="lvl"><i style="width:{dbToPct(a?.levelDb ?? -100)}%"></i>
        <span class="mark gate" style="left:{dbToPct(tracking.audio.gateDb)}%" title="Gate"></span>
        <span class="mark floor" style="left:{dbToPct(a?.floorDb ?? -90)}%" title="Measured noise floor"></span>
      </div>
      <div class="row small muted"><span>Level {(a?.levelDb ?? -100).toFixed(0)} dB</span><span>Noise floor {(a?.floorDb ?? -90).toFixed(0)} dB</span><span class="grow"></span><span class:ok={a?.active}>{a?.active ? 'Speaking' : 'Silent'}</span></div>
      <div class="meter"><i style="width:{Math.round((a?.volume ?? 0) * 100)}%"></i></div>
    </div>
    <Slider label="Noise gate" bind:value={tracking.audio.gateDb} min={-80} max={-20} step={1} format={(v) => v + ' dB'} onchange={updateAudioSettings} hint="Sound below this level never opens the mouth. Raise it if keyboard or fan noise moves the mouth." />
    <Slider label="Gate above noise floor" bind:value={tracking.audio.floorMarginDb} min={0} max={20} step={1} format={(v) => '+' + v + ' dB'} onchange={updateAudioSettings} hint="The gate also follows your room's measured background noise automatically." />
    <Slider label="Range to fully open" bind:value={tracking.audio.rangeDb} min={8} max={50} step={1} format={(v) => v + ' dB'} onchange={updateAudioSettings} />
    <Slider label="Input gain" bind:value={tracking.audio.gain} min={0.25} max={4} step={0.05} format={(v) => v.toFixed(2) + '×'} onchange={(v) => setMicGain(v)} />
    <div class="grid2">
      <Slider label="Open speed" bind:value={tracking.audio.attack} min={0.005} max={0.2} step={0.005} format={(v) => Math.round(v * 1000) + ' ms'} onchange={updateAudioSettings} />
      <Slider label="Close speed" bind:value={tracking.audio.release} min={0.02} max={0.5} step={0.01} format={(v) => Math.round(v * 1000) + ' ms'} onchange={updateAudioSettings} />
    </div>
    <Slider label="Hold after speech" bind:value={tracking.audio.holdMs} min={0} max={500} step={10} format={(v) => v + ' ms'} onchange={updateAudioSettings} />
    <Toggle bind:checked={tracking.audio.noiseSuppression} label="Noise suppression" hint="The system's built-in noise suppression. Applies on restart." />
    <Toggle bind:checked={tracking.audio.echoCancellation} label="Echo cancellation" hint="Helps if your speakers are picked up by the mic. Applies on restart." />
    <Toggle bind:checked={tracking.audio.vowels} label="Vowel shapes (A I U E O)" hint="Approximate vowel estimate from your voice's frequency bands — not speech recognition. Map VoiceA…VoiceO to mouth shapes in Parameters." onchange={updateAudioSettings} />
    {#if tracking.audio.vowels && a?.state === 'running'}
      <div class="vowels">{#each ['A', 'I', 'U', 'E', 'O'] as v (v)}<div><b>{v}</b><div class="vbar"><i style="height:{Math.round(((a.vowels as any)[v] ?? 0) * 100)}%"></i></div></div>{/each}</div>
    {/if}
  </div>
{:else if tab === 'phone'}
  <div class="card section">
    <div class="row"><Smartphone size={18} /><h3 class="grow">Phone tracking</h3>
      <span class="chip {live.phone === 'connected' ? 'ok' : live.phone === 'waiting' ? 'warn' : ''}"><span class="dot"></span>{live.phone}</span>
    </div>
    <p class="dim small">iPhones with Face ID (and some Android apps) track faces far more precisely than webcams. Garden View Studio receives the <b>iFacialMocap</b> protocol, supported by iFacialMocap and several compatible tracking apps.</p>
    <ol class="dim small steps">
      <li>Put the phone on the same Wi-Fi network as this PC.</li>
      <li>Open the tracking app and read the IP address it shows.</li>
      <li>Enter it below and press Connect. Allow Garden View Studio through the Windows firewall if asked (UDP port 49983).</li>
    </ol>
    <div class="row"><input class="input mono" placeholder="192.168.1.23" bind:value={tracking.phone.ip} />
      {#if live.phone === 'stopped'}<button class="btn primary" onclick={() => { tracking.phone.enabled = true; startPhone(); }}>Connect</button>
      {:else}<button class="btn" onclick={() => { tracking.phone.enabled = false; stopPhone(); }}>Disconnect</button>{/if}
    </div>
    <div class="row wrap">
      <button class="btn sm" disabled={live.phone !== 'connected' || !!live.calibrating} onclick={() => calibrate('neutral', 'phone')}>Calibrate neutral</button>
      <button class="btn sm ghost" onclick={() => resetCalibration('phone')}>Reset</button>
    </div>
    <div class="grid3">
      <Toggle bind:checked={tracking.phone.solver.invertX} label="Invert turn" />
      <Toggle bind:checked={tracking.phone.solver.invertY} label="Invert nod" />
      <Toggle bind:checked={tracking.phone.solver.invertZ} label="Invert tilt" />
    </div>
    <Toggle bind:checked={tracking.phone.solver.mirror} label="Mirror" />
    <p class="hint">When both phone and webcam run, the phone wins for every input. Change that per input in Sources.</p>
  </div>
{:else if tab === 'sources'}
  <div class="card section">
    <h3>Tracking sources</h3>
    <div class="providers">
      {#each live.providers as p (p.id)}<span class="chip {p.live ? 'ok' : ''}"><span class="dot"></span>{p.label}</span>{/each}
    </div>
    <p class="hint">By default each input comes from the best live source (replay → actions → plugins → phone → webcam → microphone → mouse → automatic). Pick a fixed source to combine trackers — e.g. eyes from the phone, mouth from the webcam.</p>
    <Toggle bind:checked={tracking.mouse} label="Mouse position inputs" hint="MousePositionX/Y follow your cursor on the main monitor, even in other apps." />
    <div class="srcs">
      {#each MAIN as id (id)}
        <div class="row"><span class="mono grow">{id}</span><span class="muted small">{live.sources[id] ?? ''}</span>
          <select class="input sel" value={tracking.overrides[id] ?? ''} onchange={(e) => (tracking.overrides[id] = (e.currentTarget.value || undefined) as ProviderId | undefined)}>
            {#each PROVIDERS as p (p)}<option value={p}>{p ? PROVIDER_LABEL[p as ProviderId] : 'Automatic'}</option>{/each}
          </select>
        </div>
      {/each}
    </div>
  </div>
{:else}
  <div class="card section">
    <div class="row"><h3 class="grow">Tracking lab</h3>
      {#if live.recording}<button class="btn sm danger" onclick={saveRecording}><Square size={13} /> Stop & save ({live.recordFrames})</button>
      {:else}<button class="btn sm" onclick={startRecording}><Circle size={13} /> Record</button>{/if}
      {#if live.replaying}<button class="btn sm on" onclick={stopReplay}><Square size={13} /> Stop replay</button>
      {:else}<button class="btn sm" onclick={loadRecording}><Upload size={13} /> Replay file</button>{/if}
    </div>
    <p class="hint">Record your tracking (numbers only — never video) and replay it to tune parameters without sitting in front of the camera, or attach it to a bug report.</p>
    <Segmented bind:value={labGroup} options={['Face', 'Eyes', 'Brows', 'Mouth', 'Voice', 'Other', 'ARKit'].map((g) => ({ value: g, label: g }))} />
    <div class="bars">
      {#each INPUTS.filter((i) => i.group === labGroup) as i (i.id)}
        {@const v = live.inputs[i.id] ?? i.neutral}
        {@const bip = i.min < 0}
        {@const pct = ((v - i.min) / (i.max - i.min)) * 100}
        <div class="bar">
          <span class="mono small name" title={i.description}>{i.id}</span>
          <div class="meter bipolar">
            {#if bip}<i style="left:{Math.min(50, pct)}%;width:{Math.abs(pct - 50)}%"></i>{:else}<i style="left:0;width:{Math.max(0, Math.min(100, pct))}%"></i>{/if}
          </div>
          <span class="mono small val">{v.toFixed(2)}</span>
          <span class="muted small src">{live.sources[i.id] ?? ''}</span>
        </div>
      {/each}
    </div>
  </div>
{/if}

<style>
  .errbox {
    padding: 10px 12px;
    border-radius: 10px;
    background: color-mix(in oklab, var(--err) 12%, transparent);
    border: 1px solid color-mix(in oklab, var(--err) 35%, transparent);
    color: color-mix(in oklab, var(--err) 70%, white);
    user-select: text;
  }
  .diag {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
  }
  .diag div {
    display: flex;
    justify-content: space-between;
    padding: 7px 10px;
    border-radius: 8px;
    background: var(--bg-2);
  }
  .diag span {
    color: var(--muted);
  }
  .ok {
    color: var(--ok);
  }
  .bad {
    color: var(--err);
  }
  .advice {
    color: var(--warn);
    font-size: 0.9em;
  }
  .levels {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .lvl {
    position: relative;
    height: 12px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.06);
    overflow: hidden;
  }
  .lvl i {
    display: block;
    height: 100%;
    background: linear-gradient(90deg, #3fd99b, #ffd447 70%, #ff5d73);
    transition: width 0.08s linear;
  }
  .mark {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
  }
  .mark.gate {
    background: #fff;
  }
  .mark.floor {
    background: var(--info);
    opacity: 0.7;
  }
  .vowels {
    display: flex;
    gap: 14px;
  }
  .vowels > div {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }
  .vbar {
    width: 14px;
    height: 50px;
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.06);
    display: flex;
    align-items: flex-end;
    overflow: hidden;
  }
  .vbar i {
    display: block;
    width: 100%;
    background: var(--accent);
  }
  .steps {
    margin: 0;
    padding-left: 18px;
    line-height: 1.7;
  }
  .providers {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .srcs {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .sel {
    width: 170px;
  }
  .bars {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .bar {
    display: grid;
    grid-template-columns: 170px 1fr 52px 60px;
    gap: 10px;
    align-items: center;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .val {
    text-align: right;
  }
</style>
