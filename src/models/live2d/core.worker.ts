/// <reference lib="webworker" />
/**
 * Runs Live2D Cubism Core off the main thread. Heavy professional rigs (60k+ vertices) can take
 * 10–15 ms per update; doing that here keeps the UI, camera capture and rendering responsive.
 *
 * Protocol:
 *   → {type:'init', coreUrl, moc}            ← {type:'ready', info} | {type:'error', message}
 *   → {type:'update', values, partOpacities} ← {type:'frame', ...dynamic data} (buffers transferred)
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

let core: any = null;
let moc: any = null;
let model: any = null;

/** The Core compiles its WebAssembly asynchronously after the script runs; wait until it answers. */
async function waitReady(c: any, timeoutMs = 10000) {
  const start = performance.now();
  for (;;) {
    try {
      c.Version.csmGetVersion();
      return;
    } catch {
      if (performance.now() - start > timeoutMs) throw new Error('Cubism Core did not finish initialising.');
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

async function loadCore(url: string) {
  if ((globalThis as any).Live2DCubismCore) return (globalThis as any).Live2DCubismCore;
  const text = await (await fetch(url)).text();
  // The Core is a plain script that defines a global; evaluate it in worker global scope.
  (0, eval)(text);
  const c = (globalThis as any).Live2DCubismCore;
  if (!c) throw new Error('Cubism Core did not initialise in the worker.');
  try {
    c.Memory?.initializeAmountOfMemory(256 * 1024 * 1024);
  } catch {
    /* older cores */
  }
  await waitReady(c);
  return c;
}

function frame() {
  const d = model.drawables;
  const n = d.count;
  const flags = new Uint8Array(d.dynamicFlags);
  let total = 0;
  const changed: number[] = [];
  for (let i = 0; i < n; i++) {
    if (flags[i] & 0x20) {
      changed.push(i);
      total += d.vertexPositions[i].length;
    }
  }
  const positions = new Float32Array(total);
  let o = 0;
  for (const i of changed) {
    positions.set(d.vertexPositions[i], o);
    o += d.vertexPositions[i].length;
  }
  const ro: Int32Array = model.getRenderOrders?.() ?? d.renderOrders ?? d.drawOrders;
  const orders = new Int32Array(ro.subarray(0, n));
  const opacities = new Float32Array(d.opacities);
  const mul = d.multiplyColors ? new Float32Array(d.multiplyColors) : null;
  const scr = d.screenColors ? new Float32Array(d.screenColors) : null;
  const partOpacities = new Float32Array(model.parts.opacities);
  d.resetDynamicFlags();
  const msg = { type: 'frame', flags, opacities, orders, mul, scr, changed: Int32Array.from(changed), positions, partOpacities };
  const transfer: Transferable[] = [flags.buffer, opacities.buffer, orders.buffer, positions.buffer, msg.changed.buffer, partOpacities.buffer];
  if (mul) transfer.push(mul.buffer);
  if (scr) transfer.push(scr.buffer);
  (self as any).postMessage(msg, transfer);
}

self.onmessage = async (ev: MessageEvent) => {
  const m = ev.data;
  try {
    if (m.type === 'init') {
      core = await loadCore(m.coreUrl);
      moc = core.Moc.fromArrayBuffer(m.moc);
      if (!moc) throw new Error('Cubism Core rejected the moc3 file. It is damaged or made with an incompatible Cubism Editor version.');
      model = core.Model.fromMoc(moc);
      if (!model) throw new Error('Cubism Core could not create the model instance (out of memory?).');
      model.update();
      const p = model.parameters;
      const parts = model.parts;
      const d = model.drawables;
      const info = {
        latestMocVersion: core.Version.csmGetLatestMocVersion?.() ?? null,
        parameters: { count: p.count, ids: [...p.ids], values: new Float32Array(p.values), minimumValues: new Float32Array(p.minimumValues), maximumValues: new Float32Array(p.maximumValues), defaultValues: new Float32Array(p.defaultValues) },
        parts: { count: parts.count, ids: [...parts.ids], opacities: new Float32Array(parts.opacities), parentIndices: new Int32Array(parts.parentIndices) },
        drawables: {
          count: d.count,
          ids: [...d.ids],
          constantFlags: new Uint8Array(d.constantFlags),
          textureIndices: new Int32Array(d.textureIndices),
          drawOrders: new Int32Array(d.drawOrders),
          maskCounts: new Int32Array(d.maskCounts),
          masks: Array.from({ length: d.count }, (_, i) => new Int32Array(d.masks[i])),
          vertexCounts: new Int32Array(d.vertexCounts),
          vertexPositions: Array.from({ length: d.count }, (_, i) => new Float32Array(d.vertexPositions[i])),
          vertexUvs: Array.from({ length: d.count }, (_, i) => new Float32Array(d.vertexUvs[i])),
          indexCounts: new Int32Array(d.indexCounts),
          indices: Array.from({ length: d.count }, (_, i) => new Uint16Array(d.indices[i])),
          opacities: new Float32Array(d.opacities),
          dynamicFlags: new Uint8Array(d.dynamicFlags),
          multiplyColors: d.multiplyColors ? new Float32Array(d.multiplyColors) : undefined,
          screenColors: d.screenColors ? new Float32Array(d.screenColors) : undefined,
          renderOrders: new Int32Array((model.getRenderOrders?.() ?? d.renderOrders ?? d.drawOrders).subarray(0, d.count)),
        },
        canvasinfo: { ...model.canvasinfo },
      };
      (self as any).postMessage({ type: 'ready', info });
    } else if (m.type === 'update') {
      if (!model) return;
      model.parameters.values.set(m.values);
      model.parts.opacities.set(m.partOpacities);
      model.update();
      frame();
    } else if (m.type === 'dispose') {
      model?.release();
      moc?._release?.();
      model = null;
      moc = null;
      self.close();
    }
  } catch (e) {
    (self as any).postMessage({ type: 'error', message: (e as Error).message ?? String(e) });
  }
};
