# Vriod architecture

## Stack and why
| Layer | Choice | Reason |
|---|---|---|
| Shell | **Tauri 2** (Rust) + WebView2 | ~10× smaller and lighter than Electron; native code for sockets, file scanning, hotkeys; macOS/Linux targets exist. |
| UI | **Svelte 5** + TypeScript, Lucide icons (ISC) | Compiles to plain DOM updates, no virtual-DOM overhead next to a 60 fps render loop. |
| Live2D | Own WebGL2 renderer + own physics/motion/expression/pose runtime on top of the **user-supplied Cubism Core** | Core is proprietary and cannot be bundled; everything else is original code. |
| 3D | three.js + @pixiv/three-vrm (MIT) | Mature VRM 0.x/1.0 support, spring bones, MToon. |
| Webcam tracking | MediaPipe Face Landmarker (Apache-2.0) in a **Web Worker**, GPU delegate | 52 blendshapes + head pose; runs off the UI/render thread; fully local. |
| Phone tracking | Rust UDP receiver, iFacialMocap protocol | Works with many iOS/Android apps. |
| Servers | Rust (axum): output server + VTS-compatible WebSocket API | Native, isolated from the renderer; a misbehaving plugin cannot block a frame. |

## Process / thread layout
```
Rust core ──────────────────────────────────────────────────────────────
 config store (atomic JSON + version history)    model scanner/health check
 axum :<output port>  /output (OBS page) /files/* (model assets, sandboxed)
                      /ws/output (frame state)  /hook/:name (webhooks)
 axum :8001  VTS-compatible WebSocket API  ──► events to UI ──► replies
 UDP :49983  iFacialMocap receiver          ──► events to UI
 global shortcuts (plugin), cursor position, process CPU/RAM
WebView (UI thread) ─────────────────────────────────────────────────────
 Engine loop (rAF, FPS cap):  inputs → mapping → model adapter → render
 Stage = layered compositor: background │ items(behind) │ model canvas │ items(front)
 Model adapters: Live2DAdapter (WebGL2), VrmAdapter (three.js)
Worker: MediaPipe face landmarker   AudioWorklet: level/VAD
```

## Data flow per frame
1. **Inputs** (`src/engine/inputs.ts`): a flat `Map<name, value>` of tracking parameters (VTS-style names:
   FaceAngleX, EyeOpenLeft, MouthSmile, VoiceVolume…, plus the 52 raw ARKit blendshapes). Each provider
   (webcam, phone, audio, mouse, plugins, replay) writes into its own slot; a **source-selection table**
   picks which provider owns each input.
2. **Mapping** (`src/engine/mapping.ts`): per model, a list of `{input → output, in/out range, clamp, invert,
   dead zone, curve, smoothing}`. Smoothing is a One-Euro filter (low jitter at rest, low lag in motion).
3. **Model adapter**: applies mapped values, then expressions, motions, auto blink/breath, physics, update, draw.
4. **Output**: if an OBS page is connected, the frame state (param values + scene) is sent through Rust to it.

## Model format plug-in interface
`ModelAdapter` (src/models/adapter.ts): `load(source)`, `parameters()`, `setParameter(id,v,weight)`,
`expressions()`, `motions()`, `update(dt)`, `render()`, `anchor(name) → screen point` (item pinning),
`dispose()`. Add a format by implementing it and registering in `src/models/registry.ts`.

## Persistence
`%APPDATA%/com.vriod.app/` → `config/*.json` (settings, models, scenes, hotkeys, rules, plugins),
`history/<doc>/<ts>.json` (last 30 versions of every doc), `logs/`, `backups/`, `thumbs/`, `core/` (Cubism Core).
Writes are atomic (temp file + rename).

## Failure isolation
- Camera/worker errors → tracker state `error` with a message; restart without restarting the app.
- Model load returns a `ModelReport` with every problem found; nothing fails silently.
- Plugins are external processes over WebSocket, rate-limited and permission-checked.
- Unclean shutdown is detected (lock file) → next launch offers **Safe mode** (no auto-load, no API, no camera).

## Not yet implemented (honest list, see CHECKLIST.md)
Spout2 / virtual camera / NDI (need native GPU interop), native Twitch/YouTube auth (use Streamer.bot →
webhooks meanwhile), collaboration networking, auto-updater signing keys, macOS/Linux builds.
