<script lang="ts">
  import { House, Box, ScanFace, SlidersHorizontal, Smile, Keyboard, Sticker, Clapperboard, MonitorUp, Workflow, Plug, Settings, Activity, PanelLeftClose, PanelLeftOpen } from '@lucide/svelte';
  import { ui, settings, type Page } from '../state/app.svelte';
  import { Sparkles } from '@lucide/svelte';
  import { live } from '../engine/engine.svelte';

  let collapsed = $state(false);
  type Item = { id: Page; label: string; icon: any; advanced?: boolean };
  const allGroups: { title: string; items: Item[] }[] = [
    { title: '', items: [{ id: 'home', label: 'Studio', icon: House }] },
    {
      title: 'Avatar',
      items: [
        { id: 'models', label: 'Avatars', icon: Box },
        { id: 'tracking', label: 'Face & voice', icon: ScanFace },
        { id: 'expressions', label: 'Expressions', icon: Smile },
        { id: 'hotkeys', label: 'Hotkeys', icon: Keyboard },
        { id: 'parameters', label: 'Parameters', icon: SlidersHorizontal, advanced: true },
      ],
    },
    {
      title: 'Show',
      items: [
        { id: 'items', label: 'Props', icon: Sticker },
        { id: 'scenes', label: 'Scenes', icon: Clapperboard },
        { id: 'output', label: 'Go live', icon: MonitorUp },
      ],
    },
    {
      title: 'Advanced',
      items: [
        { id: 'integrations', label: 'Automation', icon: Workflow, advanced: true },
        { id: 'plugins', label: 'Plugins & API', icon: Plug, advanced: true },
        { id: 'diagnostics', label: 'Diagnostics', icon: Activity, advanced: true },
      ],
    },
    { title: '', items: [{ id: 'settings', label: 'Settings', icon: Settings }] },
  ];
  const groups = $derived(allGroups.map((g) => ({ ...g, items: g.items.filter((i) => settings.theme.advanced || !i.advanced) })).filter((g) => g.items.length));
  const badge = (id: Page) => {
    if (id === 'tracking' && live.webcam?.state === 'error') return 'err';
    if (id === 'models' && live.loadError) return 'err';
    if (id === 'hotkeys' && Object.keys(live.hotkeyErrors).length) return 'warn';
    return '';
  };
</script>

<nav class="side" class:collapsed>
  <div class="brand">
    <img class="logo" src="/brand/lily.png" alt="" aria-hidden="true" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} />
    {#if !collapsed}<div class="name"><span>Garden View</span><small>Studio · {ui.startup?.version ?? ''}</small></div>{/if}
  </div>
  <div class="groups">
    {#each groups as g, gi (gi)}
      {#if g.title && !collapsed}<h4>{g.title}</h4>{:else if gi > 0}<div class="sep"></div>{/if}
      {#each g.items as it (it.id)}
        {@const b = badge(it.id)}
        <button class="nav" class:active={ui.page === it.id} title={collapsed ? it.label : ''} onclick={() => (ui.page = it.id)}>
          <it.icon size={17} strokeWidth={1.9} />
          {#if !collapsed}<span>{it.label}</span>{/if}
          {#if b}<i class="bdot {b}"></i>{/if}
        </button>
      {/each}
    {/each}
  </div>
  <button class="nav adv" class:on={settings.theme.advanced} onclick={() => (settings.theme.advanced = !settings.theme.advanced)} title="Show advanced pages: parameter mapping, automation, plugins, diagnostics">
    <Sparkles size={17} />{#if !collapsed}<span>Advanced</span><i class="sw" aria-hidden="true"><b></b></i>{/if}
  </button>
  <button class="nav collapse" onclick={() => (collapsed = !collapsed)} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
    {#if collapsed}<PanelLeftOpen size={17} />{:else}<PanelLeftClose size={17} /><span>Collapse</span>{/if}
  </button>
</nav>

<style>
  .side {
    width: 214px;
    flex: none;
    display: flex;
    flex-direction: column;
    padding: 14px 10px;
    background: var(--bg-2);
    border-right: 1px solid var(--line);
    transition: width 0.2s var(--ease);
  }
  .side.collapsed {
    width: 62px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 2px 6px 14px;
  }
  .logo {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    flex: none;
    object-fit: cover;
    background: #000;
    box-shadow: 0 0 0 1px var(--line-2), 0 8px 22px -8px var(--accent);
  }
  .name {
    display: flex;
    flex-direction: column;
    line-height: 1.1;
  }
  .name span {
    font-weight: 750;
    font-size: 1.02rem;
    letter-spacing: -0.01em;
    background: linear-gradient(90deg, #fff, color-mix(in oklab, var(--accent) 55%, white));
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
  .name small {
    font-size: 0.66rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: color-mix(in oklab, var(--leaf) 70%, white);
  }
  .groups {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow: auto;
  }
  h4 {
    padding: 14px 10px 6px;
    font-size: 0.66rem;
  }
  .sep {
    height: 1px;
    background: var(--line);
    margin: 10px 8px;
  }
  .nav {
    position: relative;
    display: flex;
    align-items: center;
    gap: 11px;
    height: 34px;
    padding: 0 11px;
    border: 0;
    border-radius: 9px;
    background: transparent;
    color: var(--text-2);
    font-weight: 550;
    cursor: pointer;
    transition: background 0.12s, color 0.12s;
    text-align: left;
  }
  .nav:hover {
    background: rgba(255, 255, 255, 0.04);
    color: var(--text);
  }
  .nav.active {
    background: var(--accent-soft);
    color: var(--text);
  }
  .nav.active::before {
    content: '';
    position: absolute;
    left: -10px;
    top: 8px;
    bottom: 8px;
    width: 3px;
    border-radius: 3px;
    background: var(--accent);
  }
  .nav.active :global(svg) {
    color: var(--accent);
  }
  .bdot {
    position: absolute;
    right: 10px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }
  .collapsed .bdot {
    right: 8px;
    top: 8px;
  }
  .bdot.err {
    background: var(--err);
  }
  .bdot.warn {
    background: var(--warn);
  }
  .collapse {
    color: var(--muted);
  }
  .adv {
    margin-top: 8px;
    color: var(--muted);
  }
  .adv .sw {
    margin-left: auto;
    width: 26px;
    height: 15px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.12);
    position: relative;
    transition: background 0.18s;
  }
  .adv .sw b {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 11px;
    height: 11px;
    border-radius: 50%;
    background: #fff;
    transition: transform 0.18s var(--ease);
  }
  .adv.on .sw {
    background: var(--accent);
  }
  .adv.on .sw b {
    transform: translateX(11px);
  }
</style>
