'use strict';
/* ==== 02-gl.js ==== */
window.__halcyonFile = "02-gl.js";
{ try {
// Note: raw WebGL2 layer: context, extensions, GLSL chunks, programs, buffers, textures, framebuffers, UBO.
H.glsl = (() => {
  const chunks = new Map();
  function chunk(name, src) {
    if (typeof src !== 'string' && typeof src !== 'function') { H.error('glsl.chunk ' + name + ': source must be string or function'); return; }
    chunks.set(name, src);
  }
  function get(name) {
    const c = chunks.get(name);
    if (c === undefined) return null;
    return typeof c === 'function' ? c() : c;
  }
  // Note: expands #include NAME (each chunk at most once per program) and records the origin of every line.
  function expand(src, lines, map, origin, included) {
    const ls = src.split('\n');
    for (let i = 0; i < ls.length; i++) {
      const m = /^\s*#include\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(ls[i]);
      if (m) {
        const name = m[1];
        if (included.has(name)) continue;
        const c = get(name);
        if (c === null) { H.error(`glsl: unknown chunk "${name}" included from ${origin}:${i + 1}`); continue; }
        included.add(name);
        expand(c, lines, map, 'chunk ' + name, included);
        continue;
      }
      lines.push(ls[i]);
      map.push(origin + ':' + (i + 1));
    }
  }
  return { chunk, get, has: (n) => chunks.has(n), names: () => [...chunks.keys()], expand };
})();

H.gl = {
  ctx: null,
  canvas: null,
  ext: {},
  depthMode: 0,
  reversedZ: true,
  programs: new Map(),
  stats: { drawCalls: 0, tris: 0 },
  UNITS: { envSky: 10, sceneDepth: 11, sceneColor: 12, env: 13, shadow0: 14, shadow1: 15 },
  batching: false,
  ATTRIBS: { aPos: 0, aNormal: 1, aColor: 2, aMat: 3, iPos: 4, iRotScale: 5, aUV: 6, aExtra: 7 },
  LOG_DEPTH_FAR: 1e6,
};

H.gl.init = (canvas) => {
  const G = H.gl;
  G.canvas = canvas;
  let gl = null;
  try {
    gl = canvas.getContext('webgl2', {
      antialias: false, depth: false, stencil: false, alpha: false, premultipliedAlpha: false,
      powerPreference: 'high-performance', preserveDrawingBuffer: H.url.flag('preserve'),
    });
  } catch (e) { gl = null; }
  if (!gl) return false;
  G.ctx = gl;
  const e = (n) => { try { return gl.getExtension(n); } catch (err) { return null; } };
  G.ext.colorBufferFloat = e('EXT_color_buffer_float');
  G.ext.colorBufferHalfFloat = G.ext.colorBufferFloat ? null : e('EXT_color_buffer_half_float');
  G.ext.floatLinear = e('OES_texture_float_linear');
  G.ext.anisotropic = e('EXT_texture_filter_anisotropic');
  G.ext.floatBlend = e('EXT_float_blend');
  G.ext.clipControl = H.url.get('depth') === 'log' ? null : e('EXT_clip_control');
  // Note: timer queries are opt-in because they add some GPU/driver overhead and results arrive asynchronously.
  G.ext.timer = H.url.flag('debug') || H.url.flag('gputime') ? e('EXT_disjoint_timer_query_webgl2') : null;
  G.ext.parallel = H.url.flag('noparallel') ? null : e('KHR_parallel_shader_compile');
  G.hdrFormat = G.ext.colorBufferFloat || G.ext.colorBufferHalfFloat ? gl.RGBA16F : gl.RGBA8;
  if (G.hdrFormat === gl.RGBA8) H.warn('no float color buffers; HDR falls back to RGBA8');
  if (G.ext.clipControl) {
    const cc = G.ext.clipControl;
    cc.clipControlEXT(cc.LOWER_LEFT_EXT, cc.ZERO_TO_ONE_EXT);
    G.depthMode = 0;
    G.reversedZ = true;
  } else {
    G.depthMode = 1;
    G.reversedZ = false;
  }
  G.logDepthFC = 2.0 / Math.log2(G.LOG_DEPTH_FAR + 1.0);
  G.maxAniso = G.ext.anisotropic ? gl.getParameter(G.ext.anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;
  G.emptyVAO = gl.createVertexArray();
  canvas.addEventListener('webglcontextlost', (ev) => {
    ev.preventDefault();
    H.error('WebGL context lost');
    const fb = document.getElementById('fallback');
    const msg = document.getElementById('fallback-msg');
    if (msg) msg.textContent = 'The graphics context was lost. Please reload the page.';
    if (fb) fb.classList.remove('hidden');
  });
  return true;
};

H.gl.header = (stage, defines) => {
  const G = H.gl;
  const out = ['#version 300 es', 'precision highp float;', 'precision highp int;', 'precision highp sampler2D;',
    'precision highp sampler2DShadow;', 'precision highp sampler3D;', 'precision highp samplerCube;', 'precision highp sampler2DArray;'];
  out.push(stage === 'vs' ? '#define VERTEX_SHADER 1' : '#define FRAGMENT_SHADER 1');
  if (G.depthMode === 1) out.push('#define LOG_DEPTH 1');
  out.push('#define QUALITY_' + String(H.Q.name || 'medium').toUpperCase() + ' 1');
  out.push('#define SHADOW_CASCADES ' + (H.Q.cascades | 0));
  if (defines) {
    for (const k of Object.keys(defines)) {
      const v = defines[k];
      if (v === false || v === null || v === undefined) continue;
      out.push('#define ' + k + ' ' + (v === true ? '1' : String(v)));
    }
  }
  return out;
};

H.gl.Program = class Program {
  constructor(name) {
    this.name = name;
    this.ok = false;
    this._version = 0;
    this._prog = null;
    this._u = Object.create(null);
    this._pending = null;
  }
  // Note: every accessor resolves a pending compile first (blocking), so a Program works before H.gl.finishPending.
  get prog() { if (this._pending) H.gl.resolve(this._pending); return this._prog; }
  get u() { if (this._pending) H.gl.resolve(this._pending); return this._u; }
  get version() { if (this._pending) H.gl.resolve(this._pending); return this._version; }
  get pending() { return !!this._pending; }
  // Note: SHADER-FIX: non-blocking readiness for effects that may skip frames; never waits for the driver.
  get ready() {
    const e = this._pending;
    if (e) {
      const G = H.gl, ext = G.ext.parallel;
      if (ext && !G.ctx.getProgramParameter(e.p, ext.COMPLETION_STATUS_KHR)) return false;
      G.resolve(e);
    }
    return this.ok;
  }
  // Note: (re)binds a linked WebGLProgram to this object; uniform values reset, core samplers are re-assigned, uModel starts as identity.
  _bind(prog) {
    const gl = H.gl.ctx;
    this._prog = prog;
    this._version++;
    this.ok = true;
    const u = this._u = Object.create(null);
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(prog, i);
      if (!info) continue;
      const loc = gl.getUniformLocation(prog, info.name);
      if (!loc) continue;
      u[info.name] = loc;
      if (info.name.endsWith('[0]')) u[info.name.slice(0, -3)] = loc;
    }
    const bi = gl.getUniformBlockIndex(prog, 'Frame');
    if (bi !== gl.INVALID_INDEX) gl.uniformBlockBinding(prog, bi, 0);
    const U = H.gl.UNITS;
    // Note: a lazy resolve can happen while another program is bound; restore it afterwards.
    const prev = gl.getParameter(gl.CURRENT_PROGRAM);
    gl.useProgram(prog);
    const auto = { uShadowMap0: U.shadow0, uShadowMap1: U.shadow1, uSceneColor: U.sceneColor, uSceneDepth: U.sceneDepth, uEnvMap: U.env, uEnvSky: U.envSky };
    for (const k in auto) if (u[k]) gl.uniform1i(u[k], auto[k]);
    if (u.uModel) gl.uniformMatrix4fv(u.uModel, false, H.gl.IDENTITY);
    if (prev !== prog) gl.useProgram(prev);
  }
  use() { H.gl.ctx.useProgram(this.prog); return this; }
  has(n) { return this.u[n] !== undefined; }
  set1f(n, v) { const l = this.u[n]; if (l) H.gl.ctx.uniform1f(l, v); }
  set2f(n, a, b) { const l = this.u[n]; if (l) H.gl.ctx.uniform2f(l, a, b); }
  set3f(n, a, b, c) { const l = this.u[n]; if (l) H.gl.ctx.uniform3f(l, a, b, c); }
  set4f(n, a, b, c, d) { const l = this.u[n]; if (l) H.gl.ctx.uniform4f(l, a, b, c, d); }
  set1i(n, v) { const l = this.u[n]; if (l) H.gl.ctx.uniform1i(l, v); }
  set2fv(n, v) { const l = this.u[n]; if (l) H.gl.ctx.uniform2fv(l, v); }
  set3fv(n, v) { const l = this.u[n]; if (l) H.gl.ctx.uniform3fv(l, v); }
  set4fv(n, v) { const l = this.u[n]; if (l) H.gl.ctx.uniform4fv(l, v); }
  set1fv(n, v) { const l = this.u[n]; if (l) H.gl.ctx.uniform1fv(l, v); }
  setMat4(n, m) { const l = this.u[n]; if (l) H.gl.ctx.uniformMatrix4fv(l, false, m); }
  setMat3(n, m) { const l = this.u[n]; if (l) H.gl.ctx.uniformMatrix3fv(l, false, m); }
  // Note: binds tex (WebGLTexture or {tex}) to unit and points sampler n at it.
  tex(n, t, unit, target) {
    const gl = H.gl.ctx;
    const l = this.u[n];
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target || gl.TEXTURE_2D, t && t.tex ? t.tex : t);
    if (l) gl.uniform1i(l, unit);
  }
};
H.gl.IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

// Note: expands and submits one stage without querying its status (a status query would block the driver's compile threads).
H.gl.compileStage = (name, stage, src, defines) => {
  const gl = H.gl.ctx;
  const lines = H.gl.header(stage, defines);
  const map = lines.map((_, i) => 'header:' + (i + 1));
  H.glsl.expand(src, lines, map, name + '.' + stage, new Set());
  const sh = gl.createShader(stage === 'vs' ? gl.VERTEX_SHADER : gl.FRAGMENT_SHADER);
  gl.shaderSource(sh, lines.join('\n'));
  gl.compileShader(sh);
  return { sh, stage, lines, map };
};
// Note: reports a failed stage with the chunk:line origin of the first errors; returns false on failure.
H.gl.checkStage = (name, st) => {
  const gl = H.gl.ctx;
  if (gl.getShaderParameter(st.sh, gl.COMPILE_STATUS)) return true;
  const { lines, map, stage } = st;
  const log = gl.getShaderInfoLog(st.sh) || 'unknown compile error';
  const msgs = [];
  const re = /ERROR:\s*\d+:(\d+):\s*(.*)/g;
  let m, first = -1;
  while ((m = re.exec(log)) && msgs.length < 4) {
    const ln = parseInt(m[1], 10);
    if (first < 0) first = ln;
    msgs.push(`${map[ln - 1] || 'line ' + ln}: ${m[2]}`);
  }
  if (!msgs.length) msgs.push(log.trim().slice(0, 300));
  H.error(`shader "${name}" ${stage} compile failed: ${msgs.join(' | ')}`);
  if (first > 0) {
    const ctx = [];
    for (let i = Math.max(1, first - 4); i <= Math.min(lines.length, first + 3); i++) ctx.push(`${i === first ? '>>' : '  '} ${map[i - 1]}  ${lines[i - 1]}`);
    console.error(ctx.join('\n'));
  }
  return false;
};

// Note: programs whose compile+link was submitted but whose status has not been read yet.
H.gl.pendingList = [];

// Note: submits compile+link and returns the (possibly pending) Program at once; status is read later by
// H.gl.finishPending / H.gl.pollPending or on first use. Recompiles keep the same Program object and the old
// WebGLProgram stays in use until the new one links; a failed first compile leaves `ok === false`.
H.gl.program = (name, vs, fs, defines) => {
  const G = H.gl, gl = G.ctx;
  if (!gl) { H.error('gl.program before gl.init: ' + name); return null; }
  const t0 = performance.now();
  const v = G.compileStage(name, 'vs', vs, defines);
  const f = G.compileStage(name, 'fs', fs, defines);
  const p = gl.createProgram();
  gl.attachShader(p, v.sh);
  gl.attachShader(p, f.sh);
  const A = G.ATTRIBS;
  for (const k in A) gl.bindAttribLocation(p, A[k], k);
  gl.linkProgram(p);
  let prog = G.programs.get(name);
  if (!prog) { prog = new G.Program(name); G.programs.set(name, prog); }
  if (prog._pending) G._drop(prog._pending);
  const entry = { name, prog, p, v, f, t0, late: !!G._lateSubmit };
  prog._pending = entry;
  G.pendingList.push(entry);
  // Note: without KHR_parallel_shader_compile outside the boot batch, resolve at once (old synchronous behaviour).
  if (!G.ext.parallel && !G.batching) { entry.sync = true; G.resolve(entry); return prog.ok ? prog : null; }
  return prog;
};
H.gl._drop = (e) => {
  const gl = H.gl.ctx, l = H.gl.pendingList, i = l.indexOf(e);
  if (i >= 0) l.splice(i, 1);
  gl.deleteShader(e.v.sh); gl.deleteShader(e.f.sh); gl.deleteProgram(e.p);
  if (e.prog._pending === e) e.prog._pending = null;
};
// Note: reads the status of one pending program (blocks until the driver is done) and binds or reports it.
H.gl.resolve = (e) => {
  const G = H.gl, gl = G.ctx;
  const i = G.pendingList.indexOf(e);
  if (i >= 0) G.pendingList.splice(i, 1);
  const prog = e.prog;
  if (prog._pending === e) prog._pending = null;
  const okV = G.checkStage(e.name, e.v);
  const okF = okV && G.checkStage(e.name, e.f);
  let ok = okV && okF && gl.getProgramParameter(e.p, gl.LINK_STATUS);
  if (okV && okF && !ok) H.error(`program "${e.name}" link failed: ${(gl.getProgramInfoLog(e.p) || '').trim().slice(0, 400)}`);
  gl.deleteShader(e.v.sh);
  gl.deleteShader(e.f.sh);
  // Note: submit -> ready time; with parallel compile this overlaps other programs, so it is an upper bound.
  const ms = Math.round(performance.now() - e.t0);
  (G.compileLog || (G.compileLog = [])).push([e.name, ms]);
  if (ms > 200 || e.late) console.info(`[endurance] shader "${e.name}" took ${ms} ms${e.sync ? '' : ' (submit to ready, overlapping other work)'}${e.late ? ' [late: submitted after the boot batch]' : ''}`);
  if (!ok) {
    gl.deleteProgram(e.p);
    if (!prog._prog && G.programs.get(e.name) === prog) G.programs.delete(e.name);
    return false;
  }
  if (prog._prog && prog._prog !== e.p) gl.deleteProgram(prog._prog);
  prog._bind(e.p);
  return true;
};
// Note: SHADER-FIX: ops-only effect programs are queued here and submitted after the first frame, so the driver compiles the boot batch first.
H.gl.lateQueue = [];
H.gl.lateOpen = false;
// Note: same contract as H.gl.program, but the returned Program stays not ready until H.gl.submitLate has run and the driver finished.
H.gl.lateProgram = (name, vs, fs, defines) => {
  const G = H.gl;
  if (!G.ctx) { H.error('gl.lateProgram before gl.init: ' + name); return null; }
  if (G.lateOpen) { G._lateSubmit = true; try { G.program(name, vs, fs, defines); } finally { G._lateSubmit = false; } return G.programs.get(name) || null; }
  let prog = G.programs.get(name);
  if (!prog) { prog = new G.Program(name); G.programs.set(name, prog); }
  const q = { name, vs, fs, defines }, i = G.lateQueue.findIndex((x) => x.name === name);
  if (i >= 0) G.lateQueue[i] = q; else G.lateQueue.push(q);
  return prog;
};
// Note: submits up to n queued late programs (compile runs in the background with KHR_parallel_shader_compile).
H.gl.submitLate = (n = Infinity) => {
  const G = H.gl;
  G.lateOpen = true;
  G._lateSubmit = true;
  try { while (G.lateQueue.length && n-- > 0) { const q = G.lateQueue.shift(); G.program(q.name, q.vs, q.fs, q.defines); } } finally { G._lateSubmit = false; }
};
// Note: test/debug path (manual render): submits and resolves every late program at once, blocking like the old boot batch.
H.gl.finishLate = () => {
  const G = H.gl;
  if (!G.ctx) return;
  G.submitLate();
  for (const e of G.pendingList.slice()) if (e.late) G.resolve(e);
};
// Note: logs once per program that an effect had something to draw before its late program was ready (it then appears when ready).
const lateWaitSeen = new Set();
H.gl.lateWait = (prog, what) => {
  if (!prog || lateWaitSeen.has(prog.name)) return;
  lateWaitSeen.add(prog.name);
  const t = H.app && H.app.readyAt ? ((performance.now() - H.app.readyAt) / 1000).toFixed(1) + ' s after Ready' : 'before Ready';
  console.info(`[endurance] ${what} waits for shader "${prog.name}" (${t}); it is drawn once the program is ready`);
};

// Note: resolves every pending program whose driver compile has completed (never blocks); returns how many remain.
H.gl.pollPending = () => {
  const G = H.gl, gl = G.ctx, ext = G.ext.parallel;
  if (!ext) return G.pendingList.length;
  for (const e of G.pendingList.slice()) if (gl.getProgramParameter(e.p, ext.COMPLETION_STATUS_KHR)) G.resolve(e);
  return G.pendingList.length;
};
// Note: waits for all pending programs, polling COMPLETION_STATUS_KHR; onProgress(fraction 0..1, remaining).
H.gl.finishPending = async (onProgress) => {
  const G = H.gl, l = G.pendingList;
  const total = l.length;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const t0 = performance.now();
  if (total) console.info(`[endurance] waiting for ${total} programs (${G.ext.parallel ? 'parallel compile' : 'sequential'})`);
  while (l.length) {
    // Note: safety net: after 3 minutes resolve the rest synchronously instead of polling forever.
    if (G.ext.parallel && performance.now() - t0 < 180000) G.pollPending(); else G.resolve(l[0]);
    if (onProgress) onProgress(1 - l.length / Math.max(1, total), l.length);
    if (l.length) await wait(G.ext.parallel ? 12 : 0);
  }
};

H.gl.buffer = (data, target, usage) => {
  const gl = H.gl.ctx;
  target = target || gl.ARRAY_BUFFER;
  const b = gl.createBuffer();
  gl.bindBuffer(target, b);
  if (typeof data === 'number') gl.bufferData(target, data, usage || gl.STATIC_DRAW);
  else gl.bufferData(target, data, usage || gl.STATIC_DRAW);
  if (target === gl.ARRAY_BUFFER) gl.bindBuffer(target, null);
  return b;
};
H.gl.updateBuffer = (buf, data, target, dstOffset = 0, srcOffset = 0, length) => {
  const gl = H.gl.ctx;
  target = target || gl.ARRAY_BUFFER;
  gl.bindBuffer(target, buf);
  if (length !== undefined) gl.bufferSubData(target, dstOffset, data, srcOffset, length);
  else gl.bufferSubData(target, dstOffset, data);
  gl.bindBuffer(target, null);
};
// Note: creates a VAO and calls setup(gl) with it bound; returns the VAO (unbound afterwards).
H.gl.vao = (setup) => {
  const gl = H.gl.ctx;
  const v = gl.createVertexArray();
  gl.bindVertexArray(v);
  setup(gl);
  gl.bindVertexArray(null);
  return v;
};

H.gl.texture2D = (o = {}) => {
  const gl = H.gl.ctx;
  const t = {
    tex: gl.createTexture(), w: o.w || 1, h: o.h || 1,
    internalFormat: o.internalFormat || gl.RGBA8, format: o.format || gl.RGBA, type: o.type || gl.UNSIGNED_BYTE,
    mips: !!o.mips,
  };
  gl.bindTexture(gl.TEXTURE_2D, t.tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, t.internalFormat, t.w, t.h, 0, t.format, t.type, o.data || null);
  const isDepth = t.format === gl.DEPTH_COMPONENT || t.format === gl.DEPTH_STENCIL;
  const min = o.minFilter || (isDepth ? gl.NEAREST : t.mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  const mag = o.magFilter || (isDepth ? gl.NEAREST : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, o.wrapS || o.wrap || gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, o.wrapT || o.wrap || gl.CLAMP_TO_EDGE);
  if (o.compare) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  }
  if (o.aniso && H.gl.ext.anisotropic) gl.texParameterf(gl.TEXTURE_2D, H.gl.ext.anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(o.aniso, H.gl.maxAniso));
  if (t.mips && o.data) gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return t;
};
H.gl.resizeTexture = (t, w, h) => {
  const gl = H.gl.ctx;
  w = Math.max(1, w | 0); h = Math.max(1, h | 0);
  if (t.w === w && t.h === h) return false;
  t.w = w; t.h = h;
  gl.bindTexture(gl.TEXTURE_2D, t.tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, t.internalFormat, w, h, 0, t.format, t.type, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return true;
};

H.gl.fbo = (color, depth) => {
  const gl = H.gl.ctx;
  const cols = color ? (Array.isArray(color) ? color : [color]) : [];
  const f = { fb: gl.createFramebuffer(), color: cols, depth: depth || null };
  gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb);
  cols.forEach((c, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, c.tex, 0));
  if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth.tex, 0);
  gl.drawBuffers(cols.length ? cols.map((_, i) => gl.COLOR_ATTACHMENT0 + i) : [gl.NONE]);
  if (!cols.length) gl.readBuffer(gl.NONE);
  const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  if (st !== gl.FRAMEBUFFER_COMPLETE) H.error('framebuffer incomplete: 0x' + st.toString(16));
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  Object.defineProperty(f, 'w', { get: () => (cols[0] || depth).w });
  Object.defineProperty(f, 'h', { get: () => (cols[0] || depth).h });
  return f;
};
// Note: binds an H.gl.fbo (or null for the canvas) and sets the viewport to its size.
H.gl.bindFBO = (f) => {
  const gl = H.gl.ctx;
  if (f) { gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb); gl.viewport(0, 0, f.w, f.h); } else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); }
};

H.gl.ubo = (bytes) => {
  const gl = H.gl.ctx;
  const u = { buf: gl.createBuffer(), size: bytes, data: new Float32Array(bytes / 4) };
  gl.bindBuffer(gl.UNIFORM_BUFFER, u.buf);
  gl.bufferData(gl.UNIFORM_BUFFER, bytes, gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.UNIFORM_BUFFER, null);
  return u;
};
H.gl.uboUpload = (u, binding = 0) => {
  const gl = H.gl.ctx;
  gl.bindBuffer(gl.UNIFORM_BUFFER, u.buf);
  gl.bufferSubData(gl.UNIFORM_BUFFER, 0, u.data);
  gl.bindBufferBase(gl.UNIFORM_BUFFER, binding, u.buf);
};

// Note: draws one fullscreen triangle; pair with `#include FULLSCREEN_VS`.
H.gl.drawFullscreen = () => {
  const gl = H.gl.ctx;
  gl.bindVertexArray(H.gl.emptyVAO);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  H.gl.stats.drawCalls++;
  H.gl.stats.tris++;
};

// Note: asynchronous per-pass GPU timing; disjoint samples are dropped and pending results are bounded.
H.gl.gpuTime = (() => {
  const pool = [], pending = [], ema = {}, order = [];
  let frame = null, active = false, total = 0;
  function query() { return pool.pop() || H.gl.ctx.createQuery(); }
  function mark(label) {
    const gl = H.gl.ctx, x = H.gl.ext.timer;
    if (!x) return;
    if (!frame) frame = [];
    if (active) gl.endQuery(x.TIME_ELAPSED_EXT);
    if (pending.length > 6) { active = false; return; }
    const q = query();
    gl.beginQuery(x.TIME_ELAPSED_EXT, q);
    frame.push({ q, label });
    active = true;
  }
  function collect() {
    const gl = H.gl.ctx, x = H.gl.ext.timer;
    while (pending.length) {
      const f = pending[0];
      if (!gl.getQueryParameter(f[f.length - 1].q, gl.QUERY_RESULT_AVAILABLE)) break;
      pending.shift();
      const disjoint = gl.getParameter(x.GPU_DISJOINT_EXT);
      const sums = {};
      let sum = 0;
      for (const e of f) {
        const ms = gl.getQueryParameter(e.q, gl.QUERY_RESULT) / 1e6;
        sums[e.label] = (sums[e.label] || 0) + ms; sum += ms;
        pool.push(e.q);
      }
      if (disjoint) continue;
      for (const k in sums) {
        if (!(k in ema)) { ema[k] = sums[k]; order.push(k); } else ema[k] = ema[k] * 0.9 + sums[k] * 0.1;
      }
      total = total ? total * 0.9 + sum * 0.1 : sum;
    }
  }
  function endFrame() {
    const gl = H.gl.ctx, x = H.gl.ext.timer;
    if (!x) return;
    if (active) gl.endQuery(x.TIME_ELAPSED_EXT);
    active = false;
    if (frame && frame.length) pending.push(frame);
    frame = null;
    collect();
  }
  function results() {
    if (!H.gl.ext.timer) return null;
    const out = { total: +total.toFixed(2) };
    for (const k of order) out[k] = +ema[k].toFixed(2);
    return out;
  }
  function line() {
    if (!H.gl.ext.timer) return 'gpu n/a';
    return `gpu ${total.toFixed(1)} ms: ` + order.map((k) => `${k} ${ema[k].toFixed(1)}`).join('  ');
  }
  return { mark, endFrame, results, line };
})();

H.gl.checkError = (label) => {
  const gl = H.gl.ctx;
  if (!gl) return 0;
  const e = gl.getError();
  if (e !== gl.NO_ERROR && e !== gl.CONTEXT_LOST_WEBGL) H.error(`GL error 0x${e.toString(16)} at ${label}`);
  return e;
};
} catch (e) { __halcyonFileError("02-gl.js", e); } }
