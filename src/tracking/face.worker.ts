/// <reference lib="webworker" />
/**
 * MediaPipe Face Landmarker running off the main thread.
 * Input: ImageBitmap frames (one in flight at a time — the main thread drops frames while we work).
 * Output: 52 blendshape scores, head transform matrix, optional landmarks for diagnostics.
 */
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

let landmarker: FaceLandmarker | null = null;
let delegate: 'GPU' | 'CPU' = 'GPU';
let lastTs = 0;



async function init(base: string, opts: { gpu: boolean; detect: number; presence: number; track: number }) {
  landmarker?.close();
  landmarker = null;
  const fileset = await FilesetResolver.forVisionTasks(base + 'wasm', true);
  const make = (d: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: base + 'face_landmarker.task', delegate: d },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      minFaceDetectionConfidence: opts.detect,
      minFacePresenceConfidence: opts.presence,
      minTrackingConfidence: opts.track,
    });
  try {
    delegate = opts.gpu ? 'GPU' : 'CPU';
    landmarker = await make(delegate);
  } catch (e) {
    if (delegate === 'CPU') throw e;
    delegate = 'CPU';
    landmarker = await make('CPU');
  }
  return delegate;
}

self.onmessage = async (ev: MessageEvent) => {
  const m = ev.data;
  try {
    if (m.type === 'init') {
      const d = await init(m.base, m.opts);
      self.postMessage({ type: 'ready', delegate: d });
    } else if (m.type === 'frame') {
      const bmp: ImageBitmap = m.bitmap;
      if (!landmarker) {
        bmp.close();
        self.postMessage({ type: 'result', found: false, ms: 0, id: m.id });
        return;
      }
      const ts = Math.max(lastTs + 1, Math.round(m.ts));
      lastTs = ts;
      const t0 = performance.now();
      const r = landmarker.detectForVideo(bmp, ts);
      const ms = performance.now() - t0;
      const w = bmp.width;
      const h = bmp.height;
      bmp.close();
      if (!r.faceBlendshapes?.length || !r.facialTransformationMatrixes?.length) {
        self.postMessage({ type: 'result', found: false, ms, id: m.id });
        return;
      }
      const blend = new Float32Array(52);
      for (const c of r.faceBlendshapes[0].categories) blend[c.index] = c.score;
      const matrix = new Float32Array(r.facialTransformationMatrixes[0].data);
      const lm = r.faceLandmarks[0];
      // face box (normalized) for distance/centering diagnostics
      let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
      for (const p of lm) {
        if (p.x < x0) x0 = p.x;
        if (p.x > x1) x1 = p.x;
        if (p.y < y0) y0 = p.y;
        if (p.y > y1) y1 = p.y;
      }
      let landmarks: Float32Array | undefined;
      if (m.wantLandmarks) {
        landmarks = new Float32Array(lm.length * 2);
        lm.forEach((p, i) => {
          landmarks![i * 2] = p.x;
          landmarks![i * 2 + 1] = p.y;
        });
      }
      const transfer = [blend.buffer, matrix.buffer, ...(landmarks ? [landmarks.buffer] : [])];
      self.postMessage({ type: 'result', found: true, ms, id: m.id, blend, matrix, landmarks, box: [x0, y0, x1, y1], size: [w, h] }, transfer);
    } else if (m.type === 'close') {
      landmarker?.close();
      landmarker = null;
    }
  } catch (e) {
    self.postMessage({ type: 'error', message: (e as Error).message ?? String(e), id: m.id });
  }
};
