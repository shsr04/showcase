'use strict';
/* ==== 09-render.js ==== */
window.__halcyonFile = "09-render.js";
{ try {
// Note: frame orchestration: update, shadow cascades, opaque HDR, sky, copies, transparent, post; static/dynamic items and stats.
H.render = (() => {
  const C = H.C, M = H.M, v3 = H.v3, m4 = H.m4;
  const R = {
    statics: [],
    dynamics: [],
    hdr: null, hdrColor: null, hdrDepth: null,
    sceneColorCopy: null, sceneDepthCopy: null, copyFBO: null,
    width: 1, height: 1, canvasW: 1, canvasH: 1,
    renderScale: 1,
    dynamicResolution: !H.url.has('dynres') || H.url.flag('dynres'),
    stats: { drawCalls: 0, tris: 0, frameMs: 16.7, cpuMs: 0, fps: 60, renderScale: 1, statics: 0, staticsDrawn: 0, width: 1, height: 1, frames: 0 },
    clearColor: [0, 0, 0, 1],
    shadowsEnabled: true,
  };
  // Note: Frame block tail: belt skin phase (m, mod 30), amount and slat fade per C.BELTS unit, packed 4 per vec4 (03-glsl uBeltPh/uBeltAmt/uBeltFd).
  const BELT_Q = Math.max(1, Math.ceil(C.BELTS.length / 4)), UBO_FLOATS = 188 + 12 * BELT_Q;
  const OFF = { viewProj: 0, view: 16, proj: 32, invViewProj: 48, shadow0: 64, shadow1: 80, starRot: 96, camPos: 112, sunDir: 116, sunColor: 120, planetDir: 124, lightDir: 128, lightColor: 132, ambSky: 136, ambGround: 140, fog: 144, params: 148, resolution: 152, shadowParams: 156, moonDir: 160, lamp: 164, day: 168, areaLight: 172, beltPhase: 188, beltAmt: 188 + 4 * BELT_Q, beltFd: 188 + 8 * BELT_Q };
  const DEBUG_GL = H.url.flag('debug');
  R.UBO_OFFSETS = OFF;

  const shadow = {
    size: 0, maps: [null, null], fbos: [null, null], vp: [m4.create(), m4.create()], sample: [m4.create(), m4.create()],
    planes: [new Float64Array(20), new Float64Array(20)], radii: [45, 260], active: 0, dummy: null,
  };
  R.shadow = shadow;
  let ubo = null, uboShadow = [null, null];

  const f = {
    dt: 0, time: 0, frame: 0, pass: 'none', cascade: -1, planes: null,
    cam: null, camPos: null, width: 1, height: 1, zone: 'ring', zoneId: 1, Q: H.Q,
    shadowVP: null, hdr: null, hdrColor: null, hdrDepth: null, sceneColorCopy: null, sceneDepthCopy: null,
    isVisible(c, r) { return H.camera.sphereInPlanes(f.planes, c, r, H.camera.pos); },
    drawMesh(mesh, n) { R.drawMesh(mesh, n); },
  };
  R.frameState = f;

  R.init = () => {
    const gl = H.gl.ctx;
    ubo = H.gl.ubo(UBO_FLOATS * 4);
    uboShadow = [H.gl.ubo(UBO_FLOATS * 4), H.gl.ubo(UBO_FLOATS * 4)];
    R.hdrColor = H.gl.texture2D({ w: 4, h: 4, internalFormat: H.gl.hdrFormat, format: gl.RGBA, type: H.gl.hdrFormat === gl.RGBA8 ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT });
    R.hdrDepth = H.gl.texture2D({ w: 4, h: 4, internalFormat: gl.DEPTH_COMPONENT32F, format: gl.DEPTH_COMPONENT, type: gl.FLOAT });
    R.sceneColorCopy = H.gl.texture2D({ w: 4, h: 4, internalFormat: H.gl.hdrFormat, format: gl.RGBA, type: H.gl.hdrFormat === gl.RGBA8 ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT });
    R.sceneDepthCopy = H.gl.texture2D({ w: 4, h: 4, internalFormat: gl.DEPTH_COMPONENT32F, format: gl.DEPTH_COMPONENT, type: gl.FLOAT });
    R.hdr = H.gl.fbo(R.hdrColor, R.hdrDepth);
    R.copyFBO = H.gl.fbo(R.sceneColorCopy, R.sceneDepthCopy);
    shadow.dummy = H.gl.texture2D({ w: 1, h: 1, internalFormat: gl.DEPTH_COMPONENT32F, format: gl.DEPTH_COMPONENT, type: gl.FLOAT, compare: true, data: new Float32Array([1]), minFilter: gl.LINEAR, magFilter: gl.LINEAR });
    R.setupShadows();
    R.renderScale = H.Q.renderScale;
    R.resize(true);
  };

  R.setupShadows = () => {
    const gl = H.gl.ctx;
    const size = H.Q.shadowSize | 0, n = H.Q.cascades | 0;
    shadow.radii = (H.Q.shadowRadii || [45, 260]).slice();
    for (let i = 0; i < 2; i++) {
      const want = i < n;
      if (want && (!shadow.maps[i] || shadow.maps[i].w !== size)) {
        if (shadow.maps[i]) gl.deleteTexture(shadow.maps[i].tex);
        if (shadow.fbos[i]) gl.deleteFramebuffer(shadow.fbos[i].fb);
        shadow.maps[i] = H.gl.texture2D({ w: size, h: size, internalFormat: gl.DEPTH_COMPONENT32F, format: gl.DEPTH_COMPONENT, type: gl.FLOAT, compare: true, minFilter: gl.LINEAR, magFilter: gl.LINEAR });
        shadow.fbos[i] = H.gl.fbo(null, shadow.maps[i]);
      } else if (!want && shadow.maps[i]) {
        gl.deleteTexture(shadow.maps[i].tex);
        gl.deleteFramebuffer(shadow.fbos[i].fb);
        shadow.maps[i] = null; shadow.fbos[i] = null;
      }
    }
    shadow.size = size;
    shadow.count = n;
  };

  R.resize = (force) => {
    const gl = H.gl.ctx, cv = H.gl.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, H.Q.maxDpr || 1);
    const cw = Math.max(1, Math.floor((cv.clientWidth || window.innerWidth) * dpr));
    const ch = Math.max(1, Math.floor((cv.clientHeight || window.innerHeight) * dpr));
    const w = Math.max(1, Math.floor(cw * R.renderScale)), h = Math.max(1, Math.floor(ch * R.renderScale));
    if (!force && cw === R.canvasW && ch === R.canvasH && w === R.width && h === R.height) return false;
    if (cv.width !== cw) cv.width = cw;
    if (cv.height !== ch) cv.height = ch;
    R.canvasW = cw; R.canvasH = ch; R.width = w; R.height = h;
    H.gl.resizeTexture(R.hdrColor, w, h);
    H.gl.resizeTexture(R.hdrDepth, w, h);
    H.gl.resizeTexture(R.sceneColorCopy, w, h);
    H.gl.resizeTexture(R.sceneDepthCopy, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    H.events.emit('resize', { width: w, height: h, canvasW: cw, canvasH: ch });
    return true;
  };

  // ------------------------------------------------------------ items
  // Note: item {mesh | lods:[{mesh,maxDist}], program:'standard'|'standardInstanced'|Program, bounds:{c,r}, castShadow, cull, maxDist, visible}.
  // Note: with a string program the standard variant is chosen per drawn mesh (instanceCount > 0 selects the instanced one).
  R.addStatic = (item) => {
    if (!item || (!item.mesh && !item.lods)) { H.error('render.addStatic: needs mesh or lods'); return null; }
    if (item.transparent) { H.error('render.addStatic: transparent items are not supported; draw them in drawTransparent (H.glass / H.water)'); return null; }
    const it = Object.assign({ program: 'standard', castShadow: false, cull: true, visible: true, maxDist: Infinity }, item);
    if (!it.bounds) it.bounds = (it.mesh || it.lods[0].mesh).bounds;
    if (!it.lods) it.lods = [{ mesh: it.mesh, maxDist: it.maxDist }];
    it.lods = it.lods.slice().sort((a, b) => a.maxDist - b.maxDist);
    // Note: X45 fade = cross-fade band past each maxDist as a fraction of it (plain meshes with the 'standard' program only).
    if (it.fade > 0 && it.program === 'standard' && !it.uniforms) for (const l of it.lods) if (!(l.mesh.instanceCount > 0)) H.mat.enableLodFade(l.mesh.patternKey);
    else it.fade = 0;
    if (typeof it.program === 'string' && it.program !== 'standard' && it.program !== 'standardInstanced') {
      H.error('render.addStatic: unknown program name ' + it.program);
      return null;
    }
    it.remove = () => R.removeStatic(it);
    R.statics.push(it);
    R.statics.sort((a, b) => progKey(a) - progKey(b));
    return it;
  };
  // Note: groups statics by program: standard variants (instancing, pattern key) first, custom programs last.
  function progKey(it) {
    if (typeof it.program !== 'string') return 1e9;
    const m = it.lods[0].mesh, k = m.patternKey === undefined ? -1 : m.patternKey;
    return (k + 1) * 2 + (m.instanceCount > 0 ? 1 : 0);
  }
  R.removeStatic = (it) => { const i = R.statics.indexOf(it); if (i >= 0) R.statics.splice(i, 1); };
  // Note: item {mesh, getModel: () => Float32Array(16), bounds (mesh-local), castShadow, program?, cull?}.
  R.addDynamic = (item) => {
    if (!item || !item.mesh || typeof item.getModel !== 'function') { H.error('render.addDynamic: needs mesh and getModel'); return null; }
    if (item.transparent) { H.error('render.addDynamic: transparent items are not supported; draw them in drawTransparent'); return null; }
    const it = Object.assign({ program: 'standard', castShadow: false, cull: true, visible: true, _c: [0, 0, 0] }, item);
    if (!it.bounds) it.bounds = it.mesh.bounds;
    it.remove = () => { const i = R.dynamics.indexOf(it); if (i >= 0) R.dynamics.splice(i, 1); };
    R.dynamics.push(it);
    return it;
  };

  R.drawMesh = (mesh, instances) => {
    const gl = H.gl.ctx;
    gl.bindVertexArray(mesh.vao);
    const n = instances === undefined ? mesh.instanceCount || 0 : instances;
    if (mesh.indexType) {
      if (n > 0) gl.drawElementsInstanced(mesh.mode || gl.TRIANGLES, mesh.count, mesh.indexType, 0, n);
      else gl.drawElements(mesh.mode || gl.TRIANGLES, mesh.count, mesh.indexType, 0);
    } else if (n > 0) gl.drawArraysInstanced(mesh.mode || gl.TRIANGLES, 0, mesh.count, n);
    else gl.drawArrays(mesh.mode || gl.TRIANGLES, 0, mesh.count);
    H.gl.stats.drawCalls++;
    H.gl.stats.tris += ((mesh.count / 3) | 0) * Math.max(1, n);
  };
  R.countDraw = (tris, instances = 1) => { H.gl.stats.drawCalls++; H.gl.stats.tris += tris * instances; };

  function pickLod(it, dist) {
    const l = it.lods;
    for (let i = 0; i < l.length; i++) if (dist <= l[i].maxDist) return l[i].mesh;
    return null;
  }
  // Note: colour-pass cross-fade: returns the LOD index whose band [maxDist, maxDist·(1+fade)] holds dist (-1 = none); FADE.k = 1 → 0 across the band.
  const FADE = { k: 0 };
  function fadeBand(it, dist) {
    const l = it.lods;
    for (let i = 0; i < l.length; i++) {
      const m = l[i].maxDist;
      if (dist <= m) return -1;
      if (dist <= m * (1 + it.fade)) { FADE.k = Math.max(0.001, 1 - (dist - m) / (m * it.fade)); return i; }
    }
    return -1;
  }
  function drawFaded(it, i, cur) {
    const gl = H.gl.ctx, l = it.lods;
    if (it.cull === false) gl.disable(gl.CULL_FACE);
    let p = resolveProgram(it.program, l[i].mesh);
    if (p) { p.use(); p.set1f('uLodFade', FADE.k); R.drawMesh(l[i].mesh); p.set1f('uLodFade', 0); }
    if (i + 1 < l.length) {
      p = resolveProgram(it.program, l[i + 1].mesh);
      if (p) { p.use(); p.set1f('uLodFade', -FADE.k); R.drawMesh(l[i + 1].mesh); p.set1f('uLodFade', 0); }
    }
    if (it.cull === false) gl.enable(gl.CULL_FACE);
    if (cur) cur.use();
  }
  // Note: depth programs fetched once per pass; colour passes use the standard variant matching the mesh's pattern key.
  const STD = { plain: null, inst: null, depth: false };
  function fetchStd(depth) {
    STD.depth = depth;
    if (!depth) return;
    STD.plain = H.mat.get('standardDepth');
    STD.inst = H.mat.get('standardInstancedDepth');
  }
  function resolveProgram(p, mesh) {
    if (typeof p !== 'string') return p;
    const inst = mesh.instanceCount > 0;
    if (STD.depth) return inst ? STD.inst : STD.plain;
    return H.mat.variant(inst, mesh.patternKey);
  }

  const camPos = [0, 0, 0];
  function drawStatics(depth, planes) {
    const gl = H.gl.ctx;
    let cur = null, curKey = null;
    let drawn = 0;
    fetchStd(depth);
    const list = R.statics;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!it.visible || (depth && !it.castShadow)) continue;
      const b = it.bounds;
      if (!H.camera.sphereInPlanes(planes, b.c, b.r, camPos)) continue;
      const dist = Math.max(0, Math.hypot(b.c[0] - camPos[0], b.c[1] - camPos[1], b.c[2] - camPos[2]) - b.r);
      if (it.fade && !depth) {
        const fi = fadeBand(it, dist);
        if (fi >= 0) { drawFaded(it, fi, cur); drawn++; continue; }
      }
      const mesh = pickLod(it, dist);
      if (!mesh) continue;
      let prog;
      if (depth && it.shadowProgram) prog = it.shadowProgram;
      else prog = resolveProgram(it.program, mesh);
      if (!prog) continue;
      if (prog !== curKey) { prog.use(); cur = prog; curKey = prog; }
      if (it.uniforms) it.uniforms(cur, f);
      if (!depth && it.cull === false) gl.disable(gl.CULL_FACE);
      R.drawMesh(mesh);
      if (!depth && it.cull === false) gl.enable(gl.CULL_FACE);
      drawn++;
    }
    return drawn;
  }
  const dynC = [0, 0, 0];
  function drawDynamics(depth, planes) {
    const gl = H.gl.ctx;
    fetchStd(depth);
    for (let i = 0; i < R.dynamics.length; i++) {
      const it = R.dynamics[i];
      if (!it.visible || (depth && !it.castShadow)) continue;
      let model;
      try { model = it.getModel(); } catch (e) { H.error('dynamic item getModel', e); continue; }
      if (!model) continue;
      m4.transformPoint(dynC, model, it.bounds.c);
      const r = it.bounds.r * m4.maxScale(model);
      if (!H.camera.sphereInPlanes(planes, dynC, r, camPos)) continue;
      const prog = depth && it.shadowProgram ? it.shadowProgram : resolveProgram(it.program, it.mesh);
      if (!prog) continue;
      prog.use();
      prog.setMat4('uModel', model);
      if (it.uniforms) it.uniforms(prog, f);
      if (!depth && it.cull === false) gl.disable(gl.CULL_FACE);
      R.drawMesh(it.mesh);
      if (!depth && it.cull === false) gl.enable(gl.CULL_FACE);
      prog.setMat4('uModel', H.mat.IDENTITY);
    }
  }

  function callHook(m, hook, a, b) {
    try { m[hook](a, b); } catch (e) { H.error(`${m.name}.${hook}`, e); }
  }

  // ------------------------------------------------------------ state resets
  // Note: state shared by every reset: color mask, face culling mode and winding, no polygon offset.
  function stateCommon(gl) {
    gl.colorMask(true, true, true, true);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.STENCIL_TEST);
  }
  function stateOpaque() {
    const gl = H.gl.ctx;
    H.gl.bindFBO(R.hdr);
    stateCommon(gl);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(H.gl.reversedZ ? gl.GEQUAL : gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
  }
  function stateSky() {
    const gl = H.gl.ctx;
    stateOpaque();
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
  }
  function stateTransparent() {
    const gl = H.gl.ctx;
    H.gl.bindFBO(R.hdr);
    stateCommon(gl);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(H.gl.reversedZ ? gl.GEQUAL : gl.LEQUAL);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
  }
  function stateShadow(i) {
    const gl = H.gl.ctx;
    H.gl.bindFBO(shadow.fbos[i]);
    stateCommon(gl);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.2, 2.0);
  }
  function statePost() {
    const gl = H.gl.ctx;
    H.gl.bindFBO(null);
    stateCommon(gl);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }
  R.state = { opaque: stateOpaque, sky: stateSky, transparent: stateTransparent, shadow: stateShadow, post: statePost };

  function bindShadowUnits(real) {
    const gl = H.gl.ctx, U = H.gl.UNITS;
    gl.activeTexture(gl.TEXTURE0 + U.shadow0);
    gl.bindTexture(gl.TEXTURE_2D, real && shadow.maps[0] ? shadow.maps[0].tex : shadow.dummy.tex);
    gl.activeTexture(gl.TEXTURE0 + U.shadow1);
    gl.bindTexture(gl.TEXTURE_2D, real && shadow.maps[1] ? shadow.maps[1].tex : shadow.dummy.tex);
    gl.activeTexture(gl.TEXTURE0);
  }
  function bindSceneCopies() {
    const gl = H.gl.ctx, U = H.gl.UNITS;
    gl.activeTexture(gl.TEXTURE0 + U.sceneColor);
    gl.bindTexture(gl.TEXTURE_2D, R.sceneColorCopy.tex);
    gl.activeTexture(gl.TEXTURE0 + U.sceneDepth);
    gl.bindTexture(gl.TEXTURE_2D, R.sceneDepthCopy.tex);
    gl.activeTexture(gl.TEXTURE0);
  }

  // ------------------------------------------------------------ shadows
  const lx = [0, 0, 0], ly = [0, 0, 0], lz = [0, 0, 0], hint = [0, 0, 0];
  const lview = m4.create(), lproj = m4.create();
  const CASTER_EXTRA = [300, 70, 140, 40];
  function computeShadows() {
    const env = H.env, cam = H.camera;
    const n = shadow.count;
    shadow.active = 0;
    if (!R.shadowsEnabled || n <= 0 || !shadow.maps[0]) return;
    const lum = env.lightColor[0] + env.lightColor[1] + env.lightColor[2];
    if (lum < 0.01) return;
    const rho = Math.hypot(cam.pos[0], cam.pos[2]);
    if (cam.zoneId === 0 && (rho > C.R_OUTER + 300 || Math.abs(cam.pos[1]) > 600)) return;
    v3.copy(lz, env.lightDir);
    if (Math.abs(lz[1]) < 0.95) v3.set(hint, 0, 1, 0); else H.geo.tangent(cam.pos, hint);
    v3.normalize(lx, v3.cross(lx, hint, lz));
    v3.cross(ly, lz, lx);
    const extra = CASTER_EXTRA[cam.zoneId] || 60;
    for (let i = 0; i < n; i++) {
      const r = shadow.radii[i];
      const texel = (2 * r) / shadow.size;
      const cx = v3.dot(cam.pos, lx), cy = v3.dot(cam.pos, ly);
      const ox = Math.floor(cx / texel) * texel - cx, oy = Math.floor(cy / texel) * texel - cy;
      lview[0] = lx[0]; lview[4] = lx[1]; lview[8] = lx[2]; lview[12] = -ox;
      lview[1] = ly[0]; lview[5] = ly[1]; lview[9] = ly[2]; lview[13] = -oy;
      lview[2] = lz[0]; lview[6] = lz[1]; lview[10] = lz[2]; lview[14] = 0;
      lview[3] = 0; lview[7] = 0; lview[11] = 0; lview[15] = 1;
      m4.ortho(lproj, -r, r, -r, r, -(r + extra), r, H.gl.reversedZ);
      m4.multiply(shadow.vp[i], lproj, lview);
      const s = shadow.sample[i];
      m4.copy(s, shadow.vp[i]);
      // Note: bias x, y (and z without clip control) from NDC to [0, 1].
      const zb = H.gl.reversedZ ? 0 : 1;
      for (let c = 0; c < 4; c++) {
        const w = s[c * 4 + 3];
        s[c * 4] = s[c * 4] * 0.5 + w * 0.5;
        s[c * 4 + 1] = s[c * 4 + 1] * 0.5 + w * 0.5;
        if (zb) s[c * 4 + 2] = s[c * 4 + 2] * 0.5 + w * 0.5;
      }
      H.camera.extractPlanes(shadow.vp[i], shadow.planes[i], false);
    }
    shadow.active = n;
  }

  // ------------------------------------------------------------ UBO
  function w4(d, o, a, b, c, e) { d[o] = a; d[o + 1] = b; d[o + 2] = c; d[o + 3] = e; }
  function fillUBO(d) {
    const cam = H.camera, env = H.env;
    d.set(cam.viewProj, OFF.viewProj);
    d.set(cam.view, OFF.view);
    d.set(cam.proj, OFF.proj);
    d.set(cam.invViewProj, OFF.invViewProj);
    d.set(shadow.sample[0], OFF.shadow0);
    d.set(shadow.sample[1], OFF.shadow1);
    d.set(env.starRot, OFF.starRot);
    w4(d, OFF.camPos, cam.pos[0], cam.pos[1], cam.pos[2], H.time.real);
    w4(d, OFF.sunDir, env.sunDir[0], env.sunDir[1], env.sunDir[2], env.sunVis);
    w4(d, OFF.sunColor, env.sunColor[0], env.sunColor[1], env.sunColor[2], env.night);
    w4(d, OFF.planetDir, env.planetDir[0], env.planetDir[1], env.planetDir[2], env.planetAng);
    w4(d, OFF.lightDir, env.lightDir[0], env.lightDir[1], env.lightDir[2], cam.zoneId);
    w4(d, OFF.lightColor, env.lightColor[0], env.lightColor[1], env.lightColor[2], env.artificial);
    w4(d, OFF.ambSky, env.ambientSky[0], env.ambientSky[1], env.ambientSky[2], env.exposure);
    w4(d, OFF.ambGround, env.ambientGround[0], env.ambientGround[1], env.ambientGround[2], H.time.spin);
    w4(d, OFF.fog, env.fogColor[0], env.fogColor[1], env.fogColor[2], env.fogDensity);
    w4(d, OFF.params, C.OMEGA, H.time.orbitPhase, H.gl.depthMode, H.gl.logDepthFC);
    w4(d, OFF.resolution, R.width, R.height, 1 / R.width, 1 / R.height);
    w4(d, OFF.shadowParams, shadow.radii[0], shadow.active > 1 ? shadow.radii[1] : 0, 1 / Math.max(1, shadow.size), shadow.active > 0 ? 1 : 0);
    w4(d, OFF.moonDir, env.moonDir[0], env.moonDir[1], env.moonDir[2], env.moonAng);
    w4(d, OFF.lamp, env.lampColor[0], env.lampColor[1], env.lampColor[2], env.lampLevel);
    w4(d, OFF.day, H.time.shipHour, env.shipLight, env.daylight, env.eclipseNight);
    // Note: per-area artificial-light factors (16 slots, see 03-glsl areaIndex); all 1 until ops-bind supplies env.areaLight.
    if (env.areaLight && env.areaLight.length === 16) d.set(env.areaLight, OFF.areaLight); else d.fill(1, OFF.areaLight, OFF.areaLight + 16);
    // Note: belt skin uniforms come from the ring module (30-ring.js updateBeltSkin); zero (plain floor) until it supplies env.beltPhase / env.beltAmt.
    if (env.beltPhase && env.beltPhase.length === 4 * BELT_Q) d.set(env.beltPhase, OFF.beltPhase); else d.fill(0, OFF.beltPhase, OFF.beltPhase + 4 * BELT_Q);
    if (env.beltAmt && env.beltAmt.length === 4 * BELT_Q) d.set(env.beltAmt, OFF.beltAmt); else d.fill(0, OFF.beltAmt, OFF.beltAmt + 4 * BELT_Q);
    // Note: slat fade 1 = full slats (also the default before the ring supplies env.beltFd); amount stays 0 then, so the floor is plain.
    if (env.beltFd && env.beltFd.length === 4 * BELT_Q) d.set(env.beltFd, OFF.beltFd); else d.fill(1, OFF.beltFd, OFF.beltFd + 4 * BELT_Q);
  }

  // ------------------------------------------------------------ update / draw
  R.update = (dt) => {
    // Note: control is never handed over while a fresh-run opening (restart and the one 2 s advance) is still being established.
    H.input.enabled = H.app.started && !H.app.opening && !H.app.newAttemptBusy && !H.app.paused && !H.app.console && !H.input.captured && H.camera.mode === 'walk' && !(H.ops && H.ops.run && H.ops.run.status !== 'active');
    H.time.advance(dt);
    H.env.update(dt);
    f.dt = dt;
    f.time = H.time.real;
    f.frame = H.time.frame;
    f.cam = H.camera;
    f.camPos = H.camera.pos;
    f.pass = 'update';
    const mods = H.modules;
    for (let i = 0; i < mods.length; i++) if (mods[i].update) callHook(mods[i], 'update', dt, f);
    H.phys.update(dt);
  };

  let sortedTransparent = null, sortedVersion = -1;
  R.draw = (dt = 0) => {
    const gl = H.gl.ctx;
    const t0 = performance.now();
    H.gl.stats.drawCalls = 0;
    H.gl.stats.tris = 0;
    if (H.mat.isDirty()) H.mat.build();
    R.resize(false);
    H.env.update(0);
    H.camera.update(H.phys.alpha);
    const cam = H.camera;
    v3.copy(camPos, cam.pos);
    cam.computeMatrices(R.width / R.height);
    H.env.forCamera(cam.pos, cam.zoneId, dt);
    if (H.panel) H.panel.autoUpdate(cam.pos);
    computeShadows();
    fillUBO(ubo.data);
    f.dt = dt; f.time = H.time.real; f.frame = H.time.frame; f.cam = cam; f.camPos = cam.pos;
    f.width = R.width; f.height = R.height; f.zone = cam.zone; f.zoneId = cam.zoneId; f.Q = H.Q;
    f.hdr = R.hdr; f.hdrColor = R.hdrColor; f.hdrDepth = R.hdrDepth; f.sceneColorCopy = R.sceneColorCopy; f.sceneDepthCopy = R.sceneDepthCopy;
    const mods = H.modules;

    // Note: 0) preDraw hooks see the camera Frame UBO (e.g. the sky's env cube refresh); they bind their own FBO and state.
    H.gl.gpuTime.mark('prepare');
    H.gl.uboUpload(ubo, 0);
    f.pass = 'prepare'; f.cascade = -1; f.planes = cam.planes; f.shadowVP = null;
    for (let k = 0; k < mods.length; k++) if (mods[k].preDraw) callHook(mods[k], 'preDraw', f);

    // Note: 1) shadow cascades.
    H.gl.gpuTime.mark('shadow');
    bindShadowUnits(false);
    for (let i = 0; i < shadow.active; i++) {
      const u = uboShadow[i];
      u.data.set(ubo.data);
      u.data.set(shadow.vp[i], OFF.viewProj);
      u.data[OFF.params + 2] = 2;
      H.gl.uboUpload(u, 0);
      stateShadow(i);
      gl.clearDepth(1);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      f.pass = 'shadow'; f.cascade = i; f.planes = shadow.planes[i]; f.shadowVP = shadow.vp[i];
      drawStatics(true, shadow.planes[i]);
      drawDynamics(true, shadow.planes[i]);
      for (let k = 0; k < mods.length; k++) if (mods[k].drawShadow) { stateShadow(i); callHook(mods[k], 'drawShadow', f, i); }
    }

    // Note: 2) opaque HDR pass.
    H.gl.gpuTime.mark('statics');
    H.gl.uboUpload(ubo, 0);
    bindShadowUnits(true);
    bindSceneCopies();
    stateOpaque();
    gl.clearColor(R.clearColor[0], R.clearColor[1], R.clearColor[2], R.clearColor[3]);
    gl.clearDepth(H.gl.reversedZ ? 0 : 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    f.pass = 'opaque'; f.cascade = -1; f.planes = cam.planes; f.shadowVP = null;
    R.stats.staticsDrawn = drawStatics(false, cam.planes);
    drawDynamics(false, cam.planes);
    if (DEBUG_GL && (R.stats.frames % 120) === 0) H.gl.checkError('opaque statics/dynamics');
    H.gl.gpuTime.mark('modules');
    for (let k = 0; k < mods.length; k++) if (mods[k].drawOpaque) { stateOpaque(); callHook(mods[k], 'drawOpaque', f); }
    f.pass = 'sky';
    H.gl.gpuTime.mark('sky');
    for (let k = 0; k < mods.length; k++) if (mods[k].drawSky) { stateSky(); callHook(mods[k], 'drawSky', f); }

    // Note: 3) copies for refraction / soft particles.
    H.gl.gpuTime.mark('copy');
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, R.hdr.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, R.copyFBO.fb);
    gl.blitFramebuffer(0, 0, R.width, R.height, 0, 0, R.width, R.height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);

    // Note: 4) transparent pass in ascending transparentOrder.
    if (sortedVersion !== mods.length || !sortedTransparent) {
      sortedTransparent = mods.filter((m) => m.drawTransparent).sort((a, b) => (a.transparentOrder || 50) - (b.transparentOrder || 50));
      sortedVersion = mods.length;
    }
    f.pass = 'transparent';
    H.gl.gpuTime.mark('transp');
    for (let k = 0; k < sortedTransparent.length; k++) { stateTransparent(); callHook(sortedTransparent[k], 'drawTransparent', f); }

    // Note: 5) post to the canvas.
    f.pass = 'post';
    H.gl.gpuTime.mark('post');
    statePost();
    let posted = false;
    if (H.post && typeof H.post.run === 'function') {
      try { H.post.run(f, R.hdrColor, R.hdrDepth); posted = true; } catch (e) { H.error('post.run', e); }
    }
    if (!posted) R.fallbackPost();
    gl.bindVertexArray(null);
    H.gl.gpuTime.endFrame();

    R.stats.drawCalls = H.gl.stats.drawCalls;
    R.stats.tris = H.gl.stats.tris;
    R.stats.cpuMs = performance.now() - t0;
    R.stats.renderScale = R.renderScale;
    R.stats.width = R.width;
    R.stats.height = R.height;
    R.stats.statics = R.statics.length;
    R.stats.frames++;
  };

  let fbProg = null;
  R.fallbackPost = () => {
    if (!fbProg) {
      fbProg = H.gl.program('core-fallback-post', '#include FULLSCREEN_VS', `
#include COMMON
#include TONEMAP
uniform sampler2D uHdr;
in vec2 vUv;
out vec4 o;
void main() { o = vec4(tonemap(texture(uHdr, vUv).rgb, exposureValue()), 1.0); }`);
    }
    if (!fbProg) return;
    statePost();
    fbProg.use();
    fbProg.tex('uHdr', R.hdrColor, 0);
    H.gl.drawFullscreen();
  };

  // Note: full frame: simulation update then draw.
  let dynT = 0, dynSlow = 0, dynFast = 0;
  R.frame = (dt) => {
    R.update(dt);
    R.draw(dt);
    const ms = dt * 1000;
    R.stats.frameMs = R.stats.frameMs * 0.92 + ms * 0.08;
    R.stats.fps = 1000 / Math.max(1, R.stats.frameMs);
    if (R.dynamicResolution && !H.app.manual) {
      dynT += dt;
      if (ms > 16) { dynSlow += dt; dynFast = 0; } else if (ms < 11) { dynFast += dt; dynSlow = Math.max(0, dynSlow - dt); } else { dynSlow = Math.max(0, dynSlow - dt * 0.5); dynFast = 0; }
      if (dynSlow > 2 && R.renderScale > 0.3 + 1e-6) { R.renderScale = Math.max(0.3, +(R.renderScale - 0.1).toFixed(2)); dynSlow = 0; R.resize(true); }
      else if (dynFast > 5 && R.renderScale < H.Q.renderScale - 1e-6) { R.renderScale = Math.min(H.Q.renderScale, +(R.renderScale + 0.1).toFixed(2)); dynFast = 0; R.resize(true); }
    }
  };

  R.setQuality = (name) => {
    H.applyQualityPreset(name);
    R.renderScale = H.Q.renderScale;
    R.setupShadows();
    R.resize(true);
    H.events.emit('quality', { name: H.Q.name, Q: H.Q });
  };
  return R;
})();
H.setQuality = (name) => H.render.setQuality(name);
} catch (e) { __halcyonFileError("09-render.js", e); } }
