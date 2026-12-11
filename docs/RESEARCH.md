# Research notes (internal)

Working name: **Vriod**. Compiled 2026-12-10 from VTube Studio's public docs/wiki, its public API spec
(DenchiSoft/VTubeStudio on GitHub), Steam review aggregates, community forums and tutorials, and
licensing pages for Live2D, MediaPipe, three-vrm.

## 0. Hard constraints found during research

| Topic | Finding | Consequence for us |
|---|---|---|
| Live2D Cubism Core | Proprietary (Live2D Proprietary Software License). Not on GitHub, not redistributable by default. | We **do not ship** `live2dcubismcore.min.js`. The user (or a licensed distributor) supplies it; the app finds it in the data folder or asks for it. Everything else in our Live2D path (renderer, physics, motions, expressions, pose) is our own code built on the Core's public API. |
| Live2D release license | Small publishers (<10M JPY sales) are exempt **except for "Expandable Applications"**, which is what a model-loading VTuber app is. | Before any public/commercial release, the publisher must sign an Expandable Application agreement with Live2D. Documented in `docs/LICENSING.md`; nothing in code can remove this requirement. |
| Face tracking | Google MediaPipe Face Landmarker (Apache-2.0): 478 landmarks + 52 ARKit-style blendshapes + head matrix, runs locally in WASM with a GPU delegate. | Primary webcam tracker. Fully local, no cloud. |
| VRM | `@pixiv/three-vrm` (MIT) on three.js (MIT); supports VRM 0.x and 1.0, expressions, lookAt, spring bones, MToon. | Our VRM adapter. |
| Phone tracking | iFacialMocap's UDP text protocol is publicly documented and spoken by many iOS/Android apps. | Native UDP receiver in Rust. |
| VTS public API | WebSocket JSON protocol on port 8001, documented publicly, token-based auth with a user prompt. | Compatibility layer for a documented subset only, labelled "untested with specific plugins" until verified. |

## 1. What users love and expect (VTube Studio baseline)
- Drag-in Live2D model folders, auto-setup of standard parameters (ParamAngleX/Y/Z, eyes, mouth, brows, body).
- Webcam tracking that "just works", iPhone (ARKit) tracking for higher quality, NVIDIA Broadcast option.
- Hotkeys for expressions/animations, toggle vs. one-shot, item (prop) system with pinning to the model's art meshes.
- Physics (hair, clothes) from the model's physics3.json, with global strength/wind multipliers.
- Microphone lipsync (volume and "advanced" vowel lipsync).
- Plugin API (Streamer.bot, VNet/collab plugins, Twitch-integration plugins, Stream Deck).
- Spout2 output for transparent OBS capture; virtual camera; NDI.
- Free tier usable for streaming.

## 2. What users dislike
- Webcam tracking jitter and "dead" eyes/brows compared to iPhone; quality ceiling forces hardware purchases.
- Transparency setup in OBS is confusing (Spout plugin install, composite modes, outlines in game capture).
- The UI is dense and modal; settings are scattered; things are found by memorising icons.
- Parameter setup UI is powerful but not visual; hard to understand what an input does to the model.
- Hotkey management: no clear conflict overview, global hotkeys depend on focus settings.
- Configs are per-model files that are easy to lose; no versioning/rollback.

## 3. Frequent bugs / frustrations
- Face lost → model freezes or snaps; recovery sometimes needs camera restart.
- Camera switching / camera in use by another app gives unclear errors.
- Model fails to load with no explanation (missing texture, wrong path casing, old moc version).
- Performance spikes with very large texture atlases (8K) and many items.
- Mouth flapping from background noise when using mic lipsync.

## 4. Missing features / popular requests
- 3D (VRM) in the same app as Live2D.
- Visual event → action automation (Twitch sub → expression → prop → animation) without third-party bots.
- Native browser-source output (perfect alpha in OBS without plugins).
- Recording/replaying tracking for debugging and content.
- Config backups and profile switching.
- Clear diagnostics: "what does the camera see, why is my eye not closing".

## 5. Opportunities (prioritised by value ÷ effort)
1. **Visual parameter mapping with live curves** and per-parameter dead zone/smoothing (One-Euro filter rather than plain EMA → less jitter *and* less lag).
2. **Calibration that actually maps your face range** (neutral + extremes) rather than fixed scales — the single biggest webcam-quality win.
3. **OBS Browser Source output**: a local page that renders the avatar with true alpha. Zero plugin install. Plus chroma-key and transparent window fallback.
4. **Model health checker** before load: missing files, case mismatches, texture sizes/VRAM estimate, moc version, unused expressions.
5. **Unified Live2D + VRM** behind one model-adapter interface.
6. **Event → action rules** and webhooks built in; VTS-API-compatible server so existing tools have a chance to work.
7. **Tracking recorder / replayer** and a tracking lab.
8. **Config versioning** with automatic snapshots.
9. Noise-gated, VAD-driven lipsync with simple vowel (viseme) estimation.

Deliberately **not** pursued now: NVIDIA Broadcast (proprietary SDK, RTX only), cloud anything, built-in
"emotion AI" (low value, privacy cost), Spout2/virtual camera driver (needs native GPU interop; planned, see ARCHITECTURE).
