// Dev helper: drive the running Vriod WebView2 over the Chrome DevTools Protocol.
// Start the app with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333, then:
//   node scripts/cdp.mjs eval "<js expression>"        → prints the JSON result
//   node scripts/cdp.mjs shot out.png                   → saves a screenshot
//   node scripts/cdp.mjs logs                           → prints console messages for 3 s
const [cmd, arg] = process.argv.slice(2);
const port = process.env.CDP_PORT ?? 9333;
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find((t) => t.type === 'page' && /^https?:|^tauri:/.test(t.url) && !/output\.html/.test(t.url)) ?? targets[0];
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  } else if (cmd === 'logs' && m.method === 'Runtime.consoleAPICalled') {
    console.log(m.params.type, m.params.args.map((a) => a.value ?? a.description).join(' '));
  } else if (cmd === 'logs' && m.method === 'Runtime.exceptionThrown') {
    console.log('EXCEPTION', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  }
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await new Promise((r) => (ws.onopen = r));
if (cmd === 'eval') {
  const r = await send('Runtime.evaluate', { expression: arg, awaitPromise: true, returnByValue: true });
  console.log(JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails ?? r, null, 1));
} else if (cmd === 'shot') {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  (await import('node:fs')).writeFileSync(arg ?? 'shot.png', Buffer.from(r.result.data, 'base64'));
  console.log('saved', arg);
} else if (cmd === 'logs') {
  await send('Runtime.enable');
  await new Promise((r) => setTimeout(r, Number(arg ?? 3000)));
}
ws.close();
process.exit(0);
