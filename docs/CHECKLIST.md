# Development checklist

Status legend: ✅ done and tested · 🟡 implemented, not yet verified on real hardware/assets · ⏳ not started / planned

Last updated: 2026-12-11 (milestone 1 + first real Live2D model).

## Verified in this milestone
| Area | Status | How it was verified |
|---|---|---|
| Rust backend: config store, history, export/import, path-escape protection | ✅ | `cargo test` (11 tests) |
| Model health checker (Live2D + VRM: missing files, case mismatch, PNG sizes/VRAM, moc3 header, VRM license field, meta) | ✅ | `cargo test`, real VRM |
| iFacialMocap packet parser | ✅ | `cargo test` |
| Mapping (ranges, invert, dead zone, symmetric curves, One-Euro smoothing), smart setup (Live2D standard/Cubism 2 ids, VRM, perfect sync) | ✅ | `vitest` |
| Live2D motion3 curves (linear/bezier/stepped/inverse), expressions (Add/Multiply/Overwrite), physics normalisation & pendulum | ✅ | `vitest` (unit level) |
| Face solver: head pose from MediaPipe matrix, calibration, eye remap, wink preservation | ✅ | `vitest` |
| Input hub priority / per-input source override / staleness | ✅ | `vitest` |
| VRM loading, smart setup, rendering, expressions, head pose, thumbnails | ✅ | Running app + generated test avatar |
| OBS Browser Source output (transparent), live parameter + expression streaming | ✅ | Output page in a separate browser |
| Plugin API: token approval, auth, queries, custom input injection, events | ✅ | `examples/plugin-node` against running app |
| Webhooks → rules (field filter, timed expression), wrong key rejected (401) | ✅ | curl against running app |
| Global hotkey while another app is focused | ✅ | OS-level key injection |
| Persistence: last scene/model restored on restart | ✅ | App restart |
| Unclean-shutdown detection → safe-mode prompt | ✅ | App restart after forced kill |
| Render loop keeps running when the window is occluded | ✅ | Fixed (WebView2 flags + timer watchdog) |
| Loose .exp3/.motion3 files next to a model (VTube Studio-style) discovered and loaded | ✅ | `cargo test` + real model (15 expressions, 4 motions found) |
| VTube Studio `.vtube.json` import: mappings, hotkeys (bare keys → Ctrl+Shift+key), physics, active expressions | ✅ | `vitest` + real file (21 mappings, 19 hotkeys, nothing skipped) |
| Maximum texture size (downscale on load) for 8K models | 🟡 | Implemented; needs Cubism Core to verify on a real 8K model |
| Stream camera: on-camera frame, off-camera area for props, shots with smooth transitions, "Camera shot" action, OBS output follows | ✅ | Running app + OBS output page |
| Backdrop picker (transparent, green screen, colours, gradients, images/videos, blur, vignette); drop files onto stage to place props | ✅ | Running app (drop-to-place: code path only, not dropped by hand) |
| Studio side panel: tabs (Expressions, Props, Hotkeys, Tune); drag props from the panel or Props page onto the stage, on or off camera | ✅ | Running app |
| Crash prompt shows once per launch (not after UI reload) | ✅ | Running app |
| Frame cost | ✅ | ~0.9 ms/frame with test avatar at 60 fps (debug build) |
| Release build resource use | ✅ | 3.4 % of a 12-thread CPU, ~600 MB incl. all WebView2 helper processes, 60 fps + 1 OBS client |
| Release build: embedded UI, OBS page and MediaPipe assets served | ✅ | Ran `vriod.exe` from target/release |

## Performance follow-ups
- Done: OBS frames carry only changed parameters (rounded 1e-4), nothing when still, full frame every 2 s; in-app preview draws at half rate while OBS is connected (setting).
- Idle CPU (~0.4 core) can drop further: send output frames as a compact binary array instead of JSON, and
  skip rendering when no parameter changed (static avatar with tracking off).

## Implemented, needs verification with real assets/hardware
| Area | Status | Notes |
|---|---|---|
| Live2D renderer with Cubism Core 5 r5 (masks, layering, textures), loose expressions, VTS import | ✅ | Two real models (ANIYA: 8K textures; 魔女: 64k vertices, 279 params) render correctly |
| Live2D Core in a background worker (64k-vertex rig: Core 12.5 ms in worker, main thread 1.6 ms/frame, 464 draw calls) | ✅ | Measured in app; falls back to main thread if the worker fails |
| Webcam tracking (MediaPipe GPU) | ✅ | Real camera; limited by camera fps in low light |
| Webcam axis directions / calibration feel | 🟡 | Needs the user to judge; invert toggles exist |
| Calibration flow (neutral / eyes closed / mouth open) | 🟡 | Depends on webcam |
| Microphone lipsync (worklet meter, adaptive gate, VAD, vowel estimate) | 🟡 | Depends on mic permission |
| Phone tracking (iFacialMocap UDP) | 🟡 | Parser tested; needs a phone. Head axis signs may need the invert toggles |
| Items (PNG/GIF/APNG/WebP/WebM), pinning to art mesh / bone, animations | 🟡 | UI + compositor built; not exercised with files yet |
| Scene switching with model change, scene import/export | 🟡 | |
| Capture window (transparent borderless) | 🟡 | |
| Onboarding wizard | 🟡 | Renders; full flow needs camera |
| Installer (NSIS + MSI), portable mode (`portable.flag`) | 🟡 | Built by `npm run tauri build` |

## Not done yet (honest list)
| Feature | Why / plan |
|---|---|
| Spout2, virtual camera, NDI | Need native GPU interop/driver/NDI runtime. Browser Source covers OBS/Streamlabs today. |
| Native Twitch / YouTube / Discord integrations | Need registered OAuth apps. Streamer.bot → webhooks covers Twitch/YouTube events today. |
| Collaboration (remote participants) | Not started. Needs relay/TURN design and security review. |
| Auto-updater | Needs signing keys + update endpoint. UI states this honestly. |
| GPU usage metric | Needs PDH/NVML/D3DKMT queries. Shown as "n/a". |
| Bloom post-processing | Glow/outline/colour/blur via GPU CSS filters exist; true bloom needs a GL compositing pass. |
| MIDI / gamepad input | Not wired yet (Web MIDI available in WebView2). |
| Per-scene tracking presets | Scenes store model/position/items/expressions/background/effects; tracking settings are global. |
| Base64 item upload via API (`ItemLoadRequest` with `customDataBase64`) | Files must be in the item library. |
| Translations | English only; strings are centralised per component, not yet extracted. |
| macOS / Linux builds | Architecture is portable (Tauri); untested. |
| Code signing | Installer is unsigned → SmartScreen warning. |

## Known issues
- WebView2 asks for camera/microphone permission the first time (per data folder). Expected behaviour.
- Dev mode only: Vite dependency re-optimisation reloads the UI once on first run.
- VRM spring-bone "strength" is approximated by scaling gravity (three-vrm has no global stiffness multiplier).
