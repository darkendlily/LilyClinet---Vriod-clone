/**
 * Layered stage compositor shared by the app preview and the OBS output page.
 *
 *   viewport ─ world ─ background │ items (behind) │ model canvas (+ CSS effects) │ items (front)
 *
 * World coordinates: the "set" is x,y ∈ [-1, 1] (y up) at the output's aspect ratio. Items may sit
 * outside it ("off camera"). A camera {x, y, zoom} picks the part of the set that viewers see.
 *
 *  - output mode: the camera region fills the viewport (what OBS receives).
 *  - studio mode: the whole set is shown with margin around it; the camera frame is drawn on top and
 *    everything outside it is dimmed, so off-camera props are visible to the streamer only.
 *
 * Items are DOM <img>/<video> layers: GIF/APNG/WebP animate natively, video loops, and the browser
 * composites everything on the GPU with correct alpha.
 */
import type { ModelAdapter } from '../models/adapter';
import type { Background, CameraView, Effects, ItemInstance } from '../state/types';

export type AssetResolver = (assetId: string) => { url: string; kind: 'image' | 'video' } | null;

interface ItemEl {
  el: HTMLImageElement | HTMLVideoElement;
  inst: ItemInstance;
  url: string;
  born: number;
}

export interface StageInteraction {
  onModelDrag?: (dx: number, dy: number) => void;
  onModelWheel?: (delta: number, rotate: boolean) => void;
  onItemDrag?: (id: string, x: number, y: number) => void;
  onItemSelect?: (id: string) => void;
  isEditing?: () => boolean;
  /** camera frame dragged / resized in studio mode */
  onCameraChange?: (cam: CameraView) => void;
  isCameraEditing?: () => boolean;
}

export const homeCamera = (): CameraView => ({ x: 0, y: 0, zoom: 1 });

/** Keep the camera frame inside the set. */
export function clampCamera(c: CameraView): CameraView {
  const zoom = Math.min(4, Math.max(1, c.zoom));
  const m = 1 - 1 / zoom;
  return { zoom, x: Math.min(m, Math.max(-m, c.x)), y: Math.min(m, Math.max(-m, c.y)) };
}

export class Stage {
  readonly root: HTMLDivElement;
  private world: HTMLDivElement;
  private bg: HTMLDivElement;
  private bgVideo: HTMLVideoElement | null = null;
  private vignette: HTMLDivElement;
  private back: HTMLDivElement;
  private modelLayer: HTMLDivElement;
  private front: HTMLDivElement;
  private frame: HTMLDivElement | null = null;
  private itemEls = new Map<string, ItemEl>();
  private adapter: ModelAdapter | null = null;
  private ro: ResizeObserver;
  private camera: CameraView = homeCamera();
  private vw = 0;
  private vh = 0;
  /** world (set) size in CSS px */
  width = 0;
  height = 0;
  selectedItem = '';
  /** studio mode: output aspect ratio and how much of the viewport the set may use */
  aspect = 16 / 9;
  showOffstage = true;

  constructor(
    host: HTMLElement,
    private onResize: (w: number, h: number, resolutionScale: number) => void,
    private interaction: StageInteraction = {},
    readonly mode: 'studio' | 'output' = 'studio',
  ) {
    this.root = document.createElement('div');
    this.root.className = 'stage stage-' + mode;
    this.world = document.createElement('div');
    this.world.className = 'stage-world';
    this.root.appendChild(this.world);
    this.bg = this.layer('stage-bg');
    this.back = this.layer('stage-items back');
    this.modelLayer = this.layer('stage-model');
    this.front = this.layer('stage-items front');
    this.vignette = this.layer('stage-vignette');
    if (mode === 'studio') {
      this.frame = document.createElement('div');
      this.frame.className = 'stage-frame';
      this.frame.innerHTML = '<span class="stage-frame-label">On camera</span><i class="stage-frame-handle"></i>';
      this.root.appendChild(this.frame);
    }
    host.appendChild(this.root);
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(this.root);
    this.layout();
    this.bindPointer();
  }

  private layer(cls: string) {
    const d = document.createElement('div');
    d.className = cls;
    this.world.appendChild(d);
    return d;
  }

  /** Size the set and apply the camera. */
  layout() {
    const r = this.root.getBoundingClientRect();
    this.vw = r.width;
    this.vh = r.height;
    let w: number;
    let h: number;
    let scaleMul = 1;
    const ws = this.world.style;
    if (this.mode === 'output') {
      w = r.width;
      h = r.height;
      const c = this.camera;
      const px = ((c.x + 1) / 2) * w;
      const py = ((1 - c.y) / 2) * h;
      ws.width = w + 'px';
      ws.height = h + 'px';
      ws.transformOrigin = '0 0';
      ws.transform = `translate(${r.width / 2}px, ${r.height / 2}px) scale(${c.zoom}) translate(${-px}px, ${-py}px)`;
      // render the avatar sharper when the camera zooms in (capped to keep GPU cost sane)
      scaleMul = Math.min(c.zoom, 2.5);
    } else {
      const k = this.showOffstage ? 0.72 : 0.985;
      w = Math.min(r.width * k, r.height * k * this.aspect);
      h = w / this.aspect;
      ws.width = w + 'px';
      ws.height = h + 'px';
      ws.transformOrigin = '0 0';
      ws.transform = `translate(${(r.width - w) / 2}px, ${(r.height - h) / 2}px)`;
      this.placeFrame(w, h);
    }
    if (Math.abs(w - this.width) > 0.5 || Math.abs(h - this.height) > 0.5 || this.lastScaleMul !== scaleMul) {
      this.width = w;
      this.height = h;
      this.lastScaleMul = scaleMul;
      this.onResize(w, h, scaleMul);
    }
  }
  private lastScaleMul = 1;

  private placeFrame(w: number, h: number) {
    if (!this.frame) return;
    const c = this.camera;
    const fw = w / c.zoom;
    const fh = h / c.zoom;
    const cx = (this.vw - w) / 2 + ((c.x + 1) / 2) * w;
    const cy = (this.vh - h) / 2 + ((1 - c.y) / 2) * h;
    const s = this.frame.style;
    s.width = fw + 'px';
    s.height = fh + 'px';
    s.transform = `translate(${cx - fw / 2}px, ${cy - fh / 2}px)`;
  }

  setCamera(c: CameraView) {
    if (c.x === this.camera.x && c.y === this.camera.y && c.zoom === this.camera.zoom) return;
    this.camera = { ...c };
    this.layout();
  }

  setStudioView(aspect: number, showOffstage: boolean) {
    if (aspect === this.aspect && showOffstage === this.showOffstage) return;
    this.aspect = aspect;
    this.showOffstage = showOffstage;
    this.layout();
  }

  /** Convert a screen point to set coordinates (-1..1, y up; may be outside the set). */
  clientToWorld(clientX: number, clientY: number): { x: number; y: number; inside: boolean } {
    const r = this.world.getBoundingClientRect();
    const v = this.root.getBoundingClientRect();
    const inside = clientX >= v.left && clientX <= v.right && clientY >= v.top && clientY <= v.bottom;
    return { x: ((clientX - r.left) / r.width) * 2 - 1, y: 1 - ((clientY - r.top) / r.height) * 2, inside };
  }

  /** The part of the world (set coordinates) currently visible in the studio viewport. */
  visibleBounds() {
    const v = this.root.getBoundingClientRect();
    const a = this.clientToWorld(v.left, v.top);
    const b = this.clientToWorld(v.right, v.bottom);
    return { minX: a.x, maxX: b.x, minY: b.y, maxY: a.y };
  }

  setCameraEditing(on: boolean) {
    this.frame?.classList.toggle('editing', on);
  }

  setAdapter(a: ModelAdapter | null) {
    if (this.adapter && this.adapter.canvas.parentElement === this.modelLayer) this.modelLayer.removeChild(this.adapter.canvas);
    this.adapter = a;
    if (a) this.modelLayer.appendChild(a.canvas);
  }

  setBackground(b: Background, resolve: AssetResolver) {
    const s = this.bg.style;
    s.filter = b.blur ? `blur(${b.blur}px)` : '';
    s.transform = b.blur ? 'scale(1.05)' : '';
    s.backgroundImage = '';
    s.backgroundColor = 'transparent';
    let videoUrl = '';
    switch (b.kind) {
      case 'color':
        s.backgroundColor = b.color;
        break;
      case 'chroma':
        s.backgroundColor = b.color || '#00ff00';
        s.filter = '';
        break;
      case 'gradient':
        s.backgroundImage = `linear-gradient(160deg, ${b.color}, ${b.color2})`;
        break;
      case 'image': {
        const a = b.image ? resolve(b.image) : null;
        if (a?.kind === 'video') videoUrl = a.url;
        else if (a) {
          s.backgroundImage = `url("${a.url}")`;
          s.backgroundSize = 'cover';
          s.backgroundPosition = 'center';
        }
        break;
      }
    }
    if (videoUrl) {
      if (!this.bgVideo) {
        const v = document.createElement('video');
        v.className = 'stage-bg-video';
        v.muted = true;
        v.loop = true;
        v.autoplay = true;
        v.playsInline = true;
        v.crossOrigin = 'anonymous';
        this.bg.appendChild(v);
        this.bgVideo = v;
      }
      if (this.bgVideo.src !== videoUrl) {
        this.bgVideo.src = videoUrl;
        this.bgVideo.play().catch(() => {});
      }
    } else if (this.bgVideo) {
      this.bgVideo.remove();
      this.bgVideo.src = '';
      this.bgVideo = null;
    }
    this.vignette.style.background = b.vignette > 0 ? `radial-gradient(ellipse at center, transparent ${60 - b.vignette * 30}%, rgba(0,0,0,${0.35 + b.vignette * 0.5}) 100%)` : '';
  }

  /** CSS filter chain on the model layer — composited by the GPU, no extra render passes. */
  setEffects(fx: Effects) {
    const f: string[] = [];
    if (fx.brightness !== 1) f.push(`brightness(${fx.brightness})`);
    if (fx.contrast !== 1) f.push(`contrast(${fx.contrast})`);
    if (fx.saturation !== 1) f.push(`saturate(${fx.saturation})`);
    if (fx.hue) f.push(`hue-rotate(${fx.hue}deg)`);
    if (fx.blur) f.push(`blur(${fx.blur}px)`);
    if (fx.outline) {
      const w = fx.outlineWidth;
      const c = fx.outlineColor;
      f.push(`drop-shadow(${w}px 0 0 ${c}) drop-shadow(-${w}px 0 0 ${c}) drop-shadow(0 ${w}px 0 ${c}) drop-shadow(0 -${w}px 0 ${c})`);
    }
    if (fx.glow) f.push(`drop-shadow(0 0 ${fx.glowSize}px ${fx.glowColor})`);
    if (fx.shadow) f.push('drop-shadow(0 18px 24px rgba(0,0,0,0.45))');
    this.modelLayer.style.filter = f.join(' ');
  }

  setItems(list: ItemInstance[], resolve: AssetResolver) {
    const keep = new Set<string>();
    for (const inst of list) {
      const asset = resolve(inst.assetId);
      if (!asset) continue;
      keep.add(inst.id);
      let e = this.itemEls.get(inst.id);
      if (!e || e.url !== asset.url) {
        e?.el.remove();
        let el: HTMLImageElement | HTMLVideoElement;
        if (asset.kind === 'video') {
          const v = document.createElement('video');
          v.src = asset.url;
          v.crossOrigin = 'anonymous';
          v.muted = true;
          v.loop = true;
          v.autoplay = true;
          v.playsInline = true;
          v.play().catch(() => {});
          el = v;
        } else {
          const img = document.createElement('img');
          img.crossOrigin = 'anonymous';
          img.decoding = 'async';
          img.draggable = false;
          img.src = asset.url;
          el = img;
        }
        el.className = 'stage-item';
        el.dataset.id = inst.id;
        e = { el, inst, url: asset.url, born: performance.now() };
        this.itemEls.set(inst.id, e);
      }
      e.inst = inst;
      const parent = inst.layer === 'back' ? this.back : this.front;
      if (e.el.parentElement !== parent) parent.appendChild(e.el);
      e.el.style.zIndex = String(inst.order);
      e.el.style.display = inst.visible ? '' : 'none';
      e.el.classList.toggle('selected', this.selectedItem === inst.id);
    }
    for (const [id, e] of this.itemEls) {
      if (!keep.has(id)) {
        e.el.remove();
        if (e.el instanceof HTMLVideoElement) e.el.src = '';
        this.itemEls.delete(id);
      }
    }
  }

  /** per frame: position items, following pinned anchors */
  updateItems(t: number) {
    const w = this.width;
    const h = this.height;
    for (const e of this.itemEls.values()) {
      const i = e.inst;
      if (!i.visible) continue;
      let x = ((i.x + 1) / 2) * w;
      let y = ((1 - i.y) / 2) * h;
      let rot = i.rotation;
      if (i.pin && this.adapter) {
        const a = this.adapter.anchorPosition(i.pin.anchor);
        if (a) {
          x = a.x + (i.x * w) / 2;
          y = a.y - (i.y * h) / 2;
          if (i.pin.followRotation) rot += a.angle;
        }
      }
      const age = (t - e.born) / 1000;
      let sc = i.scale;
      switch (i.animation) {
        case 'bob':
          y += Math.sin(age * 2.4) * h * 0.01;
          break;
        case 'spin':
          rot += age * 90;
          break;
        case 'pulse':
          sc *= 1 + Math.sin(age * 4) * 0.06;
          break;
        case 'sway':
          rot += Math.sin(age * 1.8) * 8;
          break;
      }
      const size = h * 0.25 * sc;
      const el = e.el;
      el.style.height = size + 'px';
      el.style.opacity = String(i.opacity);
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${rot}deg) scaleX(${i.flip ? -1 : 1})`;
    }
  }

  private bindPointer() {
    if (this.mode !== 'studio') return;
    let mode: '' | 'model' | 'item' | 'cam' | 'zoom' = '';
    let id = '';
    let lx = 0;
    let ly = 0;
    this.root.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const target = ev.target as HTMLElement;
      const itemId = target.classList.contains('stage-item') ? target.dataset.id : undefined;
      if (this.interaction.isCameraEditing?.() && this.frame && (target === this.frame || this.frame.contains(target))) {
        mode = target.classList.contains('stage-frame-handle') ? 'zoom' : 'cam';
      } else if (itemId && this.interaction.isEditing?.()) {
        mode = 'item';
        id = itemId;
        this.interaction.onItemSelect?.(itemId);
      } else if (this.interaction.onModelDrag && this.interaction.isEditing?.()) mode = 'model';
      else return;
      lx = ev.clientX;
      ly = ev.clientY;
      this.root.setPointerCapture(ev.pointerId);
    });
    this.root.addEventListener('pointermove', (ev) => {
      if (!mode) return;
      const dx = ev.clientX - lx;
      const dy = ev.clientY - ly;
      lx = ev.clientX;
      ly = ev.clientY;
      if (mode === 'model') this.interaction.onModelDrag?.((dx / this.width) * 2, (-dy / this.height) * 2);
      else if (mode === 'item') {
        const e = this.itemEls.get(id);
        if (e) this.interaction.onItemDrag?.(id, e.inst.x + (dx / this.width) * 2, e.inst.y - (dy / this.height) * 2);
      } else if (mode === 'cam') {
        this.interaction.onCameraChange?.(clampCamera({ ...this.camera, x: this.camera.x + (dx / this.width) * 2, y: this.camera.y - (dy / this.height) * 2 }));
      } else if (mode === 'zoom') {
        // dragging the corner outward makes the frame bigger = zoom out
        const fw = this.width / this.camera.zoom;
        const nfw = Math.max(this.width / 4, Math.min(this.width, fw + dx * 2));
        this.interaction.onCameraChange?.(clampCamera({ ...this.camera, zoom: this.width / nfw }));
      }
    });
    const end = () => (mode = '');
    this.root.addEventListener('pointerup', end);
    this.root.addEventListener('pointercancel', end);
    this.root.addEventListener(
      'wheel',
      (ev) => {
        if (this.interaction.isCameraEditing?.()) {
          ev.preventDefault();
          this.interaction.onCameraChange?.(clampCamera({ ...this.camera, zoom: this.camera.zoom * (ev.deltaY > 0 ? 0.95 : 1.05) }));
          return;
        }
        if (!this.interaction.onModelWheel || !this.interaction.isEditing?.()) return;
        ev.preventDefault();
        this.interaction.onModelWheel(ev.deltaY, ev.shiftKey);
      },
      { passive: false },
    );
  }

  dispose() {
    this.ro.disconnect();
    this.setItems([], () => null);
    this.root.remove();
  }
}
