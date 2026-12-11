/**
 * Converts raw tracker output (ARKit-style blendshapes + head pose) into calibrated tracking inputs.
 * Pure functions: shared by webcam (MediaPipe) and phone (iFacialMocap) providers and unit tested.
 */
import { clamp, remap } from '../lib/math';

export interface HeadPose {
  /** degrees in Vriod convention: + = turned to the user's right / looking up / tilted toward right shoulder */
  yaw: number;
  pitch: number;
  roll: number;
  /** centimetres, camera space; z + = closer */
  x: number;
  y: number;
  z: number;
}

export interface Calibration {
  yaw: number;
  pitch: number;
  roll: number;
  x: number;
  y: number;
  z: number;
  /** raw eye openness (1 - blink) when eyes are relaxed open, and when closed */
  eyeOpenL: number;
  eyeOpenR: number;
  eyeClosedL: number;
  eyeClosedR: number;
  browL: number;
  browR: number;
  /** raw jawOpen at the widest comfortable mouth opening */
  mouthMax: number;
  smile: number;
}

export const defaultCalibration = (): Calibration => ({
  yaw: 0, pitch: 0, roll: 0, x: 0, y: 0, z: 0,
  eyeOpenL: 0.85, eyeOpenR: 0.85, eyeClosedL: 0.25, eyeClosedR: 0.25,
  browL: 0, browR: 0, mouthMax: 0.65, smile: 0,
});

export interface SolverOptions {
  mirror: boolean;
  swapEyes: boolean;
  invertX: boolean;
  invertY: boolean;
  invertZ: boolean;
  /** link both eyes unless one is clearly more closed (wink) */
  linkEyes: boolean;
  winkThreshold: number;
  eyeSensitivity: number; // 0.5..2
  mouthSensitivity: number;
  gazeSensitivity: number;
  browSensitivity: number;
}

export const defaultSolverOptions = (): SolverOptions => ({
  mirror: true, swapEyes: false, invertX: false, invertY: false, invertZ: false,
  linkEyes: true, winkThreshold: 0.35, eyeSensitivity: 1, mouthSensitivity: 1, gazeSensitivity: 1, browSensitivity: 1,
});

export type Blend = (name: string) => number;

/** Raw features used for calibration capture. */
export function rawFeatures(b: Blend, head: HeadPose) {
  return {
    ...head,
    openL: 1 - b('eyeBlinkLeft'),
    openR: 1 - b('eyeBlinkRight'),
    browL: (b('browInnerUp') + b('browOuterUpLeft')) / 2 - b('browDownLeft'),
    browR: (b('browInnerUp') + b('browOuterUpRight')) / 2 - b('browDownRight'),
    jaw: b('jawOpen'),
    smile: (b('mouthSmileLeft') + b('mouthSmileRight')) / 2 - (b('mouthFrownLeft') + b('mouthFrownRight')) / 2,
  };
}
export type RawFeatures = ReturnType<typeof rawFeatures>;

/** MediaPipe facial transformation matrix (column-major 4×4) → head pose in Vriod convention. */
export function headFromMatrix(m: ArrayLike<number>): HeadPose {
  const r00 = m[0], r10 = m[1], r20 = m[2], r21 = m[6], r22 = m[10];
  const yaw = Math.asin(clamp(-r20, -1, 1));
  const pitch = Math.atan2(r21, r22);
  const roll = Math.atan2(r10, r00);
  const d = 180 / Math.PI;
  return { yaw: -yaw * d, pitch: -pitch * d, roll: roll * d, x: -m[12], y: m[13], z: m[14] };
}

export function solve(b: Blend, head: HeadPose, cal: Calibration, o: SolverOptions): Record<string, number> {
  const out: Record<string, number> = {};
  const sx = o.mirror ? 1 : -1;
  let yaw = (head.yaw - cal.yaw) * sx;
  let pitch = head.pitch - cal.pitch;
  let roll = (head.roll - cal.roll) * sx;
  if (o.invertX) yaw = -yaw;
  if (o.invertY) pitch = -pitch;
  if (o.invertZ) roll = -roll;
  out.FaceFound = 1;
  out.FaceAngleX = yaw;
  out.FaceAngleY = pitch;
  out.FaceAngleZ = roll;
  out.FacePositionX = (head.x - cal.x) * sx;
  out.FacePositionY = head.y - cal.y;
  out.FacePositionZ = head.z - cal.z;

  // Eyes: remap raw openness between the calibrated closed and open levels.
  const f = rawFeatures(b, head);
  const eye = (raw: number, closed: number, open: number, wide: number) => {
    const span = Math.max(0.05, open - closed);
    const centre = (open + closed) / 2;
    const t = (raw - centre) * o.eyeSensitivity + centre;
    return clamp(remap(t, closed + span * 0.08, open, 0, 1) + wide * 0.25, 0, 1.25);
  };
  let L = eye(f.openL, cal.eyeClosedL, cal.eyeOpenL, b('eyeWideLeft'));
  let R = eye(f.openR, cal.eyeClosedR, cal.eyeOpenR, b('eyeWideRight'));
  if (o.linkEyes && Math.abs(L - R) < o.winkThreshold) {
    const avg = (L + R) / 2;
    L = avg;
    R = avg;
  }
  // gaze: + = toward the user's right / up
  const gaze = (s: string) => b(s);
  const gxL = (gaze('eyeLookInLeft') - gaze('eyeLookOutLeft')) * o.gazeSensitivity;
  const gxR = (gaze('eyeLookOutRight') - gaze('eyeLookInRight')) * o.gazeSensitivity;
  const gyL = (gaze('eyeLookUpLeft') - gaze('eyeLookDownLeft')) * o.gazeSensitivity;
  const gyR = (gaze('eyeLookUpRight') - gaze('eyeLookDownRight')) * o.gazeSensitivity;
  // In mirror mode the user's left eye drives the on-screen right eye, like a mirror image.
  const mirrorEyes = o.mirror !== o.swapEyes;
  out.EyeOpenLeft = mirrorEyes ? R : L;
  out.EyeOpenRight = mirrorEyes ? L : R;
  out.EyeLeftX = clamp((mirrorEyes ? gxR : gxL) * 1.6 * sx, -1, 1);
  out.EyeRightX = clamp((mirrorEyes ? gxL : gxR) * 1.6 * sx, -1, 1);
  out.EyeLeftY = clamp((mirrorEyes ? gyR : gyL) * 1.6, -1, 1);
  out.EyeRightY = clamp((mirrorEyes ? gyL : gyR) * 1.6, -1, 1);

  const brow = (raw: number, neutral: number) => clamp(0.5 + (raw - neutral) * 1.4 * o.browSensitivity, 0, 1);
  const bl = brow(f.browL, cal.browL);
  const br = brow(f.browR, cal.browR);
  out.BrowLeftY = mirrorEyes ? br : bl;
  out.BrowRightY = mirrorEyes ? bl : br;
  out.Brows = (bl + br) / 2;

  const jaw = Math.max(0, f.jaw - b('mouthClose') * 0.6);
  out.MouthOpen = clamp((jaw / Math.max(0.1, cal.mouthMax)) * o.mouthSensitivity, 0, 1);
  out.MouthSmile = clamp(0.5 + (f.smile - cal.smile) * 1.2 - b('mouthPucker') * 0.25, 0, 1);
  out.MouthX = clamp((b('mouthRight') - b('mouthLeft')) * 2 * sx, -1, 1);
  out.CheekPuff = clamp(b('cheekPuff') * 1.5, 0, 1);
  out.TongueOut = b('tongueOut');
  return out;
}

/** Averages raw feature samples for calibration. */
export class CalibrationCapture {
  private samples: RawFeatures[] = [];
  add(f: RawFeatures) {
    this.samples.push(f);
  }
  get count() {
    return this.samples.length;
  }
  average(): RawFeatures | null {
    if (!this.samples.length) return null;
    const keys = Object.keys(this.samples[0]) as (keyof RawFeatures)[];
    const out = {} as RawFeatures;
    for (const k of keys) {
      // median: robust against a blink during the neutral capture
      const v = this.samples.map((s) => s[k]).sort((a, b) => a - b);
      out[k] = v[Math.floor(v.length / 2)];
    }
    return out;
  }
  /** maximum of a feature (for "open mouth wide" capture) */
  max(k: keyof RawFeatures) {
    return this.samples.reduce((m, s) => Math.max(m, s[k]), -Infinity);
  }
  min(k: keyof RawFeatures) {
    return this.samples.reduce((m, s) => Math.min(m, s[k]), Infinity);
  }
}
