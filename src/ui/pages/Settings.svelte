<script lang="ts">
  import { save, open } from '@tauri-apps/plugin-dialog';
  import { Download, Upload, FolderOpen, History, RotateCcw, Archive } from '@lucide/svelte';
  import Slider from '../controls/Slider.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import Modal from '../controls/Modal.svelte';
  import { settings, PROFILES, toast, ui } from '../../state/app.svelte';
  import { applyPerformanceProfile } from '../../engine/engine.svelte';
  import { ipc, type HistoryEntry } from '../../lib/ipc';
  import type { PerfProfile } from '../../state/types';

  const ACCENTS = ['#ee8aab', '#f5c2d1', '#4fbf6e', '#f2a65a', '#8b7bff', '#4fd1ff', '#ff6b4a', '#e3e3ec'];
  const DOCS = ['settings', 'tracking', 'hotkeys', 'scenes', 'items', 'rules', 'library', 'plugins'];
  let histDoc = $state('settings');
  let history = $state<HistoryEntry[]>([]);
  let confirmReset = $state(false);

  async function loadHistory() {
    history = await ipc.configHistory(histDoc).catch(() => []);
  }
  $effect(() => {
    void histDoc;
    loadHistory();
  });

  async function exportAll() {
    const p = await save({ title: 'Export all settings', defaultPath: `vriod-settings-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'Garden View Studio settings', extensions: ['json'] }] });
    if (!p) return;
    try {
      await ipc.configExport(p);
      toast('success', 'Settings exported', 'Models and item files are not included — copy your model folders and the data folder\'s "items" folder too when moving to another PC.');
    } catch (e) {
      toast('error', 'Export failed', String(e));
    }
  }
  async function importAll() {
    const p = await open({ title: 'Import settings', filters: [{ name: 'Garden View Studio settings', extensions: ['json'] }] });
    if (!p || Array.isArray(p)) return;
    try {
      const names = await ipc.configImport(p);
      toast('success', `Imported ${names.length} settings files`, 'Restarting the interface to apply them…');
      setTimeout(() => location.reload(), 1200);
    } catch (e) {
      toast('error', 'Import failed', String(e));
    }
  }
  async function restore(id: string) {
    try {
      await ipc.configRestore(histDoc, id);
      toast('success', 'Version restored', 'Reloading to apply…');
      setTimeout(() => location.reload(), 900);
    } catch (e) {
      toast('error', 'Restore failed', String(e));
    }
  }
  async function resetAll() {
    confirmReset = false;
    try {
      const backup = await ipc.resetAll();
      toast('success', 'Settings reset', `A backup was saved to ${backup}. Reloading…`);
      setTimeout(() => location.reload(), 1500);
    } catch (e) {
      toast('error', 'Reset failed', String(e));
    }
  }
</script>

<div><h1>Settings</h1></div>

<div class="grid2">
  <div class="card section">
    <h3>Appearance</h3>
    <div class="field"><span class="label">Accent colour</span>
      <div class="row wrap">
        {#each ACCENTS as c (c)}<button class="sw" class:on={settings.theme.accent === c} style="background:{c}" aria-label={c} onclick={() => (settings.theme.accent = c)}></button>{/each}
        <input type="color" bind:value={settings.theme.accent} aria-label="Custom accent" />
      </div>
    </div>
    <div class="field"><label for="surf">Theme</label>
      <select id="surf" class="input" bind:value={settings.theme.surface}><option value="garden">Garden (lily)</option><option value="midnight">Midnight</option><option value="graphite">Graphite</option><option value="deep">Deep blue</option></select>
    </div>
    <Slider label="Interface size" bind:value={settings.theme.uiScale} min={0.85} max={1.35} step={0.05} format={(v) => Math.round(v * 100) + '%'} />
    <Toggle bind:checked={settings.theme.reduceMotion} label="Reduce motion" hint="Turns off interface animations." />
    <Toggle bind:checked={settings.theme.advanced} label="Advanced mode" hint="Shows parameter mapping, automation, plugins and diagnostics in the sidebar." />
    <Toggle bind:checked={settings.theme.checker} label="Checkerboard behind the avatar" hint="Shows where the background is transparent, like in image editors." />
    <div class="field"><label for="lang">Language</label><select id="lang" class="input" bind:value={settings.language}><option value="en">English</option></select><span class="hint">More languages are planned; all text is ready for translation.</span></div>
  </div>

  <div class="card section">
    <h3>Startup</h3>
    <Toggle bind:checked={settings.startup.loadLastModel} label="Load last scene and model" />
    <Toggle bind:checked={settings.startup.startTracking} label="Start webcam tracking" />
    <Toggle bind:checked={settings.startup.startMicrophone} label="Start microphone" />
    <button class="btn sm" onclick={() => (ui.onboarding = true)}>Run setup wizard again</button>
    <div class="divider"></div>
    <h3>Updates</h3>
    <p class="hint">Automatic updates are not active in this build (no signed update channel is configured yet). Garden View Studio never contacts the internet on its own.</p>
  </div>
</div>

<div class="card section">
  <h3>Performance</h3>
  <div class="profiles">
    {#each Object.entries(PROFILES) as [id, p] (id)}
      <button class="prof" class:on={settings.performance.profile === id} onclick={() => applyPerformanceProfile(id as PerfProfile)}>
        <b>{p.label}</b><span class="muted small">{p.hint}</span>
      </button>
    {/each}
  </div>
  <div class="grid2">
    <Slider label="Frame rate cap" bind:value={settings.performance.fpsCap} min={15} max={240} step={5} format={(v) => v + ' fps'} />
    <Slider label="Render resolution" bind:value={settings.performance.renderScale} min={0.5} max={2} step={0.05} format={(v) => Math.round(v * 100) + '%'} hint="Above 100% supersamples for sharper edges." />
    <Slider label="Texture filtering (anisotropic)" bind:value={settings.performance.anisotropy} min={1} max={16} step={1} format={(v) => v + '×'} hint="Applies on next model load." />
  </div>
  <div class="field"><label for="mts">Maximum texture size</label>
    <select id="mts" class="input" bind:value={settings.performance.maxTextureSize}>
      <option value={0}>Original (best quality)</option><option value={4096}>4096 px (saves about 75% video memory on 8K models)</option><option value={2048}>2048 px (integrated graphics)</option>
    </select>
    <span class="hint">Textures above this size are downscaled when a model loads. Applies the next time you load a model.</span>
  </div>
  <Toggle bind:checked={settings.performance.lightPreview} label="Lighter preview while streaming" hint="When OBS is connected, your in-app preview updates at half rate. What OBS receives stays at full rate and quality." />
  <Toggle bind:checked={settings.performance.pauseWhenHidden} label="Pause preview when minimized" hint="Stops rendering the in-app preview while the window is hidden and no OBS output is connected. Tracking keeps running." />
  <p class="hint">Garden View Studio never lowers tracking or visual quality behind your back — profiles only change what is listed here.</p>
</div>

<div class="grid2">
  <div class="card section">
    <h3>Privacy</h3>
    <Toggle bind:checked={settings.privacy.showCameraPreview} label="Show camera image in previews" hint="Off by default: tracking previews show only face points, never your image." />
    <Toggle bind:checked={settings.privacy.crashReports} label="Keep detailed crash logs" hint="Logs stay on this computer. Garden View Studio has no telemetry and sends nothing anywhere; share a log yourself if you want help." />
    <div class="divider"></div>
    <h4>Network features</h4>
    <ul class="small dim net">
      <li>Output page & webhooks — local only (127.0.0.1)</li>
      <li>Plugin API (port {settings.api.port}) — local only{settings.api.enabled ? '' : ', off'}</li>
      <li>LAN announcement (UDP 47779) — {settings.api.discovery ? 'on' : 'off'}</li>
      <li>Phone tracking (UDP 49983) — LAN, only while connected</li>
    </ul>
  </div>
  <div class="card section">
    <h3>Backup & restore</h3>
    <div class="row wrap">
      <button class="btn" onclick={exportAll}><Download size={14} /> Export everything</button>
      <button class="btn" onclick={importAll}><Upload size={14} /> Import</button>
      <button class="btn" onclick={() => ipc.configBackup().then((p) => toast('success', 'Backup saved', p))}><Archive size={14} /> Back up now</button>
    </div>
    <Toggle bind:checked={settings.backups.auto} label="Daily automatic backup" hint="Keeps the 20 newest in the data folder's backups." />
    <button class="btn sm ghost" onclick={() => ui.startup && ipc.revealPath(ui.startup.dataDir)}><FolderOpen size={13} /> Open data folder</button>
    <div class="divider"></div>
    <div class="row"><History size={15} /><h4 class="grow">Version history</h4>
      <select class="input" style="width:140px" bind:value={histDoc}>{#each DOCS as d (d)}<option value={d}>{d}</option>{/each}</select>
    </div>
    <div class="hist">
      {#each history.slice(0, 12) as h (h.id)}<div class="row small"><span class="grow">{new Date(h.timestamp).toLocaleString()}</span><span class="muted">{(h.size / 1024).toFixed(1)} KB</span><button class="btn sm" onclick={() => restore(h.id)}>Restore</button></div>
      {:else}<p class="muted small">No earlier versions yet.</p>{/each}
    </div>
    <div class="divider"></div>
    <button class="btn sm danger" onclick={() => (confirmReset = true)}><RotateCcw size={13} /> Reset all settings…</button>
  </div>
</div>

<div class="card">
  <h4>About</h4>
  <p class="small dim">Garden View Studio {ui.startup?.version} · data folder <span class="mono">{ui.startup?.dataDir}</span>{ui.startup?.portable ? ' (portable)' : ''}</p>
  <p class="small muted">Uses three.js & three-vrm (MIT), MediaPipe (Apache-2.0), Svelte (MIT), Lucide icons (ISC), Inter (OFL), Tauri (MIT/Apache-2.0). Live2D Cubism Core is © Live2D Inc., installed separately under its own license. See docs/LICENSING.md.</p>
</div>

<Modal title="Reset all settings?" bind:open={confirmReset} width={460}>
  <p class="dim">Every setting, scene, hotkey, rule and plugin approval returns to defaults. Your model library entries are removed too, but <b>no model files are deleted</b>. A full backup is written first, so you can import it again.</p>
  {#snippet footer()}
    <button class="btn" onclick={() => (confirmReset = false)}>Cancel</button>
    <button class="btn danger" onclick={resetAll}>Reset</button>
  {/snippet}
</Modal>

<style>
  .sw {
    width: 26px;
    height: 26px;
    border-radius: 8px;
    border: 2px solid transparent;
    cursor: pointer;
  }
  .sw.on {
    border-color: #fff;
  }
  input[type='color'] {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--line-2);
    border-radius: 8px;
    background: none;
  }
  .profiles {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
  }
  .prof {
    display: flex;
    flex-direction: column;
    gap: 4px;
    text-align: left;
    padding: 12px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg-2);
    cursor: pointer;
  }
  .prof.on {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .net {
    margin: 0;
    padding-left: 18px;
    line-height: 1.7;
  }
  .hist {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
</style>
