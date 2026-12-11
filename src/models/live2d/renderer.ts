/**
 * WebGL2 renderer for Cubism Core models.
 * - premultiplied alpha end-to-end (clean edges in OBS)
 * - clipping masks rendered at full output resolution into RGBA channels (up to 4 mask sets per texture),
 *   only for mask sets used by visible drawables this frame
 * - mipmapped + anisotropic texture sampling, so large atlases stay sharp when scaled down
 */
import type { CoreModel, CubismCore } from './core';

const VS = `#version 300 es
layout(location=0) in vec2 a_pos;
layout(location=1) in vec2 a_uv;
uniform mat3 u_mvp;
out vec2 v_uv;
void main(){
  vec3 p = u_mvp * vec3(a_pos, 1.0);
  gl_Position = vec4(p.xy, 0.0, 1.0);
  v_uv = vec2(a_uv.x, 1.0 - a_uv.y);
}`;

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform sampler2D u_mask;
uniform float u_opacity;
uniform vec3 u_mul;
uniform vec3 u_scr;
uniform vec4 u_channel;
uniform int u_useMask;
uniform int u_invert;
uniform vec2 u_viewport;
out vec4 o;
void main(){
  vec4 c = texture(u_tex, v_uv);
  c.rgb *= u_mul;
  c.rgb = c.rgb + u_scr * c.a - c.rgb * u_scr;
  c *= u_opacity;
  if (u_useMask == 1) {
    float m = dot(texture(u_mask, gl_FragCoord.xy / u_viewport), u_channel);
    if (u_invert == 1) m = 1.0 - m;
    c *= m;
  }
  o = c;
}`;

const MASK_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
out vec4 o;
void main(){ o = vec4(texture(u_tex, v_uv).a); }`;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const mk = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  return p;
}

interface DrawableGpu {
  vao: WebGLVertexArrayObject;
  pos: WebGLBuffer;
  uv: WebGLBuffer;
  idx: WebGLBuffer;
  count: number;
  maskSet: number; // -1 none
}

interface MaskSet {
  drawables: number[];
  tex: number; // which mask texture
  channel: number; // 0..3
}

export class Live2DRenderer {
  readonly gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private maskProg: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private mu: Record<string, WebGLUniformLocation | null> = {};
  private textures: WebGLTexture[] = [];
  private drawables: DrawableGpu[] = [];
  private maskSets: MaskSet[] = [];
  private maskTex: { tex: WebGLTexture; fbo: WebGLFramebuffer }[] = [];
  private maskW = 0;
  private maskH = 0;
  private order: number[] = [];
  private model: CoreModel | null = null;
  private core: CubismCore | null = null;
  private dummy: WebGLTexture;
  textureBytes = 0;
  private sorted = false;
  drawCalls = 0;
  culling = true;

  constructor(public canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available. Update your graphics driver, or disable "Use hardware acceleration" restrictions.');
    this.gl = gl;
    this.prog = compile(gl, VS, FS);
    this.maskProg = compile(gl, VS, MASK_FS);
    for (const n of ['u_mvp', 'u_tex', 'u_mask', 'u_opacity', 'u_mul', 'u_scr', 'u_channel', 'u_useMask', 'u_invert', 'u_viewport']) this.u[n] = gl.getUniformLocation(this.prog, n);
    for (const n of ['u_mvp', 'u_tex']) this.mu[n] = gl.getUniformLocation(this.maskProg, n);
    this.dummy = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.dummy);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
  }

  async uploadTexture(bitmap: ImageBitmap, anisotropy: number): Promise<void> {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); // bitmap is already premultiplied
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext && anisotropy > 1) {
      const max = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
      gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(max, anisotropy));
    }
    this.textureBytes += bitmap.width * bitmap.height * 4 * 1.33;
    this.textures.push(t);
    bitmap.close();
  }

  setModel(core: CubismCore, model: CoreModel) {
    const gl = this.gl;
    this.core = core;
    this.model = model;
    const d = model.drawables;
    const setKeys = new Map<string, number>();
    for (let i = 0; i < d.count; i++) {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const pos = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      gl.bufferData(gl.ARRAY_BUFFER, d.vertexPositions[i], gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const uv = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, uv);
      gl.bufferData(gl.ARRAY_BUFFER, d.vertexUvs[i], gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
      const idx = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, d.indices[i], gl.STATIC_DRAW);
      let maskSet = -1;
      if (d.maskCounts[i] > 0) {
        const masks = Array.from(d.masks[i].slice(0, d.maskCounts[i])).filter((m) => m >= 0).sort((a, b) => a - b);
        const key = masks.join(',');
        if (!setKeys.has(key)) {
          const n = this.maskSets.length;
          setKeys.set(key, n);
          this.maskSets.push({ drawables: masks, tex: Math.floor(n / 4), channel: n % 4 });
        }
        maskSet = setKeys.get(key)!;
      }
      this.drawables.push({ vao, pos, uv, idx, count: d.indexCounts[i], maskSet });
    }
    gl.bindVertexArray(null);
    this.order = Array.from({ length: d.count }, (_, i) => i);
  }

  private ensureMaskTextures(w: number, h: number) {
    const gl = this.gl;
    const needed = Math.ceil(this.maskSets.length / 4);
    if (this.maskW === w && this.maskH === h && this.maskTex.length === needed) return;
    for (const m of this.maskTex) {
      gl.deleteTexture(m.tex);
      gl.deleteFramebuffer(m.fbo);
    }
    this.maskTex = [];
    for (let i = 0; i < needed; i++) {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.maskTex.push({ tex, fbo });
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.maskW = w;
    this.maskH = h;
  }

  /** upload changed vertex positions; call after model.update() */
  sync() {
    const m = this.model;
    if (!m) return;
    const gl = this.gl;
    const d = m.drawables;
    let orderChanged = false;
    for (let i = 0; i < d.count; i++) {
      const f = d.dynamicFlags[i];
      if (f & 0x20 /* VertexPositionsDidChange */) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.drawables[i].pos);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, d.vertexPositions[i]);
      }
      if (f & 0x10 /* RenderOrderDidChange */) orderChanged = true;
    }
    if (orderChanged || !this.sorted) {
      const ro = m.getRenderOrders?.() ?? d.renderOrders ?? d.drawOrders;
      this.order = Array.from({ length: d.count }, (_, i) => i).sort((a, b) => ro[a] - ro[b]);
      this.sorted = true;
    }
    d.resetDynamicFlags();
  }

  render(mvp: Float32Array, flipped: boolean) {
    const m = this.model;
    const core = this.core;
    const gl = this.gl;
    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.drawCalls = 0;
    if (!m || !core) return;
    const d = m.drawables;
    const U = core.Utils;
    const visible = (i: number) => (d.dynamicFlags[i] & 1) === 1;
    gl.enable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.frontFace(flipped ? gl.CW : gl.CCW);

    // 1) masks
    if (this.maskSets.length) {
      this.ensureMaskTextures(W, H);
      const used = new Set<number>();
      for (let i = 0; i < d.count; i++) if (this.drawables[i].maskSet >= 0 && d.opacities[i] > 0.001 && visible(i)) used.add(this.drawables[i].maskSet);
      gl.useProgram(this.maskProg);
      gl.uniformMatrix3fv(this.mu.u_mvp, false, mvp);
      gl.uniform1i(this.mu.u_tex, 0);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.disable(gl.CULL_FACE);
      for (let t = 0; t < this.maskTex.length; t++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskTex[t].fbo);
        gl.colorMask(true, true, true, true);
        gl.clear(gl.COLOR_BUFFER_BIT);
        for (let s = t * 4; s < Math.min(this.maskSets.length, t * 4 + 4); s++) {
          if (!used.has(s)) continue;
          const set = this.maskSets[s];
          gl.colorMask(set.channel === 0, set.channel === 1, set.channel === 2, set.channel === 3);
          for (const mi of set.drawables) {
            const g = this.drawables[mi];
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, this.textures[d.textureIndices[mi]] ?? this.dummy);
            gl.bindVertexArray(g.vao);
            gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_SHORT, 0);
            this.drawCalls++;
          }
        }
      }
      gl.colorMask(true, true, true, true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // 2) drawables
    gl.useProgram(this.prog);
    gl.uniformMatrix3fv(this.u.u_mvp, false, mvp);
    gl.uniform1i(this.u.u_tex, 0);
    gl.uniform1i(this.u.u_mask, 1);
    gl.uniform2f(this.u.u_viewport, W, H);
    const mul = d.multiplyColors;
    const scr = d.screenColors;
    for (const i of this.order) {
      const op = d.opacities[i];
      if (op <= 0.001 || !visible(i)) continue;
      const g = this.drawables[i];
      const flags = d.constantFlags[i];
      if (U.hasBlendAdditiveBit(flags)) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
      else if (U.hasBlendMultiplicativeBit(flags)) gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      if (this.culling && !U.hasIsDoubleSidedBit(flags)) gl.enable(gl.CULL_FACE);
      else gl.disable(gl.CULL_FACE);
      gl.uniform1f(this.u.u_opacity, op);
      if (mul) gl.uniform3f(this.u.u_mul, mul[i * 4], mul[i * 4 + 1], mul[i * 4 + 2]);
      else gl.uniform3f(this.u.u_mul, 1, 1, 1);
      if (scr) gl.uniform3f(this.u.u_scr, scr[i * 4], scr[i * 4 + 1], scr[i * 4 + 2]);
      else gl.uniform3f(this.u.u_scr, 0, 0, 0);
      if (g.maskSet >= 0) {
        const set = this.maskSets[g.maskSet];
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.maskTex[set.tex].tex);
        gl.uniform1i(this.u.u_useMask, 1);
        gl.uniform4f(this.u.u_channel, +(set.channel === 0), +(set.channel === 1), +(set.channel === 2), +(set.channel === 3));
        gl.uniform1i(this.u.u_invert, U.hasIsInvertedMaskBit(flags) ? 1 : 0);
      } else gl.uniform1i(this.u.u_useMask, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[d.textureIndices[i]] ?? this.dummy);
      gl.bindVertexArray(g.vao);
      gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_SHORT, 0);
      this.drawCalls++;
    }
    gl.bindVertexArray(null);
  }

  dispose() {
    const gl = this.gl;
    for (const g of this.drawables) {
      gl.deleteVertexArray(g.vao);
      gl.deleteBuffer(g.pos);
      gl.deleteBuffer(g.uv);
      gl.deleteBuffer(g.idx);
    }
    for (const t of this.textures) gl.deleteTexture(t);
    for (const m of this.maskTex) {
      gl.deleteTexture(m.tex);
      gl.deleteFramebuffer(m.fbo);
    }
    gl.deleteTexture(this.dummy);
    gl.deleteProgram(this.prog);
    gl.deleteProgram(this.maskProg);
    this.drawables = [];
    this.textures = [];
    this.maskTex = [];
    this.model = null;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
