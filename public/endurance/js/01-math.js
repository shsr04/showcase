'use strict';
/* ==== 01-math.js ==== */
window.__halcyonFile = "01-math.js";
{ try {
// Note: scalar helpers, vec3/mat4/quat (column-major, gl-matrix style out-params), RNG, hash, noise.
H.M = {
  TAU: Math.PI * 2,
  DEG: Math.PI / 180,
  clamp: (x, a, b) => (x < a ? a : x > b ? b : x),
  saturate: (x) => (x < 0 ? 0 : x > 1 ? 1 : x),
  lerp: (a, b, t) => a + (b - a) * t,
  invLerp: (a, b, x) => (x - a) / (b - a),
  smoothstep(e0, e1, x) {
    let t = (x - e0) / (e1 - e0);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return t * t * (3 - 2 * t);
  },
  fract: (x) => x - Math.floor(x),
  wrapAngle(a) { a %= Math.PI * 2; return a < 0 ? a + Math.PI * 2 : a; },
  angleDiff(a, b) { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; },
  damp: (a, b, rate, dt) => b + (a - b) * Math.exp(-rate * dt),
};

H.v3 = {
  create: (x = 0, y = 0, z = 0) => [x, y, z],
  set(o, x, y, z) { o[0] = x; o[1] = y; o[2] = z; return o; },
  copy(o, a) { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; },
  clone: (a) => [a[0], a[1], a[2]],
  add(o, a, b) { o[0] = a[0] + b[0]; o[1] = a[1] + b[1]; o[2] = a[2] + b[2]; return o; },
  sub(o, a, b) { o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2]; return o; },
  scale(o, a, s) { o[0] = a[0] * s; o[1] = a[1] * s; o[2] = a[2] * s; return o; },
  addScaled(o, a, b, s) { o[0] = a[0] + b[0] * s; o[1] = a[1] + b[1] * s; o[2] = a[2] + b[2] * s; return o; },
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross(o, a, b) {
    const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
    o[0] = x; o[1] = y; o[2] = z; return o;
  },
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  lenSq: (a) => a[0] * a[0] + a[1] * a[1] + a[2] * a[2],
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  distSq(a, b) { const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2]; return x * x + y * y + z * z; },
  normalize(o, a) {
    const l = Math.hypot(a[0], a[1], a[2]);
    const s = l > 1e-12 ? 1 / l : 0;
    o[0] = a[0] * s; o[1] = a[1] * s; o[2] = a[2] * s; return o;
  },
  lerp(o, a, b, t) { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; return o; },
  negate(o, a) { o[0] = -a[0]; o[1] = -a[1]; o[2] = -a[2]; return o; },
  // Note: rotates v about unit axis k by angle a (Rodrigues).
  rotateAxis(o, v, k, a) {
    const c = Math.cos(a), s = Math.sin(a), d = (k[0] * v[0] + k[1] * v[1] + k[2] * v[2]) * (1 - c);
    const x = v[0] * c + (k[1] * v[2] - k[2] * v[1]) * s + k[0] * d;
    const y = v[1] * c + (k[2] * v[0] - k[0] * v[2]) * s + k[1] * d;
    const z = v[2] * c + (k[0] * v[1] - k[1] * v[0]) * s + k[2] * d;
    o[0] = x; o[1] = y; o[2] = z; return o;
  },
  // Note: RotY(a) with the right-hand rule about +Y (x → -z for a = +90°).
  rotateY(o, v, a) {
    const c = Math.cos(a), s = Math.sin(a);
    const x = v[0] * c + v[2] * s, z = -v[0] * s + v[2] * c;
    o[0] = x; o[1] = v[1]; o[2] = z; return o;
  },
};

const _lrF = [0, 0, 0], _lrR = [0, 0, 0], _lrU = [0, 0, 0];
H.m4 = {
  create() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; },
  identity(o) { o.fill(0); o[0] = o[5] = o[10] = o[15] = 1; return o; },
  copy(o, a) { for (let i = 0; i < 16; i++) o[i] = a[i]; return o; },
  multiply(o, a, b) {
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3], a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11], a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
    for (let i = 0; i < 4; i++) {
      const b0 = b[i * 4], b1 = b[i * 4 + 1], b2 = b[i * 4 + 2], b3 = b[i * 4 + 3];
      o[i * 4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
      o[i * 4 + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
      o[i * 4 + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
      o[i * 4 + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
    }
    return o;
  },
  invert(o, a) {
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3], a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11], a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
    const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) return null;
    det = 1 / det;
    o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
    o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
    o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
    o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
    o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
    o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
    o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
    o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
    o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
    o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
    o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
    o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
    o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
    o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
    return o;
  },
  transpose(o, a) {
    if (o === a) {
      let t;
      t = a[1]; a[1] = a[4]; a[4] = t; t = a[2]; a[2] = a[8]; a[8] = t; t = a[3]; a[3] = a[12]; a[12] = t;
      t = a[6]; a[6] = a[9]; a[9] = t; t = a[7]; a[7] = a[13]; a[13] = t; t = a[11]; a[11] = a[14]; a[14] = t;
      return o;
    }
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) o[i * 4 + j] = a[j * 4 + i];
    return o;
  },
  // Note: reversed-Z infinite projection for clip control ZERO_TO_ONE (near → 1, infinity → 0).
  perspectiveReversedInf(o, fovY, aspect, near) {
    const f = 1 / Math.tan(fovY / 2);
    o.fill(0);
    o[0] = f / aspect; o[5] = f; o[11] = -1; o[14] = near;
    return o;
  },
  // Note: standard GL infinite projection (z in [-1, 1]), used with logarithmic depth.
  perspectiveInf(o, fovY, aspect, near) {
    const f = 1 / Math.tan(fovY / 2);
    o.fill(0);
    o[0] = f / aspect; o[5] = f; o[10] = -1; o[11] = -1; o[14] = -2 * near;
    return o;
  },
  // Note: zeroToOne=true maps z to [0, 1] (clip control), false to [-1, 1].
  ortho(o, l, r, b, t, n, f, zeroToOne) {
    o.fill(0);
    o[0] = 2 / (r - l); o[5] = 2 / (t - b);
    o[12] = -(r + l) / (r - l); o[13] = -(t + b) / (t - b); o[15] = 1;
    if (zeroToOne) { o[10] = -1 / (f - n); o[14] = -n / (f - n); } else { o[10] = -2 / (f - n); o[14] = -(f + n) / (f - n); }
    return o;
  },
  // Note: world→view rotation with no translation; forward and up need not be orthogonal.
  lookRotation(o, forward, up) {
    const fz = H.v3.normalize(_lrF, forward);
    const r = H.v3.normalize(_lrR, H.v3.cross(_lrR, fz, up));
    const u = H.v3.cross(_lrU, r, fz);
    o[0] = r[0]; o[4] = r[1]; o[8] = r[2]; o[12] = 0;
    o[1] = u[0]; o[5] = u[1]; o[9] = u[2]; o[13] = 0;
    o[2] = -fz[0]; o[6] = -fz[1]; o[10] = -fz[2]; o[14] = 0;
    o[3] = 0; o[7] = 0; o[11] = 0; o[15] = 1;
    return o;
  },
  // Note: local→world from basis columns x, y, z (optionally scaled) and translation pos.
  fromBasis(o, x, y, z, pos, s = 1) {
    o[0] = x[0] * s; o[1] = x[1] * s; o[2] = x[2] * s; o[3] = 0;
    o[4] = y[0] * s; o[5] = y[1] * s; o[6] = y[2] * s; o[7] = 0;
    o[8] = z[0] * s; o[9] = z[1] * s; o[10] = z[2] * s; o[11] = 0;
    o[12] = pos ? pos[0] : 0; o[13] = pos ? pos[1] : 0; o[14] = pos ? pos[2] : 0; o[15] = 1;
    return o;
  },
  fromTranslation(o, v) { H.m4.identity(o); o[12] = v[0]; o[13] = v[1]; o[14] = v[2]; return o; },
  fromRotY(o, a) {
    const c = Math.cos(a), s = Math.sin(a);
    H.m4.identity(o); o[0] = c; o[2] = -s; o[8] = s; o[10] = c;
    return o;
  },
  fromAxisAngle(o, k, a) {
    const c = Math.cos(a), s = Math.sin(a), t = 1 - c, x = k[0], y = k[1], z = k[2];
    o[0] = x * x * t + c; o[1] = y * x * t + z * s; o[2] = z * x * t - y * s; o[3] = 0;
    o[4] = x * y * t - z * s; o[5] = y * y * t + c; o[6] = z * y * t + x * s; o[7] = 0;
    o[8] = x * z * t + y * s; o[9] = y * z * t - x * s; o[10] = z * z * t + c; o[11] = 0;
    o[12] = 0; o[13] = 0; o[14] = 0; o[15] = 1;
    return o;
  },
  fromScale(o, sx, sy = sx, sz = sx) { H.m4.identity(o); o[0] = sx; o[5] = sy; o[10] = sz; return o; },
  transformPoint(o, m, p) {
    const x = p[0], y = p[1], z = p[2];
    const w = m[3] * x + m[7] * y + m[11] * z + m[15] || 1;
    o[0] = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
    o[1] = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
    o[2] = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
    return o;
  },
  transformDir(o, m, d) {
    const x = d[0], y = d[1], z = d[2];
    o[0] = m[0] * x + m[4] * y + m[8] * z;
    o[1] = m[1] * x + m[5] * y + m[9] * z;
    o[2] = m[2] * x + m[6] * y + m[10] * z;
    return o;
  },
  maxScale: (m) => Math.sqrt(Math.max(m[0] * m[0] + m[1] * m[1] + m[2] * m[2], m[4] * m[4] + m[5] * m[5] + m[6] * m[6], m[8] * m[8] + m[9] * m[9] + m[10] * m[10])),
};

H.quat = {
  create: () => [0, 0, 0, 1],
  fromAxisAngle(o, k, a) { const s = Math.sin(a / 2); o[0] = k[0] * s; o[1] = k[1] * s; o[2] = k[2] * s; o[3] = Math.cos(a / 2); return o; },
  multiply(o, a, b) {
    const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
    o[0] = ax * bw + aw * bx + ay * bz - az * by;
    o[1] = ay * bw + aw * by + az * bx - ax * bz;
    o[2] = az * bw + aw * bz + ax * by - ay * bx;
    o[3] = aw * bw - ax * bx - ay * by - az * bz;
    return o;
  },
  rotate(o, q, v) {
    const qx = q[0], qy = q[1], qz = q[2], qw = q[3], x = v[0], y = v[1], z = v[2];
    const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
    o[0] = x + qw * tx + qy * tz - qz * ty;
    o[1] = y + qw * ty + qz * tx - qx * tz;
    o[2] = z + qw * tz + qx * ty - qy * tx;
    return o;
  },
  slerp(o, a, b, t) {
    let bx = b[0], by = b[1], bz = b[2], bw = b[3];
    let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
    let s0 = 1 - t, s1 = t;
    if (1 - cos > 1e-6) { const om = Math.acos(cos), so = Math.sin(om); s0 = Math.sin((1 - t) * om) / so; s1 = Math.sin(t * om) / so; }
    o[0] = s0 * a[0] + s1 * bx; o[1] = s0 * a[1] + s1 * by; o[2] = s0 * a[2] + s1 * bz; o[3] = s0 * a[3] + s1 * bw;
    return o;
  },
};

H.mulberry32 = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
H.RNG = class RNG {
  constructor(seed = 1) { this.next = H.mulberry32(typeof seed === 'string' ? H.hashStr(seed) : seed); }
  range(a, b) { return a + (b - a) * this.next(); }
  int(n) { return Math.floor(this.next() * n); }
  pick(arr) { return arr[Math.floor(this.next() * arr.length)]; }
  chance(p) { return this.next() < p; }
  sign() { return this.next() < 0.5 ? -1 : 1; }
  gauss() { const u = Math.max(1e-9, this.next()), v = this.next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * v); }
};
H.rng = (seed) => new H.RNG(seed);

H.hashStr = (s) => {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
};
H.hashInt = (n) => {
  let x = (n | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
};
H.hash = (n) => H.hashInt(n) / 4294967296;
H.hash2 = (x, y) => H.hashInt(Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663)) / 4294967296;
H.hash3 = (x, y, z) => H.hashInt(Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) / 4294967296;

H.noise = (() => {
  const perm = new Uint8Array(512);
  const r = H.mulberry32(1337);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const G3 = new Float32Array([1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1]);
  const F2 = 0.5 * (Math.sqrt(3) - 1), G2 = (3 - Math.sqrt(3)) / 6;
  function simplex2(xin, yin) {
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s), j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t), y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0, j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let n = 0, t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) { const g = (perm[ii + perm[jj]] % 12) * 3; t0 *= t0; n += t0 * t0 * (G3[g] * x0 + G3[g + 1] * y0); }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) { const g = (perm[ii + i1 + perm[jj + j1]] % 12) * 3; t1 *= t1; n += t1 * t1 * (G3[g] * x1 + G3[g + 1] * y1); }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) { const g = (perm[ii + 1 + perm[jj + 1]] % 12) * 3; t2 *= t2; n += t2 * t2 * (G3[g] * x2 + G3[g + 1] * y2); }
    return 70 * n;
  }
  const F3 = 1 / 3, G3c = 1 / 6;
  function simplex3(x, y, z) {
    const s = (x + y + z) * F3;
    const i = Math.floor(x + s), j = Math.floor(y + s), k = Math.floor(z + s);
    const t = (i + j + k) * G3c;
    const x0 = x - (i - t), y0 = y - (j - t), z0 = z - (k - t);
    let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; } else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; } else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
    } else if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; } else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; } else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    const x1 = x0 - i1 + G3c, y1 = y0 - j1 + G3c, z1 = z0 - k1 + G3c;
    const x2 = x0 - i2 + 2 * G3c, y2 = y0 - j2 + 2 * G3c, z2 = z0 - k2 + 2 * G3c;
    const x3 = x0 - 1 + 0.5, y3 = y0 - 1 + 0.5, z3 = z0 - 1 + 0.5;
    const ii = i & 255, jj = j & 255, kk = k & 255;
    let n = 0;
    let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (t0 > 0) { const g = (perm[ii + perm[jj + perm[kk]]] % 12) * 3; t0 *= t0; n += t0 * t0 * (G3[g] * x0 + G3[g + 1] * y0 + G3[g + 2] * z0); }
    let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 > 0) { const g = (perm[ii + i1 + perm[jj + j1 + perm[kk + k1]]] % 12) * 3; t1 *= t1; n += t1 * t1 * (G3[g] * x1 + G3[g + 1] * y1 + G3[g + 2] * z1); }
    let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 > 0) { const g = (perm[ii + i2 + perm[jj + j2 + perm[kk + k2]]] % 12) * 3; t2 *= t2; n += t2 * t2 * (G3[g] * x2 + G3[g + 1] * y2 + G3[g + 2] * z2); }
    let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 > 0) { const g = (perm[ii + 1 + perm[jj + 1 + perm[kk + 1]]] % 12) * 3; t3 *= t3; n += t3 * t3 * (G3[g] * x3 + G3[g + 1] * y3 + G3[g + 2] * z3); }
    return 32 * n;
  }
  function value2(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = H.hash2(xi, yi), b = H.hash2(xi + 1, yi), c = H.hash2(xi, yi + 1), d = H.hash2(xi + 1, yi + 1);
    return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
  }
  function fbm2(x, y, oct = 4, lac = 2, gain = 0.5) {
    let s = 0, a = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += a * simplex2(x, y); n += a; x *= lac; y *= lac; a *= gain; }
    return s / n;
  }
  function fbm3(x, y, z, oct = 4, lac = 2, gain = 0.5) {
    let s = 0, a = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += a * simplex3(x, y, z); n += a; x *= lac; y *= lac; z *= lac; a *= gain; }
    return s / n;
  }
  // Note: seamless in theta; samples 3D noise on a cylinder of the given radius (meters) at freq cycles per meter.
  function fbmCyl(theta, y, radius, freq, oct = 4) {
    const r = radius * freq;
    return fbm3(Math.cos(theta) * r, y * freq, Math.sin(theta) * r, oct);
  }
  return { simplex2, simplex3, value2, fbm2, fbm3, fbmCyl };
})();
} catch (e) { __halcyonFileError("01-math.js", e); } }
