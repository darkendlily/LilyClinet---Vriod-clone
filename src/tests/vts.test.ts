/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { importVts, vtsKey } from '../models/vtsImport';

const fixture = JSON.stringify({
  ParameterSettings: [
    { Name: 'Turn', Input: 'FaceAngleX', InputRangeLower: -30, InputRangeUpper: 30, OutputRangeLower: -30, OutputRangeUpper: 30, ClampInput: false, ClampOutput: false, UseBreathing: false, UseBlinking: false, OutputLive2D: 'ParamAngleX', Smoothing: 15 },
    { Name: 'Breath', Input: '', UseBreathing: true, OutputLive2D: 'ParamBreath', InputRangeLower: 0, InputRangeUpper: 1, OutputRangeLower: 0, OutputRangeUpper: 1, Smoothing: 0 },
    { Name: 'Gone', Input: 'FaceAngleY', OutputLive2D: 'ParamMissing' },
  ],
  Hotkeys: [
    { Name: 'Cry', Action: 'ToggleExpression', File: '1.exp3.json', Triggers: { Trigger1: 'N2', Trigger2: '', Trigger3: '' }, IsActive: true },
    { Name: 'Wave', Action: 'TriggerAnimation', File: 'Scene1.motion3.json', Triggers: { Trigger1: 'LeftControl', Trigger2: 'E' }, IsActive: true },
    { Name: 'Walk', Action: 'ChangeIdleAnimation', File: 'zoulu.motion3.json', Triggers: { Trigger1: 'F5' }, IsActive: true },
    { Name: 'Colour', Action: 'ColorOverlay', File: '', Triggers: { Trigger1: 'C' }, IsActive: true },
  ],
  PhysicsSettings: { PhysicsStrength: 75, WindStrength: 0 },
  SavedActiveExpressions: [],
});

describe('VTube Studio import', () => {
  it('converts mappings, hotkeys and physics', () => {
    const r = importVts(fixture, 'm1', ['1'], [{ id: 'Extra/0', name: 'Scene1' }, { id: 'Extra/1', name: 'zoulu' }], ['ParamAngleX', 'ParamBreath']);
    expect(r.mappings.map((m) => `${m.input}>${m.output}`)).toEqual(['FaceAngleX>ParamAngleX', 'Time>ParamBreath']);
    expect(r.mappings[0].clamp).toBe(false);
    expect(r.hotkeys.map((h) => h.keys)).toEqual(['Ctrl+Shift+2', 'Ctrl+E', 'F5']);
    expect(r.remappedBareKeys).toBe(1);
    expect(r.hotkeys[2].actions[0]).toMatchObject({ type: 'motion', id: 'Extra/1', loop: true });
    expect(r.physicsStrength).toBe(1.5);
    expect(r.skipped.length).toBe(2);
  });
  it('maps key names', () => {
    expect(vtsKey('N0')).toBe('0');
    expect(vtsKey('LeftShift')).toBe('Shift');
    expect(vtsKey('Keypad7')).toBe('Num7');
    expect(vtsKey('Mouse0')).toBeNull();
  });
  it.skipIf(!process.env.VTS_FILE)('imports a real file (set VTS_FILE)', () => {
    const r = importVts(readFileSync(process.env.VTS_FILE!, 'utf8'), 'm', ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'Q', 'W', 't', 'u', 'y'], [{ id: 'Extra/0', name: 'Scene1' }, { id: 'Extra/1', name: 'Scene2' }, { id: 'Extra/2', name: 'Scene3' }, { id: 'Extra/3', name: 'zoulu' }], ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamEyeLOpen', 'ParamEyeROpen', 'ParamEyeLSmile', 'ParamEyeRSmile', 'ParamEyeBallX', 'ParamEyeBallY', 'ParamBrowLY', 'ParamBrowRY', 'ParamBrowLForm', 'ParamBrowRForm', 'ParamMouthForm', 'ParamMouthOpenY', 'ParamCheek', 'ParamBodyAngleX', 'ParamBodyAngleY', 'ParamBodyAngleZ', 'ParamBreath', 'Param83']);
    console.log(`mappings ${r.mappings.length}, hotkeys ${r.hotkeys.length}, remapped ${r.remappedBareKeys}, physics ${r.physicsStrength}`);
    console.log('skipped:\n' + r.skipped.join('\n'));
    expect(r.mappings.length).toBeGreaterThan(15);
  });
});
