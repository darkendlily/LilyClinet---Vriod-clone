/**
 * Loader and minimal typings for Live2D Cubism Core for Web.
 * The Core is proprietary (Live2D Proprietary Software License) and is NOT bundled with Garden View Studio.
 * The user installs `live2dcubismcore.min.js` once (Models page → "Install Cubism Core");
 * the backend serves it from the data folder.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

export interface CoreModel {
  parameters: {
    count: number;
    ids: string[];
    values: Float32Array;
    minimumValues: Float32Array;
    maximumValues: Float32Array;
    defaultValues: Float32Array;
  };
  parts: { count: number; ids: string[]; opacities: Float32Array; parentIndices: Int32Array };
  drawables: {
    count: number;
    ids: string[];
    constantFlags: Uint8Array;
    dynamicFlags: Uint8Array;
    textureIndices: Int32Array;
    drawOrders: Int32Array;
    /** removed in Core 5 r5 — use CoreModel.getRenderOrders() */
    renderOrders?: Int32Array;
    opacities: Float32Array;
    maskCounts: Int32Array;
    masks: Int32Array[];
    vertexCounts: Int32Array;
    vertexPositions: Float32Array[];
    vertexUvs: Float32Array[];
    indexCounts: Int32Array;
    indices: Uint16Array[];
    multiplyColors?: Float32Array;
    screenColors?: Float32Array;
    resetDynamicFlags(): void;
  };
  canvasinfo: { CanvasWidth: number; CanvasHeight: number; CanvasOriginX: number; CanvasOriginY: number; PixelsPerUnit: number };
  /** Core 5 r5+: render order of every object (drawables first, then offscreens) */
  getRenderOrders?(): Int32Array;
  update(): void;
  release(): void;
}

export interface CubismCore {
  Moc: { fromArrayBuffer(buf: ArrayBuffer): any };
  Model: { fromMoc(moc: any): CoreModel };
  Version: { csmGetVersion(): number; csmGetLatestMocVersion?(): number; csmGetMocVersion?(moc: any, buf: ArrayBuffer): number };
  Utils: {
    hasBlendAdditiveBit(b: number): boolean;
    hasBlendMultiplicativeBit(b: number): boolean;
    hasIsDoubleSidedBit(b: number): boolean;
    hasIsInvertedMaskBit(b: number): boolean;
    hasIsVisibleBit(b: number): boolean;
  };
  Memory?: { initializeAmountOfMemory(size: number): void };
}

let pending: Promise<CubismCore> | null = null;

export function cubismCore(): CubismCore | null {
  return (globalThis as any).Live2DCubismCore ?? null;
}

/** Load the core script from `url` once. Rejects with an actionable message. */
export function loadCubismCore(url: string): Promise<CubismCore> {
  const existing = cubismCore();
  if (existing) return Promise.resolve(existing);
  if (pending) return pending;
  pending = new Promise<CubismCore>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url;
    s.async = true;
    s.onload = () => {
      const core = cubismCore();
      if (!core) {
        pending = null;
        reject(new Error('The installed Cubism Core file did not register Live2DCubismCore. Reinstall it from the official Cubism SDK for Web (Core/live2dcubismcore.min.js).'));
        return;
      }
      try {
        // Large models need more than the default 16 MB heap.
        core.Memory?.initializeAmountOfMemory(256 * 1024 * 1024);
      } catch {
        /* older cores */
      }
      // The WebAssembly module finishes compiling asynchronously; only resolve once it answers.
      const start = performance.now();
      const poll = () => {
        try {
          core.Version.csmGetVersion();
          resolve(core);
        } catch {
          if (performance.now() - start > 10000) {
            pending = null;
            reject(new Error('Cubism Core did not finish initialising. Reinstall it from the Cubism SDK for Web.'));
          } else setTimeout(poll, 10);
        }
      };
      poll();
    };
    s.onerror = () => {
      pending = null;
      reject(new Error('Live2D Cubism Core is not installed. Open Models → "Install Cubism Core" and select live2dcubismcore.min.js from the Cubism SDK for Web.'));
    };
    document.head.appendChild(s);
  });
  return pending;
}

export function coreVersionString(core: CubismCore): string {
  const v = core.Version.csmGetVersion();
  return `${(v >>> 24) & 0xff}.${(v >>> 16) & 0xff}.${v & 0xffff}`;
}
