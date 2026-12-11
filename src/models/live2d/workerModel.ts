/**
 * A CoreModel-compatible proxy whose deformation runs in core.worker.ts.
 * The adapter writes parameter values here as usual; update() ships them to the worker and the
 * latest deformed geometry is applied when it arrives (pipelined, ~1 frame behind).
 */
import type { CoreModel } from './core';

export class WorkerModel implements CoreModel {
  parameters!: CoreModel['parameters'];
  parts!: CoreModel['parts'];
  drawables!: CoreModel['drawables'];
  canvasinfo!: CoreModel['canvasinfo'];
  latestMocVersion: number | null = null;
  private worker: Worker;
  private busy = false;
  private wanted = false;
  private orders!: Int32Array;
  /** time of the last frame that came back (for diagnostics) */
  lastFrameMs = 0;
  private sentAt = 0;

  private constructor(worker: Worker) {
    this.worker = worker;
  }

  static create(coreUrl: string, moc: ArrayBuffer, timeoutMs = 20000): Promise<WorkerModel> {
    return new Promise((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(new URL('./core.worker.ts', import.meta.url), { type: 'module' });
      } catch (e) {
        reject(e);
        return;
      }
      const wm = new WorkerModel(worker);
      const timer = setTimeout(() => {
        worker.terminate();
        reject(new Error('The Live2D worker did not start in time.'));
      }, timeoutMs);
      worker.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === 'ready') {
          clearTimeout(timer);
          wm.init(m.info);
          worker.onmessage = (e) => wm.onMessage(e.data);
          resolve(wm);
        } else if (m.type === 'error') {
          clearTimeout(timer);
          worker.terminate();
          reject(new Error(m.message));
        }
      };
      worker.onerror = (e) => {
        clearTimeout(timer);
        worker.terminate();
        reject(new Error('The Live2D worker crashed: ' + e.message));
      };
      worker.postMessage({ type: 'init', coreUrl, moc }, [moc]);
    });
  }

  private init(info: any) {
    this.latestMocVersion = info.latestMocVersion;
    this.parameters = info.parameters;
    this.parts = info.parts;
    const d = info.drawables;
    this.orders = d.renderOrders;
    // like the Core: clear only the "did change" bits, keep IsVisible (bit 0)
    this.drawables = {
      ...d,
      resetDynamicFlags: () => {
        const f = this.drawables.dynamicFlags;
        for (let i = 0; i < f.length; i++) f[i] &= 1;
      },
    };
    this.canvasinfo = info.canvasinfo;
  }

  private onMessage(m: any) {
    if (m.type === 'error') {
      console.warn('[live2d worker]', m.message);
      this.busy = false;
      return;
    }
    if (m.type !== 'frame') return;
    const d = this.drawables;
    // accumulate change flags until the renderer consumes them
    const f = d.dynamicFlags;
    for (let i = 0; i < f.length; i++) f[i] |= m.flags[i];
    // visibility bit must reflect the latest state, not an OR
    for (let i = 0; i < f.length; i++) f[i] = (f[i] & ~1) | (m.flags[i] & 1);
    d.opacities.set(m.opacities);
    this.orders.set(m.orders);
    if (m.mul && d.multiplyColors) d.multiplyColors.set(m.mul);
    if (m.scr && d.screenColors) d.screenColors.set(m.scr);
    let o = 0;
    const changed: Int32Array = m.changed;
    for (let k = 0; k < changed.length; k++) {
      const arr = d.vertexPositions[changed[k]];
      arr.set(m.positions.subarray(o, o + arr.length));
      o += arr.length;
    }
    this.lastFrameMs = performance.now() - this.sentAt;
    this.busy = false;
    if (this.wanted) this.update();
  }

  getRenderOrders() {
    return this.orders;
  }

  update() {
    if (this.busy) {
      this.wanted = true;
      return;
    }
    this.wanted = false;
    this.busy = true;
    this.sentAt = performance.now();
    this.worker.postMessage({ type: 'update', values: new Float32Array(this.parameters.values), partOpacities: new Float32Array(this.parts.opacities) });
  }

  release() {
    this.worker.postMessage({ type: 'dispose' });
    setTimeout(() => this.worker.terminate(), 500);
  }
}
