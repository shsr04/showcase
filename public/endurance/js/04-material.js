'use strict';
/* ==== 04-material.js ==== */
window.__halcyonFile = "04-material.js";
{ try {
// Note: standard material (static + instanced + depth variants), pattern and light registries, MeshBuilder, geo helpers.
H.geo = (() => {
  const C = H.C;
  const geo = {
    cyl(theta, y, rho, out) { out = out || [0, 0, 0]; out[0] = rho * Math.cos(theta); out[1] = y; out[2] = rho * Math.sin(theta); return out; },
    toCyl(p) { let th = Math.atan2(p[2], p[0]); if (th < 0) th += C.TAU; return { theta: th, y: p[1], rho: Math.hypot(p[0], p[2]) }; },
    theta(p) { const th = Math.atan2(p[2], p[0]); return th < 0 ? th + C.TAU : th; },
    rho: (p) => Math.hypot(p[0], p[2]),
    up(p, out) {
      out = out || [0, 0, 0];
      const l = Math.hypot(p[0], p[2]);
      if (l < 1e-6) { out[0] = 1; out[1] = 0; out[2] = 0; return out; }
      out[0] = -p[0] / l; out[1] = 0; out[2] = -p[2] / l; return out;
    },
    tangent(p, out) {
      out = out || [0, 0, 0];
      const l = Math.hypot(p[0], p[2]);
      if (l < 1e-6) { out[0] = 0; out[1] = 0; out[2] = 1; return out; }
      out[0] = -p[2] / l; out[1] = 0; out[2] = p[0] / l; return out;
    },
    frameAt(theta) {
      const c = Math.cos(theta), s = Math.sin(theta);
      return { t: [-s, 0, c], up: [-c, 0, -s], Y: [0, 1, 0] };
    },
    // Note: point on the ring deck at azimuth theta, lateral y, height h above the floor, plus its local frame.
    deckPoint(theta, y, h = 0) {
      const f = geo.frameAt(theta);
      f.pos = geo.cyl(theta, y, C.R_FLOOR - h);
      return f;
    },
    // Note: direction at heading yaw in the local ground frame at p: cos(yaw)*t + sin(yaw)*Y.
    dirAt(p, yaw, out) {
      out = out || [0, 0, 0];
      const t = geo.tangent(p, _t);
      const c = Math.cos(yaw), s = Math.sin(yaw);
      out[0] = t[0] * c; out[1] = s; out[2] = t[2] * c;
      return out;
    },
    // Note: local→world matrix at pos: +X → dirAt(yaw), +Y → up(pos), +Z → X × up; uniform scale; allocates only without out.
    basis(pos, yaw = 0, scale = 1, out) {
      out = out || H.m4.create();
      geo.up(pos, _u);
      geo.dirAt(pos, yaw, _x);
      H.v3.cross(_z, _x, _u);
      return H.m4.fromBasis(out, _x, _u, _z, pos, scale);
    },
    shellRho: (y) => Math.sqrt(Math.max(0, C.SPHERE_INNER * C.SPHERE_INNER - y * y)),
    sRing: (theta) => theta * C.R_FLOOR,
    sGarden: (theta) => theta * C.GARDEN_RHO0,
    spokeTheta: (k) => C.SPOKE_THETA[((k % 6) + 6) % 6],
    chunkTheta: (i) => (((i % C.N_CHUNKS) + C.N_CHUNKS) % C.N_CHUNKS) * C.CHUNK_DTHETA,
    chunkOf: (theta) => Math.floor((H.M.wrapAngle(theta) + C.CHUNK_DTHETA / 2) / C.CHUNK_DTHETA) % C.N_CHUNKS,
    // Note: central lift chord point p(s) = CLIFT_MID + s * CLIFT_DIR (y = 0), s in [-CLIFT_HALF, CLIFT_HALF].
    cliftPoint(s, out) {
      out = out || [0, 0, 0];
      out[0] = C.CLIFT_MID[0] + s * C.CLIFT_DIR[0]; out[1] = 0; out[2] = C.CLIFT_MID[2] + s * C.CLIFT_DIR[2];
      return out;
    },
    cliftS: (p) => (p[0] - C.CLIFT_MID[0]) * C.CLIFT_DIR[0] + (p[2] - C.CLIFT_MID[2]) * C.CLIFT_DIR[2],
    // Note: the two ground stations where the chord meets rho = GARDEN_RHO0 (azimuths ≈ 32.65° and 207.35°).
    cliftEnds() {
      const h = C.CLIFT_HALF;
      return {
        half: h,
        a: { s: -h, pos: geo.cliftPoint(-h), theta: C.CLIFT_END_THETA[0] },
        b: { s: h, pos: geo.cliftPoint(h), theta: C.CLIFT_END_THETA[1] },
      };
    },
  };
  const _t = [0, 0, 0], _u = [0, 0, 0], _x = [0, 0, 0], _z = [0, 0, 0];
  return geo;
})();

H.mat = (() => {
  const patterns = new Map();
  const patternHelpers = new Map();
  const patternOwner = new Map();
  const lights = [];
  let dirty = true;
  let built = false;
  // Note: every standard-family Program by name (depth, full, variants); variantDefs remembers how to rebuild each variant.
  const progs = new Map();
  const variantDefs = new Map();
  const variantCache = new Map();
  const FLAG = { ZONE_MASK: 3, NIGHT_EMISSIVE: 4, WIND: 8, DOUBLE_SIDED: 16 };
  const RANGES = [[0, 15, 'core'], [16, 39, 'structure'], [40, 63, 'ring'], [64, 79, 'veg'], [80, 111, 'garden'], [112, 127, 'water'], [128, 143, 'elevators']];
  // Note: owner of a registration = the source file being executed (the build sets window.__halcyonFile per file), null at runtime.
  function currentOwner() {
    const f = window.__halcyonFile;
    if (!f) return null;
    const n = parseInt(f, 10);
    if (n <= 9 || n === 99) return 'core';
    return f.replace(/^\d+-/, '').replace(/\.js$/, '');
  }

  function addPattern(id, body, helpers) {
    id |= 0;
    if (id < 0 || id > 255) { H.error('mat.addPattern: id out of range ' + id); return; }
    const owner = currentOwner();
    if (owner) {
      const r = RANGES.find((x) => x[2] === owner);
      if (!r) { H.error(`mat.addPattern: module "${owner}" has no pattern id range (id ${id})`); return; }
      if (id < r[0] || id > r[1]) { H.error(`mat.addPattern: id ${id} is outside the ${owner} range ${r[0]}-${r[1]}`); return; }
    }
    const prevOwner = patternOwner.get(id);
    if (patterns.has(id)) {
      if (patterns.get(id) === body && (patternHelpers.get(id) || '') === (helpers || '')) return;
      if (prevOwner && owner && prevOwner !== owner) { H.error(`mat.addPattern: id ${id} already registered by ${prevOwner} (collision from ${owner})`); return; }
      H.warn('mat.addPattern: replacing pattern ' + id);
    }
    patterns.set(id, body);
    patternOwner.set(id, owner || prevOwner || null);
    if (helpers) patternHelpers.set(id, helpers); else patternHelpers.delete(id);
    dirty = true;
  }
  function addLight(name, body) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) { H.error('mat.addLight: bad name ' + name); return; }
    const owner = currentOwner();
    const i = lights.findIndex((l) => l.name === name);
    if (i >= 0) {
      const l = lights[i];
      if (l.body === body) return;
      if (l.owner && owner && l.owner !== owner) { H.error(`mat.addLight: light "${name}" already registered by ${l.owner} (collision from ${owner})`); return; }
      lights[i] = { name, body, owner: owner || l.owner };
    } else lights.push({ name, body, owner });
    dirty = true;
  }
  // Note: interior snippets: float interior_<name>(vec3 wp, int zone) returns 1 inside enclosed spaces (no daylight), 0 in the open.
  const interiors = [];
  function addInterior(name, body, helpers = '') {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) { H.error('mat.addInterior: bad name ' + name); return; }
    const owner = currentOwner();
    const i = interiors.findIndex((l) => l.name === name);
    if (i >= 0) {
      const l = interiors[i];
      if (l.body === body && l.helpers === helpers) return;
      if (l.owner && owner && l.owner !== owner) { H.error(`mat.addInterior: "${name}" already registered by ${l.owner} (collision from ${owner})`); return; }
      interiors[i] = { name, body, helpers, owner: owner || l.owner };
    } else interiors.push({ name, body, helpers, owner });
    dirty = true;
  }
  // Note: GLSL function names defined in pattern helpers, to catch cross-pattern duplicates before they break compilation.
  const FN_RE = /\b(?:void|float|int|uint|bool|[iu]?vec[234]|mat[234](?:x[234])?|Surface)\s+([A-Za-z_]\w*)\s*\(/g;
  function checkHelperNames() {
    const seen = new Map();
    for (const [id, src] of patternHelpers) {
      FN_RE.lastIndex = 0;
      let m;
      const local = new Set();
      while ((m = FN_RE.exec(src))) {
        if (local.has(m[1])) continue;
        local.add(m[1]);
        if (seen.has(m[1])) H.error(`mat: helper function "${m[1]}" is defined by patterns ${seen.get(m[1])} and ${id}; prefix helper names with your module`);
        else seen.set(m[1], id);
      }
    }
  }

  const VS = `
#include DEPTH_VS
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec4 aMat;
#ifdef INSTANCED
layout(location = 4) in vec3 iPos;
layout(location = 5) in vec4 iRotScale;
#endif
uniform mat4 uModel;
out vec3 vWorld;
out vec3 vNormal;
out vec4 vColor;
out vec4 vMat;
flat out int vFlags;
flat out int vPattern;
void main() {
  vec3 p = aPos;
  vec3 n = aNormal;
  int flags = int(aMat.w * 255.0 + 0.5);
  vec4 col = aColor;
#ifdef INSTANCED
  vec3 up = upAt(iPos);
  vec3 t = tangentAt(iPos);
  float cy = cos(iRotScale.x), sy = sin(iRotScale.x);
  vec3 X = t * cy + vec3(0.0, sy, 0.0);
  vec3 Z = cross(X, up);
  vec3 lp = p * iRotScale.y;
  if ((flags & 8) != 0) {
    float hh = max(lp.y, 0.0);
    float ph = iRotScale.z * 6.2831 + dot(iPos, vec3(0.031, 0.017, 0.029));
    vec2 w = vec2(sin(timeSec() * 1.3 + ph), cos(timeSec() * 0.9 + ph * 1.7));
    lp.xz += w * hh * hh * 0.0035;
  }
  p = iPos + X * lp.x + up * lp.y + Z * lp.z;
  n = X * n.x + up * n.y + Z * n.z;
  col.rgb *= 0.9 + 0.2 * fract(iRotScale.z * 7.31);
#else
  if ((flags & 8) != 0) {
    float ph = dot(p, vec3(0.13, 0.07, 0.11));
    p += (tangentAt(p) * sin(timeSec() * 1.4 + ph) + vec3(0.0, cos(timeSec() * 1.1 + ph), 0.0)) * 0.05;
  }
#endif
  vec4 wp = uModel * vec4(p, 1.0);
  vWorld = wp.xyz;
  vNormal = mat3(uModel) * n;
  vColor = col;
  vMat = aMat;
  vFlags = flags;
  vPattern = int(aMat.z * 255.0 + 0.5);
  gl_Position = toClip(wp.xyz - uCamPos.xyz);
}`;

  const DEPTH_FS_SRC = `
#include DEPTH_FS
out vec4 outColor;
void main() { writeDepth(); outColor = vec4(1.0); }`;

  // Note: pattern "key" = bitmask of the non-core id ranges a mesh uses (core patterns 0-15 are in every variant).
  const OTHER_BIT = 1 << RANGES.length;
  function patternBit(id) {
    for (let r = 0; r < RANGES.length; r++) if (id >= RANGES[r][0] && id <= RANGES[r][1]) return r === 0 ? 0 : 1 << r;
    return OTHER_BIT;
  }
  function keyName(key) {
    if (key === undefined || key === null) return 'all';
    const n = [];
    for (let r = 1; r < RANGES.length; r++) if (key & (1 << r)) n.push(RANGES[r][2]);
    if (key & OTHER_BIT) n.push('other');
    return n.length ? n.join('+') : 'core';
  }
  function variantName(inst, key) {
    const base = inst ? 'standardInstanced' : 'standard';
    return key === undefined || key === null ? base : base + ':' + keyName(key);
  }

  function buildFS(key) {
    const all = key === undefined || key === null;
    const ids = [...patterns.keys()].filter((id) => all || (patternBit(id) & key) === patternBit(id)).sort((a, b) => a - b);
    const fns = ids.map((id) => {
      const b = patterns.get(id);
      return /void\s+pattern_\d+\s*\(/.test(b) ? b : `void pattern_${id}(inout Surface s, vec3 wp, vec3 n, vec3 up, vec4 mat) {\n${b}\n}`;
    }).join('\n');
    const cases = ids.map((id) => `    case ${id}: pattern_${id}(s, wp, n, up, mat); break;`).join('\n');
    // Note: all helpers stay in every variant (a pattern may call another pattern's helper); unused ones are dead code.
    const helpers = [...patternHelpers.keys()].sort((a, b) => a - b).map((k) => patternHelpers.get(k)).join('\n');
    return `
#include DEPTH_FS
#include LIGHTING
in vec3 vWorld;
in vec3 vNormal;
in vec4 vColor;
in vec4 vMat;
flat in int vFlags;
flat in int vPattern;
out vec4 outColor;
#ifdef LOD_FADE
uniform float uLodFade;
#endif
// Note: seamless surface coordinates in tile units (arc around the axis quantized to whole tiles, then y or radius).
vec2 surfUV(vec3 wp, vec3 n, float tile) {
  float rho = length(wp.xz);
  // Note: the whole-tile count comes from 6 m rho bands, so walls and slopes change it only on a horizontal row line, not every few cm.
  float N = floor(TAU * (floor(rho / 6.0) * 6.0 + 3.0) / tile + 0.5);
  float u = thetaOf(wp) / TAU * N;
  vec3 up = upAt(wp);
  float au = abs(dot(n, up)), ay = abs(n.y), at = abs(dot(n, tangentAt(wp)));
  if (au >= ay && au >= at) return vec2(u, wp.y / tile);
  if (ay >= at) return vec2(u, rho / tile);
  return vec2(rho / tile, wp.y / tile);
}
float patternFade(vec2 uv) { vec2 w = fwidth(uv); return saturate(1.0 - (w.x + w.y) * 2.5); }
${helpers}
${fns}
void applyPattern(int id, inout Surface s, vec3 wp, vec3 n, vec3 up, vec4 mat) {
  switch (id) {
${cases}
    default: break;
  }
}
void main() {
#ifdef LOD_FADE
  // Note: X45 dithered LOD cross-fade: the outgoing LOD keeps d < k, the incoming one d >= k (same IGN pattern as the veg fade).
  if (uLodFade != 0.0) { float dq = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); if (uLodFade > 0.0 ? dq >= uLodFade : dq < -uLodFade) discard; }
#endif
  Surface s;
  s.albedo = srgbToLinear(vColor.rgb);
  s.rough = vColor.a;
  s.metal = vMat.x;
  vec3 n = normalize(vNormal);
  if ((vFlags & 16) != 0 && !gl_FrontFacing) n = -n;
  s.normal = n;
  s.emissive = s.albedo * vMat.y * 10.0;
  if ((vFlags & 4) != 0) s.emissive *= lampLevel(vWorld) * lampTint();
  s.ao = 1.0 - float((vFlags >> 5) & 7) * 0.1;
  int zone = vFlags & 3;
  applyPattern(vPattern, s, vWorld, n, upAt(vWorld), vMat);
  vec3 V = normalize(uCamPos.xyz - vWorld);
  vec3 col = shade(s, vWorld, V, zone);
  col = applyFog(col, vWorld, zone);
  outColor = vec4(col, 1.0);
  writeDepth();
}`;
  }

  // Note: plain variants whose pattern key has a cross-fading static (render.addStatic fade) get LOD_FADE (uniform uLodFade + discard).
  const fadeKeys = new Set();
  function enableLodFade(key) {
    const k = key === undefined || key === null ? -1 : key;
    if (fadeKeys.has(k)) return;
    fadeKeys.add(k);
    if (built) dirty = true;
  }
  function compileVariant(name) {
    const d = variantDefs.get(name);
    const defs = d.inst ? { INSTANCED: 1 } : fadeKeys.has(d.key === undefined ? -1 : d.key) ? { LOD_FADE: 1 } : {};
    const p = H.gl.program(name, VS, buildFS(d.key), defs);
    if (p) progs.set(name, p);
    return progs.get(name) || null;
  }
  // Note: the standard program for one instancing mode and pattern key (undefined = every pattern), compiled on first request.
  function variant(inst, key) {
    if (!built || dirty) build();
    const ck = (key === undefined || key === null ? -1 : key) * 2 + (inst ? 1 : 0);
    let p = variantCache.get(ck);
    if (p) return p;
    const name = variantName(inst, key);
    if (!variantDefs.has(name)) variantDefs.set(name, { inst: !!inst, key: key === undefined || key === null ? undefined : key });
    p = progs.get(name) || compileVariant(name);
    if (p) variantCache.set(ck, p);
    return p;
  }
  // Note: submits the variants that the current render items need (statics, dynamics, all LODs); cheap when nothing is new.
  function prepare() {
    if (!built || dirty) return build();
    const R = H.render;
    if (!R || !R.statics) return;
    const want = (it) => {
      if (typeof it.program !== 'string') return;
      const meshes = it.lods ? it.lods.map((l) => l.mesh) : [it.mesh];
      for (const m of meshes) if (m) variant(m.instanceCount > 0, m.patternKey);
    };
    R.statics.forEach(want);
    R.dynamics.forEach(want);
  }

  // Note: (re)compiles the depth programs and every known variant; Program objects are stable, a failed rebuild keeps the previous one.
  function build() {
    const t0 = performance.now();
    checkHelperNames();
    built = true;
    dirty = false;
    variantCache.clear();
    const dp = (name, inst) => { const p = H.gl.program(name, VS, DEPTH_FS_SRC, inst ? { INSTANCED: 1 } : {}); if (p) progs.set(name, p); };
    dp('standardDepth', false);
    dp('standardInstancedDepth', true);
    for (const name of variantDefs.keys()) compileVariant(name);
    // Note: one plain variant per range with registered patterns (the usual mesh), so meshes uploaded in lateInit find theirs in the boot batch.
    const bits = new Set([0]);
    for (const id of patterns.keys()) bits.add(patternBit(id));
    for (const b of bits) variant(false, b);
    prepare();
    H.mat.buildMs = performance.now() - t0;
    const out = {};
    for (const [k, v] of progs) out[k] = v;
    return out;
  }

  // Note: returns a standard-family program by name ('standard' / 'standardInstanced' = every pattern, compiled on demand).
  function get(name) {
    if (!built || dirty) build();
    if (name === 'standard') return variant(false);
    if (name === 'standardInstanced') return variant(true);
    return progs.get(name) || null;
  }

  const IDENT = H.gl.IDENTITY;

  function setupAttribs(gl, vbo) {
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 32, 24);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 32, 28);
  }

  // Note: wraps a standard mesh with per-instance data (7 floats: x, y, z, yaw, scale, seed, extra).
  function instanced(base, data, count) {
    const gl = H.gl.ctx;
    count = count === undefined ? Math.floor(data.length / 7) : count;
    const ib = H.gl.buffer(data, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
    const vao = H.gl.vao((g) => {
      setupAttribs(g, base.vbo);
      g.bindBuffer(g.ARRAY_BUFFER, ib);
      g.enableVertexAttribArray(4); g.vertexAttribPointer(4, 3, g.FLOAT, false, 28, 0); g.vertexAttribDivisor(4, 1);
      g.enableVertexAttribArray(5); g.vertexAttribPointer(5, 4, g.FLOAT, false, 28, 12); g.vertexAttribDivisor(5, 1);
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, base.ibo);
    });
    const m = {
      vao, vbo: base.vbo, ibo: base.ibo, count: base.count, indexType: base.indexType, mode: base.mode,
      instanceBuffer: ib, instanceCount: count, base, bounds: instanceBounds(base, data, count),
      vertexCount: base.vertexCount, patternKey: base.patternKey,
    };
    return m;
  }
  function updateInstances(m, data, count) {
    const gl = H.gl.ctx;
    count = count === undefined ? Math.floor(data.length / 7) : count;
    gl.bindBuffer(gl.ARRAY_BUFFER, m.instanceBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    m.instanceCount = count;
    m.bounds = instanceBounds(m.base, data, count);
  }
  function instanceBounds(base, d, n) {
    if (!n) return { c: [0, 0, 0], r: 0 };
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, smax = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 7;
      if (d[o] < x0) x0 = d[o]; if (d[o] > x1) x1 = d[o];
      if (d[o + 1] < y0) y0 = d[o + 1]; if (d[o + 1] > y1) y1 = d[o + 1];
      if (d[o + 2] < z0) z0 = d[o + 2]; if (d[o + 2] > z1) z1 = d[o + 2];
      if (d[o + 4] > smax) smax = d[o + 4];
    }
    const br = base.bounds ? Math.hypot(...base.bounds.c) + base.bounds.r : 1;
    return { c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], r: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + br * smax };
  }

  return {
    FLAG, RANGES,
    addPattern, addLight, addInterior,
    lightSnippets: () => lights.slice(),
    interiorSnippets: () => interiors.slice(),
    patternIds: () => [...patterns.keys()],
    patternOwner: (id) => patternOwner.get(id) || null,
    get,
    build,
    variant,
    prepare,
    patternBit,
    variantName,
    enableLodFade,
    lodFadeKeys: () => [...fadeKeys],
    isDirty: () => dirty,
    setupAttribs,
    instanced,
    updateInstances,
    IDENTITY: IDENT,
    STANDARD_VS: VS,
    DEPTH_ONLY_FS: DEPTH_FS_SRC,
    get standard() { return get('standard'); },
    get standardInstanced() { return get('standardInstanced'); },
  };
})();

// Note: core patterns 0-5.
H.mat.addPattern(0, '');
H.mat.addPattern(1, `
  vec2 uv = surfUV(wp, n, 1.0);
  float row = floor(uv.y);
  uv.x += mod(row, 2.0) * 0.5;
  vec2 cell = floor(uv), f = fract(uv);
  float h = hash12(cell);
  float e = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  float k = patternFade(uv);
  float grout = (1.0 - smoothstep(0.012, 0.03, e)) * k;
  s.albedo *= mix(1.0, (0.9 + 0.2 * h) * (0.95 + 0.1 * vnoise2(uv * 5.3)), k) * (1.0 - grout * 0.35);
  s.rough = clamp(s.rough + (h - 0.5) * 0.12 * k + grout * 0.2, 0.05, 1.0);
`);
H.mat.addPattern(2, `
  vec2 uv = surfUV(wp, n, 0.02);
  float k = patternFade(uv * 0.02);
  float st = vnoise2(vec2(uv.x * 0.02, uv.y * 3.0)) * 0.6 + vnoise2(vec2(uv.x * 0.2, uv.y * 11.0)) * 0.4;
  s.albedo *= 1.0 + (st - 0.5) * 0.14 * k;
  s.rough = clamp(s.rough + (st - 0.5) * 0.12 * k, 0.05, 1.0);
`);
H.mat.addPattern(3, `
  vec2 uv = surfUV(wp, n, 1.0) * vec2(0.5, 1.0);
  vec2 cell = floor(uv), f = fract(uv);
  float k = patternFade(uv);
  float e = min(min(f.x, 1.0 - f.x) * 2.0, min(f.y, 1.0 - f.y));
  float seam = (1.0 - smoothstep(0.004, 0.012, e)) * k;
  float h = hash12(cell);
  s.albedo *= (1.0 + (h - 0.5) * 0.06 * k) * (1.0 - seam * 0.45);
  s.rough = clamp(s.rough + seam * 0.2, 0.05, 1.0);
`);
H.mat.addPattern(4, `
  vec2 uv = surfUV(wp, n, 0.2);
  float plank = floor(uv.y);
  float k = patternFade(uv);
  float off = hash11(plank) * 40.0;
  float g = sin((uv.x * 0.2 + off) * 6.0 + vnoise2(vec2(uv.x * 0.3, uv.y * 6.0)) * 5.0) * 0.5 + 0.5;
  float e = min(fract(uv.y), 1.0 - fract(uv.y));
  float gap = (1.0 - smoothstep(0.02, 0.06, e)) * k;
  s.albedo *= (0.86 + 0.18 * hash11(plank + 3.0) + g * 0.1 * k) * (1.0 - gap * 0.5);
  s.rough = clamp(s.rough + (g - 0.5) * 0.1, 0.05, 1.0);
`);
H.mat.addPattern(5, `
  vec3 q = wp * 0.35;
  float big = vnoise3(q) * 0.6 + vnoise3(q * 3.1) * 0.4;
  float k = saturate(1.0 - length(wp - uCamPos.xyz) / 120.0);
  float sp = step(0.93, hash13(floor(wp * 40.0))) * k;
  s.albedo *= (0.88 + big * 0.2) * (1.0 - sp * 0.25);
  s.rough = clamp(s.rough + (big - 0.5) * 0.15, 0.05, 1.0);
`);

H.MeshBuilder = class MeshBuilder {
  constructor(capacity = 256) {
    this._alloc(Math.max(4, capacity), Math.max(6, capacity * 2));
    this.nv = 0;
    this.ni = 0;
    this.col = new Uint8Array([200, 200, 200, 153]);
    this.matb = new Uint8Array([0, 0, 0, 0]);
    this.M = null;
    this.NM = null;
    this.stack = [];
    this._t = [0, 0, 0];
    this._n = [0, 0, 0];
  }
  _alloc(vc, ic) {
    const buf = new ArrayBuffer(vc * 32);
    const f32 = new Float32Array(buf), u8 = new Uint8Array(buf);
    const idx = new Uint32Array(ic);
    if (this.f32) { u8.set(this.u8.subarray(0, this.nv * 32)); idx.set(this.idx.subarray(0, this.ni)); }
    this.buf = buf; this.f32 = f32; this.u8 = u8; this.idx = idx; this.vcap = vc; this.icap = ic;
  }
  _ensure(nv, ni) {
    if (this.nv + nv > this.vcap || this.ni + ni > this.icap) {
      this._alloc(Math.max(this.vcap * 2, this.nv + nv + 16), Math.max(this.icap * 2, this.ni + ni + 32));
    }
  }
  get vertexCount() { return this.nv; }
  get indexCount() { return this.ni; }
  // Note: setColor(0xRRGGBB | '#rrggbb' | [r,g,b], rough?) or setColor(r, g, b, rough?) with 0..1 sRGB floats.
  setColor(a, b, c, d) {
    let r, g, bl, rough;
    if (typeof a === 'number' && typeof b === 'number' && typeof c === 'number') { r = a; g = b; bl = c; rough = d; }
    else if (Array.isArray(a) || a instanceof Float32Array) { r = a[0]; g = a[1]; bl = a[2]; rough = b; }
    else {
      const hex = typeof a === 'string' ? parseInt(a.replace('#', ''), 16) : a | 0;
      r = ((hex >> 16) & 255) / 255; g = ((hex >> 8) & 255) / 255; bl = (hex & 255) / 255; rough = b;
    }
    this.col[0] = H.M.clamp(Math.round(r * 255), 0, 255);
    this.col[1] = H.M.clamp(Math.round(g * 255), 0, 255);
    this.col[2] = H.M.clamp(Math.round(bl * 255), 0, 255);
    if (rough !== undefined) this.col[3] = H.M.clamp(Math.round(rough * 255), 0, 255);
    return this;
  }
  setRough(r) { this.col[3] = H.M.clamp(Math.round(r * 255), 0, 255); return this; }
  // Note: metal 0..1, emissive 0..1 (x10 HDR in the shader), pattern id 0..255, flags byte (zone bits 0-1, see H.mat.FLAG).
  setMat(metal = 0, emissive = 0, pattern = 0, flags) {
    this.matb[0] = H.M.clamp(Math.round(metal * 255), 0, 255);
    this.matb[1] = H.M.clamp(Math.round(emissive * 255), 0, 255);
    this.matb[2] = pattern & 255;
    if (flags !== undefined) this.matb[3] = flags & 255;
    return this;
  }
  setMetal(m) { this.matb[0] = H.M.clamp(Math.round(m * 255), 0, 255); return this; }
  setEmissive(e) { this.matb[1] = H.M.clamp(Math.round(e * 255), 0, 255); return this; }
  setPattern(p) { this.matb[2] = p & 255; return this; }
  setFlags(f) { this.matb[3] = f & 255; return this; }
  addFlags(f) { this.matb[3] |= f & 255; return this; }
  clearFlags(f) { this.matb[3] &= ~f & 255; return this; }
  setZone(z) { this.matb[3] = (this.matb[3] & ~3) | (z & 3); return this; }
  // Note: vertex ambient occlusion 1 (open) .. 0.3 (occluded), stored in flag bits 5-7.
  setAO(ao) { const lv = H.M.clamp(Math.round((1 - ao) * 10), 0, 7); this.matb[3] = (this.matb[3] & 31) | (lv << 5); return this; }
  getState() { return { col: Array.from(this.col), mat: Array.from(this.matb) }; }
  setState(s) { this.col.set(s.col); this.matb.set(s.mat); return this; }

  setTransform(m) {
    if (!m) { this.M = null; this.NM = null; return this; }
    this.M = new Float32Array(m);
    const inv = H.m4.invert(new Float32Array(16), this.M) || H.m4.create();
    this.NM = H.m4.transpose(inv, inv);
    return this;
  }
  pushTransform(m) {
    this.stack.push(this.M ? new Float32Array(this.M) : null);
    return this.setTransform(this.M ? H.m4.multiply(new Float32Array(16), this.M, m) : m);
  }
  popTransform() { return this.setTransform(this.stack.length ? this.stack.pop() : null); }

  pushVertex(x, y, z, nx, ny, nz) {
    this._ensure(1, 0);
    if (this.M) {
      const m = this.M, t = this._t, q = this.NM;
      t[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
      t[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      t[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      x = t[0]; y = t[1]; z = t[2];
      const a = q[0] * nx + q[4] * ny + q[8] * nz, b = q[1] * nx + q[5] * ny + q[9] * nz, c = q[2] * nx + q[6] * ny + q[10] * nz;
      const l = Math.hypot(a, b, c) || 1;
      nx = a / l; ny = b / l; nz = c / l;
    }
    const i = this.nv++;
    const o = i * 8;
    const f = this.f32;
    f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = nx; f[o + 4] = ny; f[o + 5] = nz;
    const b = i * 32 + 24, u = this.u8;
    u[b] = this.col[0]; u[b + 1] = this.col[1]; u[b + 2] = this.col[2]; u[b + 3] = this.col[3];
    u[b + 4] = this.matb[0]; u[b + 5] = this.matb[1]; u[b + 6] = this.matb[2]; u[b + 7] = this.matb[3];
    return i;
  }
  pushTri(a, b, c) {
    this._ensure(0, 3);
    const i = this.ni;
    this.idx[i] = a; this.idx[i + 1] = b; this.idx[i + 2] = c;
    this.ni += 3;
    return this;
  }
  // Note: flat quad from 4 corners in counter-clockwise order seen from the front.
  quad(a, b, c, d) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = H.v3.normalize(e1, H.v3.cross(e1, e1, e2));
    const i = this.pushVertex(a[0], a[1], a[2], n[0], n[1], n[2]);
    this.pushVertex(b[0], b[1], b[2], n[0], n[1], n[2]);
    this.pushVertex(c[0], c[1], c[2], n[0], n[1], n[2]);
    this.pushVertex(d[0], d[1], d[2], n[0], n[1], n[2]);
    this.pushTri(i, i + 1, i + 2).pushTri(i, i + 2, i + 3);
    return this;
  }
  tri(a, b, c) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = H.v3.normalize(e1, H.v3.cross(e1, e1, e2));
    const i = this.pushVertex(a[0], a[1], a[2], n[0], n[1], n[2]);
    this.pushVertex(b[0], b[1], b[2], n[0], n[1], n[2]);
    this.pushVertex(c[0], c[1], c[2], n[0], n[1], n[2]);
    return this.pushTri(i, i + 1, i + 2);
  }
  // Note: hexahedron from 8 corners p: 0-3 at -z (x-/x+ at the low edge, then x+/x- at the high edge), 4-7 the same at +z; six planar quads, outward normals.
  hexa(p) {
    const mid = [0, 1, 2].map((a) => p.reduce((s, q) => s + q[a], 0) / 8);
    for (const f of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [0, 1, 5, 4], [3, 7, 6, 2]]) {
      const [a, b, c, d] = f.map((i) => p[i]);
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], n = H.v3.cross([0, 0, 0], e1, e2);
      const len = Math.hypot(n[0], n[1], n[2]) || 1;
      // Warning: a wrong corner order or a non-planar face must throw, never be auto-flipped into a plausible normal.
      if (Math.abs(n[0] * (c[0] - a[0]) + n[1] * (c[1] - a[1]) + n[2] * (c[2] - a[2])) / len > 1e-4) throw new Error('hexa: face ' + f.join(',') + ' is not planar (corner order)');
      if ((n[0] * (a[0] - mid[0]) + n[1] * (a[1] - mid[1]) + n[2] * (a[2] - mid[2])) / len <= 0) throw new Error('hexa: face ' + f.join(',') + ' faces inward (corner order)');
      this.quad(a, b, c, d);
    }
    return this;
  }
  // Note: position and normal of vertex i as stored (after the active transform), for checks and tools; no layout knowledge outside the builder.
  vertexAt(i) {
    const o = i * 8, f = this.f32;
    return [f[o], f[o + 1], f[o + 2], f[o + 3], f[o + 4], f[o + 5]];
  }
  // Note: axis-aligned box in local space (use setTransform/pushTransform or the basis argument to orient it).
  box(center, half, basis) {
    if (basis) this.pushTransform(basis);
    const [cx, cy, cz] = center, [hx, hy, hz] = half;
    const F = [
      [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
      [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
    ];
    for (const [n, u, v] of F) {
      const i = this.nv;
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const x = cx + (n[0] + u[0] * su + v[0] * sv) * hx;
        const y = cy + (n[1] + u[1] * su + v[1] * sv) * hy;
        const z = cz + (n[2] + u[2] * su + v[2] * sv) * hz;
        this.pushVertex(x, y, z, n[0], n[1], n[2]);
      }
      this.pushTri(i, i + 1, i + 2).pushTri(i, i + 2, i + 3);
    }
    if (basis) this.popTransform();
    return this;
  }
  // Note: parametric grid; fn(u, v, out) writes a local position for u, v in [0, 1]; front side is cross(dP/du, dP/dv).
  surface(nu, nv, fn, opts = {}) {
    const W = nu + 1, Hh = nv + 1;
    const P = new Float64Array(W * Hh * 3);
    const tmp = [0, 0, 0];
    for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
      fn(i / nu, j / nv, tmp);
      const o = (j * W + i) * 3;
      P[o] = tmp[0]; P[o + 1] = tmp[1]; P[o + 2] = tmp[2];
    }
    const wrapU = !!opts.wrapU, wrapV = !!opts.wrapV, flip = !!opts.flip;
    const at = (i, j, k) => P[(j * W + i) * 3 + k];
    const base = this.nv;
    this._ensure(W * Hh, nu * nv * 6);
    const du = [0, 0, 0], dv = [0, 0, 0], n = [0, 0, 0];
    for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
      let i0 = i - 1, i1 = i + 1, j0 = j - 1, j1 = j + 1;
      if (i0 < 0) i0 = wrapU ? nu - 1 : 0;
      if (i1 > nu) i1 = wrapU ? 1 : nu;
      if (j0 < 0) j0 = wrapV ? nv - 1 : 0;
      if (j1 > nv) j1 = wrapV ? 1 : nv;
      for (let k = 0; k < 3; k++) { du[k] = at(i1, j, k) - at(i0, j, k); dv[k] = at(i, j1, k) - at(i, j0, k); }
      H.v3.cross(n, du, dv);
      H.v3.normalize(n, n);
      if (flip) H.v3.negate(n, n);
      this.pushVertex(at(i, j, 0), at(i, j, 1), at(i, j, 2), n[0], n[1], n[2]);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * W + i, b = a + 1, c = a + W + 1, d = a + W;
      if (flip) this.pushTri(a, c, b).pushTri(a, d, c); else this.pushTri(a, b, c).pushTri(a, c, d);
    }
    return this;
  }
  // Note: profile [[u, v], ...] swept along frames [{p, x, y}]; vertex = p + u*x + v*y. CCW profile + right-handed frames face outward.
  sweep(profile, frames, opts = {}) {
    const np = profile.length, nf = frames.length;
    const closeP = !!opts.closeProfile, closeF = !!opts.closePath;
    const nu = closeP ? np : np - 1, nvv = closeF ? nf : nf - 1;
    return this.surface(nu, nvv, (u, v, o) => {
      const pi = Math.round(u * nu) % np, fi = Math.round(v * nvv) % nf;
      const pr = profile[pi], fr = frames[fi];
      o[0] = fr.p[0] + pr[0] * fr.x[0] + pr[1] * fr.y[0];
      o[1] = fr.p[1] + pr[0] * fr.x[1] + pr[1] * fr.y[1];
      o[2] = fr.p[2] + pr[0] * fr.x[2] + pr[1] * fr.y[2];
    }, { wrapU: closeP, wrapV: closeF, flip: opts.flip });
  }
  // Note: parallel-transport frames along points [[x,y,z], ...] (x × y = forward).
  static frames(points, closed, upHint) {
    const n = points.length, T = [];
    for (let i = 0; i < n; i++) {
      const a = points[closed ? (i - 1 + n) % n : Math.max(0, i - 1)], b = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
      T.push(H.v3.normalize([0, 0, 0], H.v3.sub([0, 0, 0], b, a)));
    }
    let x = upHint ? H.v3.cross([0, 0, 0], upHint, T[0]) : null;
    if (!x || H.v3.len(x) < 1e-6) { x = Math.abs(T[0][1]) < 0.9 ? H.v3.cross([0, 0, 0], [0, 1, 0], T[0]) : H.v3.cross([0, 0, 0], [1, 0, 0], T[0]); }
    H.v3.normalize(x, x);
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = T[i];
      const d = H.v3.dot(x, t);
      x = H.v3.normalize([0, 0, 0], [x[0] - t[0] * d, x[1] - t[1] * d, x[2] - t[2] * d]);
      const y = H.v3.cross([0, 0, 0], t, x);
      out.push({ p: points[i], x: x.slice(), y, t });
    }
    return out;
  }
  tube(points, radius, radialSegs = 8, opts = {}) {
    const fr = MeshBuilder.frames(points, !!opts.closed, opts.upHint);
    const prof = [];
    for (let i = 0; i < radialSegs; i++) { const a = (i / radialSegs) * Math.PI * 2; prof.push([Math.cos(a) * radius, Math.sin(a) * radius]); }
    return this.sweep(prof, fr, { closeProfile: true, closePath: !!opts.closed });
  }
  // Note: surface of revolution about local +Y; profile [[r, y], ...] listed bottom to top faces outward.
  lathe(profile, segments = 16, opts = {}) {
    const phi0 = opts.phi0 || 0, phiLen = opts.phiLen === undefined ? Math.PI * 2 : opts.phiLen;
    const full = Math.abs(phiLen - Math.PI * 2) < 1e-6;
    const np = profile.length;
    return this.surface(segments, np - 1, (u, v, o) => {
      const pr = profile[Math.round(v * (np - 1))];
      const a = phi0 + (full ? u * Math.PI * 2 : u * phiLen);
      o[0] = Math.cos(a) * pr[0]; o[1] = pr[1]; o[2] = -Math.sin(a) * pr[0];
    }, { wrapU: full, flip: !opts.flip ? false : true });
  }
  // Note: cylinder along local +Y from y0 to y0 + h; opts {rTop, y0, capTop, capBottom, phi0, phiLen}.
  cylinder(r, h, segments = 16, opts = {}) {
    const y0 = opts.y0 || 0, rt = opts.rTop === undefined ? r : opts.rTop;
    this.lathe([[r, y0], [rt, y0 + h]], segments, opts);
    if (opts.capBottom !== false && r > 0) this.disc(r, y0, segments, true);
    if (opts.capTop !== false && rt > 0) this.disc(rt, y0 + h, segments, false);
    return this;
  }
  cone(r, h, segments = 12, opts = {}) {
    return this.cylinder(r, h, segments, Object.assign({}, opts, { rTop: 0, capTop: false }));
  }
  disc(r, y, segments = 16, down = false) {
    const ny = down ? -1 : 1;
    const c = this.pushVertex(0, y, 0, 0, ny, 0);
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      this.pushVertex(Math.cos(a) * r, y, -Math.sin(a) * r, 0, ny, 0);
    }
    for (let i = 0; i < segments; i++) { if (down) this.pushTri(c, c + 2 + i, c + 1 + i); else this.pushTri(c, c + 1 + i, c + 2 + i); }
    return this;
  }
  // Note: UV sphere; opts {center, phiStart, phiLen (latitude from the north pole, radians)}.
  sphere(r, segW = 16, segH = 12, opts = {}) {
    const c = opts.center || [0, 0, 0];
    const p0 = opts.phiStart || 0, pl = opts.phiLen === undefined ? Math.PI : opts.phiLen;
    return this.surface(segW, segH, (u, v, o) => {
      const th = u * Math.PI * 2, ph = p0 + v * pl;
      o[0] = c[0] + r * Math.sin(ph) * Math.cos(th);
      o[1] = c[1] + r * Math.cos(ph);
      o[2] = c[2] - r * Math.sin(ph) * Math.sin(th);
    }, { wrapU: true, flip: true });
  }
  // Note: rewrites vertex colors [from, end): fn(x, y, z, nx, ny, nz, out) edits out = [r, g, b, rough] (0..1, sRGB).
  recolor(from, fn) {
    const out = [0, 0, 0, 0], f = this.f32, u = this.u8, cl = H.M.clamp;
    for (let i = from; i < this.nv; i++) {
      const o = i * 8, b = i * 32 + 24;
      out[0] = u[b] / 255; out[1] = u[b + 1] / 255; out[2] = u[b + 2] / 255; out[3] = u[b + 3] / 255;
      fn(f[o], f[o + 1], f[o + 2], f[o + 3], f[o + 4], f[o + 5], out);
      u[b] = cl(Math.round(out[0] * 255), 0, 255); u[b + 1] = cl(Math.round(out[1] * 255), 0, 255);
      u[b + 2] = cl(Math.round(out[2] * 255), 0, 255); u[b + 3] = cl(Math.round(out[3] * 255), 0, 255);
    }
    return this;
  }
  append(other) {
    this._ensure(other.nv, other.ni);
    const base = this.nv;
    this.u8.set(other.u8.subarray(0, other.nv * 32), base * 32);
    for (let i = 0; i < other.ni; i++) this.idx[this.ni + i] = other.idx[i] + base;
    this.nv += other.nv;
    this.ni += other.ni;
    return this;
  }
  // Note: transforms vertices [from, end) in place by m (normals by its inverse transpose).
  transform(m, from = 0) {
    const inv = H.m4.invert(new Float32Array(16), m) || H.m4.create();
    const q = H.m4.transpose(inv, inv);
    const f = this.f32;
    for (let i = from; i < this.nv; i++) {
      const o = i * 8, x = f[o], y = f[o + 1], z = f[o + 2], nx = f[o + 3], ny = f[o + 4], nz = f[o + 5];
      f[o] = m[0] * x + m[4] * y + m[8] * z + m[12];
      f[o + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      f[o + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      const a = q[0] * nx + q[4] * ny + q[8] * nz, b = q[1] * nx + q[5] * ny + q[9] * nz, c = q[2] * nx + q[6] * ny + q[10] * nz;
      const l = Math.hypot(a, b, c) || 1;
      f[o + 3] = a / l; f[o + 4] = b / l; f[o + 5] = c / l;
    }
    return this;
  }
  computeBounds() {
    const f = this.f32;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < this.nv; i++) {
      const o = i * 8;
      const x = f[o], y = f[o + 1], z = f[o + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    if (!this.nv) return { c: [0, 0, 0], r: 0 };
    const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    let r2 = 0;
    for (let i = 0; i < this.nv; i++) {
      const o = i * 8;
      const dx = f[o] - c[0], dy = f[o + 1] - c[1], dz = f[o + 2] - c[2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d > r2) r2 = d;
    }
    return { c, r: Math.sqrt(r2) };
  }
  // Note: expands to non-indexed triangle arrays (positions, normals) e.g. for H.glass.add or H.water.addSurface.
  toArrays() {
    const n = this.ni, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), f = this.f32;
    for (let i = 0; i < n; i++) {
      const o = this.idx[i] * 8;
      pos[i * 3] = f[o]; pos[i * 3 + 1] = f[o + 1]; pos[i * 3 + 2] = f[o + 2];
      nor[i * 3] = f[o + 3]; nor[i * 3 + 1] = f[o + 4]; nor[i * 3 + 2] = f[o + 5];
    }
    return { positions: pos, normals: nor, bounds: this.computeBounds() };
  }
  // Note: uploads to the GPU and returns a mesh {vao, vbo, ibo, count, indexType, mode, bounds, vertexCount, instanceCount: 0}.
  upload(opts = {}) {
    const gl = H.gl.ctx;
    const vbo = H.gl.buffer(new Uint8Array(this.buf, 0, this.nv * 32), gl.ARRAY_BUFFER, opts.usage || gl.STATIC_DRAW);
    const use32 = this.nv > 65535;
    const idx = use32 ? this.idx.slice(0, this.ni) : Uint16Array.from(this.idx.subarray(0, this.ni));
    const ibo = gl.createBuffer();
    const vao = H.gl.vao((g) => {
      H.mat.setupAttribs(g, vbo);
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, ibo);
      g.bufferData(g.ELEMENT_ARRAY_BUFFER, idx, g.STATIC_DRAW);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    // Note: which pattern ranges the mesh uses; render picks the smallest standard variant that has them all.
    let key = 0;
    for (let i = 0; i < this.nv; i++) key |= H.mat.patternBit(this.u8[i * 32 + 30]);
    return {
      vao, vbo, ibo, count: this.ni, indexType: use32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, mode: gl.TRIANGLES,
      bounds: this.computeBounds(), vertexCount: this.nv, instanceCount: 0, patternKey: key,
    };
  }
};

// Note: in-world status displays: canvas textures redrawn at most every 0.5 s and at most 3 per frame, plus a stable panel program.
H.panel = (() => {
  const STYLE = {
    bg: '#eef1f3', card: '#ffffff', ink: '#1b2127', dim: '#6a747d', rule: '#c9cfd4', accent: '#ff7a1a', ok: '#2e9a68', alert: '#d93a2b',
    sans: '"Inter", "Segoe UI", system-ui, sans-serif', mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
  };
  const MIN_INTERVAL = 0.5, BUDGET = 3;
  const placed = [];
  let budgetFrame = -1, budgetUsed = 0, rr = 0, prog = null;
  const VS = `
#include DEPTH_VS
layout(location = 0) in vec3 aPos;
layout(location = 6) in vec2 aUV;
out vec3 vWorld;
out vec2 vUv;
void main() { vWorld = aPos; vUv = aUV; gl_Position = toClip(aPos - uCamPos.xyz); }`;
  const FS = `
#include DEPTH_FS
#include LIGHTING
uniform sampler2D uPanel;
uniform float uBright;
uniform int uZone;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 t = texture(uPanel, vUv).rgb;
  // Note: the back of a free-standing panel is a dark housing lit by the ambient, not a mirrored copy of the screen.
  vec3 back = vec3(0.05, 0.055, 0.06) * (0.35 + 2.5 * luminance(uAmbientSky.rgb));
  // Note: displays dim as the eye adapts to night exposure, so white cards stay readable instead of blooming.
  float dim = mix(1.0, 0.45, clamp((exposureValue() - 0.62) * 1.14, 0.0, 1.0));
  vec3 c = gl_FrontFacing ? srgbToLinear(t) * (uBright * dim) : back;
  outColor = vec4(applyFog(c, vWorld, uZone), 1.0);
  writeDepth();
}`;

  function upload(pn) {
    const gl = H.gl.ctx;
    gl.bindTexture(gl.TEXTURE_2D, pn.texture.tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, pn.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
  function create(w, h, drawFn, opts = {}) {
    const gl = H.gl.ctx;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const texture = H.gl.texture2D({ w, h, minFilter: gl.LINEAR_MIPMAP_LINEAR, magFilter: gl.LINEAR, aniso: 4 });
    const pn = {
      canvas, ctx: canvas.getContext('2d'), w, h, texture, draw: drawFn, brightness: opts.brightness === undefined ? 1.6 : opts.brightness,
      lastDraw: -1e9, auto: opts.auto !== false, range: opts.range || 80, center: null,
      update(force) {
        const t = H.time.real;
        if (!force && t - pn.lastDraw < MIN_INTERVAL) return false;
        if (H.time.frame !== budgetFrame) { budgetFrame = H.time.frame; budgetUsed = 0; }
        if (!force && budgetUsed >= BUDGET) return false;
        budgetUsed++;
        pn.lastDraw = t;
        try { pn.draw(pn.ctx, w, h, STYLE, pn); } catch (e) { H.error('panel draw', e); }
        upload(pn);
        return true;
      },
      dispose() {
        H.gl.ctx.deleteTexture(texture.tex);
        for (let i = placed.length - 1; i >= 0; i--) if (placed[i].panel === pn) { placed[i].item.remove(); placed.splice(i, 1); }
      },
    };
    pn.update(true);
    return pn;
  }
  function program() {
    if (!prog) prog = H.gl.program('core-panel', VS, FS);
    return prog;
  }
  // Note: adds a textured quad facing `normal` (toward the viewer) as a static item; returns the render item.
  function place(pn, o) {
    const gl = H.gl.ctx, v3 = H.v3;
    const n = v3.normalize([0, 0, 0], o.normal), up = v3.normalize([0, 0, 0], o.up || [0, 1, 0]);
    const right = v3.normalize([0, 0, 0], v3.cross([0, 0, 0], up, n));
    const u2 = v3.cross([0, 0, 0], n, right);
    const hw = (o.width || 1) / 2, hh = (o.height || (o.width || 1) * pn.h / pn.w) / 2, c = o.pos;
    const corner = (sx, sy) => [c[0] + right[0] * hw * sx + u2[0] * hh * sy, c[1] + right[1] * hw * sx + u2[1] * hh * sy, c[2] + right[2] * hw * sx + u2[2] * hh * sy];
    const bl = corner(-1, -1), br = corner(1, -1), tr = corner(1, 1), tl = corner(-1, 1);
    const data = new Float32Array([...bl, 0, 1, ...br, 1, 1, ...tr, 1, 0, ...bl, 0, 1, ...tr, 1, 0, ...tl, 0, 0]);
    const vbo = H.gl.buffer(data);
    const vao = H.gl.vao((g) => {
      g.bindBuffer(g.ARRAY_BUFFER, vbo);
      g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 20, 0);
      g.enableVertexAttribArray(6); g.vertexAttribPointer(6, 2, g.FLOAT, false, 20, 12);
    });
    const mesh = { vao, vbo, count: 6, indexType: 0, mode: gl.TRIANGLES, instanceCount: 0, bounds: { c: c.slice(), r: Math.hypot(hw, hh) } };
    const zone = o.zone === undefined ? H.zone.id(c) : o.zone;
    const item = H.render.addStatic({
      mesh, program: program(), cull: false, castShadow: false,
      uniforms: (p) => { p.tex('uPanel', pn.texture, 0); p.set1f('uBright', pn.brightness); p.set1i('uZone', zone); },
    });
    pn.center = c.slice();
    placed.push({ panel: pn, item });
    return item;
  }
  // Note: called by render once per frame: redraws nearby auto panels round-robin within the budget.
  function autoUpdate(camPos) {
    const n = placed.length;
    if (!n) return;
    for (let k = 0; k < n; k++) {
      const e = placed[(rr + k) % n];
      const pn = e.panel;
      if (!pn.auto || !e.item.visible) continue;
      const c = pn.center;
      const dx = c[0] - camPos[0], dy = c[1] - camPos[1], dz = c[2] - camPos[2];
      if (dx * dx + dy * dy + dz * dz > pn.range * pn.range) continue;
      if (H.time.real - pn.lastDraw < MIN_INTERVAL) continue;
      if (!pn.update(false)) { rr = (rr + k) % n; return; }
    }
    rr = (rr + 1) % n;
  }
  // Note: the standard utilitarian-white status layout; opts {title, where (zone name or position), rows?}.
  function drawStatus(ctx, w, h, opts = {}) {
    const S = STYLE, st = H.status, where = opts.where || 'ring';
    const u = h / 10;
    // Note: RC-S9: headK < 1 shrinks the header band so the rows get more height; labelK and valueK scale the row type (defaults keep every other panel unchanged).
    const hk = opts.headK || 1, hu = u * hk, labelK = opts.labelK || 0.36, valueK = opts.valueK || 0.5;
    ctx.fillStyle = S.bg; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = S.card; ctx.fillRect(u * 0.3, u * 0.3, w - u * 0.6, h - u * 0.6);
    ctx.fillStyle = S.accent; ctx.fillRect(u * 0.3, u * 0.3, u * 0.18, h - u * 0.6);
    ctx.fillStyle = S.ink; ctx.textBaseline = 'middle';
    ctx.font = `300 ${Math.round(hu * 0.85)}px ${S.sans}`;
    ctx.fillText(String(opts.title || 'ENDURANCE').toUpperCase().split('').join(String.fromCharCode(8202)), u, u * 0.3 + hu * 0.95);
    ctx.fillStyle = S.dim; ctx.font = `400 ${Math.round(hu * 0.42)}px ${S.mono}`;
    ctx.fillText(st.shipTime() + '  SHIP TIME', w - u * 5.2 * hk - u * 0.6 * (1 - hk), u * 0.3 + hu * 0.95);
    ctx.fillStyle = S.rule; ctx.fillRect(u, u * 0.3 + hu * 1.7, w - u * 2, Math.max(1, u * 0.03));
    const rows = opts.rows || [
      ['PRESSURE', st.pressureKPa(where).toFixed(1), 'kPa'],
      ['O2', st.o2Pct(where).toFixed(1), '%'],
      ['CO2', st.co2kPa(where).toFixed(2), 'kPa'],
      ['HUMIDITY', st.rhPct(where).toFixed(0), '%'],
      ['DOSE', st.doseRate(where).toFixed(1), 'µSv/h'],
      ['TRIM', st.trimMm().toFixed(1), 'mm'],
    ];
    // Note: ship-wide caution and warning strip (90-ops-cw) along the bottom while an alarm is annunciated; it takes row space, never covers readings.
    const cw = cwLine();
    const cwH = cw ? u * 1.55 : 0;
    if (cw) drawCW(ctx, w, h, u, cw);
    const top0 = u * 0.3 + hu * 2.3, rh = (h - top0 - u * 0.2 - cwH) / rows.length;
    rows.forEach((r, i) => {
      const y = top0 + rh * (i + 0.5);
      ctx.fillStyle = S.dim; ctx.font = `500 ${Math.round(rh * labelK)}px ${S.sans}`; ctx.textAlign = 'left'; ctx.fillText(r[0], u, y);
      const labW = ctx.measureText(r[0]).width;
      ctx.fillStyle = r[3] ? S.accent : S.ink;
      // Note: a value wider than the space right of its label shrinks to fit instead of running into the label.
      let vs = Math.round(rh * valueK);
      ctx.font = `400 ${vs}px ${S.mono}`;
      const room = w - u * 3 - u - labW - u * 0.4, vw = ctx.measureText(String(r[1])).width;
      if (vw > room && room > 0) { vs = Math.max(6, Math.floor(vs * room / vw)); ctx.font = `400 ${vs}px ${S.mono}`; }
      ctx.textAlign = 'right'; ctx.fillText(r[1], w - u * 3, y);
      ctx.fillStyle = S.dim; ctx.font = `400 ${Math.round(rh * 0.34)}px ${S.mono}`; ctx.textAlign = 'left'; ctx.fillText(r[2], w - u * 2.7, y);
    });
  }
  // Note: C&W class lamp colours (ISS practice: emergency red, warning amber, caution yellow).
  const CW_COL = { emergency: ['#d93a2b', '#ffffff'], warning: ['#f08c00', '#1b2127'], caution: ['#f2cf1d', '#1b2127'] };
  function cwLine() {
    const cw = H.ops && H.ops.cw;
    if (!cw || typeof cw.line !== 'function') return null;
    try { return cw.line(); } catch (e) { return null; }
  }
  // Note: lamp strip: filled class colour, blinking at 1 Hz (real time) while unacknowledged, steady once acknowledged.
  function drawCW(ctx, w, h, u, cw) {
    const S = STYLE, col = CW_COL[cw.cls] || CW_COL.caution;
    const x = u * 0.3, y = h - u * 0.3 - u * 1.55, bw = w - u * 0.6, bh = u * 1.55;
    const lit = !cw.flash || Math.floor(H.time.real * 2) % 2 === 0;
    ctx.fillStyle = lit ? col[0] : S.card; ctx.fillRect(x, y, bw, bh);
    ctx.strokeStyle = col[0]; ctx.lineWidth = Math.max(1, u * 0.1); ctx.strokeRect(x + ctx.lineWidth / 2, y + ctx.lineWidth / 2, bw - ctx.lineWidth, bh - ctx.lineWidth);
    ctx.fillStyle = lit ? col[1] : S.ink; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    let size = Math.round(u * 0.62);
    const txt = cw.text + (cw.more > 0 ? '  +' + cw.more : '');
    ctx.font = `600 ${size}px ${S.sans}`;
    const maxW = bw - u * 1.1;
    if (ctx.measureText(txt).width > maxW) { size = Math.max(6, Math.floor(size * maxW / ctx.measureText(txt).width)); ctx.font = `600 ${size}px ${S.sans}`; }
    ctx.fillText(txt, x + u * 0.55, y + bh / 2);
  }
  return { STYLE, create, program, place, autoUpdate, drawStatus, drawCW, cwLine, CW_COL, placed, MIN_INTERVAL, BUDGET };
})();
} catch (e) { __halcyonFileError("04-material.js", e); } }
