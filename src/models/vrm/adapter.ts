import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRM, VRMLoaderPlugin, VRMUtils, VRMHumanBoneName } from '@pixiv/three-vrm';
import type { AdapterOptions, LoadSource, ModelAdapter, ModelParameter, ModelTransform, MotionInfo } from '../adapter';
import { defaultTransform } from '../adapter';

/**
 * VRM 0.x / 1.0 adapter. The engine drives "virtual parameters" so the same mapping UI works for 3D:
 *   HeadYaw/HeadPitch/HeadRoll (deg), BodyYaw/BodyPitch/BodyRoll (deg), BodyX/BodyY/BodyZ (-1..1),
 *   EyeX/EyeY (-1..1), ArmAngle (deg), and one parameter per expression: "Exp:<name>" (0..1).
 */
const VIRTUAL: ModelParameter[] = [
  { id: 'HeadYaw', name: 'Head yaw', min: -45, max: 45, default: 0, group: 'Head' },
  { id: 'HeadPitch', name: 'Head pitch', min: -45, max: 45, default: 0, group: 'Head' },
  { id: 'HeadRoll', name: 'Head roll', min: -45, max: 45, default: 0, group: 'Head' },
  { id: 'BodyYaw', name: 'Body yaw', min: -30, max: 30, default: 0, group: 'Body' },
  { id: 'BodyPitch', name: 'Body pitch', min: -30, max: 30, default: 0, group: 'Body' },
  { id: 'BodyRoll', name: 'Body roll', min: -30, max: 30, default: 0, group: 'Body' },
  { id: 'BodyX', name: 'Body X', min: -1, max: 1, default: 0, group: 'Body' },
  { id: 'BodyY', name: 'Body Y', min: -1, max: 1, default: 0, group: 'Body' },
  { id: 'BodyZ', name: 'Body Z', min: -1, max: 1, default: 0, group: 'Body' },
  { id: 'EyeX', name: 'Eye X', min: -1, max: 1, default: 0, group: 'Eyes' },
  { id: 'EyeY', name: 'Eye Y', min: -1, max: 1, default: 0, group: 'Eyes' },
  { id: 'ArmAngle', name: 'Arm angle', min: 0, max: 85, default: 70, group: 'Body' },
  { id: 'Breath', name: 'Breath', min: 0, max: 1, default: 0, group: 'Body' },
];

export class VrmAdapter implements ModelAdapter {
  readonly format = 'vrm' as const;
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
  private root = new THREE.Group();
  private dirLight = new THREE.DirectionalLight(0xffffff, 1.6);
  private ambLight = new THREE.AmbientLight(0xffffff, 0.8);
  private vrm: VRM | null = null;
  private params = new Map<string, ModelParameter>();
  private values = new Map<string, number>();
  private base = new Map<string, { v: number; w: number }>();
  private exprTargets = new Map<string, { current: number; target: number }>();
  private transform: ModelTransform = defaultTransform();
  private headHeight = 1.4;
  private time = 0;
  private opts: AdapterOptions = {
    physics: true,
    physicsStrength: 1,
    wind: 0,
    autoBreath: true,
    maxAnisotropy: 8,
    maxTextureSize: 0,
    msaa: 4,
    lighting: { intensity: 1, ambient: 0.6, color: '#ffffff', direction: [0.3, 1, 0.8] },
    cameraFov: 30,
    cameraDistance: 1,
    cameraHeight: 0,
  };
  private tmpV = new THREE.Vector3();
  private clips = new Map<string, { info: MotionInfo; clip: THREE.AnimationClip }>();
  private mixer: THREE.AnimationMixer | null = null;
  private springStrength = 1;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'model-canvas';
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.add(this.root, this.dirLight, this.ambLight);
    for (const p of VIRTUAL) this.params.set(p.id, p);
  }

  async load(src: LoadSource, signal?: AbortSignal) {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const url = src.baseUrl + src.entry.split('/').map(encodeURIComponent).join('/');
    let gltf;
    try {
      gltf = await loader.loadAsync(url);
    } catch (e) {
      throw new Error(`The VRM file could not be parsed: ${(e as Error).message}. Re-export it from VRoid Studio or the VRM add-on.`);
    }
    if (signal?.aborted) throw new Error('aborted');
    const vrm = gltf.userData.vrm as VRM | undefined;
    if (!vrm) throw new Error('This file is glTF but has no VRM data (humanoid bones/expressions). Convert it to VRM first.');
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    (VRMUtils as any).combineSkeletons?.(gltf.scene);
    VRMUtils.rotateVRM0(vrm);
    vrm.scene.traverse((o) => {
      o.frustumCulled = false;
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          for (const key of ['map', 'shadeMultiplyTexture', 'emissiveMap'] as const) {
            const t = (m as any)[key] as THREE.Texture | undefined;
            if (t) t.anisotropy = this.renderer.capabilities.getMaxAnisotropy() >= this.opts.maxAnisotropy ? this.opts.maxAnisotropy : 1;
          }
        }
      }
    });
    this.vrm = vrm;
    this.root.add(vrm.scene);
    if (vrm.lookAt) vrm.lookAt.autoUpdate = false;
    const em = vrm.expressionManager;
    for (const e of em?.expressions ?? []) {
      const id = 'Exp:' + e.expressionName;
      this.params.set(id, { id, name: e.expressionName, min: 0, max: 1, default: 0, group: 'Expressions' });
    }
    vrm.scene.updateMatrixWorld(true);
    const head = vrm.humanoid?.getNormalizedBoneNode(VRMHumanBoneName.Head);
    if (head) {
      head.getWorldPosition(this.tmpV);
      this.headHeight = this.tmpV.y;
    }
    this.mixer = new THREE.AnimationMixer(vrm.scene);
    for (const p of VIRTUAL) this.values.set(p.id, p.default);
    this.applyLighting();
    this.applyPose(0);
    vrm.update(0);
  }

  parameters() {
    return [...this.params.values()];
  }
  setParameter(id: string, value: number, weight = 1) {
    const b = this.base.get(id);
    if (!b) this.base.set(id, { v: value, w: weight });
    else {
      b.v = b.v + (value - b.v) * weight;
      b.w = Math.max(b.w, weight);
    }
  }
  getParameter(id: string) {
    return this.values.get(id) ?? 0;
  }
  expressions() {
    return (this.vrm?.expressionManager?.expressions ?? []).map((e) => e.expressionName);
  }
  setExpression(name: string, weight: number) {
    const e = this.exprTargets.get(name);
    if (e) e.target = weight;
    else this.exprTargets.set(name, { current: 0, target: weight });
  }
  motions() {
    return [...this.clips.values()].map((c) => c.info);
  }
  playMotion(id: string, opts?: { loop?: boolean; fadeIn?: number }) {
    const c = this.clips.get(id);
    if (!c || !this.mixer) return false;
    this.mixer.stopAllAction();
    const a = this.mixer.clipAction(c.clip);
    a.setLoop(opts?.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    a.fadeIn(opts?.fadeIn ?? 0.3).play();
    return true;
  }
  stopMotions() {
    this.mixer?.stopAllAction();
  }
  anchors() {
    const h = this.vrm?.humanoid;
    if (!h) return [];
    return Object.values(VRMHumanBoneName).filter((n) => !!h.getNormalizedBoneNode(n));
  }
  anchorPosition(name: string) {
    const node = this.vrm?.humanoid?.getNormalizedBoneNode(name as VRMHumanBoneName);
    if (!node) return null;
    node.getWorldPosition(this.tmpV);
    this.tmpV.project(this.camera);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    return { x: ((this.tmpV.x + 1) / 2) * w, y: ((1 - this.tmpV.y) / 2) * h, angle: -this.transform.rotation };
  }
  setTransform(t: ModelTransform) {
    this.transform = { ...t };
  }
  setOptions(o: Partial<AdapterOptions>) {
    Object.assign(this.opts, o);
    this.springStrength = this.opts.physics ? this.opts.physicsStrength : 0;
    this.applyLighting();
  }

  private applyLighting() {
    const l = this.opts.lighting;
    this.dirLight.color.set(l.color);
    this.dirLight.intensity = 1.6 * l.intensity;
    this.dirLight.position.set(...l.direction).normalize();
    this.ambLight.intensity = l.ambient * 1.3;
    this.camera.fov = this.opts.cameraFov;
  }

  private applyPose(dt: number) {
    const vrm = this.vrm;
    const h = vrm?.humanoid;
    if (!vrm || !h) return;
    const d2r = Math.PI / 180;
    const v = (id: string) => this.values.get(id) ?? 0;
    const set = (bone: VRMHumanBoneName, x: number, y: number, z: number) => {
      const n = h.getNormalizedBoneNode(bone);
      if (n) n.rotation.set(x, y, z);
    };
    const yaw = v('HeadYaw') * d2r;
    const pitch = v('HeadPitch') * d2r;
    const roll = v('HeadRoll') * d2r;
    set(VRMHumanBoneName.Neck, pitch * 0.4, yaw * 0.4, roll * 0.4);
    set(VRMHumanBoneName.Head, pitch * 0.6, yaw * 0.6, roll * 0.6);
    const breath = v('Breath');
    set(VRMHumanBoneName.Spine, v('BodyPitch') * d2r * 0.5, v('BodyYaw') * d2r * 0.5, v('BodyRoll') * d2r * 0.5);
    set(VRMHumanBoneName.Chest, v('BodyPitch') * d2r * 0.5 - breath * 0.02, v('BodyYaw') * d2r * 0.5, v('BodyRoll') * d2r * 0.5);
    const arm = (this.values.get('ArmAngle') ?? 70) * d2r;
    set(VRMHumanBoneName.LeftUpperArm, 0, 0, -arm);
    set(VRMHumanBoneName.RightUpperArm, 0, 0, arm);
    set(VRMHumanBoneName.LeftShoulder, 0, 0, -breath * 0.03);
    set(VRMHumanBoneName.RightShoulder, 0, 0, breath * 0.03);
    const hips = h.getNormalizedBoneNode(VRMHumanBoneName.Hips);
    if (hips) {
      hips.position.x = v('BodyX') * 0.15;
      hips.position.y = (hips.userData.baseY ??= hips.position.y) + v('BodyY') * 0.1;
      hips.position.z = v('BodyZ') * 0.15;
    }
    if (vrm.lookAt) {
      vrm.lookAt.yaw = v('EyeX') * 20;
      vrm.lookAt.pitch = v('EyeY') * 15;
    }
    const em = vrm.expressionManager;
    if (em) {
      for (const e of em.expressions) {
        const id = 'Exp:' + e.expressionName;
        let w = this.values.get(id) ?? 0;
        const tgt = this.exprTargets.get(e.expressionName);
        if (tgt) {
          const step = dt / 0.3;
          tgt.current = tgt.target > tgt.current ? Math.min(tgt.target, tgt.current + step) : Math.max(tgt.target, tgt.current - step);
          w = Math.max(w, tgt.current);
          if (tgt.current <= 0 && tgt.target <= 0) this.exprTargets.delete(e.expressionName);
        }
        em.setValue(e.expressionName, Math.min(1, Math.max(0, w)));
      }
    }
  }

  update(dt: number) {
    const vrm = this.vrm;
    if (!vrm) return;
    this.time += dt;
    for (const p of this.params.values()) {
      const b = this.base.get(p.id);
      const v = b ? p.default + (b.v - p.default) * Math.min(1, b.w) : p.default;
      this.values.set(p.id, Math.min(p.max, Math.max(p.min, v)));
    }
    this.base.clear();
    if (this.opts.autoBreath) this.values.set('Breath', 0.5 + 0.5 * Math.sin((this.time * Math.PI * 2) / 3.4));
    this.mixer?.update(dt);
    this.applyPose(dt);
    // Spring bones: scale dt for "strength"; 0 freezes physics.
    vrm.update(dt);
    if (this.springStrength !== 1 && vrm.springBoneManager) {
      // three-vrm has no global stiffness multiplier; scaling gravity approximates "strength".
      for (const j of vrm.springBoneManager.joints) {
        (j.settings as any).__g ??= j.settings.gravityPower;
        j.settings.gravityPower = (j.settings as any).__g * this.springStrength;
        j.settings.gravityDir.set(this.opts.wind * 0.5, -1, 0).normalize();
      }
    }
  }

  render() {
    const t = this.transform;
    // default framing: head and shoulders, centred slightly below the head bone
    const dist = (1.7 * this.opts.cameraDistance) / Math.max(0.1, t.scale);
    const halfH = Math.tan((this.camera.fov * Math.PI) / 360) * dist;
    const cx = -t.x * halfH * this.camera.aspect;
    const cy = this.headHeight - 0.05 + this.opts.cameraHeight - t.y * halfH;
    this.camera.position.set(cx, cy, dist);
    this.camera.lookAt(cx, cy, 0);
    this.camera.rotateZ((t.rotation * Math.PI) / 180);
    this.root.scale.set(t.flip ? -1 : 1, 1, 1);
    this.renderer.render(this.scene, this.camera);
  }

  resize(width: number, height: number, pixelRatio: number) {
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  snapshot() {
    const o: Record<string, number> = {};
    for (const [k, v] of this.values) o[k] = v;
    for (const [k, e] of this.exprTargets) o['Exp:' + k] = Math.max(o['Exp:' + k] ?? 0, e.current);
    return o;
  }
  applySnapshot(values: Record<string, number>) {
    for (const k in values) this.values.set(k, values[k]);
    this.applyPose(0);
    this.vrm?.update(1 / 60);
  }
  activeExpressions() {
    return [...this.exprTargets.entries()].filter(([, e]) => e.target > 0).map(([k]) => k);
  }
  stats() {
    const info = this.renderer.info;
    let tex = 0;
    this.vrm?.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as any;
      const mats = m ? (Array.isArray(m) ? m : [m]) : [];
      for (const mm of mats) if (mm.map?.image) tex += (mm.map.image.width ?? 0) * (mm.map.image.height ?? 0) * 4 * 1.33;
    });
    return { drawCalls: info.render.calls, textureMb: tex / 1048576, vertices: info.render.triangles * 3 };
  }
  dispose() {
    if (this.vrm) {
      VRMUtils.deepDispose(this.vrm.scene);
      this.root.remove(this.vrm.scene);
    }
    this.vrm = null;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
