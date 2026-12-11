/**
 * Webcam tracking provider. Camera frames never leave this process: they are downscaled,
 * handed to the MediaPipe worker and discarded. Nothing is recorded or transmitted.
 */
import { BLENDSHAPE_NAMES } from './blendshapes';
import { CalibrationCapture, headFromMatrix, rawFeatures, solve, type Calibration, type SolverOptions } from './solver';
import { damp } from '../lib/math';
import { logger } from '../lib/log';
import { INPUTS } from './params';

const log = logger('webcam');

export interface CameraSettings {
  deviceId: string;
  width: number;
  height: number;
  fps: number;
  /** tracking rate cap (frames per second sent to the tracker) */
  trackFps: number;
  gpu: boolean;
  detectConfidence: number;
  presenceConfidence: number;
  trackingConfidence: number;
  /** seconds to ease back to neutral after the face is lost */
  lostFaceReturn: number;
}

export const defaultCameraSettings = (): CameraSettings => ({
  deviceId: '',
  width: 1280,
  height: 720,
  fps: 30,
  trackFps: 30,
  gpu: true,
  detectConfidence: 0.5,
  presenceConfidence: 0.5,
  trackingConfidence: 0.5,
  lostFaceReturn: 1.0,
});

export type TrackerState = 'off' | 'starting' | 'running' | 'error';

export interface TrackerStats {
  state: TrackerState;
  error: string;
  delegate: string;
  cameraLabel: string;
  resolution: string;
  cameraFps: number;
  trackFps: number;
  inferenceMs: number;
  latencyMs: number;
  faceFound: boolean;
  faceSize: number; // face box width / frame width
  faceCenter: [number, number];
  brightness: number; // 0..1
  advice: string[];
}

export class WebcamTracker {
  state: TrackerState = 'off';
  error = '';
  private video = document.createElement('video');
  private stream: MediaStream | null = null;
  private worker: Worker | null = null;
  private busy = false;
  private frameId = 0;
  private lastSent = 0;
  private sentAt = new Map<number, number>();
  private rvfcHandle = 0;
  private values: Record<string, number> = {};
  private lostSince = 0;
  private lastFound = false;
  private lastResultTime = 0;
  private counters = { frames: 0, results: 0, windowStart: performance.now() };
  private probe = new OffscreenCanvas(32, 18);
  private probeCtx = this.probe.getContext('2d', { willReadFrequently: true })!;
  private lastProbe = 0;
  wantLandmarks = false;
  landmarks: Float32Array | null = null;
  capture: CalibrationCapture | null = null;
  stats: TrackerStats = {
    state: 'off', error: '', delegate: '', cameraLabel: '', resolution: '', cameraFps: 0, trackFps: 0,
    inferenceMs: 0, latencyMs: 0, faceFound: false, faceSize: 0, faceCenter: [0.5, 0.5], brightness: 0, advice: [],
  };

  constructor(
    private onValues: (v: Record<string, number>) => void,
    public getCalibration: () => Calibration,
    public getOptions: () => SolverOptions,
  ) {
    this.video.muted = true;
    this.video.playsInline = true;
  }

  static async listCameras(): Promise<MediaDeviceInfo[]> {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput');
  }

  /** The video element, for the optional (off by default) camera preview. */
  get videoElement() {
    return this.video;
  }

  private startToken = 0;

  async start(s: CameraSettings) {
    const token = ++this.startToken;
    await this.stop();
    if (token !== this.startToken) return;
    this.state = 'starting';
    this.error = '';
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          deviceId: s.deviceId ? { exact: s.deviceId } : undefined,
          width: { ideal: s.width },
          height: { ideal: s.height },
          frameRate: { ideal: s.fps },
        },
      });
    } catch (e) {
      if (token !== this.startToken) return;
      this.fail(cameraError(e as DOMException));
      return;
    }
    if (token !== this.startToken) {
      // a newer start() superseded this one while the camera was opening
      this.stream?.getTracks().forEach((t) => t.stop());
      return;
    }
    const track = this.stream.getVideoTracks()[0];
    const st = track.getSettings();
    this.stats.cameraLabel = track.label;
    this.stats.resolution = `${st.width}×${st.height} @ ${Math.round(st.frameRate ?? 0)} fps`;
    track.addEventListener('ended', () => {
      if (this.state === 'running') this.fail('The camera was disconnected or taken over by another application. Reconnect it and press Restart.');
    });
    this.video.srcObject = this.stream;
    try {
      await this.video.play();
    } catch (e) {
      if (token !== this.startToken || (e as DOMException).name === 'AbortError') return;
      this.fail('The camera stream could not be played: ' + (e as Error).message);
      return;
    }
    if (token !== this.startToken) return;
    this.worker = new Worker(new URL('./face.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev) => this.onWorker(ev.data);
    this.worker.onerror = (ev) => this.fail('The tracking engine crashed: ' + ev.message + '. Press Restart; if it keeps happening, turn off "GPU acceleration" for tracking.');
    const base = new URL('mediapipe/', document.baseURI).toString();
    this.worker.postMessage({ type: 'init', base, opts: { gpu: s.gpu, detect: s.detectConfidence, presence: s.presenceConfidence, track: s.trackingConfidence } });
    this.settings = s;
  }
  private settings: CameraSettings | null = null;

  private fail(msg: string) {
    log.error(msg);
    this.state = 'error';
    this.error = msg;
    this.stats.state = 'error';
    this.stats.error = msg;
    this.stopStream();
  }

  private onWorker(m: any) {
    if (m.type === 'ready') {
      this.state = 'running';
      this.stats.state = 'running';
      this.stats.delegate = m.delegate;
      log.info(`tracking started (${m.delegate}) on ${this.stats.cameraLabel}`);
      this.loop();
      return;
    }
    if (m.type === 'error') {
      this.busy = false;
      if (this.state === 'starting') this.fail('The face tracker could not start: ' + m.message);
      else log.warn('tracker frame error', m.message);
      return;
    }
    if (m.type !== 'result') return;
    this.busy = false;
    const now = performance.now();
    const sent = this.sentAt.get(m.id);
    this.sentAt.delete(m.id);
    this.counters.results++;
    this.stats.inferenceMs = this.stats.inferenceMs * 0.9 + m.ms * 0.1;
    if (sent) this.stats.latencyMs = this.stats.latencyMs * 0.9 + (now - sent) * 0.1;
    const dt = Math.min(0.2, (now - (this.lastResultTime || now)) / 1000);
    this.lastResultTime = now;
    if (m.found) {
      const blend = m.blend as Float32Array;
      const b = (n: string) => {
        const i = BLENDSHAPE_NAMES.indexOf(n);
        return i >= 0 ? blend[i] : 0;
      };
      const head = headFromMatrix(m.matrix);
      if (this.capture) this.capture.add(rawFeatures(b, head));
      const v = solve(b, head, this.getCalibration(), this.getOptions());
      for (let i = 1; i < BLENDSHAPE_NAMES.length; i++) v[BLENDSHAPE_NAMES[i]] = blend[i];
      if (!this.lastFound && this.lostSince) {
        // recovering: blend from where we eased to, no snap
        for (const k in v) if (k in this.values && k !== 'FaceFound') v[k] = this.values[k] + (v[k] - this.values[k]) * 0.35;
      }
      this.values = v;
      this.lastFound = true;
      this.lostSince = 0;
      const [x0, y0, x1, y1] = m.box;
      this.stats.faceSize = x1 - x0;
      this.stats.faceCenter = [(x0 + x1) / 2, (y0 + y1) / 2];
      this.landmarks = m.landmarks ?? null;
    } else {
      if (this.lastFound) this.lostSince = now;
      this.lastFound = false;
      this.landmarks = null;
      // ease every value back to neutral instead of freezing or snapping
      const lambda = 4 / Math.max(0.05, this.settings?.lostFaceReturn ?? 1);
      for (const def of INPUTS) {
        if (def.group === 'Voice' || def.group === 'Other') continue;
        const cur = this.values[def.id] ?? def.neutral;
        this.values[def.id] = damp(cur, def.neutral, lambda, dt);
      }
      this.values.FaceFound = 0;
    }
    this.stats.faceFound = this.lastFound;
    this.onValues(this.values);
  }

  private loop = () => {
    if (this.state !== 'running' || !this.stream) return;
    const v = this.video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
    const next = () => {
      if (v.requestVideoFrameCallback) this.rvfcHandle = v.requestVideoFrameCallback(this.loop);
      else setTimeout(this.loop, 1000 / 60);
    };
    this.counters.frames++;
    const now = performance.now();
    if (now - this.counters.windowStart >= 1000) {
      const secs = (now - this.counters.windowStart) / 1000;
      this.stats.cameraFps = Math.round(this.counters.frames / secs);
      this.stats.trackFps = Math.round(this.counters.results / secs);
      this.counters = { frames: 0, results: 0, windowStart: now };
      this.updateAdvice();
    }
    const minGap = 1000 / Math.max(5, this.settings?.trackFps ?? 30) - 2;
    if (!this.busy && this.worker && now - this.lastSent >= minGap && this.video.videoWidth) {
      this.busy = true;
      this.lastSent = now;
      const id = ++this.frameId;
      this.sentAt.set(id, now);
      const vw = this.video.videoWidth;
      const vh = this.video.videoHeight;
      const scale = Math.min(1, 640 / vw);
      if (now - this.lastProbe > 1000) {
        this.lastProbe = now;
        this.probeCtx.drawImage(this.video, 0, 0, 32, 18);
        const px = this.probeCtx.getImageData(0, 0, 32, 18).data;
        let sum = 0;
        for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
        this.stats.brightness = sum / (px.length / 4) / 255;
      }
      createImageBitmap(this.video, { resizeWidth: Math.round(vw * scale), resizeHeight: Math.round(vh * scale), resizeQuality: 'low' })
        .then((bitmap) => this.worker?.postMessage({ type: 'frame', bitmap, ts: now, id, wantLandmarks: this.wantLandmarks }, [bitmap]))
        .catch(() => (this.busy = false));
    }
    next();
  };

  private updateAdvice() {
    const a: string[] = [];
    const s = this.stats;
    if (s.brightness > 0 && s.brightness < 0.18) a.push('Your camera image is dark. Add light in front of your face (a lamp behind the screen works well).');
    if (s.brightness > 0.85) a.push('Your camera image is overexposed. Reduce light pointing directly at the camera.');
    if (s.faceFound && s.faceSize < 0.18) a.push('Your face is small in the frame. Move closer or use a higher camera resolution.');
    if (s.faceFound && s.faceSize > 0.7) a.push('You are very close to the camera; turning your head may move you out of frame.');
    if (s.faceFound && (Math.abs(s.faceCenter[0] - 0.5) > 0.25 || Math.abs(s.faceCenter[1] - 0.5) > 0.25)) a.push('Your face is near the edge of the frame. Centre the camera on your face.');
    if (s.cameraFps > 0 && s.cameraFps < 20) a.push('The camera delivers fewer than 20 fps. Lower the resolution, close other apps using the camera, or add light (cameras slow down in the dark).');
    if (s.inferenceMs > 25) a.push('Tracking is slow on this computer. Try "GPU acceleration" on, or lower the tracking rate.');
    if (!s.faceFound) a.push('No face detected. Make sure your whole face is visible and lit evenly.');
    s.advice = a;
  }

  private stopStream() {
    const v = this.video as HTMLVideoElement & { cancelVideoFrameCallback?: (h: number) => void };
    v.cancelVideoFrameCallback?.(this.rvfcHandle);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.worker?.postMessage({ type: 'close' });
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
  }

  async stop() {
    this.stopStream();
    if (this.state !== 'error') {
      this.state = 'off';
      this.stats.state = 'off';
    }
    this.values = {};
    this.lastFound = false;
  }
}

function cameraError(e: DOMException): string {
  switch (e.name) {
    case 'NotAllowedError':
      return 'Camera access was blocked. Allow camera access for Garden View Studio in Windows Settings → Privacy & security → Camera.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'The selected camera was not found. It may be unplugged; pick another camera in Tracking.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is in use by another application (Zoom, Teams, OBS, another VTubing app…). Close it or pick a different camera, then press Restart.';
    default:
      return `The camera could not be opened (${e.name}: ${e.message}).`;
  }
}
