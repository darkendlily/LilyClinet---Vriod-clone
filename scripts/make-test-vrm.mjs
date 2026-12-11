// Generates an original, minimal VRM 1.0 avatar ("Vriod test bot") used for automated and manual
// testing of the VRM pipeline: humanoid bones, rigid parts parented to bones, and morph-target
// expressions (blink, blinkLeft, blinkRight, aa, ih, ou, ee, oh, happy, surprised).
// Usage: node scripts/make-test-vrm.mjs [out.vrm]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const out = process.argv[2] ?? 'samples/vriod-test-bot.vrm';

const bin = [];
let binLen = 0;
const bufferViews = [];
const accessors = [];
function pushData(typed, target) {
  const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  const pad = (4 - (binLen % 4)) % 4;
  if (pad) {
    bin.push(new Uint8Array(pad));
    binLen += pad;
  }
  bufferViews.push({ buffer: 0, byteOffset: binLen, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
  bin.push(bytes);
  binLen += bytes.byteLength;
  return bufferViews.length - 1;
}
function accessor(typed, type, count, target, minmax) {
  const bv = pushData(typed, target);
  const componentType = typed instanceof Float32Array ? 5126 : typed instanceof Uint16Array ? 5123 : 5125;
  const a = { bufferView: bv, componentType, count, type };
  if (minmax) Object.assign(a, minmax);
  accessors.push(a);
  return accessors.length - 1;
}
function bounds(pos) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) {
    min[k] = Math.min(min[k], pos[i + k]);
    max[k] = Math.max(max[k], pos[i + k]);
  }
  return { min, max };
}

// --- geometry helpers (centered at origin) ---
function ellipsoid(rx, ry, rz, seg = 24, ring = 16) {
  const p = [], n = [], idx = [];
  for (let y = 0; y <= ring; y++) {
    const v = y / ring, th = v * Math.PI;
    for (let x = 0; x <= seg; x++) {
      const u = x / seg, ph = u * Math.PI * 2;
      const nx = Math.sin(th) * Math.sin(ph), ny = Math.cos(th), nz = Math.sin(th) * Math.cos(ph);
      p.push(nx * rx, ny * ry, nz * rz);
      const l = Math.hypot(nx / rx, ny / ry, nz / rz) || 1;
      n.push(nx / rx / l, ny / ry / l, nz / rz / l);
    }
  }
  for (let y = 0; y < ring; y++) for (let x = 0; x < seg; x++) {
    const a = y * (seg + 1) + x, b = a + seg + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return { p, n, idx };
}
function box(w, h, d) {
  const p = [], n = [], idx = [];
  const faces = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
    [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [0, 0, -1], [1, 0, 0]],
    [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  ];
  const s = [w / 2, h / 2, d / 2];
  for (const [nn, up, rt] of faces) {
    const base = p.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      for (let k = 0; k < 3; k++) p.push((nn[k] + rt[k] * a + up[k] * b) * s[k]);
      n.push(...nn);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { p, n, idx };
}

const materials = [];
function material(name, rgb, emissive = 0) {
  materials.push({ name, pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], metallicFactor: 0, roughnessFactor: 0.65 }, emissiveFactor: [rgb[0] * emissive, rgb[1] * emissive, rgb[2] * emissive] });
  return materials.length - 1;
}
const M = {
  skin: material('Skin', [0.96, 0.84, 0.78]),
  hair: material('Hair', [0.42, 0.36, 0.95]),
  cloth: material('Cloth', [0.12, 0.12, 0.18]),
  accent: material('Accent', [0.37, 0.78, 1.0], 0.4),
  eye: material('Eye', [0.08, 0.06, 0.16]),
  mouth: material('Mouth', [0.55, 0.12, 0.2]),
};

const meshes = [];
/** morphs: [{ name, fn(x,y,z) => [dx,dy,dz] }] */
function mesh(name, g, mat, morphs = []) {
  const pos = new Float32Array(g.p);
  const prim = {
    attributes: { POSITION: accessor(pos, 'VEC3', pos.length / 3, 34962, bounds(pos)), NORMAL: accessor(new Float32Array(g.n), 'VEC3', g.n.length / 3, 34962) },
    indices: accessor(new Uint16Array(g.idx), 'SCALAR', g.idx.length, 34963),
    material: mat,
  };
  if (morphs.length) {
    prim.targets = morphs.map((m) => {
      const d = new Float32Array(pos.length);
      for (let i = 0; i < pos.length; i += 3) d.set(m.fn(pos[i], pos[i + 1], pos[i + 2]), i);
      return { POSITION: accessor(d, 'VEC3', d.length / 3, 34962, bounds(d)) };
    });
  }
  meshes.push({ name, primitives: [prim], ...(morphs.length ? { weights: morphs.map(() => 0), extras: { targetNames: morphs.map((m) => m.name) } } : {}) });
  return meshes.length - 1;
}

// --- skeleton (VRM 1.0: +Z forward, Y up, metres) ---
const nodes = [];
function node(name, t, parent, extra = {}) {
  nodes.push({ name, translation: t, ...extra });
  const i = nodes.length - 1;
  if (parent !== undefined) (nodes[parent].children ??= []).push(i);
  return i;
}
const root = node('Root', [0, 0, 0]);
const hips = node('Hips', [0, 0.9, 0], root);
const spine = node('Spine', [0, 0.1, 0], hips);
const chest = node('Chest', [0, 0.15, 0], spine);
const neck = node('Neck', [0, 0.2, 0], chest);
const head = node('Head', [0, 0.08, 0], neck);
const bones = { hips, spine, chest, neck, head };
for (const side of ['left', 'right']) {
  const s = side === 'left' ? 1 : -1;
  const sh = node(`${side}Shoulder`, [0.05 * s, 0.16, 0], chest);
  const ua = node(`${side}UpperArm`, [0.12 * s, 0, 0], sh);
  const la = node(`${side}LowerArm`, [0.24 * s, 0, 0], ua);
  const hand = node(`${side}Hand`, [0.22 * s, 0, 0], la);
  const ul = node(`${side}UpperLeg`, [0.09 * s, -0.05, 0], hips);
  const ll = node(`${side}LowerLeg`, [0, -0.4, 0], ul);
  const foot = node(`${side}Foot`, [0, -0.4, 0], ll);
  Object.assign(bones, { [`${side}Shoulder`]: sh, [`${side}UpperArm`]: ua, [`${side}LowerArm`]: la, [`${side}Hand`]: hand, [`${side}UpperLeg`]: ul, [`${side}LowerLeg`]: ll, [`${side}Foot`]: foot });
  // limb geometry (rigid, parented to bones)
  node(`${side}UpperArmMesh`, [0.12 * s, 0, 0], ua, { mesh: mesh(`${side}UpperArm`, box(0.24, 0.07, 0.07), M.cloth) });
  node(`${side}LowerArmMesh`, [0.11 * s, 0, 0], la, { mesh: mesh(`${side}LowerArm`, box(0.22, 0.06, 0.06), M.skin) });
  node(`${side}HandMesh`, [0.04 * s, 0, 0], hand, { mesh: mesh(`${side}Hand`, ellipsoid(0.045, 0.035, 0.03, 12, 8), M.skin) });
  node(`${side}UpperLegMesh`, [0, -0.2, 0], ul, { mesh: mesh(`${side}UpperLeg`, box(0.1, 0.4, 0.1), M.cloth) });
  node(`${side}LowerLegMesh`, [0, -0.2, 0], ll, { mesh: mesh(`${side}LowerLeg`, box(0.08, 0.4, 0.08), M.cloth) });
  node(`${side}FootMesh`, [0, -0.03, 0.04], foot, { mesh: mesh(`${side}Foot`, box(0.09, 0.06, 0.2), M.accent) });
}
node('TorsoMesh', [0, 0.05, 0], spine, { mesh: mesh('Torso', box(0.3, 0.32, 0.17), M.cloth) });
node('CollarMesh', [0, 0.17, 0.0], chest, { mesh: mesh('Collar', box(0.32, 0.04, 0.18), M.accent) });
node('NeckMesh', [0, 0.04, 0], neck, { mesh: mesh('Neck', box(0.06, 0.1, 0.06), M.skin) });
const headMesh = mesh('Face', ellipsoid(0.11, 0.13, 0.11, 32, 24), M.skin);
node('FaceMesh', [0, 0.09, 0], head, { mesh: headMesh });
node('HairMesh', [0, 0.13, -0.015], head, { mesh: mesh('Hair', ellipsoid(0.123, 0.11, 0.12, 32, 16), M.hair) });
node('AntennaMesh', [0, 0.27, 0], head, { mesh: mesh('Antenna', ellipsoid(0.02, 0.02, 0.02, 10, 8), M.accent) });

// eyes: blink squashes vertically; happy turns them into arcs (squash + lift); surprised enlarges
const eyeMorphs = (sideSign) => [
  { name: 'blink', fn: (x, y) => [0, -y * 0.9, 0] },
  { name: 'happy', fn: (x, y) => [0, -y * 0.7 + 0.004, 0] },
  { name: 'surprised', fn: (x, y, z) => [x * 0.3, y * 0.35, z * 0.1] },
  { name: 'side', fn: () => [0, 0, 0 * sideSign] },
];
const eyeL = mesh('EyeLeft', ellipsoid(0.016, 0.024, 0.01, 16, 12), M.eye, eyeMorphs(1));
const eyeR = mesh('EyeRight', ellipsoid(0.016, 0.024, 0.01, 16, 12), M.eye, eyeMorphs(-1));
const eyeLNode = node('EyeLeft', [0.042, 0.105, 0.1], head, { mesh: eyeL });
const eyeRNode = node('EyeRight', [-0.042, 0.105, 0.1], head, { mesh: eyeR });
const mouth = mesh('Mouth', ellipsoid(0.028, 0.006, 0.008, 16, 10), M.mouth, [
  { name: 'aa', fn: (x, y) => [x * 0.05, y * 5.0, 0] },
  { name: 'ih', fn: (x, y) => [x * 0.6, y * 1.5, 0] },
  { name: 'ou', fn: (x, y) => [-x * 0.45, y * 3.2, 0] },
  { name: 'ee', fn: (x, y) => [x * 0.4, y * 2.2, 0] },
  { name: 'oh', fn: (x, y) => [-x * 0.25, y * 4.2, 0] },
  { name: 'happy', fn: (x, y) => [x * 0.3, (x * x) * 18 + y * 0.5, 0] },
]);
const mouthNode = node('Mouth', [0, 0.045, 0.104], head, { mesh: mouth });

const bind = (nodeIndex, index, weight = 1) => ({ node: nodeIndex, index, weight });
const expressions = {
  preset: {
    blink: { morphTargetBinds: [bind(eyeLNode, 0), bind(eyeRNode, 0)], isBinary: false },
    blinkLeft: { morphTargetBinds: [bind(eyeLNode, 0)] },
    blinkRight: { morphTargetBinds: [bind(eyeRNode, 0)] },
    aa: { morphTargetBinds: [bind(mouthNode, 0)] },
    ih: { morphTargetBinds: [bind(mouthNode, 1)] },
    ou: { morphTargetBinds: [bind(mouthNode, 2)] },
    ee: { morphTargetBinds: [bind(mouthNode, 3)] },
    oh: { morphTargetBinds: [bind(mouthNode, 4)] },
    happy: { morphTargetBinds: [bind(eyeLNode, 1), bind(eyeRNode, 1), bind(mouthNode, 5)] },
    surprised: { morphTargetBinds: [bind(eyeLNode, 2), bind(eyeRNode, 2), bind(mouthNode, 4, 0.6)] },
  },
};
const humanBones = Object.fromEntries(Object.entries(bones).map(([k, v]) => [k, { node: v }]));

const json = {
  asset: { version: '2.0', generator: 'Vriod make-test-vrm' },
  extensionsUsed: ['VRMC_vrm'],
  extensions: {
    VRMC_vrm: {
      specVersion: '1.0',
      meta: {
        name: 'Vriod Test Bot',
        version: '1.0',
        authors: ['Vriod contributors'],
        licenseUrl: 'https://vrm.dev/licenses/1.0/',
        otherLicenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
        avatarPermission: 'everyone',
        commercialUsage: 'corporation',
        allowExcessivelyViolentUsage: true,
        allowExcessivelySexualUsage: false,
        allowPoliticalOrReligiousUsage: true,
        allowAntisocialOrHateUsage: false,
        creditNotation: 'unnecessary',
        allowRedistribution: true,
        modification: 'allowModificationRedistribution',
      },
      humanoid: { humanBones },
      expressions,
      lookAt: { type: 'bone', offsetFromHeadBone: [0, 0.1, 0.1], rangeMapHorizontalInner: { inputMaxValue: 90, outputScale: 10 }, rangeMapHorizontalOuter: { inputMaxValue: 90, outputScale: 10 }, rangeMapVerticalDown: { inputMaxValue: 90, outputScale: 10 }, rangeMapVerticalUp: { inputMaxValue: 90, outputScale: 10 } },
    },
  },
  scene: 0,
  scenes: [{ nodes: [root] }],
  nodes,
  meshes,
  materials,
  accessors,
  bufferViews,
  buffers: [{ byteLength: 0 }],
};

const binBuf = Buffer.concat(bin.map((b) => Buffer.from(b.buffer, b.byteOffset, b.byteLength)));
const binPadded = Buffer.concat([binBuf, Buffer.alloc((4 - (binBuf.length % 4)) % 4)]);
json.buffers[0].byteLength = binPadded.length;
let jsonBuf = Buffer.from(JSON.stringify(json));
jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc((4 - (jsonBuf.length % 4)) % 4, 0x20)]);
const header = Buffer.alloc(12);
header.write('glTF', 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + binPadded.length, 8);
const jh = Buffer.alloc(8);
jh.writeUInt32LE(jsonBuf.length, 0);
jh.write('JSON', 4);
const bh = Buffer.alloc(8);
bh.writeUInt32LE(binPadded.length, 0);
bh.write('BIN\0', 4);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, Buffer.concat([header, jh, jsonBuf, bh, binPadded]));
console.log(`wrote ${out} (${(12 + 16 + jsonBuf.length + binPadded.length) / 1024 | 0} KB, ${nodes.length} nodes, ${meshes.length} meshes)`);
