// Example Vriod plugin (Node.js 22+, no dependencies).
// 1. Requests a token (Vriod shows an approval dialog the first time) and saves it to token.txt.
// 2. Authenticates, prints the current model and inputs.
// 3. Creates a custom input "ExampleWave" and animates it for 5 seconds — map it to any model
//    parameter in Vriod → Parameters to see it move.
// 4. Subscribes to hotkey and scene events and prints them.
// Usage: node examples/plugin-node/index.mjs [port]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const port = process.argv[2] ?? 8001;
const TOKEN_FILE = new URL('./token.txt', import.meta.url);
const plugin = { pluginName: 'Example Wave', pluginDeveloper: 'Vriod examples' };

const ws = new WebSocket(`ws://localhost:${port}`);
let n = 0;
const waiting = new Map();
function request(messageType, data = {}) {
  const requestID = 'r' + ++n;
  ws.send(JSON.stringify({ apiName: 'VTubeStudioPublicAPI', apiVersion: '1.0', requestID, messageType, data }));
  return new Promise((resolve, reject) => waiting.set(requestID, { resolve, reject }));
}
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  const w = waiting.get(m.requestID);
  if (w) {
    waiting.delete(m.requestID);
    if (m.messageType === 'APIError') w.reject(new Error(`${m.data.errorID}: ${m.data.message}`));
    else w.resolve(m.data);
  } else console.log('event:', m.messageType, JSON.stringify(m.data));
};
ws.onerror = () => console.error(`Could not connect to ws://localhost:${port}. Is Vriod running with the plugin API enabled?`);

await new Promise((r) => (ws.onopen = r));
console.log('state:', await request('APIStateRequest'));

let token = existsSync(TOKEN_FILE) ? readFileSync(TOKEN_FILE, 'utf8').trim() : '';
if (!token) {
  console.log('Asking Vriod for access — approve the dialog in the app…');
  token = (await request('AuthenticationTokenRequest', plugin)).authenticationToken;
  writeFileSync(TOKEN_FILE, token);
}
const auth = await request('AuthenticationRequest', { ...plugin, authenticationToken: token });
console.log('auth:', auth);
if (!auth.authenticated) {
  writeFileSync(TOKEN_FILE, '');
  process.exit(1);
}

const model = await request('CurrentModelRequest');
console.log(`model: ${model.modelLoaded ? model.modelName : '(none)'}`);
const inputs = await request('InputParameterListRequest');
console.log(`inputs: ${inputs.defaultParameters.length} default, ${inputs.customParameters.length} custom`);
console.log('hotkeys:', (await request('HotkeysInCurrentModelRequest')).availableHotkeys.map((h) => h.name));

await request('ParameterCreationRequest', { parameterName: 'ExampleWave', explanation: 'Sine wave from the example plugin', min: -1, max: 1, defaultValue: 0 });
await request('EventSubscriptionRequest', { eventName: 'HotkeyTriggeredEvent', subscribe: true });
await request('EventSubscriptionRequest', { eventName: 'VriodSceneChangedEvent', subscribe: true });

const start = Date.now();
while (Date.now() - start < 5000) {
  const t = (Date.now() - start) / 1000;
  await request('InjectParameterDataRequest', { mode: 'set', parameterValues: [{ id: 'ExampleWave', value: Math.sin(t * 4) }] });
  await new Promise((r) => setTimeout(r, 33));
}
const v = await request('ParameterValueRequest', { name: 'ExampleWave' });
console.log('ExampleWave last value:', v.value.toFixed(3));
console.log('Listening for events for 3 s…');
await new Promise((r) => setTimeout(r, 3000));
ws.onerror = null;
ws.close();
