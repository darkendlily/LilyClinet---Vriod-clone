<script lang="ts">
  import { open } from '@tauri-apps/plugin-dialog';
  import { FolderOpen, FileUp, FolderSearch, Star, Trash2, Stethoscope, Box, Play, FolderInput, ShieldCheck, TriangleAlert, Info, CircleX } from '@lucide/svelte';
  import { library, toast } from '../../state/app.svelte';
  import { live, loadModel, unloadModel, inspectAndAdd } from '../../engine/engine.svelte';
  import { importModelDialog } from '../modelImport';
  import { ipc, type ModelReport } from '../../lib/ipc';
  import Segmented from '../controls/Segmented.svelte';

  let filter = $state<'all' | 'fav' | 'live2d' | 'vrm'>('all');
  let q = $state('');
  let report = $state<ModelReport | null>(null);
  let scanning = $state(false);
  let core = $state<{ installed: boolean; path: string } | null>(null);
  ipc.cubismCoreStatus().then((c) => (core = c)).catch(() => {});

  const list = $derived(
    library.models
      .filter((m) => (filter === 'fav' ? m.favorite : filter === 'all' ? true : m.format === filter))
      .filter((m) => !q || m.name.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.lastUsed - a.lastUsed || a.name.localeCompare(b.name)),
  );
  $effect(() => {
    if (live.report) report = live.report;
  });

  async function scanFolder() {
    const dir = await open({ directory: true, title: 'Select a folder that contains several models' });
    if (!dir || Array.isArray(dir)) return;
    scanning = true;
    try {
      const found = await ipc.scanLibrary(dir);
      let added = 0;
      for (const f of found) {
        const before = library.models.length;
        await inspectAndAdd(f);
        if (library.models.length > before) added++;
      }
      if (!library.folders.includes(dir)) library.folders.push(dir);
      toast('success', `Scanned ${found.length} model${found.length === 1 ? '' : 's'}`, `${added} new added to your library.`);
    } finally {
      scanning = false;
    }
  }

  async function check(id: string) {
    const m = library.models.find((x) => x.id === id)!;
    report = await ipc.inspectModel(m.root + '\\' + m.entry);
    m.ok = report.ok;
    m.issues = report.issues.filter((i) => i.severity !== 'info').length;
  }

  async function installCore() {
    const f = await open({ title: 'Select live2dcubismcore.min.js (Cubism SDK for Web → Core)', filters: [{ name: 'Cubism Core', extensions: ['js'] }] });
    if (!f || Array.isArray(f)) return;
    try {
      await ipc.installCubismCore(f);
      core = await ipc.cubismCoreStatus();
      live.coreInstalled = true;
      toast('success', 'Cubism Core installed', 'Live2D models can now be loaded.');
    } catch (e) {
      toast('error', 'Could not install Cubism Core', String(e));
    }
  }

  function remove(id: string) {
    if (live.model?.id === id) unloadModel();
    const i = library.models.findIndex((m) => m.id === id);
    if (i >= 0) library.models.splice(i, 1);
  }
  const sevIcon = { error: CircleX, warning: TriangleAlert, info: Info };
</script>

<div class="head">
  <div class="grow"><h1>Models</h1><p class="muted">Your avatar library. Models stay where they are on disk; Garden View Studio keeps a backup copy on first import.</p></div>
</div>

<div class="row wrap">
  <button class="btn primary" onclick={() => importModelDialog('folder')}><FolderOpen size={15} /> Import folder</button>
  <button class="btn" onclick={() => importModelDialog('file')}><FileUp size={15} /> Import file</button>
  <button class="btn" onclick={scanFolder} disabled={scanning}><FolderSearch size={15} /> {scanning ? 'Scanning…' : 'Scan folder'}</button>
</div>

{#if core && !core.installed}
  <div class="card core">
    <div class="grow">
      <h3>Live2D runtime not installed</h3>
      <p class="muted small">Live2D Cubism Core is proprietary software from Live2D Inc. and can't be shipped with Garden View Studio. Download the <b>Cubism SDK for Web</b> from live2d.com (accepting their license), then select <span class="mono">Core/live2dcubismcore.min.js</span>. It is copied into Garden View Studio's data folder. VRM models don't need it.</p>
    </div>
    <button class="btn primary" onclick={installCore}>Install Cubism Core</button>
  </div>
{/if}

<div class="row">
  <Segmented bind:value={filter} options={[{ value: 'all', label: 'All' }, { value: 'fav', label: 'Favourites' }, { value: 'live2d', label: 'Live2D' }, { value: 'vrm', label: 'VRM' }]} />
  <input class="input grow" placeholder="Search models" bind:value={q} />
</div>

{#if list.length}
  <div class="grid">
    {#each list as m (m.id)}
      <div class="mcard" class:active={live.model?.id === m.id}>
        <div class="thumb">
          {#if m.thumb}<img src={m.thumb} alt="" />{:else}<Box size={28} />{/if}
          <button class="fav" class:on={m.favorite} aria-label="Favourite" onclick={() => (m.favorite = !m.favorite)}><Star size={15} fill={m.favorite ? 'currentColor' : 'none'} /></button>
          <span class="fmt">{m.format === 'vrm' ? 'VRM' : 'Live2D'}</span>
        </div>
        <div class="meta">
          <div class="name ellipsis" title={m.name}>{m.name}</div>
          <div class="row small">
            {#if !m.ok}<span class="badge err">Problems</span>{:else if m.issues}<span class="badge warn">{m.issues} warning{m.issues > 1 ? 's' : ''}</span>{:else}<span class="badge ok">Healthy</span>{/if}
            {#if m.lastUsed}<span class="muted">{new Date(m.lastUsed).toLocaleDateString()}</span>{/if}
          </div>
        </div>
        <div class="tools">
          <button class="btn sm primary" onclick={() => loadModel(m.id)} disabled={!!live.loading}><Play size={13} /> Load</button>
          <button class="btn sm icon" title="Health check" onclick={() => check(m.id)}><Stethoscope size={14} /></button>
          <button class="btn sm icon" title="Open folder" onclick={() => ipc.revealPath(m.root)}><FolderInput size={14} /></button>
          <button class="btn sm icon danger" title="Remove from library (files are not deleted)" onclick={() => remove(m.id)}><Trash2 size={14} /></button>
        </div>
      </div>
    {/each}
  </div>
{:else}
  <div class="empty"><Box size={28} /><div>{library.models.length ? 'No models match.' : 'Your library is empty. Import a model folder or scan a folder with several models.'}</div></div>
{/if}

{#if report}
  <div class="card report fade-in">
    <div class="card-head">
      <Stethoscope size={18} />
      <h2 class="grow">Health report · {report.name || 'model'}</h2>
      {#if report.ok}<span class="badge ok">Loadable</span>{:else}<span class="badge err">Will not load</span>{/if}
    </div>
    <div class="stats">
      <div><span class="muted small">Format</span><b>{report.format === 'vrm' ? `VRM ${report.meta.vrmVersion ?? ''}` : report.format === 'live2d' ? `Live2D (moc v${report.mocVersion ?? '?'})` : 'Unknown'}</b></div>
      <div><span class="muted small">Size on disk</span><b>{report.totalSizeMb.toFixed(1)} MB</b></div>
      {#if report.format === 'live2d'}<div><span class="muted small">Textures</span><b>{report.textures.length} · ≈{report.estimatedVramMb} MB VRAM</b></div>{/if}
      <div><span class="muted small">Expressions</span><b>{report.expressions.length}</b></div>
      {#if report.format === 'live2d'}<div><span class="muted small">Animations</span><b>{report.motions.length}</b></div>{/if}
      <div><span class="muted small">Physics</span><b>{report.hasPhysics ? 'Yes' : 'No'}</b></div>
    </div>
    {#if report.issues.length}
      <div class="issues">
        {#each report.issues as i, n (n)}
          {@const Icon = sevIcon[i.severity]}
          <div class="issue {i.severity}">
            <Icon size={16} />
            <div class="grow"><b>{i.title}</b><p class="dim small">{i.detail}</p><p class="small fix">→ {i.fix}</p></div>
          </div>
        {/each}
      </div>
    {:else}<p class="row ok"><ShieldCheck size={16} /> No problems found.</p>{/if}
    {#if report.textures.length}
      <details><summary class="muted small">Textures</summary>
        {#each report.textures as t (t.file)}<div class="row small mono"><span class="grow">{t.file}</span><span>{t.width}×{t.height}</span><span class="muted">{(t.bytes / 1048576).toFixed(1)} MB</span></div>{/each}
      </details>
    {/if}
    {#if report.format === 'vrm' && Object.keys(report.meta).length > 1}
      <details open><summary class="muted small">Avatar license & usage terms (from the file)</summary>
        {#each Object.entries(report.meta) as [k, v] (k)}<div class="row small"><span class="muted" style="width:170px">{k}</span><span class="mono ellipsis">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span></div>{/each}
        <p class="hint">Respect the author's terms — e.g. whether commercial or streaming use is allowed.</p>
      </details>
    {/if}
  </div>
{/if}

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
    gap: 10px;
  }
  .mcard {
    border-radius: 14px;
    border: 1px solid var(--line);
    background: var(--panel);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .mcard.active {
    border-color: var(--accent);
  }
  .thumb {
    position: relative;
    aspect-ratio: 1.15;
    display: grid;
    place-items: center;
    background: radial-gradient(circle at 50% 30%, var(--raised-2), var(--bg-2));
    color: var(--muted);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .fav {
    position: absolute;
    top: 6px;
    left: 6px;
    border: 0;
    background: rgba(0, 0, 0, 0.45);
    border-radius: 8px;
    width: 28px;
    height: 28px;
    display: grid;
    place-items: center;
    color: #fff;
    cursor: pointer;
  }
  .fav.on {
    color: var(--warn);
  }
  .fmt {
    position: absolute;
    top: 8px;
    right: 8px;
    font-size: 0.7em;
    font-weight: 800;
    padding: 2px 6px;
    border-radius: 6px;
    background: rgba(0, 0, 0, 0.55);
    color: #fff;
  }
  .meta {
    padding: 10px 10px 4px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .name {
    font-weight: 650;
  }
  .tools {
    display: flex;
    gap: 4px;
    padding: 8px 10px 10px;
  }
  .tools .primary {
    flex: 1;
  }
  .core {
    display: flex;
    gap: 16px;
    align-items: center;
    border-color: color-mix(in oklab, var(--warn) 40%, transparent);
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
    margin-bottom: 12px;
  }
  .stats div {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px;
    border-radius: 10px;
    background: var(--bg-2);
  }
  .issues {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .issue {
    display: flex;
    gap: 10px;
    padding: 10px;
    border-radius: 10px;
    background: var(--bg-2);
    user-select: text;
  }
  .issue :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .issue.error :global(svg) {
    color: var(--err);
  }
  .issue.warning :global(svg) {
    color: var(--warn);
  }
  .issue.info :global(svg) {
    color: var(--info);
  }
  .fix {
    color: var(--text);
    margin-top: 4px;
  }
  .ok {
    color: var(--ok);
  }
  details {
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  summary {
    cursor: pointer;
    margin-bottom: 6px;
  }
</style>
