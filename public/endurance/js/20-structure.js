'use strict';
/* ==== 20-structure.js ==== */
window.__halcyonFile = "20-structure.js";
{ try {
// Note: STRUCTURE module: ring hull, glass vault (ribs, mullions, cell grid, sun louvers), pressure gates, towers, spokes, corridors, hub shell and caps, sunline, mirrors, despun spindle and reactor boom; owns the real H.glass.

// Note: 16 ring mirror strip: brilliant glare seen from the deck by interior day, polished segments with a sun glint from outside.
H.mat.addPattern(16, `
  vec3 V = normalize(uCamPos.xyz - wp);
  float f = fract(thetaOf(wp) * 600.0 / TAU);
  float seam = smoothstep(0.0, 0.01, f) * smoothstep(1.0, 0.99, f);
  s.albedo = vec3(0.9, 0.92, 0.94) * mix(0.12, 1.0, seam);
  s.metal = 1.0;
  s.rough = 0.06;
  float inRing = camZone() == ZONE_RING ? 1.0 : 0.0;
  float glint = pow(max(dot(reflect(-V, n), uSunDir.xyz), 0.0), 300.0);
  s.emissive = (vec3(1.0, 0.96, 0.88) * SUN_S * 1.6 * interiorDaylight() * inRing + uSunColor.rgb * glint * 4.0 * (1.0 - inRing)) * seam;
`);
// Note: 17 hull panels with fine panel lines (tube coordinates on the ring, surfUV elsewhere).
H.mat.addPattern(17, `
  vec2 uv = length(wp.xz) > 1600.0 ? str_tubeUV(wp) / vec2(2.4, 1.6) : surfUV(wp, n, 2.0);
  float k = patternFade(uv);
  vec2 g = abs(fract(uv) - 0.5);
  float line = smoothstep(0.465, 0.495, max(g.x, g.y));
  float h = hash12(floor(uv));
  s.albedo *= mix(1.0, (0.94 + 0.09 * h) * (1.0 - 0.5 * line), k);
  s.rough = clamp(s.rough + (h - 0.5) * 0.12 * k, 0.08, 1.0);
`, `vec2 str_tubeUV(vec3 p) { float d = length(p.xz) - R_TUBE; return vec2(thetaOf(p) * R_TUBE, atan(p.y, d) * TUBE_R); }`);
// Note: 18 window strip: dark glass by day, a random share of windows lit at night.
H.mat.addPattern(18, `
  float rho = length(wp.xz);
  vec2 uv = rho > 1600.0 ? str_tubeUV(wp) / vec2(2.2, 1.0) : vec2(rho / 2.2, 0.0);
  float k = patternFade(uv);
  float fx = fract(uv.x);
  float win = mix(0.64, step(0.18, fx) * step(fx, 0.82), k);
  float lit = step(0.3, hash12(vec2(floor(uv.x), floor(wp.y * 0.2))));
  s.albedo = mix(s.albedo, vec3(0.03, 0.045, 0.06), win);
  s.metal = 0.1;
  s.rough = mix(s.rough, 0.08, win);
  s.emissive = vec3(1.0, 0.78, 0.52) * 5.0 * win * mix(0.7, lit, k) * artificialLevel(wp);
`);
// Note: 19 photovoltaic cells.
H.mat.addPattern(19, `
  vec2 uv = vec2(thetaOf(wp) * length(wp.xz), wp.y / 0.6);
  float k = patternFade(uv);
  vec2 g = abs(fract(uv) - 0.5);
  float line = smoothstep(0.43, 0.49, max(g.x, g.y));
  s.albedo = mix(vec3(0.025, 0.04, 0.1), vec3(0.55), line * k * 0.5 + (1.0 - k) * 0.08);
  s.metal = 0.3;
  s.rough = 0.22;
`);
// Note: 20 navigation light: blinks from time with a per-light phase.
H.mat.addPattern(20, `
  float ph = hash13(floor(wp * 0.5));
  float blink = step(0.8, fract(timeSec() * 0.55 + ph)) + 0.1;
  s.emissive = s.albedo * 30.0 * blink;
`);
// Note: 21 yellow/black hazard stripes.
H.mat.addPattern(21, `
  vec2 uv = surfUV(wp, n, 0.5);
  float k = patternFade(uv);
  float st = step(0.5, fract((uv.x + uv.y) * 0.5));
  s.albedo = mix(vec3(0.3, 0.22, 0.02), mix(vec3(0.02), vec3(0.85, 0.6, 0.03), st), k);
`);
// Note: 22 sunline: soft warm glow by interior day, dim blue at night, slow shimmer.
H.mat.addPattern(22, `
  float sh = 0.92 + 0.08 * sin(timeSec() * 0.6 + wp.y * 0.04);
  s.albedo = vec3(0.02);
  s.emissive = mix(vec3(0.16, 0.28, 0.8) * 0.5, vec3(1.0, 0.95, 0.85) * 3.0, interiorDaylight()) * sh;
`);
// Note: 23 exterior sun mirror (polar dish, primary mirror): polished metal with a sharp sun glint.
H.mat.addPattern(23, `
  vec3 V = normalize(uCamPos.xyz - wp);
  float glint = pow(max(dot(reflect(-V, n), uSunDir.xyz), 0.0), 900.0);
  s.albedo = vec3(0.92);
  s.metal = 1.0;
  s.rough = 0.05;
  s.emissive = uSunColor.rgb * glint * 6.0;
`);
// Note: 25 radiator panel with coolant channels: white coating with a satin sheen, light bounced off hull and planet (edge-on panels stay readable), faint heat tint in eclipse.
H.mat.addPattern(25, `
  vec2 uv = surfUV(wp, n, 0.4);
  float k = patternFade(uv);
  vec2 uvL = uv * (0.4 / 6.0);
  float kL = patternFade(uvL);
  vec2 gL = abs(fract(uvL) - 0.5);
  float l = smoothstep(0.35, 0.5, abs(fract(uv.x) - 0.5));
  s.albedo *= mix(1.0, 0.72 + 0.35 * l, k) * (1.0 - 0.3 * kL * smoothstep(0.47, 0.495, max(gL.x, gL.y)));
  s.rough = 0.3;
  s.metal = 0.25;
  s.emissive += s.albedo * vec3(0.07, 0.078, 0.09) * SUN_S * (0.3 + 0.7 * sunVisibility());
  s.emissive += vec3(1.0, 0.3, 0.1) * (0.06 + 0.14 * l * k) * nightLevel();
`);

H.glass = (() => {
  const C = H.C;
  const items = [];
  let prog = null, ready = false;
  const AQUA = [0.72, 0.92, 0.9];
  const VS = `
#include DEPTH_VS
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 6) in vec2 aUV;
layout(location = 7) in float aExtra;
uniform mat4 uModel;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUV;
out float vLouver;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorld = wp.xyz;
  vNormal = mat3(uModel) * aNormal;
  vUV = aUV;
  vLouver = aExtra;
  gl_Position = toClip(wp.xyz - uCamPos.xyz);
}`;
  const FS = `
#include DEPTH_FS
#include LIGHTING
uniform vec3 uTint;
uniform float uOpacity;
uniform int uZone;
uniform vec4 uGrid;
uniform vec2 uMajorW;
uniform float uAqua;
uniform float uOutward;
uniform vec3 uGlow;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUV;
in float vLouver;
out vec4 outColor;
float str_lineCov(float x, float w, float fw) {
  fw = max(fw, 1e-5);
  float d = abs(fract(x + 0.5) - 0.5);
  float c = 1.0 - smoothstep(0.5 * w - 0.5 * fw, 0.5 * w + 0.5 * fw + 1e-5, d);
  return mix(c, min(w, 1.0), smoothstep(0.3, 1.0, fw));
}
vec3 str_litMetal(vec3 alb, vec3 n, vec3 wp, int zone) {
  vec3 L = zoneLightDir(zone, wp);
  return alb * (ambientHemi(zone, n, wp) + zoneLightColor(zone) * max(dot(n, L), 0.0) + extraLights(wp, n, zone));
}
void main() {
  vec3 V = normalize(uCamPos.xyz - vWorld);
  vec3 ng = normalize(vNormal);
  float facing = dot(ng, V);
  vec3 n = facing < 0.0 ? -ng : ng;
  float ndv = max(dot(n, V), 0.0);
  if (uGlow.x + uGlow.y + uGlow.z > 0.0) {
    float tip = clamp(vUV.y, 0.0, 1.0);
    outColor = vec4(uGlow * pow(ndv, 1.5) * (1.0 - tip) * (1.0 - tip), 0.0);
    writeDepth();
    return;
  }
  bool outside = uOutward > 0.5 ? facing > 0.0 : camZone() != uZone;
  int sideZone = outside ? ZONE_EXTERIOR : uZone;
  float t = timeSec();
  float nightIn = outside ? 0.0 : artificialLevel(vWorld) * (1.0 - interiorDaylight());
  float F0 = 0.04 + 0.06 * nightIn;
  float fr = F0 + (1.0 - F0) * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, n);
  vec3 refl = envRadiance(R, vWorld, 0.03, sideZone);
  // Note: seen from inside an enclosed room, glass reflects the room, not the daylit hall.
  float gim = outside ? 0.0 : interiorMask(uCamPos.xyz, uZone);
  refl = mix(refl, ambientHemi(uZone, R, vWorld) * 0.6, gim);
  if (!outside) refl += ambientHemi(uZone, R, vWorld) * 2.5 * nightIn;
  vec3 tint = srgbToLinear(uTint);
  // Note: absorption grows with the path length at grazing angles.
  float aBody = clamp(uOpacity * min(1.0 / max(ndv, 0.08), 6.0), 0.0, 0.6);
  vec3 bodyLight = ambientHemi(sideZone, n, vWorld) + zoneLightColor(uZone) * (0.08 * (1.0 - gim));
  vec3 body = tint * bodyLight;
  if (uAqua > 0.5) {
    vec2 q = vWorld.xz * 0.21 + vWorld.y * 0.13;
    float sh = abs(snoise2(q + vec2(t * 0.05, -t * 0.04)) + 0.5 * snoise2(q * 1.9 - vec2(t * 0.07, t * 0.03)));
    float c = pow(1.0 - clamp(sh, 0.0, 1.0), 6.0);
    body = body * vec3(0.72, 1.0, 0.94) + vec3(0.25, 0.8, 0.72) * c * (bodyLight * 0.6 + zoneLightColor(uZone) * 0.02);
    aBody += 0.015 + 0.02 * c;
  }
  float dirt = vnoise3(vWorld * 0.9) * 0.6 + vnoise2(vec2(vUV.x * 3.0 + vWorld.x * 0.3, vUV.y * 0.25 + vWorld.y * 0.05)) * 0.4;
  dirt = smoothstep(0.55, 1.0, dirt) * 0.05;
  vec3 col = body * aBody + refl * fr + vec3(0.25, 0.23, 0.2) * bodyLight * dirt;
  float a = clamp(aBody + fr * 0.9 + dirt, 0.0, 1.0);
  if (uGrid.x > 0.0) {
    vec2 uv = vUV;
    vec2 fw = fwidth(uv);
    float fwm = max(max(fw.x, fw.y), 1e-5);
    vec2 q = abs(fract(uv) - 0.5);
    float r = uGrid.y;
    vec2 e = q - (0.5 - 0.5 * uGrid.x - r);
    float sd = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0) - r;
    float cov = smoothstep(-fwm, fwm, sd);
    cov = mix(cov, min(2.0 * uGrid.x, 1.0), smoothstep(0.25, 0.9, fwm));
    if (uGrid.z > 0.0) cov = max(cov, str_lineCov(uv.x / uGrid.z, uMajorW.x / uGrid.z, fw.x / uGrid.z));
    if (uGrid.w > 0.0) cov = max(cov, str_lineCov(uv.y / uGrid.w, uMajorW.y / uGrid.w, fw.y / uGrid.w));
    // Note: bright sheen along the frame edges.
    float sheen = (1.0 - smoothstep(0.0, 0.05, abs(sd))) * (1.0 - smoothstep(0.1, 0.4, fwm));
    col += refl * fr * sheen * 1.5;
    if (cov > 0.002) {
      vec3 fc = str_litMetal(vec3(0.5, 0.52, 0.54), n, vWorld, sideZone) + refl * 0.2;
      col = mix(col, fc, cov);
      a = cov + a * (1.0 - cov);
    }
  }
  if (vLouver > 0.5) {
    vec3 rd = -V;
    float tanD, x;
    vec3 fn;
    if (vLouver < 1.5) {
      // Note: longitudinal fins tilted 31 deg toward -Y; transmission from their depth/pitch ratio.
      vec3 up = upAt(vWorld);
      vec3 F = up * 0.8572 - vec3(0.0, 0.5150, 0.0);
      fn = up * 0.5150 + vec3(0.0, 0.8572, 0.0);
      tanD = abs(dot(rd, fn)) / max(abs(dot(rd, F)), 1e-3);
      x = atan(vWorld.y, length(vWorld.xz) - R_TUBE) * TUBE_R / LOUVER_PITCH;
    } else {
      // Note: concentric axial fins on the +Y cap pass near-axial light only.
      fn = normalize(vec3(vWorld.x, 0.0, vWorld.z) + vec3(1e-4, 0.0, 0.0));
      tanD = abs(dot(rd, fn)) / max(abs(rd.y), 1e-3);
      x = length(vWorld.xz) / LOUVER_PITCH;
    }
    float T = clamp(1.0 - LOUVER_K * tanD, 0.0, 1.0);
    float fwx = max(fwidth(x), 1e-5);
    float edge = str_lineCov(x, 0.07, fwx) * (vLouver < 1.5 ? 1.0 : 0.3);
    float cl = max((1.0 - T) * 0.62, edge * 0.85);
    if (dot(fn, V) < 0.0) fn = -fn;
    // Note: each fin face darkens toward its back edge (blind look), averaged when the fins get subpixel.
    float grad = mix(mix(1.0, 0.4, fract(x)), 0.7, smoothstep(0.15, 0.6, fwx));
    vec3 finC = str_litMetal(vec3(0.62, 0.64, 0.64) * mix(grad, 1.3, edge), fn, vWorld, sideZone);
    if (outside) { col += (1.0 - a) * finC * cl; a += (1.0 - a) * cl; }
    else { col = finC * cl + col * (1.0 - cl); a = cl + a * (1.0 - cl); }
  }
  if (a > 1e-4) col = applyFog(col / a, vWorld, uZone) * a;
  outColor = vec4(col, a);
  writeDepth();
}`;
  function computeNormals(pos) {
    const n = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 9) {
      const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2];
      const bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2];
      let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
      const l = Math.hypot(x, y, z) || 1;
      x /= l; y /= l; z /= l;
      for (let k = 0; k < 3; k++) { n[i + k * 3] = x; n[i + k * 3 + 1] = y; n[i + k * 3 + 2] = z; }
    }
    return n;
  }
  function boundsOf(pos) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < pos.length; i += 3) {
      x0 = Math.min(x0, pos[i]); x1 = Math.max(x1, pos[i]);
      y0 = Math.min(y0, pos[i + 1]); y1 = Math.max(y1, pos[i + 1]);
      z0 = Math.min(z0, pos[i + 2]); z1 = Math.max(z1, pos[i + 2]);
    }
    return { c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], r: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 };
  }
  function upload(it) {
    const gl = H.gl.ctx;
    const n = it.positions.length / 3;
    const inter = new Float32Array(n * 9);
    const P = it.positions, N = it.normals, U = it.frameUV, L = it.louver;
    for (let i = 0; i < n; i++) {
      const o = i * 9;
      inter[o] = P[i * 3]; inter[o + 1] = P[i * 3 + 1]; inter[o + 2] = P[i * 3 + 2];
      inter[o + 3] = N[i * 3]; inter[o + 4] = N[i * 3 + 1]; inter[o + 5] = N[i * 3 + 2];
      if (U) { inter[o + 6] = U[i * 2]; inter[o + 7] = U[i * 2 + 1]; }
      inter[o + 8] = typeof L === 'number' ? L : L ? L[i] : 0;
    }
    const vbo = H.gl.buffer(inter);
    it.vao = H.gl.vao((g) => {
      g.bindBuffer(g.ARRAY_BUFFER, vbo);
      g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 36, 0);
      g.enableVertexAttribArray(1); g.vertexAttribPointer(1, 3, g.FLOAT, false, 36, 12);
      g.enableVertexAttribArray(6); g.vertexAttribPointer(6, 2, g.FLOAT, false, 36, 24);
      g.enableVertexAttribArray(7); g.vertexAttribPointer(7, 1, g.FLOAT, false, 36, 32);
    });
    it.vbo = vbo;
    it.count = n;
    it.mesh = { vao: it.vao, count: n, indexType: 0, mode: gl.TRIANGLES, instanceCount: 0 };
    // Note: CPU copies are no longer needed once uploaded.
    it.positions = it.normals = it.frameUV = null;
    if (typeof it.louver !== 'number') it.louver = null;
  }
  const tmpC = [0, 0, 0];
  const order = [];
  const byDist = (a, b) => b._d - a._d;
  const isAqua = (t) => Math.abs(t[0] - AQUA[0]) + Math.abs(t[1] - AQUA[1]) + Math.abs(t[2] - AQUA[2]) < 0.03;
  return {
    items,
    AQUA,
    // Note: options beyond the stub API: grid {line, radius, major:[u,v], majorW:[u,v]} (frameUV in cell units), louver (0 none, 1 ring fins, 2 cap fins; number or per-vertex array), aqua, outward (normals point to the exterior), glow [r,g,b] (additive, frameUV.y 0 root .. 1 tip).
    add(o) {
      if (!o || !o.positions || o.positions.length % 9) { H.error('glass.add: positions must be whole triangles'); return null; }
      const tint = o.tint || [0.86, 0.94, 0.96];
      const g = o.grid || null;
      const it = {
        positions: o.positions, normals: o.normals || computeNormals(o.positions), bounds: o.bounds || boundsOf(o.positions),
        tint, opacity: o.opacity === undefined ? 0.07 : o.opacity, zone: o.zone === undefined ? 1 : o.zone,
        frameUV: o.frameUV || null, louver: o.louver || 0, dynamicModel: o.dynamicModel || null,
        grid: g ? [g.line || 0.03, g.radius || 0, (g.major && g.major[0]) || 0, (g.major && g.major[1]) || 0] : [0, 0, 0, 0],
        majorW: g && g.majorW ? g.majorW : [0, 0],
        aqua: o.aqua === undefined ? isAqua(tint) : !!o.aqua, outward: !!o.outward, glow: o.glow || [0, 0, 0],
        visible: true, vao: null, count: 0, _d: 0, _model: null,
      };
      if (!it.frameUV) it.grid[0] = 0;
      it.remove = () => { const i = items.indexOf(it); if (i >= 0) items.splice(i, 1); };
      items.push(it);
      if (ready) upload(it);
      return it;
    },
    _init() {
      prog = H.gl.program('structure-glass', VS, FS, { LOUVER_PITCH: C.LOUVER.pitch.toFixed(4), LOUVER_K: (C.LOUVER.depth / C.LOUVER.pitch).toFixed(4) });
    },
    _lateInit() { for (const it of items) if (!it.vao) upload(it); ready = true; },
    _draw() {
      if (!prog) return;
      const cam = H.camera;
      order.length = 0;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!it.visible || !it.vao) continue;
        let c = it.bounds.c;
        const r = it.bounds.r;
        let model = null;
        if (it.dynamicModel) { model = it.dynamicModel(); if (!model) continue; H.m4.transformPoint(tmpC, model, c); c = tmpC; }
        if (!cam.isVisible(c, r)) continue;
        it._d = cam.distanceTo(c);
        it._model = model;
        order.push(it);
      }
      order.sort(byDist);
      prog.use();
      for (let i = 0; i < order.length; i++) {
        const it = order[i];
        prog.setMat4('uModel', it._model || H.mat.IDENTITY);
        prog.set3f('uTint', it.tint[0], it.tint[1], it.tint[2]);
        prog.set1f('uOpacity', it.opacity);
        prog.set1i('uZone', it.zone);
        prog.set4f('uGrid', it.grid[0], it.grid[1], it.grid[2], it.grid[3]);
        prog.set2f('uMajorW', it.majorW[0], it.majorW[1]);
        prog.set1f('uAqua', it.aqua ? 1 : 0);
        prog.set1f('uOutward', it.outward ? 1 : 0);
        prog.set3f('uGlow', it.glow[0], it.glow[1], it.glow[2]);
        H.render.drawMesh(it.mesh);
      }
    },
  };
})();

(() => {
  const C = H.C, geo = H.geo, v3 = H.v3, m4 = H.m4, TAU = C.TAU;
  const Z_EXT = 0, Z_RING = 1, Z_GARDEN = 2, Z_SPOKE = 3;
  const F_NIGHT = H.mat.FLAG.NIGHT_EMISSIVE;
  const AQUA = H.glass.AQUA;
  const PHI_D = Math.acos(-20 / C.TUBE_R), PHI_SPAN = TAU - 2 * PHI_D, NPANEL = 20, LOUVER_PANELS = 12;
  const PANEL = PHI_SPAN / NPANEL;
  const RIB = C.RIB_DTHETA, CH = C.CHUNK_DTHETA;
  const GATE_SET = new Set(C.GATE_CHUNKS);
  const P = { MIRROR: 16, HULL: 17, WINDOW: 18, PV: 19, NAV: 20, HAZARD: 21, SUNLINE: 22, SUNMIRROR: 23, RADIATOR: 25 };
  const LOD = { near: 350, mid: 900, rib1: 700 };
  const VAULT_GRID = { line: 0.025, radius: 0.1, major: [6, 3], majorW: [0.25, 0.11] };

  // ---------- helpers ----------
  function tubePoint(theta, phi, off, out) {
    const r = C.TUBE_R + off;
    return geo.cyl(theta, r * Math.sin(phi), C.R_TUBE + r * Math.cos(phi), out || [0, 0, 0]);
  }
  function tubeN(theta, phi) { const cp = Math.cos(phi); return [Math.cos(theta) * cp, Math.sin(phi), Math.sin(theta) * cp]; }
  function tubeTphi(theta, phi) { const sp = Math.sin(phi); return [-Math.cos(theta) * sp, Math.cos(phi), -Math.sin(theta) * sp]; }
  const tangent = (theta) => [-Math.sin(theta), 0, Math.cos(theta)];
  const upOf = (theta) => [-Math.cos(theta), 0, -Math.sin(theta)];
  const glassY = (h) => Math.sqrt(C.TUBE_R * C.TUBE_R - (20 + h) * (20 + h));
  // Note: closed polygon with every corner doubled, so sweeps get flat faces.
  function dup(poly) { const o = []; for (let i = 0; i < poly.length; i++) o.push(poly[i], poly[(i + 1) % poly.length]); return o; }
  const rectP = (x0, x1, y0, y1) => dup([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
  const octP = (r) => { const o = []; for (let i = 0; i < 8; i++) o.push([Math.cos(i * TAU / 8) * r, Math.sin(i * TAU / 8) * r]); return o; };
  const IBEAM = dup([[-0.25, -0.8], [0.25, -0.8], [0.25, -0.73], [0.04, -0.73], [0.04, -0.07], [0.25, -0.07], [0.25, 0], [-0.25, 0], [-0.25, -0.07], [-0.04, -0.07], [-0.04, -0.73], [-0.25, -0.73]]);

  function sweepRuns(mb, prof, frames, keep, closePath) {
    let run = [];
    for (const f of frames) {
      if (keep && !keep(f.p)) { if (run.length > 1) mb.sweep(prof, run, { closeProfile: true }); run = []; continue; }
      run.push(f);
    }
    if (run.length > 1) mb.sweep(prof, run, { closeProfile: true, closePath: !!closePath && run.length === frames.length });
  }
  // Note: profile [x toward decreasing phi, y outward] swept along +theta at tube angle phi.
  function tubeLong(mb, prof, t0, t1, n, phi, off, keep) {
    const fr = [];
    for (let k = 0; k <= n; k++) {
      const th = t0 + (t1 - t0) * k / n, tp = tubeTphi(th, phi);
      fr.push({ p: tubePoint(th, phi, off), x: [-tp[0], -tp[1], -tp[2]], y: tubeN(th, phi) });
    }
    sweepRuns(mb, prof, fr, keep);
  }
  // Note: profile [x along +t, y outward] swept along +phi at azimuth theta (an arch).
  function tubeArch(mb, prof, th, phi0, phi1, n, off, keep) {
    const t = tangent(th), fr = [];
    for (let k = 0; k <= n; k++) { const phi = phi0 + (phi1 - phi0) * k / n; fr.push({ p: tubePoint(th, phi, off), x: t, y: tubeN(th, phi) }); }
    sweepRuns(mb, prof, fr, keep);
  }
  // Note: profile [y, h] in the deck plane swept along +theta.
  function deckLong(mb, prof, t0, t1, n, closed) {
    const fr = [];
    for (let k = 0; k <= n; k++) { const th = t0 + (t1 - t0) * k / n; fr.push({ p: geo.cyl(th, 0, C.R_FLOOR), x: [0, 1, 0], y: upOf(th) }); }
    mb.sweep(prof, fr, { closeProfile: closed !== false });
  }
  function basisY(pos, yAxis) {
    const Y = v3.normalize([0, 0, 0], yAxis);
    const ref = Math.abs(Y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const X = v3.normalize([0, 0, 0], v3.cross([0, 0, 0], ref, Y));
    const Z = v3.cross([0, 0, 0], X, Y);
    return m4.fromBasis(m4.create(), X, Y, Z, pos);
  }
  function withM(mb, m, fn) { mb.pushTransform(m); fn(); mb.popTransform(); }
  const withY = (mb, pos, yAxis, fn) => withM(mb, basisY(pos, yAxis), fn);
  function quadN(mb, a, b, c, d, hint) {
    const n = v3.cross([0, 0, 0], v3.sub([0, 0, 0], b, a), v3.sub([0, 0, 0], c, a));
    if (v3.dot(n, hint) < 0) mb.quad(d, c, b, a); else mb.quad(a, b, c, d);
  }
  function triN(mb, a, b, c, hint) {
    const n = v3.cross([0, 0, 0], v3.sub([0, 0, 0], b, a), v3.sub([0, 0, 0], c, a));
    if (v3.dot(n, hint) < 0) mb.tri(a, c, b); else mb.tri(a, b, c);
  }
  // Note: box between two points with a given cross-section (w along side, h along upHint).
  function beam(mb, a, b, w, h, upHint) {
    const X = v3.sub([0, 0, 0], b, a), len = v3.len(X);
    if (len < 1e-4) return;
    v3.scale(X, X, 1 / len);
    let Z = v3.cross([0, 0, 0], X, upHint);
    if (v3.len(Z) < 1e-4) Z = v3.cross([0, 0, 0], X, Math.abs(X[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
    v3.normalize(Z, Z);
    const Y = v3.cross([0, 0, 0], Z, X);
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    mb.box([0, 0, 0], [len / 2, h / 2, w / 2], m4.fromBasis(m4.create(), X, Y, Z, mid));
  }
  // Note: convex polygon [[y, h], ...] in the deck plane at theta, extruded +-hs along t.
  function prism(mb, th, poly, hs, lift) {
    const f = geo.frameAt(th), o = geo.cyl(th, 0, C.R_FLOOR - (lift || 0));
    const Pt = (s, y, h) => [o[0] + f.t[0] * s + f.up[0] * h, o[1] + y, o[2] + f.t[2] * s + f.up[2] * h];
    for (const sg of [-1, 1]) {
      const hint = [f.t[0] * sg, 0, f.t[2] * sg];
      for (let i = 1; i + 1 < poly.length; i++) triN(mb, Pt(sg * hs, poly[0][0], poly[0][1]), Pt(sg * hs, poly[i][0], poly[i][1]), Pt(sg * hs, poly[i + 1][0], poly[i + 1][1]), hint);
    }
    let cy = 0, ch = 0;
    for (const p of poly) { cy += p[0] / poly.length; ch += p[1] / poly.length; }
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      let ny = b[1] - a[1], nh = -(b[0] - a[0]);
      if (ny * ((a[0] + b[0]) / 2 - cy) + nh * ((a[1] + b[1]) / 2 - ch) < 0) { ny = -ny; nh = -nh; }
      const hint = [f.up[0] * nh, ny, f.up[2] * nh];
      quadN(mb, Pt(-hs, a[0], a[1]), Pt(hs, a[0], a[1]), Pt(hs, b[0], b[1]), Pt(-hs, b[0], b[1]), hint);
    }
  }
  function addLods(builders, dists, castShadow) {
    const lods = [];
    let bounds = null;
    for (let k = 0; k < builders.length; k++) {
      if (!builders[k] || !builders[k].indexCount) continue;
      const mesh = builders[k].upload();
      lods.push({ mesh, maxDist: dists[k] });
      if (!bounds || mesh.bounds.r > bounds.r) bounds = mesh.bounds;
    }
    if (!lods.length) return null;
    return H.render.addStatic({ lods, bounds, castShadow: !!castShadow });
  }
  const newB = (n) => new H.MeshBuilder(n || 2048);
  // Note: glass from a list of triangles with per-vertex frameUV and louver values.
  function glassFrom(tris, opts) {
    const n = tris.length;
    const pos = new Float32Array(n * 9), nor = new Float32Array(n * 9), uv = new Float32Array(n * 6), lv = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const t = tris[i];
      const e1 = v3.sub([0, 0, 0], t.p[1], t.p[0]), e2 = v3.sub([0, 0, 0], t.p[2], t.p[0]);
      const nn = v3.normalize([0, 0, 0], v3.cross([0, 0, 0], e1, e2));
      if (v3.dot(nn, t.out) < 0) v3.negate(nn, nn);
      for (let k = 0; k < 3; k++) {
        pos.set(t.p[k], i * 9 + k * 3); nor.set(nn, i * 9 + k * 3);
        uv[i * 6 + k * 2] = t.uv[k][0]; uv[i * 6 + k * 2 + 1] = t.uv[k][1];
        lv[i * 3 + k] = t.l || 0;
      }
    }
    return H.glass.add(Object.assign({ positions: pos, normals: nor, frameUV: uv, louver: lv }, opts));
  }

  // ---------- ribs (instanced, built once at theta = 0) ----------
  // Note: maps a point built at theta = 0 into the instanced local frame (x = t, y = up, z = -Y) around the tube centre.
  const W2L = new Float32Array([0, -1, 0, 0, 0, 0, -1, 0, 1, 0, 0, 0, 0, C.R_TUBE, 0, 1]);
  function ribGeometry(mb, th, detail, keep) {
    mb.setColor(0xc9ccd0, 0.32).setMat(0.85, 0, 2, Z_RING);
    tubeArch(mb, detail ? IBEAM : rectP(-0.25, 0.25, -0.8, 0), th, PHI_D, TAU - PHI_D, detail ? 24 : 12, 0, keep);
    mb.setColor(0xf2e6d4, 0.4).setMat(0, 0.35, 0, Z_RING | F_NIGHT);
    tubeArch(mb, detail ? [[-0.08, -0.806], [0.08, -0.806], [0.08, -0.806], [-0.08, -0.806]] : [[-0.1, -0.806], [0.1, -0.806], [0.1, -0.806], [-0.1, -0.806]], th, PHI_D, TAU - PHI_D, detail ? 24 : 12, 0, keep);
    if (detail) {
      mb.setColor(0x9aa0a6, 0.4).setMat(0.7, 0, 2, Z_RING);
      for (const phi of [PHI_D, TAU - PHI_D]) {
        const p = tubePoint(th, phi, -0.4);
        mb.box([0, 0, 0], [0.45, 0.12, 0.6], m4.fromBasis(m4.create(), tangent(th), upOf(th), [0, -1, 0], p));
      }
    }
  }
  let ribMesh0 = null, ribMesh1 = null;
  function buildRibMeshes() {
    const a = newB(1024), b = newB(512);
    a.pushTransform(W2L); ribGeometry(a, 0, true); a.popTransform();
    b.pushTransform(W2L); ribGeometry(b, 0, false); b.popTransform();
    ribMesh0 = a.upload(); ribMesh1 = b.upload();
  }

  // ---------- ring chunks ----------
  function buildHull(mb, t0, lod) {
    const nu = lod === 2 ? 2 : 6;
    const band = (pa, pb, nv, color, rough, metal, pat) => {
      mb.setColor(color, rough).setMat(metal, 0, pat, Z_EXT);
      mb.surface(nu, nv, (u, v, o) => tubePoint(t0 + u * CH, pa + v * (pb - pa), 0, o), { flip: true });
    };
    const fine = lod === 2 ? 0.4 : 1;
    band(-PHI_D, -0.5, Math.ceil(10 * fine), 0xdfe3e7, 0.45, 0.15, P.HULL);
    band(-0.5, -0.06, Math.ceil(3 * fine), 0x1a2233, 0.3, 0.3, P.PV);
    band(-0.06, 0.06, 1, 0x3a3f46, 0.5, 0.2, P.HULL);
    band(0.06, 0.5, Math.ceil(3 * fine), 0x1a2233, 0.3, 0.3, P.PV);
    band(0.5, PHI_D, Math.ceil(10 * fine), 0xdfe3e7, 0.45, 0.15, P.HULL);
    mb.setColor(0xd0d4d8, 0.4).setMat(0.1, 0, P.WINDOW, Z_EXT);
    const w = 0.9 / C.TUBE_R;
    for (const phi of [-1.62, -1.4, 1.4, 1.62]) mb.surface(nu, 1, (u, v, o) => tubePoint(t0 + u * CH, phi - w / 2 + v * w, 0.04, o), { flip: true });
  }
  function buildMirrorSegs(mb, t0, lod) {
    const RM = C.RING_MIRROR, yN = RM.y[1], yF = RM.y[0], rN = RM.rho[1], rF = RM.rho[0];
    const gap = 0.25 / 1592, n = 6;
    for (let s = 0; s < n; s++) {
      const a = t0 + s * CH / n + gap, b = t0 + (s + 1) * CH / n - gap;
      mb.setColor(0xf4f6f8, 0.05).setMat(1, 0, P.MIRROR, Z_EXT);
      mb.surface(2, 1, (u, v, o) => geo.cyl(a + u * (b - a), yN + v * (yF - yN), rN + v * (rF - rN), o));
      mb.setColor(0x7d848c, 0.5).setMat(0.6, 0, 2, Z_EXT);
      mb.surface(2, 1, (u, v, o) => geo.cyl(a + u * (b - a), yN + v * (yF - yN) + 0.12, rN + v * (rF - rN) - 0.38, o), { flip: true });
      if (lod < 2 && s % 2 === 0) {
        const th = (a + b) / 2;
        mb.setColor(0x8a9097, 0.5).setMat(0.6, 0, 2, Z_EXT);
        mb.tube([geo.cyl(th, (yN + yF) / 2 + 0.1, (rN + rF) / 2 - 0.4), tubePoint(th, -(PHI_D - 0.15), 0.1)], 0.35, 5);
        mb.tube([geo.cyl(th, yF + 0.1, rF - 0.4), tubePoint(th, -(PHI_D - 0.3), 0.1)], 0.25, 5);
      }
    }
  }
  function buildHullDetail(mb, i, t0, th0, lod) {
    const spoke = i % 16 === 0;
    // Note: keel belt along the bottom of the tube.
    mb.setColor(0x2e3238, 0.5).setMat(0.3, 0, 0, Z_EXT);
    tubeLong(mb, rectP(-3, 3, 0, 0.35), t0, t0 + CH, 6, 0, 0);
    // Note: radiator panels edge-on to the sun (normals along +-t).
    if (!spoke) {
      for (let r = Math.ceil(t0 / RIB); r * RIB < t0 + CH - 1e-9; r++) {
        if (r % 4) continue;
        const th = (r + 0.5) * RIB;
        for (const phi of [-0.95, 0.95]) {
          const c = tubePoint(th, phi, 3.3);
          mb.setColor(0xe8ebee, 0.45).setMat(0.2, 0, P.RADIATOR, Z_EXT);
          mb.box([0, 0, 0], [0.12, 3.0, 4.5], m4.fromBasis(m4.create(), tangent(th), tubeN(th, phi), tubeTphi(th, phi), c));
          mb.setColor(0x6b7178, 0.5).setMat(0.6, 0, 2, Z_EXT);
          mb.box([0, 0, 0], [0.2, 0.35, 1.2], m4.fromBasis(m4.create(), tangent(th), tubeN(th, phi), tubeTphi(th, phi), tubePoint(th, phi, 0.3)));
        }
      }
    }
    // Note: antenna clusters.
    if (i % 8 === 4 && lod < 2) {
      mb.setColor(0xb8bdc2, 0.4).setMat(0.7, 0, 2, Z_EXT);
      for (let a = 0; a < 3; a++) {
        const th = th0 + (a - 1) * 2.2 / C.R_OUTER;
        const base = tubePoint(th, 0.9 + a * 0.02, 0);
        withY(mb, base, tubeN(th, 0.9), () => {
          mb.cylinder(0.12, 5 + a * 2.5, 6, { capBottom: false });
          if (a === 1) { mb.setColor(0xe8ebee, 0.3); mb.lathe([[0, 5.2], [0.9, 5.35], [1.8, 5.8]], 12); mb.lathe([[0, 5.2], [0.9, 5.35], [1.8, 5.8]], 12, { flip: true }); mb.setColor(0xb8bdc2, 0.4); }
        });
      }
    }
    // Note: rim thruster pods at the spoke azimuths.
    if (spoke) {
      for (const phi of [-0.72, 0.72]) {
        const c = tubePoint(th0, phi, 1.8), t = tangent(th0), N = tubeN(th0, phi), Tp = tubeTphi(th0, phi);
        mb.setColor(0xe2e5e8, 0.4).setMat(0.2, 0, P.HULL, Z_EXT);
        mb.box([0, 0, 0], [2.6, 1.8, 2.2], m4.fromBasis(m4.create(), t, N, Tp, c));
        if (lod < 2) {
          mb.setColor(0x3c4147, 0.35).setMat(0.8, 0, 2, Z_EXT);
          for (const sg of [-1, 1]) for (const dz of [-1, 1]) {
            const p = [c[0] + t[0] * sg * 2.6 + Tp[0] * dz, c[1] + Tp[1] * dz, c[2] + t[2] * sg * 2.6 + Tp[2] * dz];
            withY(mb, p, [t[0] * sg, 0, t[2] * sg], () => mb.cylinder(0.35, 1.3, 10, { rTop: 0.8, capTop: false }));
          }
        }
      }
    }
    // Note: navigation lights (green +Y, red -Y, amber at the spokes).
    if (i % 4 === 0) {
      for (const [phi, col] of [[PHI_D - 0.04, 0x30ff60], [-(PHI_D - 0.04), 0xff3030]]) {
        mb.setColor(col, 0.5).setMat(0, 0, P.NAV, Z_EXT);
        mb.sphere(0.7, 8, 6, { center: tubePoint(th0, phi, 0.6) });
      }
      if (spoke) { mb.setColor(0xffa020, 0.5).setMat(0, 0, P.NAV, Z_EXT); mb.sphere(0.9, 8, 6, { center: tubePoint(th0, 0, 0.9) }); }
    }
  }
  function buildCurb(A0, A1, t0) {
    for (const mb of [A0, A1]) {
      const n = mb === A0 ? 9 : 4;
      mb.setColor(0xc8ccd0, 0.55).setMat(0.05, 0, 3, Z_RING);
      deckLong(mb, dup([[49.4, 0], [51.3, 0], [50.95, 0.9], [49.4, 0.9]]), t0, t0 + CH, n);
      deckLong(mb, dup([[-51.3, 0], [-49.4, 0], [-49.4, 0.9], [-50.95, 0.9]]), t0, t0 + CH, n);
      // Note: parked debris-shutter housing at the rib feet.
      mb.setColor(0x5d636b, 0.45).setMat(0.3, 0, 0, Z_RING);
      deckLong(mb, dup([[49.8, 0.9], [50.85, 0.9], [50.6, 1.5], [49.8, 1.5]]), t0, t0 + CH, n);
      deckLong(mb, dup([[-50.85, 0.9], [-49.8, 0.9], [-49.8, 1.5], [-50.6, 1.5]]), t0, t0 + CH, n);
    }
    A0.setColor(0xe0b020, 0.5).setMat(0, 0, P.HAZARD, Z_RING);
    deckLong(A0, [[49.38, 0.9], [49.38, 0.72]], t0, t0 + CH, 9, false);
    deckLong(A0, [[-49.38, 0.72], [-49.38, 0.9]], t0, t0 + CH, 9, false);
    A0.setColor(0xb4b9be, 0.3).setMat(0.9, 0, 2, Z_RING);
    for (const y of [49.6, -49.6]) {
      deckLong(A0, octP(0.03).map(([a, b]) => [y + a, 1.14 + b]), t0, t0 + CH, 9);
      for (let k = 0; k < 45; k++) {
        const th = t0 + (k + 0.5) * CH / 45;
        withM(A0, geo.basis(geo.cyl(th, y, C.R_FLOOR), 0), () => A0.cylinder(0.022, 0.26, 5, { y0: 0.88, capBottom: false }));
      }
      // Note: shutter end caps at each rib foot.
      A0.setColor(0xd9661e, 0.5).setMat(0.1, 0, 0, Z_RING);
      for (let r = Math.ceil(t0 / RIB); r * RIB < t0 + CH - 1e-9; r++) {
        withM(A0, geo.basis(geo.cyl(r * RIB, y > 0 ? 50.25 : -50.25, C.R_FLOOR), 0), () => A0.box([0, 1.2, 0], [0.12, 0.32, 0.45]));
      }
      A0.setColor(0xb4b9be, 0.3).setMat(0.9, 0, 2, Z_RING);
    }
  }
  function buildChunkGlass(i, t0, holeR, keep) {
    const nu = holeR > 6 ? 36 : holeR ? 18 : 9, sub = holeR > 6 ? 4 : holeR ? 2 : 1, nv = NPANEL * sub;
    const tris = [];
    const at = (iu, iv) => { const th = t0 + iu * CH / nu, phi = PHI_D + iv * PHI_SPAN / nv; return { p: tubePoint(th, phi, 0), uv: [th / RIB * 6, (phi - PHI_D) / PANEL * 3] }; };
    for (let iv = 0; iv < nv; iv++) {
      const m = Math.floor(iv / sub), lv = m < LOUVER_PANELS ? 1 : 0;
      for (let iu = 0; iu < nu; iu++) {
        const a = at(iu, iv), b = at(iu + 1, iv), c = at(iu + 1, iv + 1), d = at(iu, iv + 1);
        const thc = t0 + (iu + 0.5) * CH / nu, phc = PHI_D + (iv + 0.5) * PHI_SPAN / nv;
        const cen = tubePoint(thc, phc, 0);
        if (keep && !keep(cen)) continue;
        const out = tubeN(thc, phc);
        tris.push({ p: [a.p, b.p, c.p], uv: [a.uv, b.uv, c.uv], out, l: lv }, { p: [a.p, c.p, d.p], uv: [a.uv, c.uv, d.uv], out, l: lv });
      }
    }
    glassFrom(tris, { tint: AQUA, opacity: 0.05, zone: Z_RING, grid: VAULT_GRID, aqua: true, outward: true });
  }
  const crawlers = [];
  function buildChunk(i) {
    const th0 = i * CH, t0 = th0 - CH / 2;
    const spokeK = i % 16 === 0 ? i / 16 : -1, corrK = i % 16 === 8 ? (i - 8) / 16 : -1, gate = GATE_SET.has(i);
    const holeR = spokeK >= 0 ? 14.6 : corrK >= 0 ? 4.7 : 0;
    const tk = tangent(th0);
    const keep = holeR ? (p) => { const s = p[0] * tk[0] + p[2] * tk[2]; return s * s + p[1] * p[1] > holeR * holeR || Math.hypot(p[0], p[2]) > C.CEIL_RHO + 12; } : null;
    const A0 = newB(8192), A1 = newB(4096), A2 = newB(256), E0 = newB(8192), E1 = newB(4096), E2 = newB(2048);
    buildHull(E0, t0, 0); buildHull(E1, t0, 1); buildHull(E2, t0, 2);
    buildMirrorSegs(E0, t0, 0); buildMirrorSegs(E1, t0, 1); buildMirrorSegs(E2, t0, 2);
    buildHullDetail(E0, i, t0, th0, 0); buildHullDetail(E1, i, t0, th0, 1);
    // Note: longitudinal mullions every ~7 deg of arc.
    for (const [mb, n] of [[A0, holeR ? 36 : 9], [A1, holeR ? 18 : 4]]) {
      mb.setColor(0xc2c6ca, 0.35).setMat(0.85, 0, 2, Z_RING);
      for (let m = 1; m < NPANEL; m++) tubeLong(mb, rectP(-0.12, 0.12, -0.35, 0), t0, t0 + CH, n, PHI_D + m * PANEL, 0, keep);
    }
    buildCurb(A0, A1, t0);
    // Note: ribs: instanced in plain chunks, merged (with the spoke or corridor opening cut out) elsewhere.
    const inst = [];
    for (let r = Math.ceil(t0 / RIB - 1e-6); r * RIB < t0 + CH - 1e-6; r++) {
      const th = r * RIB;
      if (gate && Math.abs(th - th0) < 1e-6) continue;
      if (holeR) { ribGeometry(A0, th, true, keep); ribGeometry(A1, th, false, keep); }
      else { const p = geo.cyl(th, 0, C.R_TUBE); inst.push(p[0], p[1], p[2], 0, 1, 0.5, 0); }
      if (r % 4 === 0 && !(holeR > 6 && Math.abs(th - th0) < 2 * RIB)) {
        const h = H.hash(r * 7 + 1), moving = H.hash(r * 13 + 5) < 0.35;
        for (const side of [1, -1]) {
          const phi0 = PHI_D + 0.2 + H.hash(r * 3 + (side > 0 ? 11 : 17)) * (PHI_SPAN - 0.4);
          const amp = moving ? Math.min(0.5, phi0 - PHI_D - 0.15, TAU - PHI_D - 0.15 - phi0) * (0.5 + 0.5 * h) : 0;
          crawlers.push(th, phi0, Math.max(0, amp), 0.012 + 0.02 * h, h * TAU, side, 0);
        }
      }
    }
    if (gate) buildGate(C.GATE_CHUNKS.indexOf(i), th0, A0, A1, A2, E0, E1);
    addLods([A0, A1, A2], [LOD.near, LOD.mid, Infinity], true);
    addLods([E0, E1, E2], [LOD.near, 1500, Infinity], false);
    if (inst.length) {
      const data = new Float32Array(inst);
      const m0 = H.mat.instanced(ribMesh0, data), m1 = H.mat.instanced(ribMesh1, data);
      H.render.addStatic({ lods: [{ mesh: m0, maxDist: LOD.near }, { mesh: m1, maxDist: LOD.rib1 }], bounds: m0.bounds, castShadow: true });
    }
    buildChunkGlass(i, t0, holeR, keep);
  }

  // ---------- pressure gates ----------
  const gateDoors = [];
  const gateEmerg = new Array(C.GATE_TAGS.length).fill(false);
  // Note: gate door lamp states: 0 green (open / auto), 1 amber (moving or blocked), 2 red (sealed / closed), -1 dark (no supply).
  const LAMP_COLS = [0x40ff80, 0xffb020, 0xff3a2a], LAMP_M = m4.create();
  const DOOR_SPANS = [[-47.7, -42.3, 3.2], [-3.9, 3.9, 3.8], [42.3, 47.7, 3.2]];
  // Note: wall furniture beside the main leaf on both faces: the dP gauge disc (lateral gaugeY, radius gaugeR, height gaugeH) and the status panel (lateral panelY, width panelW, centre height panelH); shared with the release-cabinet placement so nothing overlaps.
  // Note: RC17-shots2-1: the status lamp lens (radius r, lateral offset off from the wall plane, centre above the door head by `above`) is part of the kit so the legend plates above the doors stand clear of it (37-routes gateLegends).
  const GATE_KIT = { gaugeY: DOOR_SPANS[1][1] + 0.75, gaugeR: 0.2, gaugeH: 1.55, panelY: 7.2, panelW: 1.6, panelH: 2.1, lamp: { r: 0.12, off: 0.47, above: 0.45 }, spans: DOOR_SPANS };
  // Note: RC-S9: square canvas px, slim header and larger row type for the ten-row unpowered panel.
  const GATE_PANEL = { px: 288, w: GATE_KIT.panelW, headK: 0.7, labelK: 0.44, valueK: 0.52 };
  // Note: G15.4 presence reach = nearRadius + closing speed x GATE_LEAD (m, s): the request chain from the walker to a leaf that clears the lane; the terms are measured parts of that chain, not a literal reach.
  // Note: bridge = presence message out and gate view back (0.1 s each, the matrix lag), tick = one ops controller tick, travel x clear = leaf travel until the lane is free (0.6 s x 0.55), frame = one render frame at 30 fps, slack = reserve.
  const GATE_CHAIN = { bridge: 0.2, travel: 0.6, clear: 0.55, frame: 1 / 30, slack: 0.15 };
  const gateLead = () => GATE_CHAIN.bridge + ((H.ops && H.ops.clock && H.ops.clock.DT) || 0.25) + GATE_CHAIN.travel * GATE_CHAIN.clear + GATE_CHAIN.frame + GATE_CHAIN.slack;
  const GATE_NEAR = 16, GATE_MAX_REACH = 40, LEAF_TRAVEL_INSET = 0.15, JAM_PASS_MARGIN = 0.05;
  let leafMain = null, leafSide = null;
  // Note: gate membranes: the stowed cassette deploys a sheet down the whole arch (drawn in MEM_LEVELS steps); with it deployed the arch is sealed and the door passages are blocked.
  const MEM_LEVELS = 8, gateMem = [];
  let memMeshes = null;
  function buildMembraneMeshes() {
    const r = C.TUBE_R - 0.35, hTop = r - 20, N = 48;
    memMeshes = [];
    for (let k = 1; k <= MEM_LEVELS; k++) {
      const hc = hTop * (1 - k / MEM_LEVELS) + 0.02, yc = Math.sqrt(Math.max(0, r * r - (20 + hc) * (20 + hc)));
      const poly = [[yc, hc]];
      for (let i = 0; i <= N; i++) { const phi = PHI_D + ((TAU - 2 * PHI_D) * i) / N, y = r * Math.sin(phi), h = -20 - r * Math.cos(phi); if (h > hc) poly.push([y, h]); }
      poly.push([-yc, hc]);
      const mb = newB(1024).setColor(0xe6dfd4, 0.55).setMat(0.05, 0, 0, Z_RING);
      prism(mb, 0, poly, 0.03);
      // Note: horizontal fabric seams every 3.5 m and the orange weighted hem.
      mb.setColor(0xc4bcae, 0.6).setMat(0.05, 0, 0, Z_RING);
      for (let hs = hTop - 3.5; hs > hc + 0.6; hs -= 3.5) { const ys = Math.sqrt(Math.max(0, r * r - (20 + hs) * (20 + hs))) - 0.05; prism(mb, 0, [[ys, hs], [ys, hs + 0.08], [-ys, hs + 0.08], [-ys, hs]], 0.035); }
      mb.setColor(0xff7a1a, 0.5).setMat(0, 0, 0, Z_RING);
      prism(mb, 0, [[yc, hc], [yc, hc + 0.3], [-yc, hc + 0.3], [-yc, hc]], 0.04);
      memMeshes.push(mb.upload());
    }
  }
  function addMembrane(gi, th) {
    const gm = { mem: 0, model: m4.fromRotY(m4.create(), -th) };
    gm.model[12] = -Math.sin(th) * 0.9; gm.model[14] = Math.cos(th) * 0.9;
    gateMem[gi] = gm;
    if (!memMeshes) return;
    memMeshes.forEach((mesh, k) => H.render.addDynamic({ mesh, bounds: mesh.bounds, castShadow: false, getModel: () => (gm.mem > 0.02 && Math.min(MEM_LEVELS - 1, Math.floor(gm.mem * MEM_LEVELS - 1e-6)) === k ? gm.model : null) }));
  }
  function buildGate(gi, th, A0, A1, A2, E0, E1) {
    addMembrane(gi, th);
    const hs = 3.6 / C.R_FLOOR, t = tangent(th), k = Math.floor(C.GATE_CHUNKS[gi] / 16);
    const name = 'GATE ' + C.SPOKE_LABELS[k] + (C.GATE_CHUNKS[gi] % 16 === 4 ? '1' : '2');
    // Note: double heavy-rib portal (inside the glass) with an exterior hoop band.
    for (const [mb, n] of [[A0, 24], [A1, 16], [A2, 10]]) {
      mb.setColor(0xe4e7ea, 0.4).setMat(0.3, 0, P.HULL, Z_RING);
      for (const sg of [-1, 1]) tubeArch(mb, rectP(-0.6, 0.6, -2.4, 0.35), th + sg * hs, PHI_D, TAU - PHI_D, n, 0);
    }
    for (const mb of [E0, E1]) {
      mb.setColor(0xd8dce0, 0.45).setMat(0.3, 0, P.HULL, Z_EXT);
      for (const sg of [-1, 1]) tubeArch(mb, rectP(-0.6, 0.6, 0, 0.5), th + sg * hs, -PHI_D, PHI_D, 16, 0);
    }
    // Note: membrane cassette stowed in the arch between the heavy ribs.
    for (const mb of [A0, A1]) {
      mb.setColor(0xb9bfc5, 0.5).setMat(0.4, 0, P.HULL, Z_RING);
      tubeArch(mb, rectP(-3.0, 3.0, -2.2, -0.3), th, Math.PI - 0.5, Math.PI + 0.5, 10, 0);
      mb.setColor(0xff7a1a, 0.5).setMat(0, 0, 0, Z_RING);
      tubeArch(mb, rectP(-3.02, 3.02, -1.5, -1.2), th, Math.PI - 0.49, Math.PI + 0.49, 10, 0);
    }
    // Note: sill (hazard edges, dark composite middle).
    A0.setColor(0x4a5057, 0.6).setMat(0.1, 0, 3, Z_RING);
    A0.surface(4, 8, (u, v, o) => geo.cyl(th + (u * 2 - 1) * (hs - 0.5 / C.R_FLOOR), -50.6 + v * 101.2, C.R_FLOOR - 0.03, o));
    A0.setColor(0xe0b020, 0.5).setMat(0, 0, P.HAZARD, Z_RING);
    for (const sg of [-1, 1]) A0.surface(1, 8, (u, v, o) => geo.cyl(th + sg * (hs - 0.25 / C.R_FLOOR) + (u - 0.5) * 0.5 / C.R_FLOOR, -50.6 + v * 101.2, C.R_FLOOR - 0.03, o));
    // Note: bulkhead with door openings; the outer pieces follow the leaning glass.
    const H7 = 7;
    const walls = [[-3.9, 3.9, 3.8, H7], [42.3, 47.7, 3.2, H7], [-47.7, -42.3, 3.2, H7], [3.9, 42.3, 0, H7], [-42.3, -3.9, 0, H7]];
    for (const mb of [A0, A1]) {
      mb.setColor(0xeef0f2, 0.4).setMat(0.05, 0, 3, Z_RING);
      for (const [a, b, h0, h1] of walls) prism(mb, th, [[a, h0], [b, h0], [b, h1], [a, h1]], 0.4);
      for (const sg of [-1, 1]) {
        const y0 = 47.7, pts = [[y0, 0], [glassY(0) - 0.05, 0], [glassY(3.5) - 0.05, 3.5], [glassY(H7) - 0.05, H7], [y0, H7]];
        prism(mb, th, sg > 0 ? pts : pts.map(([y, h]) => [-y, h]).reverse(), 0.4);
      }
      // Note: dark door surrounds.
      mb.setColor(0x3f454c, 0.45).setMat(0.5, 0, 2, Z_RING);
      for (const [a, b, h] of DOOR_SPANS) {
        prism(mb, th, [[a - 0.25, 0], [a, 0], [a, h], [a - 0.25, h]], 0.46);
        prism(mb, th, [[b, 0], [b + 0.25, 0], [b + 0.25, h], [b, h]], 0.46);
        prism(mb, th, [[a - 0.25, h], [b + 0.25, h], [b + 0.25, h + 0.3], [a - 0.25, h + 0.3]], 0.46);
      }
      mb.setColor(0xe0b020, 0.5).setMat(0, 0, P.HAZARD, Z_RING);
      for (const [a, b, h] of DOOR_SPANS) for (const y of [a - 0.25, b + 0.25]) prism(mb, th, [[y - 0.12, 0], [y + 0.12, 0], [y + 0.12, h], [y - 0.12, h]], 0.5);
      mb.setColor(0xff7a1a, 0.5).setMat(0, 0, 0, Z_RING);
      prism(mb, th, [[-glassY(H7) + 0.1, H7 - 0.4], [glassY(H7) - 0.1, H7 - 0.4], [glassY(H7) - 0.1, H7 - 0.2], [-glassY(H7) + 0.1, H7 - 0.2]], 0.42);
    }
    // Note: status lamps above each door and dP gauges beside them (both faces).
    for (const [a, b, h] of DOOR_SPANS) {
      const yc = (a + b) / 2;
      // Note: lit lamp lenses per state (green / amber / red) as dynamic items over a dark static lens; the lamp shows the door's boundary state from the ops model.
      const lampB = LAMP_COLS.map(() => newB(256));
      for (const sg of [-1, 1]) {
        const f = geo.frameAt(th);
        const at = (y, hh, s) => { const o = geo.cyl(th, y, C.R_FLOOR - hh); return [o[0] + f.t[0] * s, o[1], o[2] + f.t[2] * s]; };
        const nrm = [f.t[0] * sg, 0, f.t[2] * sg];
        A0.setColor(0x1d2226, 0.3).setMat(0.2, 0, 0, Z_RING);
        withY(A0, at(yc, h + GATE_KIT.lamp.above, sg * GATE_KIT.lamp.off), nrm, () => A0.cylinder(0.115, 0.045, 10));
        LAMP_COLS.forEach((col, k) => { const mb = lampB[k]; mb.setColor(col, 0.4).setMat(0, 0.8, 0, Z_RING); withY(mb, at(yc, h + GATE_KIT.lamp.above, sg * GATE_KIT.lamp.off), nrm, () => mb.cylinder(GATE_KIT.lamp.r, 0.05, 10)); });
        const gp = at(b + (GATE_KIT.gaugeY - DOOR_SPANS[1][1]), GATE_KIT.gaugeH, sg * 0.4);
        withY(A0, gp, nrm, () => {
          A0.setColor(0x2b3036, 0.4).setMat(0.6, 0, 2, Z_RING); A0.cylinder(GATE_KIT.gaugeR, 0.06, 16);
          A0.setColor(0xf2f4f5, 0.6).setMat(0, 0.12, 0, Z_RING); A0.cylinder(0.17, 0.08, 16);
          A0.setColor(0xff7a1a, 0.5).setMat(0, 0.3, 0, Z_RING); A0.box([0.05, 0.085, 0.03], [0.1, 0.006, 0.012]);
        });
      }
      // Note: sliding door pair (colliders via H.phys.addDoor); the presence sensor reaches 16 m so the modelled leaves (0.8 s travel, 4 Hz controller) are open before a sprinting walker arrives.
      const w = b - a, di = DOOR_SPANS.findIndex((d) => d[0] === a), id = `structure-gate-${gi}-${di}`;
      const st = { id, gi, di, open: false, amt: 0, lamp: 0, s: th * C.R_FLOOR, yc, w, h };
      gateDoors.push(st);
      lampB.forEach((mb, k) => { const mesh = mb.upload(); H.render.addDynamic({ mesh, bounds: mesh.bounds, castShadow: false, getModel: () => (st.lamp === k ? LAMP_M : null) }); });
      // Note: the collision volume is the two leaves themselves (half gap = inner leaf edge, jammed leaves keep their position); isOpen reads the same gap, so planners agree with the collider: a jammed leaf counts open only when the gap clears the capsule.
      H.phys.addDoor({ id, zone: 'ring', s: th * C.R_FLOOR, y: yc, width: w, thickness: 0.8, height: h, axis: 'y', nearRadius: GATE_NEAR, leadTime: gateLead(), maxReach: GATE_MAX_REACH,
        leaf: () => (gateMem[gi] && gateMem[gi].mem > 0.5 ? 0 : st.amt * (w / 2 - LEAF_TRAVEL_INSET)),
        // Attention: healthy leaves read open above 90 % travel; a jammed leaf stays where it stopped, so it reads open only when the half gap clears the capsule plus JAM_PASS_MARGIN.
        isOpen: () => !(gateMem[gi] && gateMem[gi].mem > 0.5) && (st.jam ? st.amt * (w / 2 - LEAF_TRAVEL_INSET) >= H.C.PLAYER_RADIUS + JAM_PASS_MARGIN : st.amt > 0.9) });
      const leaf = w > 6 ? leafMain : leafSide;
      for (const side of [-1, 1]) {
        const mm = m4.create(), q = [0, 0, 0], jm = m4.create(), jr = m4.create();
        // Note: a jammed leaf stops where it is: debris in the track cocks it about 0.7° in its plane; an impact (92 jam.bowM, plastic deflection) also swings it out of plane by the bow.
        const jz = ((gi * 7 + di * 3 + (side > 0 ? 1 : 0)) % 5) / 4 - 0.5;
        H.render.addDynamic({
          mesh: leaf, bounds: leaf.bounds, castShadow: true,
          getModel: () => {
            geo.basis(geo.cyl(th, yc + side * (w / 4 + st.amt * (w / 2 - LEAF_TRAVEL_INSET)), C.R_FLOOR, q), 0, 1, mm);
            if (!st.jam) return mm;
            const bow = Math.min(0.3, (st.jamInfo && st.jamInfo.bowM) || 0), roll = (0.012 + 0.1 * bow) * (1 + 0.3 * jz), hw = w / 4;
            m4.fromAxisAngle(jm, [1, 0, 0], side * roll);
            m4.fromAxisAngle(jr, [0, 1, 0], Math.atan(bow / hw) * (jz > 0 ? 1 : -1));
            m4.multiply(jm, jr, jm);
            jm[12] = 0.5 * bow * (jz > 0 ? 1 : -1); jm[13] = hw * Math.sin(roll);
            return m4.multiply(mm, mm, jm);
          },
        });
      }
    }
    // Note: wall colliders (door openings stay free for the door colliders).
    const s = th * C.R_FLOOR, obs = [];
    for (const [a, b] of [[-51.2, -47.95], [-42.05, -4.15], [4.15, 42.05], [47.95, 51.2]]) obs.push({ type: 'box', s, y: (a + b) / 2, hw: 0.45, hd: (b - a) / 2, angle: 0, hMax: 7, tag: 'structure-gates' });
    H.phys.addObstacles('ring', obs);
    // Note: gate status panel on both faces.
    // Note: RC-S9: the panel holds up to ten rows (unpowered gate); a square 1.5 m panel with a slim header and larger row type reads at 2 m at 960x540.
    const pn = H.panel.create(GATE_PANEL.px, GATE_PANEL.px, (ctx, w, h, S) => H.panel.drawStatus(ctx, w, h, {
      title: name, headK: GATE_PANEL.headK, labelK: GATE_PANEL.labelK, valueK: GATE_PANEL.valueK,
      rows: gatePanelRows(gi, th) || [['STATE', (H.status.gateStates[gi] || 'open').toUpperCase(), ''], ['ΔP', (0.012 * Math.sin(H.time.real * 0.21 + gi * 1.7)).toFixed(3), 'kPa'],
        ['PRESSURE', H.status.pressureKPa('ring').toFixed(1), 'kPa'], ['MEMBRANE', 'STOWED', ''], ['O2', H.status.o2Pct('ring').toFixed(1), '%']],
    }));
    const f = geo.frameAt(th), o = geo.cyl(th, GATE_KIT.panelY, C.R_FLOOR - GATE_KIT.panelH), bez = m4.fromBasis(m4.create(), [0, 1, 0], f.up, f.t, [0, 0, 0]);
    for (const sg of [-1, 1]) {
      const pos = [o[0] + f.t[0] * sg * 0.43, o[1], o[2] + f.t[2] * sg * 0.43];
      H.panel.place(pn, { pos, normal: [f.t[0] * sg, 0, f.t[2] * sg], up: f.up, width: GATE_PANEL.w, zone: Z_RING });
      // Note: dark bezel plate between the wall face (0.4) and the panel quad (0.43), so the panel reads as mounted, not floating.
      bez[12] = o[0] + f.t[0] * sg * 0.4125; bez[13] = o[1]; bez[14] = o[2] + f.t[2] * sg * 0.4125;
      A0.setColor(0x2a2e33, 0.5).setMat(0.4, 0, 2, Z_RING);
      A0.box([0, 0, 0], [GATE_PANEL.w / 2 + 0.05, GATE_PANEL.w / 2 + 0.05, 0.0125], bez);
    }
  }

  // Note: ops boundary binding (H.ops.world.gate(gi) from 83-ops-plant): leaf di's {requested, position 0..1, sealed}, or null when the model does not publish that gate.
  const bndId = (d) => 'bnd.gate_' + H.C.GATE_TAGS[d.gi] + '_door_' + d.di;
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  function reqOpen(r) { return r === true || r === 'open' || (typeof r === 'number' && r > 0.5); }
  // Note: F-OPS-10: the release hold and battery are read from world.gateRelease, not from the unthrottled collision view world.gate.
  function releaseOf(gi) {
    const W = H.ops && H.ops.world;
    if (!W || typeof W.gateRelease !== 'function') return null;
    try { return W.gateRelease(gi) || null; } catch (e) { return null; }
  }
  function gateModel(d) {
    const W = H.ops && H.ops.world;
    if (!W || typeof W.gate !== 'function') return null;
    let g;
    try { g = W.gate(d.gi); } catch (e) { return null; }
    if (!g) return null;
    const leaf = Array.isArray(g.doors) && g.doors[d.di] ? g.doors[d.di] : g;
    const pos = Number(leaf.position);
    if (!Number.isFinite(pos)) return null;
    return { position: clamp01(pos), requested: reqOpen(leaf.requested), sealed: !!(leaf.sealed !== undefined ? leaf.sealed : g.sealed), membrane: Number.isFinite(g.membrane) ? 1 - clamp01(g.membrane) : 0, mode: g.mode || leaf.mode || 'auto', gate: g };
  }
  // Note: lamp above a door from the model: dark without supply, red when the leaf is commanded closed or the arch is sealed/deployed, amber while leaf or membrane travels or the boundary is blocked, else green.
  function lampState(d, m) {
    const g = m.gate, leaf = Array.isArray(g.doors) && g.doors[d.di] ? g.doors[d.di] : g;
    // Note: G16: while the battery release drives the leaf, the lamp shows amber even without gate supply; the release state is its own throttled view (F-OPS-10).
    const rel = releaseOf(d.gi);
    if (rel && rel.state === 'released') return 1;
    if (leaf.powered === false || g.powered === false) return -1;
    const mode = leaf.mode || g.mode || 'auto';
    if (g.sealed || m.sealed || m.membrane > 0.98) return 2;
    if (g.blocked || leaf.blocked || m.membrane > 0.02 || (m.position > 0.02 && m.position < 0.98)) return 1;
    return mode === 'closed' ? 2 : 0;
  }
  // Note: leaf jam flag from the ops boundary view (read only while the gate reports blocked, so the idle cost is one property test).
  function jammedLeaf(d) {
    const A = H.ops && H.ops.atmo;
    if (!A || typeof A.boundary !== 'function') return false;
    try { const b = A.boundary(bndId(d)); return !!(b && b.jammed); } catch (e) { return false; }
  }
  // Note: a jammed leaf keeps its position, and the leaf-following collider (door record leaf()) keeps its gap with it; this only reads the jam details (cause, bow) from the damage model for the leaf visual.
  function jamLeaf(d) {
    d.jamInfo = null; d.jamN = 0;
    if (!d.jam) return;
    const D = H.ops && H.ops.damage;
    try { const s = D && typeof D.stateOf === 'function' ? D.stateOf(bndId(d)) : null; d.jamInfo = s && s.jam ? s.jam : null; } catch (e) { d.jamInfo = null; }
  }
  // Note: why a gate leaf refuses a walker, first match wins (ordered like the gate panel CAUSE row): the status line after a door-blocked contact names it.
  const BLOCK_CAUSES = [
    [(m, b) => m.gate.powered === false || (b && b.powered === false), 'no power'],
    [(m, b) => !!(b && b.jammed), 'leaf jammed'],
    [(m, b) => m.sealed || m.membrane > 0.02, 'membrane deployed'],
    [(m, b) => !!(b && b.interlockHeld), 'pressure difference above the limit'],
    // Note: RC16-g8-2: a leak response closes the leaves on a pressure loss (panel LEAK HOLD / PRESSURE INTERLOCK); the cue names it instead of 'still opening'.
    [(m, b) => !!(b && b.autoClosed), 'pressure hold by the leak response'],
    [(m) => m.mode === 'closed', 'held closed'],
  ];
  function blockCause(d) {
    const m = gateModel(d), A = H.ops && H.ops.atmo;
    if (!m) return 'closed';
    let b = null;
    try { b = A && typeof A.boundary === 'function' ? A.boundary(bndId(d)) : null; } catch (e) { b = null; }
    const hit = BLOCK_CAUSES.find((c) => c[0](m, b));
    return hit ? hit[1] : 'still opening';
  }
  function gatePresence(d, on) {
    const A = H.ops && H.ops.atmo;
    if (A && typeof A.presence === 'function') { try { A.presence(bndId(d), on); A.presence('bnd.gate_' + H.C.GATE_TAGS[d.gi], on); } catch (e) { /* Note: the local request stays recorded in d.open. */ } }
  }
  // Note: gate panel values from the ops model (boundary state, pressure either side) when present.
  // Note: V-018: a reading that rounds to zero prints "0.000", never "-0.000".
  function fixedNoNegZero(v, n) { const t = v.toFixed(n); return /^-0(\.0*)?$/.test(t) ? t.slice(1) : t; }
  function gatePanelRows(gi, th) {
    const W = H.ops && H.ops.world, A = H.ops && H.ops.atmo;
    let g = null;
    try { g = W && typeof W.gate === 'function' ? W.gate(gi) : null; } catch (e) { g = null; }
    if (!g) return null;
    const pos = clamp01(Number(g.position) || 0), memOpen = Number.isFinite(g.membrane) ? g.membrane : 1;
    const state = g.sealed ? 'SEALED' : g.blocked ? 'BLOCKED' : memOpen > 0.98 ? 'OPEN' : memOpen < 0.02 ? 'CLOSED' : 'MOVING';
    let leaves = pos > 0.98 ? 'OPEN' : pos < 0.02 ? 'CLOSED' : 'MOVING';
    let dp = null, p0 = null, p1 = null, o2 = null, q0 = 'good';
    if (A && typeof A.reading === 'function') {
      try {
        const ra = A.reading(geo.cyl(th - 12 / C.R_FLOOR, 0, C.R_FLOOR - 1.5)), rb = A.reading(geo.cyl(th + 12 / C.R_FLOOR, 0, C.R_FLOOR - 1.5));
        if (ra && rb && Number.isFinite(ra.pressureKPa) && Number.isFinite(rb.pressureKPa)) { dp = ra.pressureKPa - rb.pressureKPa; p0 = ra.pressureKPa; p1 = rb.pressureKPa; o2 = ra.o2Pct; q0 = ra.quality === 'good' && rb.quality === 'good' ? 'good' : 'last'; }
      } catch (e) { dp = null; }
    }
    // Note: a closed leaf names its real cause from the pedestrian leaf's boundary view (supply, jam, held mode, pressure hold); an unknown cause stays plain CLOSED.
    // Note: F-OPS-4: the supply cause comes from the breaker's powered state whatever the leaf position, so it stays while an emergency release holds the leaf open.
    let hold = false, supply = null;
    if (A && typeof A.boundary === 'function') {
      try {
        const b = A.boundary('bnd.gate_' + C.GATE_TAGS[gi] + '_door_1');
        if (b) {
          const shut = leaves === 'CLOSED';
          // Note: F3 valid power loss: the supplying breaker and where its control is come from the boundary view (circuit feeder), not from this panel.
          if (b.powered === false) { supply = b.supply || null; if (shut) leaves = 'NO ACT. POWER'; }
          else if (shut && b.jammed) leaves = 'JAMMED';
          else if (shut && (b.interlockHeld || (b.autoClosed && dp !== null && Math.abs(dp) > 2))) leaves = 'PRESSURE INTERLOCK';
          else if (shut && b.mode === 'closed') leaves = 'HELD · MODE CLOSED';
          else if (shut && b.autoClosed) leaves = 'LEAK HOLD';
          hold = shut && leaves !== 'CLOSED';
        }
      } catch (e) { hold = false; }
    }
    // Note: boundary position is the open fraction: a membrane at 0 is fully deployed, at 1 stowed.
    const mem = Number.isFinite(g.membrane) ? (g.membrane < 0.02 ? 'DEPLOYED' : g.membrane > 0.98 ? 'STOWED' : 'MOVING') : 'STOWED';
    const rows = [['ARCH', state + (g.mode && g.mode !== 'auto' ? ' · ' + String(g.mode).toUpperCase() : ''), '', state !== 'OPEN'], ['LEAVES', leaves, '', hold], ['ΔP', dp === null ? '—' : fixedNoNegZero(dp, 3), 'kPa'],
      ['PRESSURE', p0 === null ? '—' : 'A ' + p0.toFixed(1) + ' · B ' + p1.toFixed(1) + (q0 === 'good' ? '' : ' ?'), 'kPa'], ['MEMBRANE', mem, ''], ['O2', Number.isFinite(o2) ? o2.toFixed(1) : '—', '%']];
    // Note: F-OPS-5: unpowered leaves add the computed cause, the supplying breaker and where to operate it; the pressure rows (ΔP, PRESSURE, O2) stay whenever the sample is measurable, because the release decision depends on them.
    if (supply) {
      const cause = ['CAUSE', String(supply.causeText || supply.cause || 'NO SUPPLY').toUpperCase(), '', true];
      const cb = ['SUPPLY', 'CB ' + String(supply.breaker).replace(/^power\.cb\./, '').replace(/\./g, '/').toUpperCase(), '', true]; // Note: the breaker state is the CAUSE row's job; the short SUPPLY value keeps the row at full type size.
      const at = ['CB AT', supply.control ? supply.control.room + (supply.control.sector ? ' · S' + supply.control.sector : '') : String(supply.area || '—').toUpperCase(), ''];
      const keep = rows.filter((r) => !((r[0] === 'ΔP' && dp === null) || (r[0] === 'PRESSURE' && p0 === null) || (r[0] === 'O2' && !Number.isFinite(o2))));
      rows.length = 0;
      rows.push(keep[0], keep[1], cause, cb, at, ...keep.slice(2));
    }
    // Note: G16: the gate has a battery-backed emergency release on both faces; the row shows its battery state (cycles left, time held, or depleted), with the truthful refusal while one applies.
    const rel = releaseOf(gi);
    if (rel) {
      const word = rel.state === 'released' ? 'HELD ' + Math.ceil(rel.holdLeft) + ' s · ' + rel.cycles + '/' + rel.capacity : rel.state === 'depleted' ? 'BATTERY DEPLETED' : rel.cycles + '/' + rel.capacity + ' CYCLES' + (rel.state === 'charging' ? ' · CHARGING' : '');
      rows.push(['RELEASE', word, '', rel.state === 'depleted']);
    }
    return rows;
  }

  // ---------- towers, spokes, corridors ----------
  const spokeDoors = [];
  function spokeFrame(th) {
    const t = tangent(th), Y = [0, 1, 0];
    return (rho, a, r, out) => {
      out = out || [0, 0, 0];
      const c = Math.cos(a) * r, sn = Math.sin(a) * r;
      out[0] = Math.cos(th) * rho + t[0] * c; out[1] = sn; out[2] = Math.sin(th) * rho + t[2] * c;
      return out;
    };
  }
  function buildTower(k) {
    const th = C.SPOKE_THETA[k], sp = spokeFrame(th), R = C.TOWER_R, base = geo.cyl(th, 0, C.R_FLOOR);
    const B = geo.basis(base, 0);
    const T0 = newB(8192), T1 = newB(2048);
    // Note: tower glass with a door opening facing +theta (a = 0).
    const tris = [], NA = 48, rows = [0, 3.0, 8.4, 14, 19.6, 25.2, 30.8, 34.2], door = 0.22;
    const P3 = (a, h) => sp(C.R_FLOOR - h, a, R);
    for (let j = 0; j + 1 < rows.length; j++) {
      for (let s = 0; s < NA; s++) {
        const a0 = -Math.PI + s * TAU / NA, a1 = a0 + TAU / NA;
        if (j === 0 && Math.abs(a0 + TAU / NA / 2) < door) continue;
        const h0 = rows[j], h1 = rows[j + 1];
        const uv = (a, h) => [(a + Math.PI) / (TAU / 24), h / 2.8];
        const p = [P3(a0, h0), P3(a1, h0), P3(a1, h1), P3(a0, h1)], q = [uv(a0, h0), uv(a1, h0), uv(a1, h1), uv(a0, h1)];
        const out = v3.sub([0, 0, 0], sp(C.R_FLOOR - h0, (a0 + a1) / 2, 1), sp(C.R_FLOOR - h0, 0, 0));
        tris.push({ p: [p[0], p[1], p[2]], uv: [q[0], q[1], q[2]], out }, { p: [p[0], p[2], p[3]], uv: [q[0], q[2], q[3]], out });
      }
    }
    glassFrom(tris, { tint: [0.84, 0.92, 0.95], opacity: 0.06, zone: Z_RING, grid: { line: 0.03, radius: 0 }, outward: false });
    for (const mb of [T0, T1]) {
      const d = mb === T0;
      mb.pushTransform(B);
      mb.setColor(0xd0d3d6, 0.3).setMat(0.9, 0, 2, Z_RING);
      // Note: local frame: x = +t (door side), y = up, z = -Y.
      for (let s = 0; s < 8; s++) {
        const a = s === 0 ? door : s === 7 ? -door : -Math.PI + s * TAU / 8 + TAU / 16;
        const x = Math.cos(a) * (R + 0.12), z = -Math.sin(a) * (R + 0.12);
        // Note: the far LOD (> 600 m) gets thicker posts so the collar never reads as floating once the glass is sub-pixel.
        const pw = d ? 0.14 : 0.3;
        mb.box([x, 17.3, z], [pw, 17.3, pw]);
      }
      for (const h of d ? [3.0, 8.4, 14, 19.6, 25.2, 30.8] : [3.0, 14, 25.2]) {
        const pts = [];
        for (let a = 0; a < 40; a++) { const ang = a / 40 * TAU; pts.push([Math.cos(ang) * (R + 0.14), h, -Math.sin(ang) * (R + 0.14)]); }
        mb.tube(pts, 0.1, d ? 5 : 4, { closed: true });
      }
      // Note: base plinth and door lintel.
      mb.setColor(0x9ea4aa, 0.5).setMat(0.5, 0, 2, Z_RING);
      mb.lathe(dup([[R - 0.2, 0], [R + 0.9, 0], [R + 0.9, 0.12], [R - 0.2, 0.12]]), 48);
      mb.box([R + 0.15, 3.15, 0], [0.18, 0.15, Math.sin(door) * R + 0.2]);
      // Note: flared collar where the tower meets the vault apex and the spoke (6 m titanium band).
      mb.setColor(0xbfc4c9, 0.28).setMat(0.9, 0, 2, Z_RING);
      const flare = [[R + 0.1, 30.0], [R + 1.4, 31.0], [R + 4.0, 31.8], [14.3, 32.2]];
      mb.lathe(flare, 48); mb.lathe(flare, 48, { flip: true });
      mb.lathe(dup([[14.3, 31.5], [15.4, 31.5], [15.4, 38.0], [14.3, 38.0]]), 48);
      mb.setColor(0x8f969d, 0.4).setMat(0.8, 0, 2, Z_RING);
      mb.lathe(dup([[15.3, 33.6], [15.9, 33.6], [15.9, 34.4], [15.3, 34.4]]), 48);
      // Note: downlights recessed into the collar underside (warm at night).
      if (d) {
        mb.setColor(0xfff0d8, 0.3).setMat(0, 0.9, 0, Z_RING | F_NIGHT);
        for (let q = 0; q < 16; q++) { const a = (q + 0.5) * TAU / 16; mb.box([Math.cos(a) * 10.4, 31.58, -Math.sin(a) * 10.4], [0.22, 0.05, 0.22]); }
      }
      // Note: three cab rails inside the tower.
      mb.setColor(0x6d737a, 0.4).setMat(0.8, 0, 2, Z_RING);
      for (let r = 0; r < 3; r++) { const a = Math.PI / 2 + r * TAU / 3; mb.box([Math.cos(a) * 5.6, 17.5, -Math.sin(a) * 5.6], [0.18, 17.5, 0.18]); }
      mb.popTransform();
    }
    addLods([T0, T1], [600, Infinity], true);
    H.emitters.add({ type: 'machinery', pos: geo.cyl(th, 0, C.R_FLOOR - 2), radius: 25, gain: 0.3 });
  }
  // Note: spoke end bulkhead aperture; clears the cab rails (5.41), yoke shoes (5.24) and the tilted cab.
  const SPOKE_APERTURE = 5.9;
  function doorLeaves(th, rho, ringEnd, k) {
    const st = { k, end: ringEnd ? 'ring' : 'hub', open: true, amt: 1 };
    spokeDoors.push(st);
    const leaf = newB(64).setColor(0xd5d9dd, 0.4).setMat(0.4, 0, P.HULL, Z_SPOKE);
    // Note: open travel clears the aperture by 0.1 m while the outer leaf corners stay inside the r 14 glass tube (13.8 m).
    const LW = SPOKE_APERTURE / 2 + 0.2;
    leaf.box([0, 0, 0], [LW, 0.14, SPOKE_APERTURE + 0.3]);
    const mesh = leaf.upload();
    const off = ringEnd ? 0.6 : -0.6;
    for (const side of [-1, 1]) {
      const mm = m4.create(), q = [0, 0, 0], sp = spokeFrame(th);
      H.render.addDynamic({ mesh, bounds: mesh.bounds, castShadow: false, getModel: () => geo.basis(sp(rho + off, 0, side * (LW + st.amt * (SPOKE_APERTURE + 0.1)), q), 0, 1, mm) });
    }
    return st;
  }
  function endBulkhead(mb, th, rho, rIn, rOut, ringEnd) {
    const z = ringEnd ? Z_RING : Z_SPOKE;
    withM(mb, geo.basis(geo.cyl(th, 0, rho), 0), () => {
      mb.setColor(0xc6cbd0, 0.3).setMat(0.85, 0, 2, z);
      mb.lathe(dup([[rOut, 0.4], [rIn, 0.4], [rIn, -0.4], [rOut, -0.4]]), 40);
      mb.setColor(0xff7a1a, 0.5).setMat(0, 0.2, 0, z);
      mb.lathe(dup([[rIn + 0.5, ringEnd ? -0.42 : 0.42], [rIn, ringEnd ? -0.42 : 0.42], [rIn, ringEnd ? -0.45 : 0.45], [rIn + 0.5, ringEnd ? -0.45 : 0.45]]), 40);
    });
  }
  function buildSpoke(k) {
    const th = C.SPOKE_THETA[k], sp = spokeFrame(th), R = C.SPOKE_R;
    const rho0 = C.CEIL_RHO + 1, rho1 = C.SPHERE_OUTER - 2, NSEG = 4, RIBSTEP = 19.8;
    for (let sgi = 0; sgi < NSEG; sgi++) {
      const ra = rho0 - (rho0 - rho1) * sgi / NSEG, rb = rho0 - (rho0 - rho1) * (sgi + 1) / NSEG;
      const tris = [], NA = 32, NV = 6;
      for (let j = 0; j < NV; j++) for (let s = 0; s < NA; s++) {
        const a0 = s / NA * TAU, a1 = (s + 1) / NA * TAU, r0 = ra + (rb - ra) * j / NV, r1 = ra + (rb - ra) * (j + 1) / NV;
        const uv = (a, r) => [a / (TAU / 42), (C.CEIL_RHO - r) / 2.2];
        const p = [sp(r0, a0, R), sp(r0, a1, R), sp(r1, a1, R), sp(r1, a0, R)], q = [uv(a0, r0), uv(a1, r0), uv(a1, r1), uv(a0, r1)];
        const out = v3.sub([0, 0, 0], sp(r0, (a0 + a1) / 2, 1), sp(r0, 0, 0));
        tris.push({ p: [p[0], p[1], p[2]], uv: [q[0], q[1], q[2]], out }, { p: [p[0], p[2], p[3]], uv: [q[0], q[2], q[3]], out });
      }
      glassFrom(tris, { tint: AQUA, opacity: 0.05, zone: Z_SPOKE, grid: { line: 0.03, radius: 0.1, major: [0, 9], majorW: [0, 0.27] }, aqua: true, outward: true });
      const S0 = newB(16384), S1 = newB(4096);
      for (const mb of [S0, S1]) {
        const d = mb === S0;
        mb.setColor(0xc4c8cc, 0.32).setMat(0.85, 0, 2, Z_SPOKE);
        for (let rho = C.CEIL_RHO - RIBSTEP * Math.ceil((C.CEIL_RHO - ra) / RIBSTEP); rho > rb; rho -= RIBSTEP) {
          const pts = [];
          for (let a = 0; a < (d ? 24 : 12); a++) pts.push(sp(rho, a / (d ? 24 : 12) * TAU, R + 0.05));
          mb.tube(pts, 0.28, d ? 6 : 4, { closed: true });
          if (d) for (let r = 0; r < 3; r++) { const a = Math.PI / 2 + r * TAU / 3; beam(mb, sp(rho, a, 5.8), sp(rho, a, R - 0.1), 0.18, 0.18, [0, 1, 0]); }
        }
        mb.setColor(0x6d737a, 0.4).setMat(0.8, 0, 2, Z_SPOKE);
        for (let r = 0; r < 3; r++) { const a = Math.PI / 2 + r * TAU / 3; beam(mb, sp(ra, a, 5.6), sp(rb, a, 5.6), 0.36, 0.36, [0, 1, 0]); }
        if (d) {
          mb.setColor(0xfff0d8, 0.4).setMat(0, 0.6, 0, Z_SPOKE);
          for (let rho = ra - 20; rho > rb; rho -= 39.6) for (let r = 0; r < 3; r++) { const a = Math.PI / 2 + r * TAU / 3; mb.box([0, 0, 0], [0.15, 0.15, 0.15], m4.fromTranslation(m4.create(), sp(rho, a, 6.0))); }
        }
      }
      addLods([S0, S1], [500, Infinity], true);
    }
    // Note: hub-end collar, ring-end and hub-end pressure bulkheads with sliding stack doors.
    const E = newB(4096);
    withM(E, geo.basis(geo.cyl(th, 0, 366), 0), () => {
      E.setColor(0xbfc4c9, 0.3).setMat(0.9, 0, 2, Z_EXT);
      E.lathe(dup([[14.2, 0], [16.2, 0], [16.2, 8], [14.2, 8]]), 40);
    });
    endBulkhead(E, th, 1627, SPOKE_APERTURE, R + 0.05, true);
    endBulkhead(E, th, 373, SPOKE_APERTURE, R + 0.05, false);
    addLods([E], [1500], true);
    doorLeaves(th, 1627, true, k);
    doorLeaves(th, 373, false, k);
  }
  function buildCorridor(k) {
    const th = C.CORRIDOR_THETA[k], sp = spokeFrame(th), R = C.CORRIDOR_R;
    const rho0 = C.CEIL_RHO + 0.5, rho1 = C.SPHERE_OUTER - 2;
    for (let sgi = 0; sgi < 2; sgi++) {
      const ra = rho0 - (rho0 - rho1) * sgi / 2, rb = rho0 - (rho0 - rho1) * (sgi + 1) / 2;
      const M0 = newB(4096), M1 = newB(1024);
      for (const mb of [M0, M1]) {
        const d = mb === M0, na = d ? 16 : 8;
        mb.setColor(0xd6dade, 0.5).setMat(0.2, 0, P.HULL, Z_EXT);
        mb.surface(na, 8, (u, v, o) => sp(ra + (rb - ra) * v, u * TAU, R, o), { wrapU: true });
        mb.setColor(0xd0d4d8, 0.4).setMat(0.1, 0, P.WINDOW, Z_EXT);
        mb.surface(2, 8, (u, v, o) => sp(ra + (rb - ra) * v, 1.4 + u * 0.35, R + 0.03, o));
        mb.surface(2, 8, (u, v, o) => sp(ra + (rb - ra) * v, 1.4 + Math.PI + u * 0.35, R + 0.03, o));
        mb.setColor(0xb9bec4, 0.4).setMat(0.7, 0, 2, Z_EXT);
        for (let rho = ra - 20; rho > rb; rho -= 40) { const pts = []; for (let a = 0; a < na; a++) pts.push(sp(rho, a / na * TAU, R + 0.1)); mb.tube(pts, 0.22, 4, { closed: true }); }
        if (d) { mb.setColor(0xffb040, 0.5).setMat(0, 0, P.NAV, Z_EXT); for (let rho = ra - 40; rho > rb; rho -= 80) mb.sphere(0.35, 6, 4, { center: sp(rho, Math.PI / 2, R + 0.3) }); }
      }
      addLods([M0, M1], [500, Infinity], false);
    }
    const E = newB(1024);
    for (const [rho, y0, y1] of [[C.CEIL_RHO + 3.5, 0, 5], [366, 0, 7]]) {
      withM(E, geo.basis(geo.cyl(th, 0, rho), 0), () => {
        E.setColor(0xbfc4c9, 0.3).setMat(0.9, 0, 2, Z_EXT);
        E.lathe(dup([[R + 0.1, y0], [R + 1.4, y0], [R + 1.4, y1], [R + 0.1, y1]]), 24);
      });
    }
    // Note: ceiling hatch where the corridor meets the vault.
    withM(E, geo.basis(geo.cyl(th, 0, C.CEIL_RHO + 1.2), 0), () => {
      E.setColor(0x4a5057, 0.5).setMat(0.5, 0, 2, Z_RING); E.disc(R + 0.3, 0, 24, true);
      E.setColor(0xff7a1a, 0.5).setMat(0, 0.2, 0, Z_RING); E.lathe(dup([[R + 0.3, -0.05], [R - 0.2, -0.05], [R - 0.2, -0.1], [R + 0.3, -0.1]]), 24);
    });
    addLods([E], [1200], false);
  }

  // ---------- hub sphere ----------
  function icosphere(sub) {
    const g = (1 + Math.sqrt(5)) / 2;
    let V = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map((p) => v3.normalize([0, 0, 0], p));
    // Note: rotate so a vertex sits on the +Y pole (5-fold symmetric caps).
    const al = Math.atan(-g), ca = Math.cos(al), sa = Math.sin(al);
    V = V.map(([x, y, z]) => [x, y * ca - z * sa, y * sa + z * ca]);
    let F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    const key = (a, b) => (a < b ? a * 1e6 + b : b * 1e6 + a);
    for (let s = 0; s < sub; s++) {
      const cache = new Map(), NF = [];
      const mid = (a, b) => {
        const kk = key(a, b);
        let m = cache.get(kk);
        if (m === undefined) { m = V.length; V.push(v3.normalize([0, 0, 0], [(V[a][0] + V[b][0]) / 2, (V[a][1] + V[b][1]) / 2, (V[a][2] + V[b][2]) / 2])); cache.set(kk, m); }
        return m;
      };
      for (const [a, b, c] of F) { const ab = mid(a, b), bc = mid(b, c), ca2 = mid(c, a); NF.push([a, ab, ca2], [b, bc, ab], [c, ca2, bc], [ab, bc, ca2]); }
      F = NF;
    }
    const E = new Map();
    for (const [a, b, c] of F) for (const [x, y] of [[a, b], [b, c], [c, a]]) if (!E.has(key(x, y))) E.set(key(x, y), [x, y]);
    return { V, edges: [...E.values()] };
  }
  // Note: true when the hull edge a-b (unit vectors, radius R) passes inside a spoke tube; those edges are left out so cabs never cross a beam.
  function nearSpoke(pa, pb, R) {
    for (let i = 0; i <= 8; i++) {
      const u = i / 8, x = (pa[0] + (pb[0] - pa[0]) * u) * R, y = (pa[1] + (pb[1] - pa[1]) * u) * R, z = (pa[2] + (pb[2] - pa[2]) * u) * R;
      for (const th of C.SPOKE_THETA) {
        const along = x * Math.cos(th) + z * Math.sin(th);
        if (along > 0 && Math.hypot(x - Math.cos(th) * along, y, z - Math.sin(th) * along) < C.SPOKE_R + 0.5) return true;
      }
    }
    return false;
  }
  function lattice(mb, ico, filter, R, w) {
    for (const [a, b] of ico.edges) {
      const pa = ico.V[a], pb = ico.V[b];
      if (!filter(pa[1] * R, pb[1] * R) || nearSpoke(pa, pb, R)) continue;
      const A = v3.scale([0, 0, 0], pa, R), Bp = v3.scale([0, 0, 0], pb, R), mid = v3.normalize([0, 0, 0], v3.add([0, 0, 0], pa, pb));
      beam(mb, A, Bp, w, w, mid);
    }
  }
  // Note: fills the 2 x 2 hull cells around the spoke at column i0 / row j0 with an annulus from the shaft mouth (HULL_MOUTH) to the cell edges, plus a flange collar.
  const HULL_MOUTH = 5.95;
  function hullPatch(mb, i0, SEG, j0, HV, R) {
    const th = i0 / SEG * TAU, d = [Math.cos(th), 0, Math.sin(th)], t = tangent(th);
    const ring = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]].map(([di, dj]) => HV(i0 + di, j0 + dj));
    const outer = [], NE = 6;
    for (let e = 0; e < 8; e++) for (let q = 0; q < NE; q++) outer.push(v3.lerp([0, 0, 0], ring[e], ring[(e + 1) % 8], q / NE));
    const sb = HULL_MOUTH / R, cb = Math.sqrt(1 - sb * sb), RINGS = 3;
    const pts = outer.map((o) => {
      const psi = Math.atan2(o[1], v3.dot(o, t)), cs = Math.cos(psi), sn = Math.sin(psi);
      const inner = [R * (cb * d[0] + sb * cs * t[0]), R * sb * sn, R * (cb * d[2] + sb * cs * t[2])];
      const row = [inner];
      for (let r = 1; r < RINGS; r++) row.push(v3.scale([0, 0, 0], v3.normalize([0, 0, 0], v3.lerp([0, 0, 0], inner, o, r / RINGS)), R));
      row.push(o);
      return row;
    });
    for (let q = 0; q < pts.length; q++) {
      const A = pts[q], B = pts[(q + 1) % pts.length];
      for (let r = 0; r < RINGS; r++) quadN(mb, A[r], B[r], B[r + 1], A[r + 1], v3.normalize([0, 0, 0], A[r + 1]));
    }
    const st = mb.getState();
    withM(mb, geo.basis(geo.cyl(th, 0, R), 0), () => {
      mb.setColor(0xbfc4c9, 0.3).setMat(0.85, 0, 2, Z_SPOKE);
      mb.lathe([[HULL_MOUTH, 0.3], [HULL_MOUTH, -0.45]], 48);
      mb.lathe([[HULL_MOUTH, -0.45], [6.9, -0.45]], 48);
      mb.lathe([[6.9, -0.45], [6.9, 0.12]], 48);
      mb.setColor(0xffc21a, 0.5).setMat(0, 0.1, 0, Z_SPOKE);
      mb.lathe([[6.0, -0.455], [6.3, -0.455]], 48);
    });
    mb.setState(st);
  }
  function buildHub() {
    const R = C.SPHERE_OUTER, cap = C.POLAR_CAP_Y;
    const shell = newB(8192);
    shell.setColor(0xd4d8dc, 0.45).setMat(0.2, 0, P.HULL, Z_EXT);
    // Note: hull shell as 96 x 24 flat cells; the 2 x 2 cells around each spoke axis are replaced by a patch with a round shaft mouth.
    const SEG = 96, ROWS = 24, SPK = SEG / C.N_SPOKES;
    const HV = (i, j) => { const y = -cap + j / ROWS * 2 * cap, r = Math.sqrt(R * R - y * y), a = i / SEG * TAU; return [Math.cos(a) * r, y, Math.sin(a) * r]; };
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < SEG; i++) {
      if ((j === ROWS / 2 - 1 || j === ROWS / 2) && (i % SPK === 0 || i % SPK === SPK - 1)) continue;
      const a = HV(i, j), b = HV(i + 1, j), c = HV(i + 1, j + 1), d = HV(i, j + 1);
      quadN(shell, a, b, c, d, v3.normalize([0, 0, 0], v3.add([0, 0, 0], a, c)));
    }
    for (let k = 0; k < C.N_SPOKES; k++) hullPatch(shell, k * SPK, SEG, ROWS / 2, HV, R);
    // Note: cap rims (heavy rings) at |y| = POLAR_CAP_Y.
    shell.setColor(0xb9bec4, 0.4).setMat(0.7, 0, 2, Z_EXT);
    for (const y of [-cap, cap]) { const r = Math.sqrt(R * R - y * y) + 0.6, pts = []; for (let j = 0; j < 96; j++) { const a = j / 96 * TAU; pts.push([Math.cos(a) * r, y, Math.sin(a) * r]); } shell.tube(pts, 1.4, 6, { closed: true }); }
    addLods([shell], [Infinity], false);
    const ico4 = icosphere(4), ico3 = icosphere(3);
    const inShell = (ya, yb) => Math.abs(ya) <= cap + 4 && Math.abs(yb) <= cap + 4;
    const inCap = (ya, yb) => Math.abs(ya) >= cap - 4 && Math.abs(yb) >= cap - 4;
    const L0 = newB(65536), L1 = newB(16384);
    L0.setColor(0xb4b9bf, 0.4).setMat(0.7, 0, 2, Z_EXT); lattice(L0, ico4, inShell, R + 0.9, 0.9);
    L1.setColor(0xb4b9bf, 0.4).setMat(0.7, 0, 2, Z_EXT); lattice(L1, ico3, inShell, R + 1.0, 1.5);
    L0.setColor(0xc4c9ce, 0.35).setMat(0.8, 0, 2, Z_EXT); lattice(L0, ico4, inCap, R + 0.5, 0.4);
    L1.setColor(0xc4c9ce, 0.35).setMat(0.8, 0, 2, Z_EXT); lattice(L1, ico3, inCap, R + 0.6, 0.7);
    L0.setColor(0xaeb4ba, 0.4).setMat(0.7, 0, 2, Z_GARDEN); lattice(L0, ico4, inCap, R - 1.0, 0.35);
    addLods([L0, L1], [700, Infinity], true);
    // Note: glass polar caps (fine tessellation so the frames stay outside/inside the facets); axial louvers on +Y.
    for (const sg of [1, -1]) {
      const tris = [], NA = 96, NV = 12;
      const y0 = cap - 2, pa = Math.acos(y0 / R);
      const pt = (a, j) => { const pol = pa * (1 - j / NV); const r = R * Math.sin(pol), y = R * Math.cos(pol) * sg; return [Math.cos(a) * r, y, Math.sin(a) * r]; };
      for (let j = 0; j < NV; j++) for (let s = 0; s < NA; s++) {
        const a0 = s / NA * TAU, a1 = (s + 1) / NA * TAU;
        const p = [pt(a0, j), pt(a1, j), pt(a1, j + 1), pt(a0, j + 1)];
        const q = p.map((v) => [v[0] / 2.0, v[2] / 2.2]);
        const out = v3.normalize([0, 0, 0], p[0]);
        tris.push({ p: [p[0], p[1], p[2]], uv: [q[0], q[1], q[2]], out, l: sg > 0 ? 2 : 0 });
        if (j + 1 < NV) tris.push({ p: [p[0], p[2], p[3]], uv: [q[0], q[2], q[3]], out, l: sg > 0 ? 2 : 0 });
      }
      glassFrom(tris, { tint: AQUA, opacity: 0.05, zone: Z_GARDEN, grid: { line: 0.035, radius: 0.12 }, aqua: true, outward: true });
    }
    // Note: toned-down sunline with a water-cooled throat collar at the +Y end.
    const sun = newB(2048);
    sun.setColor(0xdfe8ff, 0.5).setMat(0, 0, P.SUNLINE, Z_GARDEN);
    sun.cylinder(C.SUNLINE_R, 2 * C.SPHERE_INNER - 30, 24, { y0: -C.SPHERE_INNER + 8, capTop: false, capBottom: false });
    sun.setColor(0xb7bcc2, 0.3).setMat(0.85, 0, 2, Z_GARDEN);
    sun.lathe(dup([[2.6, 318], [6.5, 326], [6.5, 356], [2.6, 356]]), 32);
    sun.setColor(0x3f6f9a, 0.3).setMat(0.4, 0, 0, Z_GARDEN);
    for (let j = 0; j < 5; j++) { const y = 329 + j * 5.5, pts = []; for (let a = 0; a < 24; a++) pts.push([Math.cos(a / 24 * TAU) * 6.9, y, Math.sin(a / 24 * TAU) * 6.9]); sun.tube(pts, 0.45, 6, { closed: true }); }
    sun.setColor(0x8b929a, 0.4).setMat(0.7, 0, 2, Z_GARDEN);
    for (let a = 0; a < 6; a++) { const ang = a / 6 * TAU; sun.tube([[Math.cos(ang) * 6.9, 351, Math.sin(ang) * 6.9], [Math.cos(ang) * 6.9, 320, Math.sin(ang) * 6.9], [Math.cos(ang) * 3, 312, Math.sin(ang) * 3]], 0.3, 5); }
    sun.lathe(dup([[2.6, -350], [5.0, -350], [5.0, -338], [2.6, -338]]), 24);
    addLods([sun], [Infinity], false);
    // Note: faceted polar dish (~430 m) outside the +Y cap on struts, plus the rotating mast base and the -Y bearing collar.
    const ext = newB(32768), dr = C.POLAR_DISH_D / 2, f = 270, y0 = 380;
    const dishY = (r) => y0 + r * r / (4 * f);
    ext.setColor(0xeef2f5, 0.05).setMat(1, 0, P.SUNMIRROR, Z_EXT);
    const rings = [34, 58, 84, 110, 136, 162, 188, dr];
    for (let i = 0; i + 1 < rings.length; i++) {
      const r0 = rings[i], r1 = rings[i + 1], n = 16 + i * 8;
      if (i === rings.length - 2) { buildDishPetals(r0, r1, n, dishY); continue; }
      for (let s = 0; s < n; s++) {
        const a0 = (s + 0.03) / n * TAU, a1 = (s + 0.97) / n * TAU, rr0 = r0 + 0.8, rr1 = r1 - 0.8;
        const P4 = (r, a) => [Math.cos(a) * r, dishY(r), Math.sin(a) * r];
        const am = (a0 + a1) / 2, rm = (r0 + r1) / 2;
        const hint = v3.normalize([0, 0, 0], [-Math.cos(am) * rm / (2 * f), 1, -Math.sin(am) * rm / (2 * f)]);
        quadN(ext, P4(rr0, a0), P4(rr0, a1), P4(rr1, a1), P4(rr1, a0), hint);
      }
    }
    const back = [];
    for (let i = 0; i <= 10; i++) { const r = 30 + (dr - 30) * i / 10; back.push([r, dishY(r) - 1.5]); }
    ext.setColor(0x9aa1a8, 0.5).setMat(0.6, 0, 2, Z_EXT);
    ext.lathe(back, 48);
    ext.lathe([[30, dishY(30) - 1.5], [30, dishY(30) + 0.5]], 48);
    ext.setColor(0x8f969d, 0.45).setMat(0.7, 0, 2, Z_EXT);
    for (let s = 0; s < 12; s++) {
      const a = s / 12 * TAU, rr = Math.sqrt(R * R - cap * cap) + 1;
      ext.tube([[Math.cos(a) * rr, cap + 2, Math.sin(a) * rr], [Math.cos(a) * dr * 0.92, dishY(dr * 0.92) - 2, Math.sin(a) * dr * 0.92]], 1.1, 6);
      ext.tube([[Math.cos(a) * rr, cap + 2, Math.sin(a) * rr], [Math.cos(a + 0.26) * dr * 0.55, dishY(dr * 0.55) - 2, Math.sin(a + 0.26) * dr * 0.55]], 0.8, 5);
    }
    // Note: primary-mirror mast base (rotating part) up to the bearing drum.
    for (let s = 0; s < 4; s++) { const a = s / 4 * TAU + 0.4; ext.tube([[Math.cos(a) * 26, dishY(26), Math.sin(a) * 26], [Math.cos(a) * 4, 560, Math.sin(a) * 4]], 0.9, 6); }
    ext.cylinder(7, 8, 20, { y0: 556 });
    // Note: rotating collar at -Y facing the despun spindle bearing.
    ext.setColor(0xc3c8cd, 0.4).setMat(0.4, 0, P.HULL, Z_EXT);
    ext.cylinder(24, 22, 32, { y0: -375.5, capTop: false });
    ext.setColor(0xffa020, 0.5).setMat(0, 0, P.NAV, Z_EXT);
    for (let s = 0; s < 8; s++) { const a = s / 8 * TAU; ext.sphere(0.8, 6, 4, { center: [Math.cos(a) * 24.3, -372, Math.sin(a) * 24.3] }); }
    addLods([ext], [Infinity], false);
  }

  // Note: X31 eclipse staging: the polar dish's outer facet ring is 16 hinged petals that fold up (toward the focus) with H.env.eclipsePrep.
  const PETAL_MAX = 62 * C.DEG, petal = { ang: 0, prep: 0 };
  function buildDishPetals(r0, r1, n, dishY) {
    const NP = 16, per = n / NP, P4 = (r, a) => [Math.cos(a) * r, dishY(r), Math.sin(a) * r];
    for (let p = 0; p < NP; p++) {
      const am = ((p + 0.5) / NP) * TAU, hinge = P4(r0 + 0.8, am), axis = [-Math.sin(am), 0, Math.cos(am)];
      const mb = newB(1024), L = (q) => [q[0] - hinge[0], q[1] - hinge[1], q[2] - hinge[2]];
      for (let k = 0; k < per; k++) {
        const s = p * per + k, a0 = (s + 0.03) / n * TAU, a1 = (s + 0.97) / n * TAU, rr0 = r0 + 0.8, rr1 = r1 - 0.8, rm = (r0 + r1) / 2, sm = (a0 + a1) / 2;
        const hint = v3.normalize([0, 0, 0], [-Math.cos(sm) * rm / 540, 1, -Math.sin(sm) * rm / 540]);
        const A = L(P4(rr0, a0)), B = L(P4(rr0, a1)), Cc = L(P4(rr1, a1)), D = L(P4(rr1, a0));
        mb.setColor(0xeef2f5, 0.05).setMat(1, 0, P.SUNMIRROR, Z_EXT);
        quadN(mb, A, B, Cc, D, hint);
        const dn = v3.scale([0, 0, 0], hint, -0.35), off = (q) => v3.add([0, 0, 0], q, dn);
        mb.setColor(0x9aa1a8, 0.5).setMat(0.6, 0, 2, Z_EXT);
        quadN(mb, off(A), off(B), off(Cc), off(D), v3.scale([0, 0, 0], hint, -1));
      }
      mb.setColor(0x8f969d, 0.45).setMat(0.7, 0, 2, Z_EXT);
      mb.tube([L(P4(r0 + 0.8, (p * per) / n * TAU)), L(P4(r0 + 0.8, ((p + 1) * per) / n * TAU))], 0.6, 5);
      const mesh = mb.upload(), mm = m4.create();
      H.render.addDynamic({
        mesh, bounds: mesh.bounds, castShadow: false,
        getModel: () => { m4.fromAxisAngle(mm, axis, petal.ang); mm[12] = hinge[0]; mm[13] = hinge[1]; mm[14] = hinge[2]; return mm; },
      });
    }
  }

  // ---------- despun parts (inertial frame, drawn with RotY(-spin)) ----------
  const despunModel = m4.create();
  const getDespun = () => m4.fromRotY(despunModel, -H.time.spin);
  function buildDespun() {
    const mb = newB(65536);
    const sb = C.SUN_BETA, S = [Math.cos(sb), Math.sin(sb), 0];
    // Note: primary 45 deg mirror above +Y; physically it faces the bisector of the sun and -Y so the beam goes down onto the polar dish.
    const N = v3.normalize([0, 0, 0], [S[0], S[1] - 1, 0]), A = [0, 0, 1], Bv = v3.cross([0, 0, 0], N, A);
    const ca = 215, cb = 215 / Math.hypot(Bv[0], Bv[2]), cen = [0, 800, 0];
    const EP = (fr, psi) => [cen[0] + fr * (Math.cos(psi) * cb * Bv[0] + Math.sin(psi) * ca * A[0]), cen[1] + fr * (Math.cos(psi) * cb * Bv[1]), cen[2] + fr * (Math.sin(psi) * ca * A[2])];
    mb.setColor(0xf2f4f6, 0.05).setMat(1, 0, P.SUNMIRROR, Z_EXT);
    const RR = [0.08, 0.3, 0.5, 0.7, 0.86, 1.0];
    for (let i = 0; i + 1 < RR.length; i++) {
      const n = 12 + i * 8;
      for (let s = 0; s < n; s++) {
        const a0 = (s + 0.04) / n * TAU, a1 = (s + 0.96) / n * TAU, f0 = RR[i] + 0.006, f1 = RR[i + 1] - 0.006;
        quadN(mb, EP(f0, a0), EP(f0, a1), EP(f1, a1), EP(f1, a0), N);
      }
    }
    const off = v3.scale([0, 0, 0], N, -3);
    mb.setColor(0xd4d8dc, 0.4).setMat(0.4, 0, 2, Z_EXT);
    const rim = [];
    for (let s = 0; s < 48; s++) { const p = EP(1, s / 48 * TAU); rim.push(v3.add(p, p, off)); }
    mb.tube(rim, 2.2, 6, { closed: true });
    for (const psi of [0, Math.PI / 2, Math.PI, 1.5 * Math.PI]) { const p = EP(1, psi); mb.tube([v3.add([0, 0, 0], cen, off), v3.add(p, p, off)], 1.6, 6); }
    mb.tube([[0, 566, 0], [0, 800, 0]], 3.0, 8);
    mb.setColor(0x4a5057, 0.4).setMat(0.8, 0, 2, Z_EXT);
    mb.cylinder(8.5, 3, 20, { y0: 564.5 });
    // Note: despun spindle on a visible bearing seam below the rotating collar.
    mb.setColor(0x1c1f23, 0.6).setMat(0.3, 0, 0, Z_EXT);
    mb.cylinder(22.5, 1.2, 32, { y0: -377, capTop: false, capBottom: false });
    mb.setColor(0x7a8189, 0.35).setMat(0.85, 0, 2, Z_EXT);
    mb.cylinder(23.5, 3.5, 32, { y0: -381, capBottom: false });
    mb.setColor(0xd9dde1, 0.45).setMat(0.2, 0, P.HULL, Z_EXT);
    // Note: the hull leaves out the two facets under the traffic cupola (despun +Z, lathe angle 270 deg, y -445 +- 1.6); 60-elevators fills them with a patch that has the dock hole.
    mb.cylinder(18, 661 - 446.6, 24, { y0: -661, capTop: false });
    // Note: the 22 remaining facets of that band, built by hand so the end vertices keep the cylinder's smooth vertex normals (a partial lathe would give them one-sided normals and a lighter facet).
    {
      const vb = (a, y) => mb.pushVertex(Math.cos(a) * 18, y, -Math.sin(a) * 18, Math.cos(a), 0, -Math.sin(a));
      for (let k = 0; k < 22; k++) {
        const a0 = 1.5 * Math.PI + Math.PI / 12 + k * Math.PI / 12, a1 = a0 + Math.PI / 12;
        const A = vb(a0, -446.6), Bq = vb(a1, -446.6), Cq = vb(a1, -443.4), D = vb(a0, -443.4);
        mb.pushTri(A, Bq, Cq).pushTri(A, Cq, D);
      }
    }
    // Note: outer strips of the two cupola facets (|x| 3.1..4.66, coplanar with the facets); the inner part, hidden under the cupola skirt (r 3.6), is the elevators' patch with the dock hole.
    {
      const ex = 18 * Math.sin(Math.PI / 12), ez = 18 * Math.cos(Math.PI / 12), ix = 3.1, iz = 18 + (ez - 18) * ix / ex;
      for (const sx of [1, -1]) {
        const v = (x, y, z) => { const l = Math.hypot(x, z); return mb.pushVertex(x, y, z, x / l, 0, z / l); };
        const A = v(sx * ix, -446.6, iz), Bq = v(sx * ex, -446.6, ez), Cq = v(sx * ex, -443.4, ez), D = v(sx * ix, -443.4, iz);
        if (sx > 0) mb.pushTri(A, Bq, Cq).pushTri(A, Cq, D); else mb.pushTri(A, Cq, Bq).pushTri(A, D, Cq);
      }
    }
    mb.cylinder(18, 443.4 - 381, 24, { y0: -443.4, capTop: false, capBottom: false });
    mb.setColor(0x8f969d, 0.45).setMat(0.6, 0, 2, Z_EXT);
    for (const y of [-420, -470, -520, -570, -620]) mb.cylinder(18.6, 2, 24, { y0: y });
    // Note: hangar with a 18 m mouth and a docked shuttle.
    mb.setColor(0xe2e5e8, 0.45).setMat(0.2, 0, P.HULL, Z_EXT);
    mb.box([31, -628, 0], [13, 24, 16]);
    mb.setColor(0x0b0d10, 0.7).setMat(0, 0, 0, Z_EXT);
    mb.box([44.05, -628, 0], [0.05, 7, 9.5]);
    mb.setColor(0xffb070, 0.4).setMat(0, 0.5, 0, Z_EXT);
    for (const z of [-9.8, 9.8]) mb.box([44.2, -628, z], [0.1, 7.2, 0.25]);
    mb.box([44.2, -620.6, 0], [0.1, 0.25, 9.8]);
    mb.setColor(0xf0f2f4, 0.35).setMat(0.1, 0, 0, Z_EXT);
    withY(mb, [48, -632, 0], [1, 0, 0], () => {
      mb.lathe([[0, 0], [1.4, 0.8], [2.6, 3], [3.0, 7], [3.0, 16], [2.2, 21], [0, 23]], 16);
      mb.box([0, 11, 0], [8.5, 3.5, 0.3]);
      mb.box([0, 19, 0], [0.3, 1.5, 3.2]);
    });
    mb.setColor(0x9aa1a8, 0.4).setMat(0.7, 0, 2, Z_EXT);
    mb.tube([[44, -632, 0], [48.5, -632, 0]], 1.4, 8);
    // Note: 4 docking ports with target lights (the traffic cupola at (0, -445, +18) is built by the elevators module, X2).
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * TAU + Math.PI / 4, d = [Math.cos(a), 0, Math.sin(a)];
      withY(mb, [d[0] * 17, -470, d[2] * 17], d, () => {
        mb.setColor(0xc9ced3, 0.4).setMat(0.5, 0, 2, Z_EXT); mb.cylinder(2.6, 8, 16);
        mb.setColor(0x8f969d, 0.4).setMat(0.7, 0, 2, Z_EXT); mb.cylinder(3.6, 0.8, 16, { y0: 7.2 });
        mb.setColor(0x60ff90, 0.5).setMat(0, 0, P.NAV, Z_EXT); mb.sphere(0.35, 6, 4, { center: [3.3, 8.2, 0] });
      });
    }
    // Note: comms mast with two Ka dishes and an optical terminal.
    mb.setColor(0xb8bdc2, 0.4).setMat(0.7, 0, 2, Z_EXT);
    mb.tube([[-17, -560, 0], [-58, -560, 0]], 0.8, 6);
    for (const [x, z] of [[-50, 4], [-58, -4]]) {
      withY(mb, [x, -560, z], [-0.3, 0.9, z > 0 ? 0.3 : -0.3], () => {
        mb.setColor(0xeef0f2, 0.3).setMat(0.2, 0, 0, Z_EXT);
        mb.lathe([[0, 0], [1.2, 0.15], [2.4, 0.6], [3.3, 1.2]], 16); mb.lathe([[0, 0], [1.2, 0.15], [2.4, 0.6], [3.3, 1.2]], 16, { flip: true });
        mb.setColor(0x8f969d, 0.4).setMat(0.7, 0, 2, Z_EXT); mb.cylinder(0.15, 2.4, 6);
      });
    }
    withY(mb, [-60, -560, 0], [-1, 0.2, 0], () => {
      mb.setColor(0x2f353b, 0.4).setMat(0.6, 0, 2, Z_EXT); mb.cylinder(0.8, 3, 12);
      mb.setColor(0x60ff90, 0.3).setMat(0, 0.8, 0, Z_EXT); mb.disc(0.6, 3.02, 12);
    });
    // Note: tank farm with a sunshade.
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU + 0.26, c = [Math.cos(a) * 30, -522, Math.sin(a) * 30];
      mb.setColor(i % 2 ? 0xe8e2d0 : 0xd6dde4, 0.35).setMat(0.3, 0, 0, Z_EXT); mb.sphere(5.5, 14, 10, { center: c });
      mb.setColor(0x8f969d, 0.4).setMat(0.7, 0, 2, Z_EXT); mb.tube([c, [Math.cos(a) * 18, -522, Math.sin(a) * 18]], 0.6, 5);
    }
    mb.setColor(0xd9b36a, 0.3).setMat(0.9, 0, 0, Z_EXT);
    mb.lathe([[40, -512], [20, -510]], 32); mb.lathe([[40, -512], [20, -510]], 32, { flip: true });
    // Note: EVA base: airlock with suitports and floodlights.
    withY(mb, [0, -592, -17], [0, 0, -1], () => {
      mb.setColor(0xdfe3e7, 0.4).setMat(0.2, 0, P.HULL, Z_EXT); mb.cylinder(2.6, 6, 16);
      mb.setColor(0x8f969d, 0.4).setMat(0.7, 0, 2, Z_EXT); mb.cylinder(3.0, 0.5, 16, { y0: 5.8 });
      mb.setColor(0xe6e9ec, 0.4).setMat(0.2, 0, 3, Z_EXT); mb.box([0, 2.5, 4.5], [3.2, 2.5, 1.2]);
      mb.setColor(0xff7a1a, 0.5).setMat(0, 0.3, 0, Z_EXT);
      for (let s = 0; s < 4; s++) mb.box([-2.2 + s * 1.45, 3.2, 5.75], [0.45, 0.6, 0.06]);
      mb.setColor(0xfff2dc, 0.4).setMat(0, 1.0, 0, Z_EXT); mb.box([0, 5.3, 5.8], [2.5, 0.12, 0.12]);
    });
    // Note: sample-receiving lab on its own truss.
    const dir = v3.normalize([0, 0, 0], [-1, 0, -1]), tr0 = [dir[0] * 18, -645, dir[2] * 18], tr1 = [dir[0] * 90, -645, dir[2] * 90];
    mb.setColor(0x9aa1a8, 0.4).setMat(0.7, 0, 2, Z_EXT);
    const side = v3.cross([0, 0, 0], dir, [0, 1, 0]);
    for (const [dy, ds] of [[1.2, 1.2], [1.2, -1.2], [-1.2, 1.2], [-1.2, -1.2]]) mb.tube([[tr0[0] + side[0] * ds, tr0[1] + dy, tr0[2] + side[2] * ds], [tr1[0] + side[0] * ds, tr1[1] + dy, tr1[2] + side[2] * ds]], 0.18, 4);
    for (let s = 0; s < 12; s++) {
      const f0 = s / 12, f1 = (s + 1) / 12, p0 = v3.lerp([0, 0, 0], tr0, tr1, f0), p1 = v3.lerp([0, 0, 0], tr0, tr1, f1);
      mb.tube([[p0[0] + side[0] * 1.2, p0[1] + 1.2, p0[2] + side[2] * 1.2], [p1[0] - side[0] * 1.2, p1[1] - 1.2, p1[2] - side[2] * 1.2]], 0.1, 4);
    }
    withY(mb, tr1, dir, () => {
      mb.setColor(0xf0f2f4, 0.4).setMat(0.15, 0, P.HULL, Z_EXT); mb.cylinder(4, 12, 16);
      mb.setColor(0xff7a1a, 0.5).setMat(0, 0, 0, Z_EXT); mb.cylinder(4.05, 0.6, 16, { y0: 9, capTop: false, capBottom: false });
      mb.setColor(0xffe0b0, 0.4).setMat(0, 0.35, 0, Z_EXT | F_NIGHT); mb.cylinder(4.06, 0.5, 16, { y0: 5, capTop: false, capBottom: false });
    });
    // Note: reactor boom: truss, shadow-shield cone, reactor, radiator wings and axial thrusters.
    mb.setColor(0x8f969d, 0.45).setMat(0.7, 0, 2, Z_EXT);
    const yA = -661, yB = -1440, TW = 4;
    const corners = [[TW, TW], [-TW, TW], [-TW, -TW], [TW, -TW]];
    for (const [x, z] of corners) mb.tube([[x, yA, z], [x, yB, z]], 0.5, 5);
    for (let y = yA; y > yB; y -= 20) {
      for (let c = 0; c < 4; c++) {
        const [x0, z0] = corners[c], [x1, z1] = corners[(c + 1) % 4];
        mb.tube([[x0, y, z0], [x1, y, z1]], 0.25, 4);
        mb.tube([[x0, y, z0], [x1, y - 20, z1]], 0.18, 4);
      }
    }
    mb.setColor(0xd0d4d8, 0.4).setMat(0.3, 0, P.HULL, Z_EXT);
    mb.lathe(dup([[5, -1392], [18, -1372], [18, -1368], [4, -1368]]).slice(0, 6), 32);
    mb.setColor(0x9aa1a8, 0.35).setMat(0.7, 0, 2, Z_EXT);
    mb.cylinder(4.5, 22, 20, { y0: -1418 });
    mb.sphere(4.5, 16, 8, { center: [0, -1418, 0] });
    mb.setColor(0xeef0f2, 0.35).setMat(0.2, 0, P.RADIATOR, Z_EXT);
    for (const sg of [-1, 1]) {
      mb.box([sg * (TW + 48), -1080, 0], [44, 250, 0.35]);
      mb.setColor(0x8f969d, 0.45).setMat(0.7, 0, 2, Z_EXT);
      for (const y of [-860, -1080, -1300]) mb.tube([[sg * TW, y, 0], [sg * (TW + 6), y, 0]], 0.8, 5);
      mb.setColor(0xeef0f2, 0.35).setMat(0.2, 0, P.RADIATOR, Z_EXT);
    }
    const plumes = [];
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * TAU + Math.PI / 4, cx = Math.cos(a) * 13, cz = Math.sin(a) * 13;
      mb.setColor(0x8f969d, 0.45).setMat(0.7, 0, 2, Z_EXT);
      mb.tube([[Math.cos(a) * 4, -1432, Math.sin(a) * 4], [cx, -1436, cz]], 0.6, 5);
      for (let j = 0; j < 3; j++) {
        const b = j / 3 * TAU, x = cx + Math.cos(b) * 2.2, z = cz + Math.sin(b) * 2.2;
        mb.setColor(0x3a3f45, 0.35).setMat(0.8, 0, 2, Z_EXT);
        withY(mb, [x, -1436, z], [0, -1, 0], () => mb.cylinder(0.9, 2.2, 12, { rTop: 1.2, capTop: false }));
        mb.setColor(0x7fb0ff, 0.3).setMat(0, 0.9, 0, Z_EXT);
        mb.disc(1.1, -1438.1, 12, true);
        mb.transform(m4.fromTranslation(m4.create(), [x, 0, z]), mb.vertexCount - 14);
        plumes.push([x, -1438.2, z]);
      }
    }
    const mesh = mb.upload();
    H.render.addDynamic({ mesh, bounds: mesh.bounds, castShadow: false, getModel: getDespun });
    // Note: faint blue ion plumes as additive glass glow.
    const pl = newB(2048);
    for (const p of plumes) pl.cylinder(1.1, 55, 12, { rTop: 5.5, y0: 0, capTop: false, capBottom: false }), pl.transform(m4.multiply(m4.create(), m4.fromTranslation(m4.create(), p), m4.fromAxisAngle(m4.create(), [1, 0, 0], Math.PI)), pl.vertexCount - 26);
    const arr = pl.toArrays(), uv = new Float32Array(arr.positions.length / 3 * 2);
    for (let i = 0; i < uv.length / 2; i++) uv[i * 2 + 1] = Math.min(1, Math.max(0, (-1438 - arr.positions[i * 3 + 1]) / 55));
    H.glass.add({ positions: arr.positions, normals: arr.normals, bounds: arr.bounds, frameUV: uv, glow: [0.12, 0.24, 0.7], zone: Z_EXT, dynamicModel: getDespun });
  }

  // ---------- glazier crawlers (custom instanced program, animated on the GPU) ----------
  const CRAWL_VS = `
#include DEPTH_VS
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec4 aMat;
layout(location = 4) in vec3 iPos;
layout(location = 5) in vec4 iRotScale;
out vec3 vWorld;
out vec3 vNormal;
out vec4 vColor;
out vec4 vMat;
flat out int vZone;
void main() {
  float phi = iPos.y + iPos.z * sin(timeSec() * iRotScale.x + iRotScale.y);
  float side = iRotScale.z;
  float th = iPos.x;
  float r = TUBE_R + (side > 0.0 ? 0.02 : -0.82);
  float cp = cos(phi), sp = sin(phi);
  vec3 radial = vec3(cos(th), 0.0, sin(th));
  vec3 t = vec3(-sin(th), 0.0, cos(th));
  vec3 N = radial * cp + vec3(0.0, sp, 0.0);
  vec3 Tp = -radial * sp + vec3(0.0, cp, 0.0);
  float rho = R_TUBE + r * cp;
  vec3 c = radial * rho + vec3(0.0, r * sp, 0.0);
  vec3 lp = aPos, ln = aNormal;
  lp.x *= rho * RIB_DT / 12.18;
  lp.y *= side;
  ln.y *= side;
  vec3 wp = c + t * lp.x + N * lp.y + Tp * lp.z;
  vWorld = wp;
  vNormal = t * ln.x + N * ln.y + Tp * ln.z;
  vColor = aColor;
  vMat = aMat;
  vZone = side > 0.0 ? ZONE_EXTERIOR : ZONE_RING;
  vec3 rel = wp - uCamPos.xyz;
  gl_Position = dot(rel, rel) > 1.0e6 ? vec4(0.0, 0.0, -2.0, 1.0) : toClip(rel);
}`;
  const CRAWL_FS = `
#include DEPTH_FS
#include LIGHTING
in vec3 vWorld;
in vec3 vNormal;
in vec4 vColor;
in vec4 vMat;
flat in int vZone;
out vec4 outColor;
void main() {
  Surface s = surfaceDefault();
  s.albedo = srgbToLinear(vColor.rgb);
  s.rough = vColor.a;
  s.metal = vMat.x;
  vec3 V = normalize(uCamPos.xyz - vWorld);
  vec3 n = normalize(vNormal);
  if (dot(n, V) < 0.0) n = -n;
  s.normal = n;
  s.emissive = s.albedo * vMat.y * 10.0 * (0.3 + 0.7 * step(0.5, fract(timeSec() * 0.8 + vWorld.x * 0.01)));
  outColor = vec4(applyFog(shade(s, vWorld, V, vZone), vWorld, vZone), 1.0);
  writeDepth();
}`;
  let crawlProg = null, crawlMesh = null;
  function buildCrawlers() {
    crawlProg = H.gl.program('structure-crawlers', CRAWL_VS, CRAWL_FS, { RIB_DT: RIB.toFixed(9) });
    const mb = newB(512);
    mb.setColor(0xd8dcdf, 0.4).setMat(0.5, 0, 0, 0);
    mb.box([6.09, 0.34, 0], [5.8, 0.16, 0.22]);
    mb.setColor(0x4a5057, 0.4).setMat(0.7, 0, 0, 0);
    mb.box([0.25, 0.28, 0], [0.4, 0.28, 0.7]);
    mb.box([11.93, 0.28, 0], [0.4, 0.28, 0.7]);
    mb.setColor(0xe8761e, 0.5).setMat(0.1, 0, 0, 0);
    mb.box([4.6, 0.75, 0], [0.8, 0.4, 0.65]);
    mb.setColor(0x9aa0a6, 0.4).setMat(0.7, 0, 0, 0);
    mb.box([4.6, 0.3, 0.9], [0.08, 0.3, 0.08]);
    mb.setColor(0xffb020, 0.5).setMat(0, 0.9, 0, 0);
    mb.box([4.6, 1.2, 0], [0.12, 0.08, 0.12]);
    crawlMesh = H.mat.instanced(mb.upload(), new Float32Array(crawlers));
  }

  // ---------- public API ----------
  H.structure = {
    // Note: spoke stack doors: end 'ring' | 'hub'; they start open (the cab passes through).
    spokeDoor(k, end, open) { for (const d of spokeDoors) if (d.k === k && d.end === end) d.open = !!open; },
    spokeDoorAmt(k, end) { for (const d of spokeDoors) if (d.k === k && d.end === end) return d.amt; return 1; },
    gateDoors,
    gatePanelRows,
    gateKit: Object.assign({}, GATE_KIT, { panel: GATE_PANEL }),
    gateMem,
    spokeDoors,
    tubePoint,
    PHI_D,
    louverPanels: { count: LOUVER_PANELS, of: NPANEL },
  };

  H.addModule({
    name: 'structure',
    order: 20,
    label: 'Raising the ring',
    transparentOrder: 30,
    init(ctx) {
      H.glass._init();
      buildRibMeshes();
      const lm = newB(64).setColor(0xe8ebee, 0.4).setMat(0.3, 0, 3, Z_RING);
      lm.box([0, 1.9, 0], [0.1, 1.9, 1.95]);
      leafMain = lm.upload();
      const ls = newB(64).setColor(0xe8ebee, 0.4).setMat(0.3, 0, 3, Z_RING);
      ls.box([0, 1.6, 0], [0.1, 1.6, 1.35]);
      leafSide = ls.upload();
      buildMembraneMeshes();
      for (let i = 0; i < C.N_CHUNKS; i++) {
        buildChunk(i);
        if (i % 16 === 0) ctx.progress(i / C.N_CHUNKS * 0.7, 'Raising the ring');
      }
      for (let k = 0; k < C.N_SPOKES; k++) { buildTower(k); buildSpoke(k); }
      for (let k = 0; k < C.N_CORRIDORS; k++) buildCorridor(k);
      ctx.progress(0.8, 'Closing the hub');
      buildHub();
      buildDespun();
      buildCrawlers();
      // Note: proximity is the gates' normal local controller: it requests the leaves open; with the ops boundary model present the request goes through it (mode auto) and the leaves follow its actual position.
      H.events.on('door-near', (e) => { for (const d of gateDoors) if (d.id === e.id) { d.open = true; gatePresence(d, true); } });
      H.events.on('door-far', (e) => { for (const d of gateDoors) if (d.id === e.id) { d.open = false; gatePresence(d, false); } });
      // Note: G15.4: a leaf that stops a walker raises door-blocked from the physics; the status line names the cause and the soft thud comes from the audio listener.
      H.events.on('door-blocked', (e) => { for (const d of gateDoors) if (d.id === e.id) { d.blockedCause = blockCause(d); d.blockedN = (d.blockedN || 0) + 1; H.phys.notice('Gate ' + H.C.GATE_NAMES[d.gi] + ': ' + d.blockedCause, 3); } });
    },
    lateInit() {
      H.glass._lateInit();
      if (!H.places.get('gate-A1')) H.places.add({ id: 'gate-A1', label: 'Gate A1', pos: geo.deckPoint(C.GATE_THETA[0] - 16 / C.R_FLOOR, 0, 0).pos, look: geo.frameAt(C.GATE_THETA[0]).t });
    },
    update(dt) {
      const rate = 2.6 * dt;
      // Note: C&W: door lamps of a gate bounding a compartment with an annunciated emergency flash red at 1 Hz (lamp dark between flashes).
      const cw = H.ops && H.ops.cw && typeof H.ops.cw.gateEmergency === 'function' ? H.ops.cw : null;
      const blink = Math.floor(H.time.real * 2) % 2 === 0;
      for (let g = 0; g < gateEmerg.length; g++) { let e = false; if (cw) { try { e = cw.gateEmergency(g); } catch (err) { e = false; } } gateEmerg[g] = e; }
      for (let i = 0; i < gateDoors.length; i++) {
        const d = gateDoors[i], m = gateModel(d);
        // Note: the ops boundary model owns the leaves' actual position when present (collision reads amt); otherwise the local proximity controller animates them.
        if (m) { d.amt = m.position; d.requested = m.requested; d.sealed = m.sealed; d.bound = true; if (gateMem[d.gi]) gateMem[d.gi].mem = m.membrane; d.lamp = lampState(d, m); }
        else { d.amt = d.open ? Math.min(1, d.amt + rate) : Math.max(0, d.amt - rate * 0.6); d.bound = false; d.lamp = 0; }
        d.jam = !!(m && m.gate.blocked && jammedLeaf(d));
        if (d.jam !== !!d.jamSeen || (d.jam && ++d.jamN % 120 === 0)) { d.jamSeen = d.jam; jamLeaf(d); }
        if (gateEmerg[d.gi] && d.lamp !== -1) d.lamp = blink ? 2 : -1;
      }
      // Note: spoke end doors follow the elevator module's open requests when it provides them.
      const el = H.elevators && H.elevators.spokeDoorOpen ? H.elevators : null;
      for (let i = 0; i < spokeDoors.length; i++) { const d = spokeDoors[i]; if (el) d.open = el.spokeDoorOpen(d.k, d.end === 'hub' ? 'garden' : 'ring'); d.amt = d.open ? Math.min(1, d.amt + 0.4 * dt) : Math.max(0, d.amt - 0.4 * dt); }
      // Note: petals ease toward the staged target (smoothstep of eclipsePrep); a clock jump (prep step > 0.05) snaps them.
      const pp = H.env.eclipsePrep || 0, want = PETAL_MAX * pp * pp * (3 - 2 * pp);
      petal.ang = Math.abs(pp - petal.prep) > 0.05 || dt > 0.5 ? want : petal.ang + (want - petal.ang) * Math.min(1, dt * 0.8);
      petal.prep = pp;
    },
    drawOpaque(f) {
      if (!crawlProg || !crawlMesh) return;
      const gl = H.gl.ctx;
      crawlProg.use();
      gl.disable(gl.CULL_FACE);
      f.drawMesh(crawlMesh);
    },
    drawTransparent(f) { H.glass._draw(f); },
  });
})();
} catch (e) { __halcyonFileError("20-structure.js", e); } }
