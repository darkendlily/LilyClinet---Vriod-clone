/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, type VRM } from '@pixiv/three-vrm';
import { smartSetup } from '../engine/mapping';

describe('sample VRM avatar', () => {
  it('parses with three-vrm and exposes humanoid + expressions; smart setup maps it', async () => {
    const buf = readFileSync('samples/vriod-test-bot.vrm');
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const loader = new GLTFLoader();
    loader.register((p) => new VRMLoaderPlugin(p));
    const gltf = await loader.parseAsync(ab as ArrayBuffer, '');
    const vrm = gltf.userData.vrm as VRM;
    expect(vrm).toBeTruthy();
    expect((vrm.meta as { name?: string }).name).toBe('Vriod Test Bot');
    expect(vrm.humanoid.getNormalizedBoneNode('head')).toBeTruthy();
    const names = vrm.expressionManager!.expressions.map((e) => e.expressionName);
    expect(names).toEqual(expect.arrayContaining(['blink', 'aa', 'happy', 'blinkLeft']));
    vrm.expressionManager!.setValue('aa', 1);
    vrm.update(1 / 60);
    const params = names.map((n) => ({ id: 'Exp:' + n, name: n, min: 0, max: 1, default: 0 })).concat([{ id: 'HeadYaw', name: '', min: -45, max: 45, default: 0 }, { id: 'EyeX', name: '', min: -1, max: 1, default: 0 }]);
    const r = smartSetup('vrm', params);
    const outs = r.mappings.map((m) => m.output);
    expect(outs).toEqual(expect.arrayContaining(['HeadYaw', 'Exp:blinkLeft', 'Exp:aa', 'Exp:happy', 'EyeX']));
  });
});
