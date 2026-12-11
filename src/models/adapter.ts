/**
 * Format-independent model interface. Live2D and VRM implement it; new formats register in registry.ts.
 * The engine never touches format specifics.
 */
export interface ModelParameter {
  id: string;
  name: string;
  min: number;
  max: number;
  default: number;
  /** grouping hint for the UI */
  group?: string;
}

export interface ModelTransform {
  /** normalized stage position, 0,0 = centre; 1 = half the stage width/height */
  x: number;
  y: number;
  scale: number;
  /** degrees */
  rotation: number;
  /** horizontal flip */
  flip: boolean;
}

export interface MotionInfo {
  id: string;
  group: string;
  name: string;
  duration: number;
  loop: boolean;
}

export interface LoadSource {
  /** http base URL of the model root, ending with '/' */
  baseUrl: string;
  /** entry file name relative to base */
  entry: string;
  /** loose files found next to the model (paths relative to base), e.g. VTube Studio-style expressions */
  extras?: { expressions: string[]; motions: string[] };
}

export interface ModelAdapter {
  readonly format: 'live2d' | 'vrm';
  readonly canvas: HTMLCanvasElement;
  load(src: LoadSource, signal?: AbortSignal): Promise<void>;
  parameters(): ModelParameter[];
  /** set base value for this frame (before expressions/motions/physics) */
  setParameter(id: string, value: number, weight?: number): void;
  getParameter(id: string): number;
  expressions(): string[];
  setExpression(name: string, weight: number): void;
  motions(): MotionInfo[];
  playMotion(id: string, opts?: { loop?: boolean; priority?: number; fadeIn?: number }): boolean;
  stopMotions(): void;
  /** anchor names usable to pin items (art meshes / bones) */
  anchors(): string[];
  /** anchor position in canvas CSS pixels, plus rotation in degrees */
  anchorPosition(name: string): { x: number; y: number; angle: number } | null;
  setTransform(t: ModelTransform): void;
  /** physics / auto-behaviour tuning */
  setOptions(o: Partial<AdapterOptions>): void;
  update(dt: number): void;
  render(): void;
  resize(width: number, height: number, pixelRatio: number): void;
  /** current values of every parameter id → value (for output streaming / recording) */
  snapshot(): Record<string, number>;
  /** apply a snapshot verbatim (output page) */
  applySnapshot(values: Record<string, number>): void;
  stats(): { drawCalls: number; textureMb: number; vertices: number };
  dispose(): void;
}

export interface AdapterOptions {
  physics: boolean;
  physicsStrength: number; // 0..2
  wind: number; // -1..1
  autoBreath: boolean;
  maxAnisotropy: number;
  /** textures larger than this are downscaled on load (0 = keep original) */
  maxTextureSize: number;
  msaa: number;
  /** 3D only */
  lighting: { intensity: number; ambient: number; color: string; direction: [number, number, number] };
  cameraFov: number;
  cameraDistance: number;
  cameraHeight: number;
}

export const defaultTransform = (): ModelTransform => ({ x: 0, y: 0, scale: 1, rotation: 0, flip: false });
