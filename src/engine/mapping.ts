import { applyCurve, clamp, deadZone, OneEuro, smoothingToOneEuro, uid, type CurveType } from '../lib/math';
import type { ModelParameter } from '../models/adapter';
import { inputDef } from '../tracking/params';

export interface Mapping {
  id: string;
  enabled: boolean;
  input: string;
  output: string;
  inMin: number;
  inMax: number;
  outMin: number;
  outMax: number;
  clamp: boolean;
  invert: boolean;
  /** in input units, around the input's neutral value */
  deadZone: number;
  /** 0 = raw … 100 = very smooth (One-Euro filter) */
  smoothing: number;
  curve: CurveType;
  curveK: number;
  curvePoints?: number[];
  /** apply the curve mirrored around the middle (for left/right style inputs) */
  symmetric: boolean;
  weight: number;
  note?: string;
}

export function newMapping(input: string, output: string, p?: Partial<Mapping>): Mapping {
  const d = inputDef(input);
  return {
    id: uid('m'),
    enabled: true,
    input,
    output,
    inMin: d?.min ?? 0,
    inMax: d?.max ?? 1,
    outMin: 0,
    outMax: 1,
    clamp: true,
    invert: false,
    deadZone: 0,
    smoothing: 20,
    curve: 'linear',
    curveK: 2,
    symmetric: d ? d.min < 0 && d.max > 0 : false,
    weight: 1,
    ...p,
  };
}

/** Pure transform without smoothing (used by the editor's curve preview and tests). */
export function transform(m: Mapping, v: number, neutral = 0): number {
  if (m.deadZone > 0) v = deadZone(v, neutral, m.deadZone, Math.min(m.inMin, m.inMax), Math.max(m.inMin, m.inMax));
  const span = m.inMax - m.inMin;
  let t = span === 0 ? 0 : (v - m.inMin) / span;
  if (m.clamp) t = clamp(t, 0, 1);
  if (m.curve !== 'linear') {
    if (m.symmetric) {
      const u = t * 2 - 1;
      const c = Math.sign(u) * applyCurve(Math.min(1, Math.abs(u)), m.curve, m.curveK, m.curvePoints);
      t = (c + 1) / 2 + (Math.abs(u) > 1 ? (u - Math.sign(u)) / 2 : 0);
    } else if (t >= 0 && t <= 1) t = applyCurve(t, m.curve, m.curveK, m.curvePoints);
  }
  if (m.invert) t = 1 - t;
  return m.outMin + (m.outMax - m.outMin) * t;
}

export class MappingRunner {
  private filters = new Map<string, OneEuro>();
  /** last computed output per mapping id (for the live editor) */
  last = new Map<string, { input: number; output: number }>();

  run(
    mappings: Mapping[],
    get: (input: string) => number,
    neutral: (input: string) => number,
    set: (output: string, value: number, weight: number) => void,
    dt: number,
  ) {
    for (const m of mappings) {
      if (!m.enabled) continue;
      const raw = get(m.input);
      let out = transform(m, raw, neutral(m.input));
      if (m.smoothing > 0) {
        let f = this.filters.get(m.id);
        const p = smoothingToOneEuro(m.smoothing);
        if (!f) {
          f = new OneEuro(p.minCutoff, p.beta);
          this.filters.set(m.id, f);
        } else {
          f.minCutoff = p.minCutoff;
          f.beta = p.beta;
        }
        out = f.filter(out, dt);
      }
      this.last.set(m.id, { input: raw, output: out });
      set(m.output, out, m.weight);
    }
  }

  reset() {
    this.filters.clear();
    this.last.clear();
  }
}

// ---------------- smart setup ----------------
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^param/, '');

interface Rule {
  input: string;
  outputs: string[];
  /** output range: 'param' = use parameter min/max, or explicit */
  out?: [number, number];
  in?: [number, number];
  invert?: boolean;
  smoothing: number;
  note: string;
}

const LIVE2D_RULES: Rule[] = [
  { input: 'FaceAngleX', outputs: ['ParamAngleX', 'PARAM_ANGLE_X'], in: [-30, 30], smoothing: 35, note: 'Head turn' },
  { input: 'FaceAngleY', outputs: ['ParamAngleY', 'PARAM_ANGLE_Y'], in: [-30, 30], smoothing: 35, note: 'Head up/down' },
  { input: 'FaceAngleZ', outputs: ['ParamAngleZ', 'PARAM_ANGLE_Z'], in: [-30, 30], smoothing: 35, note: 'Head tilt' },
  { input: 'FaceAngleX', outputs: ['ParamBodyAngleX', 'PARAM_BODY_ANGLE_X'], in: [-30, 30], out: [-10, 10], smoothing: 45, note: 'Body follows head' },
  { input: 'FaceAngleY', outputs: ['ParamBodyAngleY', 'PARAM_BODY_ANGLE_Y'], in: [-30, 30], out: [-10, 10], smoothing: 45, note: 'Body follows head' },
  { input: 'FaceAngleZ', outputs: ['ParamBodyAngleZ', 'PARAM_BODY_ANGLE_Z'], in: [-30, 30], out: [-10, 10], smoothing: 45, note: 'Body follows head' },
  { input: 'EyeOpenLeft', outputs: ['ParamEyeLOpen', 'PARAM_EYE_L_OPEN'], in: [0, 1], out: [0, 1], smoothing: 8, note: 'Left eye' },
  { input: 'EyeOpenRight', outputs: ['ParamEyeROpen', 'PARAM_EYE_R_OPEN'], in: [0, 1], out: [0, 1], smoothing: 8, note: 'Right eye' },
  { input: 'EyeLeftX', outputs: ['ParamEyeBallX', 'PARAM_EYE_BALL_X'], in: [-1, 1], smoothing: 30, note: 'Gaze horizontal' },
  { input: 'EyeLeftY', outputs: ['ParamEyeBallY', 'PARAM_EYE_BALL_Y'], in: [-1, 1], smoothing: 30, note: 'Gaze vertical' },
  { input: 'BrowLeftY', outputs: ['ParamBrowLY', 'PARAM_BROW_L_Y'], in: [0, 1], smoothing: 25, note: 'Left brow' },
  { input: 'BrowRightY', outputs: ['ParamBrowRY', 'PARAM_BROW_R_Y'], in: [0, 1], smoothing: 25, note: 'Right brow' },
  { input: 'VoiceVolumePlusMouthOpen', outputs: ['ParamMouthOpenY', 'PARAM_MOUTH_OPEN_Y'], in: [0, 1], smoothing: 8, note: 'Mouth (camera + mic)' },
  { input: 'MouthSmile', outputs: ['ParamMouthForm', 'PARAM_MOUTH_FORM'], in: [0, 1], smoothing: 20, note: 'Smile' },
  { input: 'MouthSmile', outputs: ['ParamEyeLSmile', 'PARAM_EYE_L_SMILE'], in: [0.6, 1], out: [0, 1], smoothing: 25, note: 'Smiling eyes' },
  { input: 'MouthSmile', outputs: ['ParamEyeRSmile', 'PARAM_EYE_R_SMILE'], in: [0.6, 1], out: [0, 1], smoothing: 25, note: 'Smiling eyes' },
  { input: 'CheekPuff', outputs: ['ParamCheek', 'PARAM_CHEEK', 'ParamCheekPuff'], in: [0, 1], smoothing: 20, note: 'Cheeks' },
  { input: 'TongueOut', outputs: ['ParamTongue', 'ParamTongueOut'], in: [0, 1], smoothing: 15, note: 'Tongue' },
  { input: 'MouthX', outputs: ['ParamMouthX', 'ParamMouthPosX'], in: [-1, 1], smoothing: 25, note: 'Mouth sideways' },
  { input: 'FacePositionX', outputs: ['ParamBodyPositionX', 'ParamPositionX'], in: [-10, 10], smoothing: 40, note: 'Lean sideways' },
];

const VRM_RULES: Rule[] = [
  { input: 'FaceAngleX', outputs: ['HeadYaw'], in: [-30, 30], out: [-30, 30], smoothing: 35, note: 'Head turn' },
  { input: 'FaceAngleY', outputs: ['HeadPitch'], in: [-30, 30], out: [-30, 30], invert: true, smoothing: 35, note: 'Head up/down' },
  { input: 'FaceAngleZ', outputs: ['HeadRoll'], in: [-30, 30], out: [-30, 30], invert: true, smoothing: 35, note: 'Head tilt' },
  { input: 'FaceAngleX', outputs: ['BodyYaw'], in: [-30, 30], out: [-8, 8], smoothing: 45, note: 'Body follows head' },
  { input: 'FaceAngleZ', outputs: ['BodyRoll'], in: [-30, 30], out: [-5, 5], invert: true, smoothing: 45, note: 'Body follows head' },
  { input: 'FacePositionX', outputs: ['BodyX'], in: [-10, 10], out: [-1, 1], smoothing: 40, note: 'Lean sideways' },
  { input: 'FacePositionY', outputs: ['BodyY'], in: [-10, 10], out: [-1, 1], smoothing: 40, note: 'Lean up/down' },
  { input: 'EyeLeftX', outputs: ['EyeX'], in: [-1, 1], out: [-1, 1], smoothing: 30, note: 'Gaze horizontal' },
  { input: 'EyeLeftY', outputs: ['EyeY'], in: [-1, 1], out: [-1, 1], smoothing: 30, note: 'Gaze vertical' },
  { input: 'EyeOpenLeft', outputs: ['Exp:blinkLeft', 'Exp:Blink_L'], in: [0, 1], out: [0, 1], invert: true, smoothing: 8, note: 'Left eye' },
  { input: 'EyeOpenRight', outputs: ['Exp:blinkRight', 'Exp:Blink_R'], in: [0, 1], out: [0, 1], invert: true, smoothing: 8, note: 'Right eye' },
  { input: 'VoiceVolumePlusMouthOpen', outputs: ['Exp:aa', 'Exp:A'], in: [0, 1], out: [0, 1], smoothing: 8, note: 'Mouth' },
  { input: 'VoiceI', outputs: ['Exp:ih', 'Exp:I'], in: [0, 1], out: [0, 0.8], smoothing: 10, note: 'Vowel I' },
  { input: 'VoiceU', outputs: ['Exp:ou', 'Exp:U'], in: [0, 1], out: [0, 0.8], smoothing: 10, note: 'Vowel U' },
  { input: 'VoiceE', outputs: ['Exp:ee', 'Exp:E'], in: [0, 1], out: [0, 0.8], smoothing: 10, note: 'Vowel E' },
  { input: 'VoiceO', outputs: ['Exp:oh', 'Exp:O'], in: [0, 1], out: [0, 0.8], smoothing: 10, note: 'Vowel O' },
  { input: 'MouthSmile', outputs: ['Exp:happy', 'Exp:Joy', 'Exp:joy'], in: [0.55, 1], out: [0, 1], smoothing: 25, note: 'Smile' },
];

export interface SmartSetupResult {
  mappings: Mapping[];
  matched: string[];
  unmatched: string[];
  perfectSync: boolean;
}

/** Analyse a model's parameters and build recommended mappings. */
export function smartSetup(format: 'live2d' | 'vrm', params: ModelParameter[]): SmartSetupResult {
  const byNorm = new Map(params.map((p) => [norm(p.id), p]));
  const rules = format === 'live2d' ? LIVE2D_RULES : VRM_RULES;
  const mappings: Mapping[] = [];
  const matched = new Set<string>();
  for (const r of rules) {
    const p = r.outputs.map((o) => byNorm.get(norm(o))).find(Boolean);
    if (!p || mappings.some((m) => m.output === p.id && m.input === r.input)) continue;
    const out = r.out ?? [p.min, p.max];
    const lo = Math.max(p.min, Math.min(out[0], out[1]));
    const hi = Math.min(p.max, Math.max(out[0], out[1]));
    mappings.push(newMapping(r.input, p.id, { inMin: r.in?.[0] ?? 0, inMax: r.in?.[1] ?? 1, outMin: out[0] <= out[1] ? lo : hi, outMax: out[0] <= out[1] ? hi : lo, invert: !!r.invert, smoothing: r.smoothing, note: r.note }));
    matched.add(p.id);
  }
  // Second eye-ball params (some models have L/R gaze params)
  let perfectSync = false;
  if (format === 'vrm') {
    // "Perfect sync" avatars expose ARKit blendshapes as expressions → map raw inputs 1:1.
    const arkit = params.filter((p) => p.id.startsWith('Exp:') && /^(eye|brow|jaw|mouth|cheek|nose|tongue)[A-Z]/.test(p.id.slice(4)));
    if (arkit.length >= 20) {
      perfectSync = true;
      for (const p of arkit) {
        const name = p.id.slice(4);
        const input = name.charAt(0).toLowerCase() + name.slice(1);
        if (mappings.some((m) => m.output === p.id)) continue;
        mappings.push(newMapping(input, p.id, { inMin: 0, inMax: 1, outMin: 0, outMax: 1, smoothing: 8, note: 'Perfect sync' }));
        matched.add(p.id);
      }
      // perfect sync replaces the simplified blink/mouth expressions
      for (let i = mappings.length - 1; i >= 0; i--) if (/^Exp:(blink|aa|ih|ou|ee|oh)/i.test(mappings[i].output) && mappings[i].note !== 'Perfect sync') mappings.splice(i, 1);
    }
  }
  const unmatched = params.filter((p) => !matched.has(p.id)).map((p) => p.id);
  return { mappings, matched: [...matched], unmatched, perfectSync };
}
