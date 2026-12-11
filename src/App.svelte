<script lang="ts">
  import { onMount } from 'svelte';
  import Sidebar from './ui/Sidebar.svelte';
  import TopBar from './ui/TopBar.svelte';
  import Toasts from './ui/Toasts.svelte';
  import StageOverlay from './ui/StageOverlay.svelte';
  import StageToolbar from './ui/StageToolbar.svelte';
  import LeftDock from './ui/LeftDock.svelte';
  import RightDock from './ui/RightDock.svelte';
  import Onboarding from './ui/Onboarding.svelte';
  import PluginPrompt from './ui/PluginPrompt.svelte';
  import Modal from './ui/controls/Modal.svelte';
  import ModelsPage from './ui/pages/Models.svelte';
  import TrackingPage from './ui/pages/Tracking.svelte';
  import ParametersPage from './ui/pages/Parameters.svelte';
  import ExpressionsPage from './ui/pages/Expressions.svelte';
  import HotkeysPage from './ui/pages/Hotkeys.svelte';
  import ItemsPage from './ui/pages/Items.svelte';
  import ScenesPage from './ui/pages/Scenes.svelte';
  import OutputPage from './ui/pages/Output.svelte';
  import IntegrationsPage from './ui/pages/Integrations.svelte';
  import PluginsPage from './ui/pages/Plugins.svelte';
  import SettingsPage from './ui/pages/Settings.svelte';
  import DiagnosticsPage from './ui/pages/Diagnostics.svelte';
  import { loadAll, settings, tracking, ui, scenes, hotkeys, library, toast } from './state/app.svelte';
  import { initEngine, loadModel, startMicrophone, startWebcam, switchScene, startPhone, placeAssetsAt } from './engine/engine.svelte';
  import { syncHotkeys } from './engine/hotkeys.svelte';
  import { initRules } from './engine/rules';
  import { initApi, startApi } from './plugins/api.svelte';
  import { logger } from './lib/log';
  import { ipc, isTauri } from './lib/ipc';
  import { importItemPaths } from './ui/itemImport';

  const log = logger('app');
  let stageHost: HTMLDivElement;
  let safePrompt = $state(false);
  let ready = $state(false);

  const pages = {
    models: ModelsPage,
    tracking: TrackingPage,
    parameters: ParametersPage,
    expressions: ExpressionsPage,
    hotkeys: HotkeysPage,
    items: ItemsPage,
    scenes: ScenesPage,
    output: OutputPage,
    integrations: IntegrationsPage,
    plugins: PluginsPage,
    settings: SettingsPage,
    diagnostics: DiagnosticsPage,
  } as const;
  $effect(() => {
    const advancedPages = ['parameters', 'integrations', 'plugins', 'diagnostics'];
    if (!settings.theme.advanced && advancedPages.includes(ui.page)) ui.page = 'home';
  });
  const wide = $derived(['settings', 'plugins', 'integrations', 'diagnostics'].includes(ui.page));
  const Page = $derived(ui.page === 'home' ? null : pages[ui.page]);

  $effect(() => {
    const root = document.documentElement;
    root.style.setProperty('--accent', settings.theme.accent);
    root.style.setProperty('--ui-scale', String(settings.theme.uiScale));
    root.dataset.surface = settings.theme.surface;
    root.dataset.reduceMotion = String(settings.theme.reduceMotion);
  });

  async function autostart(safe: boolean) {
    if (ui.startup?.uncleanShutdown) ipc.ackUncleanShutdown().catch(() => {});
    ui.safeMode = ui.safeMode || safe;
    if (ui.safeMode) {
      toast('info', 'Safe mode', 'No model, camera, microphone or plugins were started. Use the app normally to fix the problem, then restart.');
      return;
    }
    await startApi();
    const sc = scenes.list.find((s) => s.id === settings.startup.lastSceneId) ?? scenes.list[0];
    if (settings.startup.loadLastModel) {
      if (sc?.modelId && library.models.some((m) => m.id === sc.modelId)) await switchScene(sc.id);
      else if (settings.startup.lastModelId && library.models.some((m) => m.id === settings.startup.lastModelId)) await loadModel(settings.startup.lastModelId);
    } else if (sc) scenes.activeId = sc.id;
    if (settings.onboarded) {
      if (settings.startup.startTracking && tracking.webcamEnabled) startWebcam();
      if (settings.startup.startMicrophone && tracking.audio.enabled) startMicrophone();
      if (tracking.phone.enabled && tracking.phone.ip) startPhone();
    }
  }

  onMount(async () => {
    try {
      await loadAll();
      await initEngine(stageHost);
      initRules();
      initApi();
      ready = true;
      // Files dropped on the Studio stage become props exactly where they were dropped (also off camera).
      if (isTauri) {
        const { getCurrentWebview } = await import('@tauri-apps/api/webview');
        await getCurrentWebview().onDragDropEvent(async (e) => {
          if (e.payload.type !== 'drop' || ui.page !== 'home') return;
          const { x, y } = e.payload.position;
          const dpr = window.devicePixelRatio || 1;
          const media = e.payload.paths.filter((p) => /\.(png|apng|gif|webp|jpe?g|webm|mp4)$/i.test(p));
          if (!media.length) return;
          const assets = await importItemPaths(media);
          if (!placeAssetsAt(assets.map((a) => a.id), x / dpr, y / dpr)) toast('success', `Added ${assets.length} item(s)`, 'They are in Props; drop onto the stage to place them directly.');
        });
      }
      if (import.meta.env.DEV) (window as any).__vriod = { engine: await import('./engine/engine.svelte'), state: await import('./state/app.svelte') };
      $effect.root(() => {
        $effect(() => {
          JSON.stringify(hotkeys.list.map((h) => [h.keys, h.enabled]));
          JSON.stringify(scenes.list.map((s) => s.hotkey));
          syncHotkeys();
        });
      });
      if (ui.startup?.uncleanShutdown && !ui.safeMode) safePrompt = true;
      else await autostart(false);
    } catch (e) {
      log.error('startup failed', e);
      toast('error', 'Garden View Studio could not start correctly', String(e));
    }
  });
</script>

<div class="app">
  <Sidebar />
  <div class="main">
    <TopBar />
    <div class="body" class:home={ui.page === 'home'} class:wide>
      {#if ui.page === 'home'}
        <LeftDock />
      {:else if Page}
        <section class="page" class:wide>
          {#key ui.page}<div class="page-inner fade-in"><Page /></div>{/key}
        </section>
      {/if}
      <div class="stage-wrap" class:hidden={wide}>
        <div class="stage-host" class:checker={settings.theme.checker} bind:this={stageHost}></div>
        {#if ready}<StageOverlay /><StageToolbar />{/if}
      </div>
      {#if ui.page === 'home'}<RightDock />{/if}
    </div>
  </div>
</div>

<Toasts />
{#if ready && ui.onboarding && !safePrompt}<Onboarding />{/if}
{#if ui.pluginPrompt}<PluginPrompt />{/if}

<Modal title="Garden View Studio did not close properly" bind:open={safePrompt} width={480} onclose={() => autostart(false)}>
  <p class="dim">The last session ended unexpectedly (crash, power loss or forced close). Start in <b>safe mode</b> to skip loading your model, camera, microphone and plugins, so you can fix whatever caused it?</p>
  <p class="hint">Logs from the previous session are in Diagnostics → Logs.</p>
  {#snippet footer()}
    <button class="btn" onclick={() => { safePrompt = false; autostart(false); }}>Start normally</button>
    <button class="btn primary" onclick={() => { safePrompt = false; autostart(true); }}>Safe mode</button>
  {/snippet}
</Modal>

<style>
  .app {
    display: flex;
    height: 100vh;
    background:
      radial-gradient(1100px 560px at 78% -12%, color-mix(in oklab, var(--accent) 10%, transparent), transparent 62%),
      radial-gradient(900px 520px at -8% 110%, color-mix(in oklab, var(--leaf) 8%, transparent), transparent 60%),
      var(--bg);
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .body {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 12px;
    padding: 12px;
  }
  .page {
    width: 600px;
    flex: none;
    min-height: 0;
    overflow: auto;
    padding-right: 2px;
  }
  .page.wide {
    flex: 1;
    width: auto;
  }
  .page-inner {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding-bottom: 24px;
  }
  .page.wide .page-inner {
    max-width: 1100px;
    margin: 0 auto;
  }
  .stage-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
    border-radius: 20px;
    overflow: hidden;
    border: 1px solid var(--line);
    background:
      radial-gradient(70% 55% at 50% 100%, color-mix(in oklab, var(--accent) 22%, transparent), transparent 70%),
      radial-gradient(50% 40% at 50% 35%, rgba(255, 255, 255, 0.05), transparent 70%),
      linear-gradient(180deg, #15151f, #0d0d14);
    box-shadow: 0 20px 60px -30px rgba(0, 0, 0, 0.8);
  }
  .stage-wrap.hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }
  .stage-host {
    position: absolute;
    inset: 0;
  }
  .checker {
    background-color: #111118;
    background-image: linear-gradient(45deg, #16161f 25%, transparent 25%), linear-gradient(-45deg, #16161f 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #16161f 75%), linear-gradient(-45deg, transparent 75%, #16161f 75%);
    background-size: 24px 24px;
    background-position: 0 0, 0 12px, 12px -12px, -12px 0;
  }
</style>
