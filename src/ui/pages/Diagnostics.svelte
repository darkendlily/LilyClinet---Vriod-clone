<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { Copy, FolderOpen, RefreshCw, Lightbulb } from '@lucide/svelte';
  import { live } from '../../engine/engine.svelte';
  import { settings, ui, toast, activeScene, tracking } from '../../state/app.svelte';
  import { apiView } from '../../plugins/api.svelte';
  import { recentLogs, onLog, type LogEntry } from '../../lib/log';
  import { ipc } from '../../lib/ipc';

  let logs = $state<LogEntry[]>(recentLogs().slice(-200));
  let fileLog = $state<string[]>([]);
  let source = $state<'session' | 'file'>('session');
  let levelFilter = $state<'all' | 'warn'>('all');
  let history = $state<number[]>([]);
  let off: (() => void) | null = null;
  let timer = 0;

  onMount(() => {
    off = onLog((e) => {
      logs.push(e);
      if (logs.length > 300) logs.shift();
    });
    timer = window.setInterval(() => {
      history.push(live.frameMs);
      if (history.length > 120) history.shift();
    }, 250);
  });
  onDestroy(() => {
    off?.();
    clearInterval(timer);
  });
  async function loadFile() {
    fileLog = await ipc.logTail(400).catch((e) => [String(e)]);
  }
  $effect(() => {
    if (source === 'file') loadFile();
  });

  const tips = $derived.by(() => {
    const t: string[] = [];
    const budget = 1000 / settings.performance.fpsCap;
    if (live.frameMs > budget * 0.8) t.push(`A frame takes ${live.frameMs.toFixed(1)} ms of a ${budget.toFixed(1)} ms budget. Lower the frame-rate cap or render resolution in Settings → Performance.`);
    if (settings.performance.renderScale > 1.2 && live.renderMs > 6) t.push(`Render resolution is ${Math.round(settings.performance.renderScale * 100)}% and rendering takes ${live.renderMs.toFixed(1)} ms. 100% is usually indistinguishable on stream.`);
    if (live.textureMb > 700) t.push(`The model uses about ${live.textureMb} MB of textures. On GPUs with 4 GB or less, a 4096 px texture export loads faster and frees memory for games.`);
    if ((live.webcam?.inferenceMs ?? 0) > 20) t.push('Face tracking inference is slow. Enable GPU acceleration for tracking, or lower the tracking rate to 20/s — expressions stay smooth thanks to filtering.');
    const sc = activeScene();
    if (sc && (sc.effects.glow || sc.effects.outline) && live.renderMs > 8) t.push('Glow/outline effects are active; they are the most expensive effects on large outputs.');
    if (live.dropped > 30) t.push(`${live.dropped} frames were late. This usually means the GPU is busy with a game — the Balanced profile caps at 60 fps to leave it headroom.`);
    if (live.outputClients > 1) t.push(`${live.outputClients} output pages are connected; each one renders the avatar. Remove duplicate browser sources in OBS.`);
    return t;
  });

  function report() {
    const lines = [
      `Garden View Studio ${ui.startup?.version} on ${ui.startup?.platform}`,
      `FPS ${live.fps} (cap ${settings.performance.fpsCap}), frame ${live.frameMs} ms, render ${live.renderMs} ms, dropped ${live.dropped}`,
      `CPU ${live.cpu}% · memory ${live.memMb} MB · textures ${live.textureMb} MB · draw calls ${live.drawCalls} · vertices ${live.vertices}`,
      `Model: ${live.model ? `${live.model.name} (${live.model.format})` : 'none'} ${live.loadError ? '· error: ' + live.loadError : ''}`,
      `Webcam: ${live.webcam?.state} ${live.webcam?.resolution ?? ''} cam ${live.webcam?.cameraFps} fps, track ${live.webcam?.trackFps}/s, inference ${live.webcam?.inferenceMs.toFixed(1)} ms, latency ${live.webcam?.latencyMs.toFixed(0)} ms, ${live.webcam?.error ?? ''}`,
      `Mic: ${live.audio?.state} level ${live.audio?.levelDb.toFixed(0)} dB floor ${live.audio?.floorDb.toFixed(0)} dB gate ${tracking.audio.gateDb} dB ${live.audio?.error ?? ''}`,
      `Phone: ${live.phone} · Output clients ${live.outputClients} · API ${apiView.running ? 'on :' + apiView.port : 'off'} (${apiView.sessions.length} sessions) ${apiView.error}`,
      '',
      ...logs.slice(-60).map((l) => `${new Date(l.t).toISOString()} ${l.level.toUpperCase()} [${l.scope}] ${l.msg}`),
    ];
    navigator.clipboard.writeText(lines.join('\n'));
    toast('success', 'Diagnostics copied', 'Paste it into a bug report. It contains no images, audio or personal data.');
  }
  const max = $derived(Math.max(20, ...history));
</script>

<div class="row"><div class="grow"><h1>Diagnostics</h1><p class="muted">Performance, tracking, devices and logs.</p></div><button class="btn" onclick={report}><Copy size={14} /> Copy report</button></div>

<div class="stats">
  <div><span>App FPS</span><b>{live.fps}</b><i>cap {settings.performance.fpsCap}</i></div>
  <div><span>Frame time</span><b>{live.frameMs.toFixed(2)} ms</b><i>render {live.renderMs.toFixed(2)} ms</i></div>
  <div><span>Dropped frames</span><b>{live.dropped}</b><i>since start</i></div>
  <div><span>CPU</span><b>{live.cpu}%</b><i>Garden View Studio + WebView, all cores</i></div>
  <div><span>Memory</span><b>{live.memMb} MB</b><i>Garden View Studio + WebView</i></div>
  <div><span>GPU usage</span><b>n/a</b><i>not measured yet</i></div>
  <div><span>Tracking FPS</span><b>{live.webcam?.trackFps ?? 0}</b><i>{live.webcam?.delegate || 'off'}</i></div>
  <div><span>Tracking latency</span><b>{(live.webcam?.latencyMs ?? 0).toFixed(0)} ms</b><i>frame → result</i></div>
  <div><span>Draw calls</span><b>{live.drawCalls}</b><i>{live.vertices.toLocaleString()} vertices</i></div>
  <div><span>Textures</span><b>{live.textureMb} MB</b><i>estimated VRAM</i></div>
  <div><span>OBS outputs</span><b>{live.outputClients}</b><i>browser sources</i></div>
  <div><span>Plugins</span><b>{apiView.sessions.length}</b><i>{apiView.running ? 'API on :' + apiView.port : 'API off'}</i></div>
</div>

<div class="card">
  <h4>Frame time (last 30 s)</h4>
  <svg viewBox="0 0 120 40" preserveAspectRatio="none" class="spark" aria-label="Frame time history">
    <line x1="0" x2="120" y1={40 - ((1000 / settings.performance.fpsCap) / max) * 40} y2={40 - ((1000 / settings.performance.fpsCap) / max) * 40} class="budget" />
    <polyline points={history.map((v, i) => `${i},${40 - (v / max) * 40}`).join(' ')} />
  </svg>
  <p class="hint">Dashed line = frame budget at your fps cap.</p>
</div>

<div class="card section">
  <div class="row"><Lightbulb size={16} /><h3>Performance advisor</h3></div>
  {#if tips.length}{#each tips as t (t)}<p class="small tip">• {t}</p>{/each}{:else}<p class="small ok">No problems detected. Everything is running within budget.</p>{/if}
</div>

<div class="card section">
  <div class="row"><h3 class="grow">Logs</h3>
    <select class="input" style="width:150px" bind:value={source}><option value="session">This session</option><option value="file">Log file</option></select>
    <select class="input" style="width:130px" bind:value={levelFilter}><option value="all">All levels</option><option value="warn">Warnings & errors</option></select>
    {#if source === 'file'}<button class="btn sm" onclick={loadFile}><RefreshCw size={13} /></button>{/if}
    <button class="btn sm" onclick={async () => ipc.revealPath(await ipc.logDir())}><FolderOpen size={13} /></button>
  </div>
  <div class="logs mono">
    {#if source === 'session'}
      {#each logs.filter((l) => levelFilter === 'all' || l.level === 'warn' || l.level === 'error').slice().reverse() as l, i (i)}
        <div class="l {l.level}"><span class="t">{new Date(l.t).toLocaleTimeString()}</span><span class="s">{l.scope}</span><span>{l.msg}</span></div>
      {/each}
    {:else}
      {#each fileLog.filter((l) => levelFilter === 'all' || /WARN|ERROR/.test(l)).slice().reverse() as l, i (i)}<div class="l">{l}</div>{/each}
    {/if}
  </div>
</div>

<style>
  .stats {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
  }
  .stats div {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 12px;
    border-radius: 12px;
    background: var(--panel);
    border: 1px solid var(--line);
  }
  .stats span {
    color: var(--muted);
    font-size: 0.85em;
  }
  .stats b {
    font-size: 1.3rem;
  }
  .stats i {
    font-style: normal;
    color: var(--muted);
    font-size: 0.78em;
  }
  .spark {
    width: 100%;
    height: 70px;
    margin-top: 8px;
  }
  .spark polyline {
    fill: none;
    stroke: var(--accent);
    stroke-width: 0.8;
    vector-effect: non-scaling-stroke;
  }
  .budget {
    stroke: var(--warn);
    stroke-dasharray: 2 2;
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .tip {
    color: var(--warn);
  }
  .ok {
    color: var(--ok);
  }
  .logs {
    height: 320px;
    overflow: auto;
    background: var(--bg-2);
    border-radius: 10px;
    padding: 8px;
    font-size: 0.8em;
    user-select: text;
  }
  .l {
    display: flex;
    gap: 8px;
    padding: 2px 0;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .l .t {
    color: var(--muted);
  }
  .l .s {
    color: var(--accent);
    min-width: 60px;
  }
  .l.warn {
    color: var(--warn);
  }
  .l.error {
    color: var(--err);
  }
</style>
