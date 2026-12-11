# Vriod plugin API

Local WebSocket server, default `ws://localhost:8001` (Settings → Plugins & API). Only connections from
this computer are accepted. Messages use the same JSON envelope as the publicly documented VTube Studio
API, so tools written for it *may* work — but only the requests listed below are implemented, and no
third-party plugin has been verified yet. Unknown requests return `APIError` with `errorID: 5`.

```json
{ "apiName": "VTubeStudioPublicAPI", "apiVersion": "1.0", "requestID": "any-id", "messageType": "…Request", "data": { } }
```

Rate limit: 240 messages/s per connection (burst 480). Max message size 8 MB.

## Authentication & permissions
1. `AuthenticationTokenRequest { pluginName, pluginDeveloper, pluginIcon? }` (names 3–32 chars, icon = base64 PNG).
   Vriod shows an approval dialog. Response `{ authenticationToken }`, or `APIError 50` if denied.
2. On every new connection: `AuthenticationRequest { pluginName, pluginDeveloper, authenticationToken }` →
   `{ authenticated, reason }`.

The user can disable a plugin, revoke it, or remove individual permissions at any time. Permissions:
`read`, `hotkeys`, `expressions`, `parameters`, `models`, `items`, `scenes`, `events`. A request needing a
missing permission returns `APIError 9`.

## Requests
| messageType | permission | notes |
|---|---|---|
| `APIStateRequest` | none | `{ active, vTubeStudioVersion: "Vriod x.y.z", currentSessionAuthenticated }` |
| `StatisticsRequest` | read | uptime (ms), framerate, plugin counts, window size |
| `VTSFolderInfoRequest` | read | names of Vriod's data sub-folders |
| `CurrentModelRequest` | read | includes `modelPosition {positionX, positionY, rotation, size}` |
| `AvailableModelsRequest` | read | library models with `modelID` |
| `ModelLoadRequest {modelID}` | models | waits until loaded; `APIError 152` with the reason on failure |
| `MoveModelRequest {timeInSeconds, valuesAreRelativeToModel, positionX?, positionY?, rotation?, size?}` | models | size −100…100 maps to scale 10^(size/100); animated over ≤2 s |
| `HotkeysInCurrentModelRequest` | read | Vriod hotkeys usable with the current model |
| `HotkeyTriggerRequest {hotkeyID}` | hotkeys | ID or name |
| `ExpressionStateRequest {expressionFile?}` | read | |
| `ExpressionActivationRequest {expressionFile, active}` | expressions | name or `name.exp3.json` |
| `ArtMeshListRequest` | read | Live2D drawables / VRM bones |
| `InputParameterListRequest` | read | default + custom tracking inputs with values |
| `ParameterValueRequest {name}` | read | |
| `Live2DParameterListRequest` | read | model parameters (VRM: virtual params such as `HeadYaw`, `Exp:happy`) |
| `ParameterCreationRequest {parameterName, explanation, min, max, defaultValue}` | parameters | 4–32 letters/digits; only the creator may delete |
| `ParameterDeletionRequest {parameterName}` | parameters | |
| `InjectParameterDataRequest {mode: "set"\|"add", faceFound?, parameterValues:[{id, value, weight?}]}` | parameters | values expire after 1.5 s unless resent; plugin input wins over phone/webcam for that input |
| `GetCurrentModelPhysicsRequest` | read | base strength/wind |
| `SetCurrentModelPhysicsRequest {strengthOverrides, windOverrides}` | models | only `setBaseValue` entries are applied |
| `ItemListRequest` | read | |
| `ItemLoadRequest {fileName, positionX?, positionY?, size?, rotation?, flipped?, order?}` | items | file must already be in the Vriod item library (no base64 upload yet) |
| `ItemUnloadRequest {unloadAllInScene? , instanceIDs?, fileNames?}` | items | spawned items only |
| `EventSubscriptionRequest {eventName, subscribe, config?}` | events | see events |
| `VriodSceneListRequest` | read | `{ activeSceneID, scenes:[{id,name}] }` |
| `VriodSceneSwitchRequest {sceneID? , sceneName?}` | scenes | |
| `VriodTriggerEventRequest {eventName, data?}` | hotkeys | fires Automation rules with trigger "Plugin event" |

## Events
`TestEvent`, `ModelLoadedEvent`, `HotkeyTriggeredEvent`, `TrackingStatusChangedEvent`,
`VriodSceneChangedEvent {id, name}`, `VriodExpressionChangedEvent {name, active}`.
(`ModelMovedEvent` is accepted for subscription but not emitted yet.)

## Discovery
Optional (off by default): UDP broadcast on port 47779 every 2 s with `VTubeStudioAPIStateBroadcast`
containing the port.

## Webhooks (no plugin needed)
`POST http://127.0.0.1:<output port>/hook/<event-name>?key=<key>` (or header `x-vriod-key`). Optional JSON
body (≤64 KB) available to rule filters. Key shown in Automation; regenerate to revoke.

## Example
`node examples/plugin-node/index.mjs` — requests a token, reads state, creates and animates a custom input,
subscribes to events.
