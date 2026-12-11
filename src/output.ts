/**
 * OBS Browser Source / capture-window page.
 * Receives scene state and per-frame parameter snapshots from Garden View Studio over a local WebSocket and renders
 * the same model, items, background and effects with true alpha. It runs no tracking and no physics:
 * it shows exactly the values the app computed, so the stream matches the preview.
 */
import { createAdapter } from './models/registry';
import type { ModelAdapter } from './models/adapter';
import { Stage, type AssetResolver } from './stage/stage';
import { defaultEffects } from './state/types';

const params = new URLSearchParams(location.search);
const port = params.get('port') ?? location.port;
const origin = `127.0.0.1:${port}`;
(globalThis as any).__VRIOD_CORE_URL__ = `http://${origin}/core/live2dcubismcore.min.js`;

const msg = document.getElementById('msg')!;
const show = (t: string) => {
  msg.textContent = t;
  msg.style.display = t ? 'block' : 'none';
};

let adapter: ModelAdapter | null = null;
let modelKey = '';
let loading: Promise<void> | null = null;
let latest: Record<string, number> | null = null;
/** accumulated parameter state; frames carry only changes */
const state: Record<string, number> = {};
let assets: Record<string, { url: string; kind: 'image' | 'video' } | null> = {};
const resolve: AssetResolver = (id) => assets[id] ?? null;
let frames = 0;
let ws: WebSocket | null = null;

const stage = new Stage(document.getElementById('out')!, (w, h, mul) => adapter?.resize(w, h, (window.devicePixelRatio || 1) * mul), {}, 'output');

async function applyScene(s: any) {
  assets = s.assets ?? {};
  if (s.camera) stage.setCamera(s.camera);
  stage.setBackground(s.background ?? { kind: 'transparent', color: '', color2: '', image: '', blur: 0, vignette: 0 }, resolve);
  stage.setEffects(s.effects ?? defaultEffects());
  stage.setItems(s.items ?? [], resolve);
  const key = s.model ? `${s.model.format}|${s.model.baseUrl}|${s.model.entry}` : '';
  if (key !== modelKey) {
    modelKey = key;
    adapter?.dispose();
    adapter = null;
    stage.setAdapter(null);
    if (s.model) {
      show('Loading avatar…');
      const a = await createAdapter(s.model.format);
      try {
        a.setOptions({ maxTextureSize: s.options?.maxTextureSize ?? 0 });
        await a.load({ baseUrl: s.model.baseUrl, entry: s.model.entry, extras: s.model.extras });
        if (modelKey !== key) {
          a.dispose();
          return;
        }
        adapter = a;
        stage.setAdapter(a);
        stage.layout();
        a.resize(stage.width, stage.height, window.devicePixelRatio || 1);
        show('');
      } catch (e) {
        a.dispose();
        show('Garden View Studio output: ' + (e as Error).message);
        return;
      }
    }
  }
  if (adapter) {
    if (s.transform) adapter.setTransform(s.transform);
    adapter.setOptions({ ...(s.options ?? {}), physics: false, autoBreath: false });
  }
}

function connect() {
  ws = new WebSocket(`ws://${origin}/ws/output`);
  ws.onopen = () => show('');
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data as string);
    if (m.t === 'scene') loading = (loading ?? Promise.resolve()).then(() => applyScene(m));
    else if (m.t === 'f') {
      if (m.full) for (const k in state) delete state[k];
      Object.assign(state, m.v);
      latest = state;
      if (m.c) stage.setCamera(m.c);
    }
  };
  ws.onclose = () => {
    show(params.has('preview') ? '' : 'Waiting for Garden View Studio…');
    setTimeout(connect, 1500);
  };
  ws.onerror = () => ws?.close();
}

function loop(t: number) {
  requestAnimationFrame(loop);
  if (adapter && latest) {
    adapter.applySnapshot(latest);
    latest = null;
    adapter.render();
    frames++;
  }
  stage.updateItems(t);
}

setInterval(() => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ fps: frames / 5, w: stage.width, h: stage.height }));
  frames = 0;
}, 5000);

connect();
requestAnimationFrame(loop);
