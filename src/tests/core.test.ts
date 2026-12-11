import { describe, expect, it } from 'vitest';
import { applyCurve, deadZone, OneEuro, smoothingToOneEuro } from '../lib/math';
import { MappingRunner, newMapping, smartSetup, transform } from '../engine/mapping';
import { MotionData, ExpressionData, ExpressionMixer, MotionPlayer } from '../models/live2d/motion';
import { Physics, normalizeParameterValue } from '../models/live2d/physics';
import { defaultCalibration, defaultSolverOptions, headFromMatrix, solve } from '../tracking/solver';
import { InputHub } from '../engine/inputs';

describe('math', () => {
  it('one-euro removes jitter at rest but follows motion', () => {
    const f = new OneEuro(1, 0.05);
    let out = 0;
    for (let i = 0; i < 120; i++) out = f.filter(10 + (i % 2 ? 0.5 : -0.5), 1 / 60);
    expect(Math.abs(out - 10)).toBeLessThan(0.15);
    const g = new OneEuro(1, 0.5);
    let y = 0;
    for (let i = 0; i < 30; i++) y = g.filter(i * 2, 1 / 60);
    expect(58 - y).toBeLessThan(6);
  });
  it('smoothing 0 is effectively raw', () => {
    expect(smoothingToOneEuro(0).minCutoff).toBeGreaterThan(20);
  });
  it('dead zone has no jump at the edge', () => {
    expect(deadZone(0.5, 0, 1, -30, 30)).toBe(0);
    expect(deadZone(1.0001, 0, 1, -30, 30)).toBeCloseTo(0, 2);
    expect(deadZone(30, 0, 1, -30, 30)).toBeCloseTo(30);
    expect(deadZone(-30, 0, 1, -30, 30)).toBeCloseTo(-30);
  });
  it('curves stay in range', () => {
    for (const c of ['linear', 'easeIn', 'easeOut', 'easeInOut', 'power'] as const) {
      expect(applyCurve(0, c)).toBeCloseTo(0);
      expect(applyCurve(1, c)).toBeCloseTo(1);
    }
    expect(applyCurve(0.5, 'custom', 2, [0, 1, 1])).toBeCloseTo(1);
  });
});

describe('mapping', () => {
  it('maps, inverts and clamps', () => {
    const m = newMapping('FaceAngleX', 'ParamAngleX', { inMin: -30, inMax: 30, outMin: -30, outMax: 30 });
    expect(transform(m, 15)).toBeCloseTo(15);
    expect(transform(m, 90)).toBeCloseTo(30);
    expect(transform({ ...m, invert: true }, 15)).toBeCloseTo(-15);
  });
  it('symmetric curves keep the centre fixed', () => {
    const m = newMapping('FaceAngleX', 'P', { inMin: -30, inMax: 30, outMin: -30, outMax: 30, curve: 'easeIn' });
    expect(m.symmetric).toBe(true);
    expect(transform(m, 0)).toBeCloseTo(0);
    expect(transform(m, 15)).toBeCloseTo(7.5);
    expect(transform(m, -15)).toBeCloseTo(-7.5);
  });
  it('runner applies smoothing over time', () => {
    const r = new MappingRunner();
    const m = newMapping('MouthOpen', 'ParamMouthOpenY', { smoothing: 60 });
    const out: number[] = [];
    for (let i = 0; i < 60; i++) r.run([m], () => 1, () => 0, (_o, v) => out.push(v), 1 / 60);
    expect(out[0]).toBeCloseTo(1); // first sample initialises
    r.reset();
    const out2: number[] = [];
    r.run([m], () => 0, () => 0, (_o, v) => out2.push(v), 1 / 60);
    for (let i = 0; i < 5; i++) r.run([m], () => 1, () => 0, (_o, v) => out2.push(v), 1 / 60);
    expect(out2[5]).toBeGreaterThan(0);
    expect(out2[5]).toBeLessThan(1);
  });
  it('smart setup finds standard Live2D params', () => {
    const params = ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamEyeLOpen', 'ParamEyeROpen', 'ParamMouthOpenY', 'ParamMouthForm', 'ParamHairFront'].map((id) => ({ id, name: id, min: id.startsWith('ParamAngle') ? -30 : id === 'ParamMouthForm' ? -1 : 0, max: id.startsWith('ParamAngle') ? 30 : 1, default: 0 }));
    const r = smartSetup('live2d', params);
    expect(r.mappings.map((m) => m.output)).toContain('ParamAngleX');
    expect(r.unmatched).toEqual(['ParamHairFront']);
    const mouth = r.mappings.find((m) => m.output === 'ParamMouthForm')!;
    expect(mouth.outMin).toBe(-1);
  });
  it('smart setup handles Cubism 2 style names and VRM perfect sync', () => {
    const r = smartSetup('live2d', [{ id: 'PARAM_ANGLE_X', name: '', min: -30, max: 30, default: 0 }]);
    expect(r.mappings[0].input).toBe('FaceAngleX');
    const vrmParams = ['eyeBlinkLeft', 'eyeBlinkRight', 'jawOpen', 'mouthSmileLeft', 'mouthSmileRight', 'browInnerUp', 'browDownLeft', 'browDownRight', 'cheekPuff', 'eyeWideLeft', 'eyeWideRight', 'mouthFunnel', 'mouthPucker', 'mouthLeft', 'mouthRight', 'noseSneerLeft', 'noseSneerRight', 'mouthClose', 'tongueOut', 'eyeSquintLeft', 'aa', 'blinkLeft']
      .map((n) => ({ id: 'Exp:' + n, name: n, min: 0, max: 1, default: 0 }));
    const v = smartSetup('vrm', vrmParams);
    expect(v.perfectSync).toBe(true);
    expect(v.mappings.find((m) => m.output === 'Exp:jawOpen')?.input).toBe('jawOpen');
    expect(v.mappings.some((m) => m.output === 'Exp:aa')).toBe(false);
  });
});

describe('live2d motion runtime', () => {
  const motion = new MotionData({
    Meta: { Duration: 2, Loop: false, FadeInTime: 0, FadeOutTime: 0, AreBeziersRestricted: true },
    Curves: [
      { Target: 'Parameter', Id: 'A', Segments: [0, 0, 0, 1, 10, 2, 2, 10] },
      { Target: 'Parameter', Id: 'B', Segments: [0, 0, 1, 0.33, 0, 0.66, 1, 1, 1] },
      { Target: 'Parameter', Id: 'C', Segments: [0, 5, 3, 1, 9] },
    ],
  });
  it('evaluates linear, stepped, bezier and inverse-stepped segments', () => {
    const [a, b, c] = motion.curves;
    expect(MotionData.evalCurve(a, 0.5, true)).toBeCloseTo(5);
    expect(MotionData.evalCurve(a, 1.5, true)).toBeCloseTo(10);
    expect(MotionData.evalCurve(b, 0.5, true)).toBeCloseTo(0.5, 1);
    expect(MotionData.evalCurve(b, 1, true)).toBeCloseTo(1);
    expect(MotionData.evalCurve(c, 0.5, true)).toBe(9);
  });
  it('player writes parameters', () => {
    const values = new Float32Array(3);
    const paramIndex = new Map([['A', 0], ['B', 1], ['C', 2]]);
    const p = new MotionPlayer();
    p.play('m', motion, { fadeIn: 0 });
    p.update(0.5, { paramIndex, partIndex: new Map(), values, partOpacities: new Float32Array(0), eyeBlinkIds: [], lipSyncIds: [] });
    expect(values[0]).toBeCloseTo(5);
  });
  it('expressions blend with Add/Multiply/Overwrite', () => {
    const idx = new Map([['A', 0], ['B', 1], ['C', 2]]);
    const e = new ExpressionData({ FadeInTime: 0, Parameters: [{ Id: 'A', Value: 1, Blend: 'Add' }, { Id: 'B', Value: 2, Blend: 'Multiply' }, { Id: 'C', Value: 7, Blend: 'Overwrite' }] }, idx);
    const mx = new ExpressionMixer();
    mx.set('x', e, 1);
    const v = new Float32Array([1, 3, 0]);
    mx.update(0.1, v);
    expect(Array.from(v)).toEqual([2, 6, 7]);
  });
});

describe('live2d physics', () => {
  it('normalizes parameter values like the reference implementation', () => {
    expect(normalizeParameterValue(30, -30, 30, -10, 10, 0, false)).toBeCloseTo(-10);
    expect(normalizeParameterValue(30, -30, 30, -10, 10, 0, true)).toBeCloseTo(10);
    expect(normalizeParameterValue(0, -30, 30, -10, 10, 0, true)).toBeCloseTo(0);
  });
  it('hair swings when the head turns and settles back', () => {
    const ids = ['ParamAngleX', 'ParamHair'];
    const values = new Float32Array([0, 0]);
    const ph = new Physics(
      {
        Meta: { EffectiveForces: { Gravity: { X: 0, Y: -1 }, Wind: { X: 0, Y: 0 } } },
        PhysicsSettings: [
          {
            Input: [{ Source: { Id: 'ParamAngleX' }, Weight: 100, Type: 'X', Reflect: false }],
            Output: [{ Destination: { Id: 'ParamHair' }, VertexIndex: 1, Scale: 1, Weight: 100, Type: 'Angle', Reflect: false }],
            Vertices: [
              { Position: { X: 0, Y: 0 }, Mobility: 1, Delay: 1, Acceleration: 1, Radius: 0 },
              { Position: { X: 0, Y: 10 }, Mobility: 0.95, Delay: 0.9, Acceleration: 1.5, Radius: 10 },
            ],
            Normalization: { Position: { Minimum: -10, Default: 0, Maximum: 10 }, Angle: { Minimum: -10, Default: 0, Maximum: 10 } },
          },
        ],
      },
      { ids, values, min: new Float32Array([-30, -1]), max: new Float32Array([30, 1]), def: new Float32Array([0, 0]) },
    );
    ph.stabilize(1);
    values[0] = 30;
    let maxAbs = 0;
    for (let i = 0; i < 20; i++) {
      ph.evaluate(1 / 60);
      maxAbs = Math.max(maxAbs, Math.abs(values[1]));
    }
    expect(maxAbs).toBeGreaterThan(0.05);
    for (let i = 0; i < 600; i++) ph.evaluate(1 / 60);
    const settled = values[1];
    ph.evaluate(1 / 60);
    expect(Math.abs(values[1] - settled)).toBeLessThan(0.01);
    expect(Number.isFinite(values[1])).toBe(true);
  });
});

describe('tracking solver', () => {
  it('identity matrix is a neutral head', () => {
    const h = headFromMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -50, 1]);
    expect(Math.abs(h.yaw) + Math.abs(h.pitch) + Math.abs(h.roll)).toBeLessThan(1e-6);
  });
  it('turning toward image-left (user right) gives positive FaceAngleX', () => {
    const a = (-20 * Math.PI) / 180; // Ry(a), nose toward -x
    const m = [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, -50, 1];
    const h = headFromMatrix(m);
    expect(h.yaw).toBeCloseTo(20, 3);
  });
  it('calibration removes offsets and eyes map to 0..1', () => {
    const cal = { ...defaultCalibration(), yaw: 5, eyeOpenL: 0.9, eyeOpenR: 0.9, eyeClosedL: 0.2, eyeClosedR: 0.2 };
    const shapes: Record<string, number> = { eyeBlinkLeft: 0.1, eyeBlinkRight: 0.1 };
    const out = solve((n) => shapes[n] ?? 0, { yaw: 5, pitch: 0, roll: 0, x: 0, y: 0, z: 0 }, cal, defaultSolverOptions());
    expect(out.FaceAngleX).toBeCloseTo(0);
    expect(out.EyeOpenLeft).toBeCloseTo(1);
    shapes.eyeBlinkLeft = 0.85;
    shapes.eyeBlinkRight = 0.85;
    const closed = solve((n) => shapes[n] ?? 0, { yaw: 5, pitch: 0, roll: 0, x: 0, y: 0, z: 0 }, cal, defaultSolverOptions());
    expect(closed.EyeOpenLeft).toBe(0);
  });
  it('winks are kept when eyes are linked', () => {
    const shapes: Record<string, number> = { eyeBlinkLeft: 0.95, eyeBlinkRight: 0.05 };
    const out = solve((n) => shapes[n] ?? 0, { yaw: 0, pitch: 0, roll: 0, x: 0, y: 0, z: 0 }, defaultCalibration(), defaultSolverOptions());
    expect(Math.abs(out.EyeOpenLeft - out.EyeOpenRight)).toBeGreaterThan(0.5);
  });
});

describe('input hub', () => {
  it('uses priority order, overrides and staleness', () => {
    const hub = new InputHub();
    hub.write('webcam', { MouthOpen: 0.3 }, 1000);
    hub.write('phone', { MouthOpen: 0.8 }, 1000);
    hub.resolve(1100);
    expect(hub.get('MouthOpen')).toBe(0.8);
    hub.overrides.MouthOpen = 'webcam';
    hub.resolve(1100);
    expect(hub.get('MouthOpen')).toBe(0.3);
    hub.resolve(5000); // both stale
    expect(hub.get('MouthOpen')).toBe(0);
    expect(hub.get('EyeOpenLeft')).toBe(1); // neutral
  });
});
