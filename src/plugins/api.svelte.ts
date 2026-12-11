/**
 * Plugin API (WebSocket, port 8001 by default).
 *
 * Implements a documented subset of the public VTube Studio API message format so existing community
 * tools *can* connect — compatibility is per message type (see docs/API.md), and has not been verified
 * against specific third-party plugins. Garden View Studio-specific requests use the "Garden View Studio" prefix.
 *
 * Security: every plugin must request a token, which the user approves in a dialog; tokens carry a
 * permission list the user can edit or revoke in Plugins. Unauthenticated clients can only ask for state.
 */
import { ipc, on } from '../lib/ipc';
import { logger } from '../lib/log';
import { clamp, uid } from '../lib/math';
import { hotkeys, items, library, plugins, profile, scenes, settings, ui } from '../state/app.svelte';
import type { PluginGrant } from '../state/types';
import { getAdapter, hub, live, loadModel, onEngineEvent, runActions, setExpression, switchScene, emitEvent } from '../engine/engine.svelte';
import { triggerHotkey } from '../engine/hotkeys.svelte';
import { INPUTS } from '../tracking/params';

const log = logger('api');
const API = 'VTubeStudioPublicAPI';
const startedAt = Date.now();

export const PERMISSIONS: { id: string; label: string; detail: string }[] = [
  { id: 'read', label: 'Read state', detail: 'Model, parameters, expressions, hotkeys, scenes' },
  { id: 'hotkeys', label: 'Trigger hotkeys', detail: 'Run your hotkeys and their actions' },
  { id: 'expressions', label: 'Change expressions', detail: 'Turn expressions on and off' },
  { id: 'parameters', label: 'Send tracking data', detail: 'Create custom inputs and inject parameter values' },
  { id: 'models', label: 'Load and move models', detail: 'Switch the active model and move/scale it' },
  { id: 'items', label: 'Items', detail: 'Show and remove items' },
  { id: 'scenes', label: 'Scenes', detail: 'Switch scenes' },
  { id: 'events', label: 'Events', detail: 'Be notified when models load, hotkeys fire, tracking changes' },
];

interface Session {
  id: number;
  grant: PluginGrant | null;
  subs: Set<string>;
  connectedAt: number;
  messages: number;
  pendingToken: boolean;
}

export const sessions = new Map<number, Session>();

class ApiError extends Error {
  constructor(public code: number, msg: string) {
    super(msg);
  }
}

function send(client: number, messageType: string, data: unknown, requestID = '') {
  ipc.apiSend(client, JSON.stringify({ apiName: API, apiVersion: '1.0', timestamp: Date.now(), messageType, requestID, data })).catch(() => {});
}

function need(s: Session, perm: string) {
  if (!s.grant) throw new ApiError(8, 'This request requires authentication. Send AuthenticationRequest first.');
  if (!s.grant.enabled) throw new ApiError(8, 'This plugin has been disabled by the user in Garden View Studio → Plugins.');
  if (!s.grant.permissions.includes(perm)) throw new ApiError(9, `The user has not granted the "${perm}" permission to this plugin.`);
}

function modelInfo() {
  const m = live.model;
  return { modelLoaded: !!m, modelName: m?.name ?? '', modelID: m?.id ?? '' };
}

/** VTS "size" (-100..100) ↔ scale */
const sizeToScale = (size: number) => Math.pow(10, clamp(size, -100, 100) / 100);
const scaleToSize = (s: number) => Math.round(Math.log10(Math.max(1e-3, s)) * 100 * 100) / 100;

function inputInfo(id: string) {
  const d = INPUTS.find((i) => i.id === id);
  const c = hub.custom.get(id);
  return {
    name: id,
    addedBy: c ? c.owner : 'Garden View Studio',
    value: hub.get(id),
    min: d?.min ?? c?.min ?? 0,
    max: d?.max ?? c?.max ?? 1,
    defaultValue: d?.neutral ?? c?.neutral ?? 0,
  };
}

async function requestToken(s: Session, d: any): Promise<string> {
  const name = String(d?.pluginName ?? '').slice(0, 32);
  const dev = String(d?.pluginDeveloper ?? '').slice(0, 32);
  if (name.length < 3 || dev.length < 3) throw new ApiError(51, 'pluginName and pluginDeveloper must be 3–32 characters.');
  if (s.pendingToken || ui.pluginPrompt) throw new ApiError(52, 'A token request is already waiting for the user.');
  s.pendingToken = true;
  const icon = typeof d?.pluginIcon === 'string' && d.pluginIcon.length < 400_000 ? d.pluginIcon : '';
  const ok = await new Promise<boolean>((resolve) => {
    ui.pluginPrompt = { pluginName: name, developer: dev, icon, resolve };
  });
  ui.pluginPrompt = null;
  s.pendingToken = false;
  if (!ok) throw new ApiError(50, 'The user denied API access for this plugin.');
  const token = uid('tok') + uid() + uid();
  plugins.grants.push({ token, pluginName: name, developer: dev, icon, approvedAt: Date.now(), lastSeen: Date.now(), enabled: true, permissions: PERMISSIONS.map((p) => p.id) });
  return token;
}

async function handle(s: Session, msg: any): Promise<[string, unknown]> {
  const d = msg.data ?? {};
  const t: string = msg.messageType;
  switch (t) {
    case 'APIStateRequest':
      return ['APIStateResponse', { active: true, vTubeStudioVersion: 'Garden View Studio ' + (ui.startup?.version ?? ''), currentSessionAuthenticated: !!s.grant }];
    case 'AuthenticationTokenRequest':
      return ['AuthenticationTokenResponse', { authenticationToken: await requestToken(s, d) }];
    case 'AuthenticationRequest': {
      const g = plugins.grants.find((x) => x.token === d.authenticationToken && x.pluginName === d.pluginName && x.developer === d.pluginDeveloper);
      if (g && g.enabled) {
        s.grant = g;
        g.lastSeen = Date.now();
        return ['AuthenticationResponse', { authenticated: true, reason: 'Token valid. The plugin is allowed to use the API.' }];
      }
      return ['AuthenticationResponse', { authenticated: false, reason: g ? 'This plugin was disabled by the user.' : 'Token invalid or revoked. Request a new token.' }];
    }
    case 'StatisticsRequest':
      need(s, 'read');
      return ['StatisticsResponse', { uptime: Date.now() - startedAt, framerate: live.fps, vTubeStudioVersion: 'Garden View Studio', allowedPlugins: plugins.grants.length, connectedPlugins: sessions.size, startedWithSteam: false, windowWidth: ui.stageSize.w, windowHeight: ui.stageSize.h, windowIsFullscreen: false }];
    case 'VTSFolderInfoRequest':
      need(s, 'read');
      return ['VTSFolderInfoResponse', { models: 'library', backgrounds: 'items', items: 'items', config: 'config', logs: 'logs', backup: 'backups' }];
    case 'CurrentModelRequest': {
      need(s, 'read');
      const tr = profile.current?.transform;
      const a = getAdapter();
      return ['CurrentModelResponse', {
        ...modelInfo(), vtsModelName: live.model?.name ?? '', vtsModelIconName: '', live2DModelName: live.model?.name ?? '',
        modelLoadTime: 0, timeSinceModelLoaded: 0, numberOfLive2DParameters: live.params.length, numberOfLive2DArtmeshes: a?.anchors().length ?? 0,
        hasPhysicsFile: !!live.report?.hasPhysics, numberOfTextures: live.report?.textures.length ?? 0, textureResolution: live.report?.textures[0]?.width ?? 0,
        modelPosition: { positionX: tr?.x ?? 0, positionY: tr?.y ?? 0, rotation: tr?.rotation ?? 0, size: scaleToSize(tr?.scale ?? 1) },
      }];
    }
    case 'AvailableModelsRequest':
      need(s, 'read');
      return ['AvailableModelsResponse', { numberOfModels: library.models.length, availableModels: library.models.map((m) => ({ modelLoaded: live.model?.id === m.id, modelName: m.name, modelID: m.id, vtsModelName: m.name, vtsModelIconName: '' })) }];
    case 'ModelLoadRequest': {
      need(s, 'models');
      if (!library.models.some((m) => m.id === d.modelID)) throw new ApiError(150, 'No model with this modelID.');
      const ok = await loadModel(d.modelID);
      if (!ok) throw new ApiError(152, live.loadError || 'The model could not be loaded.');
      return ['ModelLoadResponse', { modelID: d.modelID }];
    }
    case 'MoveModelRequest': {
      need(s, 'models');
      const tr = profile.current?.transform;
      if (!tr) throw new ApiError(200, 'No model loaded.');
      const rel = !!d.valuesAreRelativeToModel;
      const target = {
        x: d.positionX !== undefined ? (rel ? tr.x : 0) + Number(d.positionX) : tr.x,
        y: d.positionY !== undefined ? (rel ? tr.y : 0) + Number(d.positionY) : tr.y,
        rotation: d.rotation !== undefined ? (rel ? tr.rotation : 0) + Number(d.rotation) : tr.rotation,
        scale: d.size !== undefined ? (rel ? tr.scale * sizeToScale(Number(d.size)) : sizeToScale(Number(d.size))) : tr.scale,
      };
      animateTransform(target, clamp(Number(d.timeInSeconds ?? 0), 0, 2));
      return ['MoveModelResponse', {}];
    }
    case 'HotkeysInCurrentModelRequest':
      need(s, 'read');
      return ['HotkeysInCurrentModelResponse', { ...modelInfo(), availableHotkeys: hotkeys.list.filter((h) => !h.modelId || h.modelId === live.model?.id).map((h) => ({ name: h.name, type: h.actions[0]?.type ?? 'none', description: h.actions.map((a) => a.type).join(', '), file: '', hotkeyID: h.id, keyCombination: h.keys ? h.keys.split('+') : [], onScreenButtonID: -1 })) }];
    case 'HotkeyTriggerRequest': {
      need(s, 'hotkeys');
      const h = hotkeys.list.find((x) => x.id === d.hotkeyID || x.name === d.hotkeyID);
      if (!h) throw new ApiError(300, 'No hotkey with this ID or name.');
      triggerHotkey(h, true);
      return ['HotkeyTriggerResponse', { hotkeyID: h.id }];
    }
    case 'ExpressionStateRequest':
      need(s, 'read');
      return ['ExpressionStateResponse', { ...modelInfo(), expressions: live.expressions.filter((e) => !d.expressionFile || e === d.expressionFile || e + '.exp3.json' === d.expressionFile).map((e) => ({ name: e, file: e, active: live.activeExpressions.includes(e), deactivateWhenKeyIsLetGo: false, autoDeactivateAfterSeconds: false, secondsRemaining: 0, usedInHotkeys: [], parameters: [] })) }];
    case 'ExpressionActivationRequest': {
      need(s, 'expressions');
      const name = live.expressions.find((e) => e === d.expressionFile || e + '.exp3.json' === d.expressionFile || d.expressionFile?.endsWith('/' + e + '.exp3.json'));
      if (!name) throw new ApiError(450, 'Expression not found in the current model.');
      setExpression(name, !!d.active);
      return ['ExpressionActivationResponse', {}];
    }
    case 'ArtMeshListRequest': {
      need(s, 'read');
      const names = getAdapter()?.anchors() ?? [];
      return ['ArtMeshListResponse', { modelLoaded: !!live.model, numberOfArtMeshNames: names.length, numberOfArtMeshTags: 0, artMeshNames: names, artMeshTags: [] }];
    }
    case 'InputParameterListRequest':
      need(s, 'read');
      return ['InputParameterListResponse', { ...modelInfo(), customParameters: [...hub.custom.keys()].map(inputInfo), defaultParameters: INPUTS.filter((i) => i.group !== 'ARKit').map((i) => inputInfo(i.id)) }];
    case 'ParameterValueRequest':
      need(s, 'read');
      if (!hub.allIds().includes(d.name)) throw new ApiError(500, 'Unknown parameter.');
      return ['ParameterValueResponse', inputInfo(d.name)];
    case 'Live2DParameterListRequest': {
      need(s, 'read');
      const a = getAdapter();
      return ['Live2DParameterListResponse', { ...modelInfo(), parameters: live.params.map((p) => ({ name: p.id, value: a?.getParameter(p.id) ?? 0, min: p.min, max: p.max, defaultValue: p.default })) }];
    }
    case 'ParameterCreationRequest': {
      need(s, 'parameters');
      const name = String(d.parameterName ?? '');
      if (!/^[A-Za-z0-9]{4,32}$/.test(name)) throw new ApiError(352, 'Parameter names must be 4–32 letters or digits.');
      if (INPUTS.some((i) => i.id === name)) throw new ApiError(353, 'A default parameter already has this name.');
      const ex = hub.custom.get(name);
      if (ex && ex.owner !== s.grant!.pluginName) throw new ApiError(354, 'Another plugin owns this parameter.');
      hub.custom.set(name, { id: name, min: Number(d.min ?? 0), max: Number(d.max ?? 1), neutral: Number(d.defaultValue ?? 0), description: String(d.explanation ?? '').slice(0, 256), owner: s.grant!.pluginName });
      return ['ParameterCreationResponse', { parameterName: name }];
    }
    case 'ParameterDeletionRequest': {
      need(s, 'parameters');
      const c = hub.custom.get(d.parameterName);
      if (!c) throw new ApiError(400, 'Parameter not found.');
      if (c.owner !== s.grant!.pluginName) throw new ApiError(401, 'Only the plugin that created a parameter can delete it.');
      hub.custom.delete(d.parameterName);
      return ['ParameterDeletionResponse', { parameterName: d.parameterName }];
    }
    case 'InjectParameterDataRequest': {
      need(s, 'parameters');
      const list = Array.isArray(d.parameterValues) ? d.parameterValues.slice(0, 200) : [];
      const vals: Record<string, number> = {};
      for (const p of list) {
        if (!hub.allIds().includes(p.id)) throw new ApiError(453, `Unknown parameter "${p.id}".`);
        const w = clamp(Number(p.weight ?? 1), 0, 1);
        const base = d.mode === 'add' ? hub.get(p.id) : 0;
        const v = Number(p.value);
        if (!Number.isFinite(v)) continue;
        vals[p.id] = d.mode === 'add' ? base + v * w : hub.get(p.id) + (v - hub.get(p.id)) * w;
      }
      if (d.faceFound) vals.FaceFound = 1;
      hub.write('plugin', vals);
      return ['InjectParameterDataResponse', {}];
    }
    case 'GetCurrentModelPhysicsRequest':
      need(s, 'read');
      return ['GetCurrentModelPhysicsResponse', { ...modelInfo(), modelHasPhysics: !!live.report?.hasPhysics, physicsSwitchedOn: settings.physics.enabled, usingLegacyPhysics: false, physicsFPSSetting: -1, baseStrength: Math.round(settings.physics.strength * 50), baseWind: Math.round(settings.physics.wind * 100), apiPhysicsOverrideActive: false, apiPhysicsOverridePluginName: '', physicsGroups: [] }];
    case 'SetCurrentModelPhysicsRequest': {
      need(s, 'models');
      const st = d.strengthOverrides?.[0];
      const wi = d.windOverrides?.[0];
      if (st && st.setBaseValue) settings.physics.strength = clamp(Number(st.value) / 50, 0, 2);
      if (wi && wi.setBaseValue) settings.physics.wind = clamp(Number(wi.value) / 100, -1, 1);
      return ['SetCurrentModelPhysicsResponse', {}];
    }
    case 'ItemListRequest':
      need(s, 'read');
      return ['ItemListResponse', { itemsInSceneCount: live.ephemeralItems.length, totalItemsAllowedCount: 100, canLoadItemsRightNow: true, availableSpots: [], itemInstancesInScene: live.ephemeralItems.map((i) => ({ fileName: items.assets.find((a) => a.id === i.assetId)?.file ?? '', instanceID: i.id, order: i.order, type: 'PNG', censored: false, flipped: i.flip, locked: false, smoothing: 0, framerate: 0, frameCount: 0, currentFrame: 0, pinnedToModel: !!i.pin, pinnedModelID: '', pinnedArtMeshID: i.pin?.anchor ?? '', groupName: '', sceneName: '', fromWorkshop: false })), availableItemFiles: items.assets.map((a) => ({ fileName: a.file, type: a.kind === 'video' ? 'Video' : 'PNG', loadedCount: live.ephemeralItems.filter((i) => i.assetId === a.id).length })) }];
    case 'ItemLoadRequest': {
      need(s, 'items');
      const asset = items.assets.find((a) => a.file === d.fileName || a.id === d.fileName || a.name === d.fileName);
      if (!asset) throw new ApiError(750, 'Item file not found in the Garden View Studio item library (base64 item upload is not supported yet).');
      const before = new Set(live.ephemeralItems.map((i) => i.id));
      runActions([{ type: 'item', itemId: asset.id, mode: 'spawn' }]);
      const inst = live.ephemeralItems.find((i) => !before.has(i.id));
      if (inst) {
        if (d.positionX !== undefined) inst.x = clamp(Number(d.positionX), -1.5, 1.5);
        if (d.positionY !== undefined) inst.y = clamp(Number(d.positionY), -1.5, 1.5);
        if (d.size !== undefined) inst.scale = clamp(Number(d.size) * 3, 0.05, 5);
        if (d.rotation !== undefined) inst.rotation = Number(d.rotation);
        if (d.flipped !== undefined) inst.flip = !!d.flipped;
        if (d.order !== undefined) inst.layer = Number(d.order) < 0 ? 'back' : 'front';
      }
      return ['ItemLoadResponse', { instanceID: inst?.id ?? '', fileName: asset.file }];
    }
    case 'ItemUnloadRequest': {
      need(s, 'items');
      const ids: string[] = d.unloadAllInScene ? live.ephemeralItems.map((i) => i.id) : (d.instanceIDs ?? []);
      const files: string[] = d.fileNames ?? [];
      const removed = live.ephemeralItems.filter((i) => ids.includes(i.id) || files.includes(items.assets.find((a) => a.id === i.assetId)?.file ?? ''));
      live.ephemeralItems = live.ephemeralItems.filter((i) => !removed.includes(i));
      return ['ItemUnloadResponse', { unloadedItems: removed.map((i) => ({ instanceID: i.id, fileName: items.assets.find((a) => a.id === i.assetId)?.file ?? '' })) }];
    }
    case 'EventSubscriptionRequest': {
      need(s, 'events');
      const known = ['TestEvent', 'ModelLoadedEvent', 'HotkeyTriggeredEvent', 'TrackingStatusChangedEvent', 'ModelMovedEvent', 'VriodSceneChangedEvent', 'VriodExpressionChangedEvent'];
      if (d.eventName) {
        if (!known.includes(d.eventName)) throw new ApiError(600, `Event "${d.eventName}" is not supported. Supported: ${known.join(', ')}.`);
        if (d.subscribe) s.subs.add(d.eventName);
        else s.subs.delete(d.eventName);
      } else if (!d.subscribe) s.subs.clear();
      if (d.eventName === 'TestEvent' && d.subscribe) setTimeout(() => send(s.id, 'TestEvent', { yourTestMessage: d.config?.testMessageForEvent ?? '', counter: 0 }), 100);
      return ['EventSubscriptionResponse', { subscribedEventCount: s.subs.size, subscribedEvents: [...s.subs] }];
    }
    // ---- Garden View Studio-specific ----
    case 'VriodSceneListRequest':
      need(s, 'read');
      return ['VriodSceneListResponse', { activeSceneID: scenes.activeId, scenes: scenes.list.map((x) => ({ id: x.id, name: x.name })) }];
    case 'VriodSceneSwitchRequest': {
      need(s, 'scenes');
      const sc = scenes.list.find((x) => x.id === d.sceneID || x.name === d.sceneName);
      if (!sc) throw new ApiError(800, 'Scene not found.');
      await switchScene(sc.id);
      return ['VriodSceneSwitchResponse', { sceneID: sc.id }];
    }
    case 'VriodTriggerEventRequest': {
      need(s, 'hotkeys');
      const name = String(d.eventName ?? '').slice(0, 64);
      emitEvent('api', { name, data: d.data, plugin: s.grant!.pluginName });
      return ['VriodTriggerEventResponse', { eventName: name }];
    }
    default:
      throw new ApiError(5, `Unknown or unsupported messageType "${t}". See Garden View Studio docs/API.md for supported requests.`);
  }
}

let tweenId = 0;
function animateTransform(target: { x: number; y: number; rotation: number; scale: number }, seconds: number) {
  const tr = profile.current?.transform;
  if (!tr) return;
  const id = ++tweenId;
  const from = { x: tr.x, y: tr.y, rotation: tr.rotation, scale: tr.scale };
  const start = performance.now();
  const step = () => {
    if (id !== tweenId || !profile.current) return;
    const k = seconds > 0 ? Math.min(1, (performance.now() - start) / (seconds * 1000)) : 1;
    const e = k * k * (3 - 2 * k);
    const t = profile.current.transform;
    t.x = from.x + (target.x - from.x) * e;
    t.y = from.y + (target.y - from.y) * e;
    t.rotation = from.rotation + (target.rotation - from.rotation) * e;
    t.scale = from.scale + (target.scale - from.scale) * e;
    if (k < 1) requestAnimationFrame(step);
  };
  step();
}

function broadcast(event: string, data: unknown) {
  for (const s of sessions.values()) if (s.subs.has(event) && s.grant?.enabled) send(s.id, event, data);
}

export const apiView = $state({ running: false, port: 0, error: '', sessions: [] as { id: number; name: string; developer: string; authenticated: boolean; connectedAt: number; messages: number }[] });
function refreshView() {
  apiView.sessions = [...sessions.values()].map((s) => ({ id: s.id, name: s.grant?.pluginName ?? '(not authenticated)', developer: s.grant?.developer ?? '', authenticated: !!s.grant, connectedAt: s.connectedAt, messages: s.messages }));
}

export async function startApi() {
  if (!settings.api.enabled) return;
  try {
    apiView.port = await ipc.apiStart(settings.api.port, settings.api.discovery);
    apiView.running = true;
    apiView.error = '';
  } catch (e) {
    apiView.running = false;
    apiView.error = String(e);
    log.error('plugin API did not start', e);
  }
}
export async function stopApi() {
  await ipc.apiStop().catch(() => {});
  apiView.running = false;
  sessions.clear();
  refreshView();
}

export function disconnectPlugin(token: string) {
  for (const s of sessions.values()) if (s.grant?.token === token) ipc.apiDisconnect(s.id).catch(() => {});
}

export function initApi() {
  on<number>('api-open', (id) => {
    sessions.set(id, { id, grant: null, subs: new Set(), connectedAt: Date.now(), messages: 0, pendingToken: false });
    refreshView();
  });
  on<number>('api-close', (id) => {
    sessions.delete(id);
    refreshView();
  });
  setInterval(refreshView, 2000);
  on<{ client: number; text: string }>('api-request', async ({ client, text }) => {
    let s = sessions.get(client);
    if (!s) {
      s = { id: client, grant: null, subs: new Set(), connectedAt: Date.now(), messages: 0, pendingToken: false };
      sessions.set(client, s);
    }
    s.messages++;
    let msg: any;
    try {
      msg = JSON.parse(text);
    } catch {
      send(client, 'APIError', { errorID: 1, message: 'Message is not valid JSON.' });
      return;
    }
    const rid = typeof msg.requestID === 'string' ? msg.requestID.slice(0, 64) : '';
    try {
      if (msg.apiName !== API && msg.apiName !== 'Vriod') throw new ApiError(1, 'apiName must be "VTubeStudioPublicAPI".');
      if (typeof msg.messageType !== 'string') throw new ApiError(4, 'messageType missing.');
      const [type, data] = await handle(s, msg);
      send(client, type, data, rid);
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(0, (e as Error).message);
      if (!(e instanceof ApiError)) log.warn('API handler error', e);
      send(client, 'APIError', { errorID: err.code, message: err.message }, rid);
    }
  });
  onEngineEvent((name, p) => {
    if (name === 'hotkey') broadcast('HotkeyTriggeredEvent', { hotkeyID: p.id, hotkeyAction: '', hotkeyFile: '', hotkeyTriggeredByAPI: false, modelID: live.model?.id ?? '', modelName: live.model?.name ?? '', isLive2DItem: false });
    if (name === 'faceFound' || name === 'faceLost') broadcast('TrackingStatusChangedEvent', { faceFound: name === 'faceFound', leftHandFound: false, rightHandFound: false });
    if (name === 'scene') broadcast('VriodSceneChangedEvent', p);
    if (name === 'expression') broadcast('VriodExpressionChangedEvent', p);
  });
  let lastModel = '';
  setInterval(() => {
    const id = live.model?.id ?? '';
    if (id !== lastModel) {
      lastModel = id;
      broadcast('ModelLoadedEvent', { modelLoaded: !!id, modelName: live.model?.name ?? '', modelID: id });
    }
  }, 250);
}
