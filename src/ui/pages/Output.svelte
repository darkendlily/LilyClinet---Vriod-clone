<script lang="ts">
  import { Copy, ExternalLink, MonitorUp, AppWindow, Info } from '@lucide/svelte';
  import Toggle from '../controls/Toggle.svelte';
  import { settings, toast, activeScene } from '../../state/app.svelte';
  import { live } from '../../engine/engine.svelte';
  import { isTauri } from '../../lib/ipc';

  let copied = $state(false);
  let showPreview = $state(false);
  const sc = $derived(activeScene());
  const SIZES = [
    [1920, 1080],
    [2560, 1440],
    [1280, 720],
    [1080, 1920],
    [1080, 1080],
  ];

  function copy() {
    navigator.clipboard.writeText(live.outputUrl);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }
  async function openWindow() {
    if (!isTauri) return;
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    const existing = await WebviewWindow.getByLabel('stage');
    if (existing) {
      await existing.setFocus();
      return;
    }
    const port = new URL(live.outputUrl).port;
    const w = new WebviewWindow('stage', {
      url: `output.html?port=${port}&window=1`,
      title: 'Garden View Studio — Capture window',
      width: Math.round(settings.output.width / 2),
      height: Math.round(settings.output.height / 2),
      transparent: settings.output.transparentWindow,
      decorations: !settings.output.transparentWindow,
      shadow: false,
      alwaysOnTop: false,
    });
    w.once('tauri://error', (e) => toast('error', 'Could not open the capture window', String(e.payload)));
  }
</script>

<div><h1>Stream output</h1><p class="muted">Get your avatar into OBS Studio, Streamlabs or any streaming tool.</p></div>

<div class="card section rec">
  <div class="row"><MonitorUp size={18} /><h3 class="grow">Browser Source (recommended)</h3><span class="chip {live.outputClients ? 'ok' : ''}"><span class="dot"></span>{live.outputClients ? `${live.outputClients} connected` : 'Not connected'}</span></div>
  <p class="dim small">True transparency with no plugin and no chroma key. Works in OBS Studio, Streamlabs Desktop, and other tools with a browser source. The page renders your avatar directly on the GPU at the source's size.</p>
  <div class="row"><input class="input mono" readonly value={live.outputUrl} /><button class="btn primary" onclick={copy}><Copy size={14} />{copied ? 'Copied' : 'Copy URL'}</button></div>
  <ol class="small dim steps">
    <li>OBS → Sources → <b>+</b> → <b>Browser</b> → paste the URL.</li>
    <li>Width {settings.output.width}, Height {settings.output.height}. Leave "Custom CSS" as is.</li>
    <li>Tick <b>"Control audio via OBS"</b> only if you use video items with sound. Untick "Shutdown source when not visible" so the avatar stays ready.</li>
  </ol>
  <div class="grid2">
    <div class="field"><label for="sz">Recommended source size</label>
      <select id="sz" class="input" value={`${settings.output.width}x${settings.output.height}`} onchange={(e) => { const [w, h] = e.currentTarget.value.split('x').map(Number); settings.output.width = w; settings.output.height = h; }}>
        {#each SIZES as [w, h] (w + 'x' + h)}<option value={`${w}x${h}`}>{w} × {h}{h > w ? ' (vertical)' : ''}</option>{/each}
      </select>
    </div>
    <div class="field"><label for="ofps">Output frame rate</label>
      <select id="ofps" class="input" bind:value={settings.output.fps}><option value={30}>30 fps</option><option value={60}>60 fps</option></select>
    </div>
  </div>
  <p class="hint">Set OBS's browser source FPS to match (its "Use custom frame rate" option). Background, items and effects come from the active scene; set the scene background to Transparent for a clean overlay.</p>
  <Toggle bind:checked={showPreview} label="Show output preview" hint="Shows exactly what OBS receives (renders the avatar a second time while open)." />
  {#if showPreview}
    <div class="pv checker" style="aspect-ratio:{settings.output.width}/{settings.output.height}"><iframe title="Output preview" src={live.outputUrl + '?preview=1'}></iframe></div>
  {/if}
  {#if live.outputReport}<p class="hint mono">Last report from output page: {live.outputReport}</p>{/if}
</div>

<div class="card section">
  <div class="row"><AppWindow size={18} /><h3 class="grow">Capture window</h3><button class="btn sm" onclick={openWindow}><ExternalLink size={13} /> Open window</button></div>
  <p class="dim small">A separate, clean window with only the avatar — for Window Capture, Discord screen share, or tools without a browser source.</p>
  <Toggle bind:checked={settings.output.transparentWindow} label="Transparent borderless window" hint="Desktop sees through it. Note: OBS Window Capture does not keep transparency — use a Chroma key scene background with it, or the Browser Source above." />
  {#if sc && sc.background.kind !== 'chroma'}
    <button class="btn sm" onclick={() => sc && ((sc.background.kind = 'chroma'), (sc.background.color = '#00ff00'))}>Use green chroma background in this scene</button>
  {/if}
</div>

<div class="card section">
  <div class="row"><Info size={18} /><h3 class="grow">Other outputs</h3></div>
  <div class="other"><b>Virtual camera</b><span class="badge">Not yet</span><p class="small muted">Needs a signed camera driver. Meanwhile: add the Browser Source in OBS and use OBS's own "Start Virtual Camera".</p></div>
  <div class="other"><b>Spout2</b><span class="badge">Not yet</span><p class="small muted">Planned (native GPU texture sharing). The Browser Source gives the same transparent result today.</p></div>
  <div class="other"><b>NDI</b><span class="badge">Not yet</span><p class="small muted">Planned; requires the NDI runtime from NDI/Vizrt. For a two-PC setup today, add the Browser Source in OBS on this PC and send it with OBS's NDI plugin. (The output URL only accepts connections from this computer.)</p></div>
</div>

<style>
  .rec {
    border-color: var(--accent-line);
  }
  .steps {
    margin: 0;
    padding-left: 18px;
    line-height: 1.75;
  }
  .pv {
    width: 100%;
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid var(--line-2);
    background-color: #111118;
    background-image: linear-gradient(45deg, #16161f 25%, transparent 25%), linear-gradient(-45deg, #16161f 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #16161f 75%), linear-gradient(-45deg, transparent 75%, #16161f 75%);
    background-size: 20px 20px;
    background-position: 0 0, 0 10px, 10px -10px, -10px 0;
  }
  iframe {
    width: 100%;
    height: 100%;
    border: 0;
    background: transparent;
  }
  .other {
    display: grid;
    grid-template-columns: 120px auto 1fr;
    gap: 10px;
    align-items: baseline;
  }
  .other p {
    grid-column: 1 / -1;
    margin-top: -4px;
  }
</style>
