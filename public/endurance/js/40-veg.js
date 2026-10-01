'use strict';
/* ==== 40-veg.js ==== */
window.__halcyonFile = "40-veg.js";
{ try {
// Note: VEGETATION module: procedural species with 3 LODs, binned instancing with per-pass culling, wind + breeze, near-player grass field.
H.veg = (() => {
  const C = H.C, geo = H.geo, TAU = C.TAU;
  // Note: vertex "kind" codes in aMat.z (own programs, not standard patterns): bark, solid leaf, alpha card, petal, glow, grass, glassy.
  const K = { BARK: 0, LEAF: 1, CARD: 2, PETAL: 3, GLOW: 4, GRASS: 5, GLASSY: 6 };
  const FLEX = 8, STIFF = 16;
  const CELL = { broad: 0, strand: 1, needle: 2, frond: 3, blossom: 4, maple: 5, ivy: 6, palm: 7 };

  // ---------- small vector helpers (build time only) ----------
  const ad = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const perp = (n) => norm(cross(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const hexRGB = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
  function jc(hex, R, a = 0.1) {
    const c = hexRGB(hex), k = 1 + (R() - 0.5) * 2 * a, w = (R() - 0.5) * a;
    return [Math.min(1, c[0] * k * (1 + w)), Math.min(1, c[1] * k), Math.min(1, c[2] * k * (1 - w))];
  }
  const pick = (arr, R) => arr[Math.floor(R() * arr.length) % arr.length];
  function randSphere(R) {
    for (;;) { const x = R() * 2 - 1, y = R() * 2 - 1, z = R() * 2 - 1; const d = x * x + y * y + z * z; if (d <= 1 && d > 1e-4) return [x, y, z]; }
  }
  function mat(mb, col, rough, kind, flags = 0, emis = 0, ao = 1) {
    mb.setColor(col, rough); mb.setMat(0, emis, kind, flags); mb.setAO(ao);
  }
  // Note: card vertices carry atlas uv in the metal byte (u) and the roughness byte (v).
  function vtx(mb, p, n, u, v) {
    mb.col[3] = Math.round(Math.max(0, Math.min(1, v)) * 255);
    mb.matb[0] = Math.round(Math.max(0, Math.min(1, u)) * 255);
    return mb.pushVertex(p[0], p[1], p[2], n[0], n[1], n[2]);
  }
  function cellUV(cell) {
    const u0 = (cell % 4) * 0.25 + 0.006, v0 = Math.floor(cell / 4) * 0.5 + 0.006;
    return [u0, u0 + 0.238, v0, v0 + 0.488];
  }
  // Note: tapered tube along pts (radii per point); faces outward.
  function tube(mb, pts, radii, segs) {
    const fr = H.MeshBuilder.frames(pts, false);
    const S = segs + 1, base = mb.vertexCount;
    for (let i = 0; i < pts.length; i++) {
      const f = fr[i], r = radii[i];
      for (let j = 0; j <= segs; j++) {
        const a = (j / segs) * TAU, c = Math.cos(a), s = Math.sin(a);
        const nx = f.x[0] * c + f.y[0] * s, ny = f.x[1] * c + f.y[1] * s, nz = f.x[2] * c + f.y[2] * s;
        mb.pushVertex(f.p[0] + nx * r, f.p[1] + ny * r, f.p[2] + nz * r, nx, ny, nz);
      }
    }
    for (let i = 0; i < pts.length - 1; i++) {
      for (let j = 0; j < segs; j++) {
        const a = base + i * S + j;
        mb.pushTri(a, a + 1, a + S); mb.pushTri(a + 1, a + S + 1, a + S);
      }
    }
  }
  // Note: a camera-agnostic foliage card; n is the lighting normal (outward from the crown), roll randomizes the in-plane angle.
  function card(mb, c, n, w, h, cell, R, faceN) {
    const f = faceN || norm(ad(n, randSphere(R), 0.8));
    const a0 = perp(f), b0 = cross(f, a0), ang = R() * TAU;
    const a = ad(a0.map((x) => x * Math.cos(ang)), b0, Math.sin(ang)), b = cross(f, a);
    const [u0, u1, v0, v1] = cellUV(cell);
    const hw = w / 2, hh = h / 2;
    const i0 = vtx(mb, ad(ad(c, a, -hw), b, -hh), n, u0, v0);
    vtx(mb, ad(ad(c, a, hw), b, -hh), n, u1, v0);
    vtx(mb, ad(ad(c, a, hw), b, hh), n, u1, v1);
    vtx(mb, ad(ad(c, a, -hw), b, hh), n, u0, v1);
    mb.pushTri(i0, i0 + 1, i0 + 2); mb.pushTri(i0, i0 + 2, i0 + 3);
  }
  // Note: bent strip from p0 along dir, width along side, sagging by droop; cell >= 0 maps an atlas cell (base at v0), else solid geometry with taper.
  function strip(mb, p0, dir, side, len, w, droop, segs, cell, taper = 0, nOverride) {
    const base = mb.vertexCount;
    const uv = cell >= 0 ? cellUV(cell) : null;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const p = ad(ad(p0, dir, len * t), [0, -droop * len * t * t, 0]);
      const d = ad(dir, [0, -2 * droop * t, 0]);
      const n = nOverride || norm(cross(side, d));
      let hw = w / 2;
      if (taper === 1) hw *= Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.9));
      else if (taper === 2) hw *= 1 - t * 0.92;
      else if (taper === 3) hw *= 0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, 0.2 + t * 0.8));
      const l = ad(p, side, -hw), r = ad(p, side, hw);
      if (uv) { const v = uv[2] + (uv[3] - uv[2]) * t; vtx(mb, l, n, uv[0], v); vtx(mb, r, n, uv[1], v); }
      else { mb.pushVertex(l[0], l[1], l[2], n[0], n[1], n[2]); mb.pushVertex(r[0], r[1], r[2], n[0], n[1], n[2]); }
    }
    for (let i = 0; i < segs; i++) { const a = base + i * 2; mb.pushTri(a, a + 1, a + 3); mb.pushTri(a, a + 3, a + 2); }
  }
  const T = (x, y, z) => H.m4.fromTranslation(H.m4.create(), [x, y, z]);
  function ellipsoid(mb, c, rx, ry, rz, sw, sh) {
    mb.pushTransform(H.m4.multiply(H.m4.create(), T(c[0], c[1], c[2]), H.m4.fromScale(H.m4.create(), rx, ry, rz)));
    mb.sphere(1, sw, sh);
    mb.popTransform();
  }

  // ---------- generators ----------
  // Note: broadleaf tree: trunk, limbs to a crown ellipsoid, twigs to leaf clusters, cards around clusters.
  function crownTree(o) {
    return (mb, lod, R) => {
      const lo = lod > 0, segs = lo ? 4 : 7;
      const top = [(R() - 0.5) * o.lean, o.trunkH, (R() - 0.5) * o.lean];
      const tp = [], tr = [], nT = lo ? 3 : 6;
      for (let i = 0; i <= nT; i++) {
        const t = i / nT, wig = lo ? 0 : Math.sin(t * 5 + R()) * o.trunkR * 0.25;
        tp.push([top[0] * t + wig, top[1] * t, top[2] * t - wig * 0.5]);
        tr.push(o.trunkR * (1 - 0.45 * t) * (i === 0 ? 1.4 : 1));
      }
      mat(mb, o.bark, 0.9, K.BARK, 0, 0, 0.9);
      const v0 = mb.vertexCount;
      tube(mb, tp, tr, segs);
      const c = [top[0] * 0.5, o.crownY, top[2] * 0.5];
      const ends = [];
      for (let i = 0; i < o.limbs; i++) {
        const a = (i / o.limbs) * TAU + R() * 0.8, rr = 0.5 + 0.3 * R();
        const e = [c[0] + Math.cos(a) * o.rx * rr, c[1] + (R() - 0.3) * o.ry * 0.6, c[2] + Math.sin(a) * o.rx * rr];
        const s = lerp3([0, 0, 0], top, 0.65 + 0.35 * R());
        const m = ad(lerp3(s, e, 0.5), [0, o.ry * 0.2 * (o.limbUp === undefined ? 1 : o.limbUp), 0]);
        tube(mb, [s, m, e], [o.trunkR * 0.55, o.trunkR * 0.35, o.trunkR * 0.14], lo ? 3 : 5);
        ends.push(e);
      }
      if (o.barkFn) mb.recolor(v0, o.barkFn);
      const n = lo ? Math.ceil(o.clusters * 0.6) : o.clusters, cl = [];
      for (let k = 0; k < n; k++) {
        const d = randSphere(R), l = Math.hypot(d[0], d[1], d[2]), k2 = Math.pow(l, 0.35) / l;
        const p = [c[0] + d[0] * k2 * o.rx, c[1] + d[1] * k2 * o.ry, c[2] + d[2] * k2 * o.rx];
        if (o.flat && p[1] < c[1] - o.ry * o.flat) p[1] = c[1] - o.ry * o.flat + R() * 0.3;
        cl.push(p);
        if (!lo) {
          let best = ends[0], bd = Infinity;
          for (const e of ends) { const dd = Math.hypot(e[0] - p[0], e[1] - p[1], e[2] - p[2]); if (dd < bd) { bd = dd; best = e; } }
          if (bd > 0.4) tube(mb, [best, lerp3(best, p, 0.5), p], [o.trunkR * 0.13, o.trunkR * 0.08, 0.02], 3);
        }
      }
      const cn = lo ? Math.max(3, Math.round(o.cardN * 0.6)) : o.cardN, cs = o.cardS * (lo ? 1.5 : 1.15);
      for (const p of cl) {
        for (let j = 0; j < cn; j++) {
          const q = ad(p, randSphere(R), o.cardS * 0.7);
          const rel = sub(q, c), rad = Math.min(1, Math.hypot(rel[0] / o.rx, rel[1] / o.ry, rel[2] / o.rx));
          const nn = norm([rel[0] / o.rx, rel[1] / o.ry + 0.35, rel[2] / o.rx]);
          mat(mb, jc(pick(o.leaf, R), R, 0.12), 0.7, K.CARD, 0, 0, 0.5 + 0.5 * rad);
          card(mb, q, nn, cs, cs * (o.aspect || 1), o.cell, R);
        }
      }
      if (o.extra) o.extra(mb, lod, R, cl, c);
    };
  }
  function birchBark(x, y, z, nx, ny, nz, out) {
    const m = Math.sin(y * 7.3 + Math.sin(x * 13 + z * 11) * 2) > 0.82 || Math.sin(y * 17.1 + z * 5) > 0.93;
    if (m) { out[0] = 0.18; out[1] = 0.17; out[2] = 0.16; }
  }
  function willowStrands(mb, lod, R, cl, c) {
    const n = lod ? 14 : 44;
    for (let i = 0; i < n; i++) {
      const p = cl[Math.floor(R() * cl.length)];
      if (p[1] < c[1] - 1) continue;
      const out = norm([p[0] - c[0], 0, p[2] - c[2]]);
      const len = Math.max(1.5, p[1] - 1.2 - R() * 1.5);
      const side = norm(cross([0, 1, 0], out));
      mat(mb, jc(pick([0x86a84e, 0x9ab85c, 0x7a9a44], R), R, 0.1), 0.7, K.CARD, FLEX, 0, 0.8);
      strip(mb, ad(p, out, 0.3), norm(ad([0, -1, 0], out, 0.12)), side, len, lod ? 0.9 : 0.6, 0, lod ? 2 : 4, CELL.strand, 0, norm(ad(out, [0, 0.4, 0])));
    }
  }
  function lanternPods(mb, lod, R, cl) {
    const n = lod ? 7 : 16;
    for (let i = 0; i < n; i++) {
      const p = cl[Math.floor(R() * cl.length)];
      const hang = 0.4 + R() * 0.9, e = ad(p, [0, -hang, 0]);
      mat(mb, 0x2b2238, 0.8, K.BARK, FLEX);
      if (!lod) tube(mb, [p, e], [0.015, 0.012], 3);
      const r = 0.12 + R() * 0.08;
      mat(mb, jc(0xffc070, R, 0.08), 0.4, K.GLOW, FLEX, 0.55);
      ellipsoid(mb, ad(e, [0, -r * 1.1, 0]), r, r * 1.4, r, lod ? 5 : 8, lod ? 3 : 6);
    }
  }
  // Note: conifer: straight trunk with whorls of branches carrying needle cards; columnar when o.column.
  function conifer(o) {
    return (mb, lod, R) => {
      const lo = lod > 0;
      mat(mb, o.bark, 0.9, K.BARK, 0, 0, 0.85);
      tube(mb, [[0, 0, 0], [0, o.h * 0.5, 0], [0, o.h, 0]], [o.trunkR * 1.3, o.trunkR * 0.7, 0.03], lo ? 4 : 6);
      const wh = lo ? Math.ceil(o.whorls * 0.5) : o.whorls;
      for (let i = 0; i < wh; i++) {
        const t = (i + R() * 0.5) / wh, y = o.base + (o.h - o.base) * t;
        const rmax = o.r * Math.pow(1 - t, o.shape) + 0.25;
        const nb = o.column ? (lo ? 3 : 5) : (lo ? 4 : 6);
        for (let k = 0; k < nb; k++) {
          const a = (k / nb) * TAU + R() + i * 0.7;
          const dir = [Math.cos(a), o.column ? 0.5 : -0.12 - 0.1 * R(), Math.sin(a)];
          const e = ad([0, y, 0], dir, rmax);
          if (!lo && !o.column) { mat(mb, o.bark, 0.9, K.BARK); tube(mb, [[0, y, 0], e], [o.trunkR * 0.3 * (1 - t) + 0.02, 0.015], 3); }
          const cn = lo ? 1 : (o.column ? 2 : 3);
          for (let j = 0; j < cn; j++) {
            const q = lerp3([0, y, 0], e, (j + 0.7) / (cn + 0.2));
            const nn = norm([dir[0], 0.6, dir[2]]);
            mat(mb, jc(pick(o.leaf, R), R, 0.1), 0.8, K.CARD, 0, 0, 0.55 + 0.45 * t);
            const s = (o.cardS + rmax * 0.35) * (lo ? 1.5 : 1);
            card(mb, q, nn, s, s, CELL.needle, R, norm([dir[0] * 0.3, 1, dir[2] * 0.3]));
            if (o.column) card(mb, q, nn, s, s, CELL.needle, R);
          }
        }
      }
    };
  }
  function palm(mb, lod, R) {
    const lo = lod > 0, h = 10 + R() * 2, bend = 0.8 + R() * 1.2;
    const pts = [], rad = [];
    for (let i = 0; i <= (lo ? 4 : 10); i++) { const t = i / (lo ? 4 : 10); pts.push([bend * t * t, h * t, 0]); rad.push(0.28 - 0.1 * t + (i === 0 ? 0.1 : 0)); }
    mat(mb, 0x8f7a5c, 0.9, K.BARK, 0, 0, 0.9);
    const v0 = mb.vertexCount;
    tube(mb, pts, rad, lo ? 5 : 8);
    mb.recolor(v0, (x, y, z, nx, ny, nz, o) => { const k = 0.8 + 0.2 * Math.abs(Math.sin(y * 4.5)); o[0] *= k; o[1] *= k; o[2] *= k; });
    const top = pts[pts.length - 1];
    const nf = lo ? 7 : 11;
    for (let i = 0; i < nf; i++) {
      const a = (i / nf) * TAU + R() * 0.3, up = 0.25 + R() * 0.35;
      const dir = norm([Math.cos(a), up, Math.sin(a)]), side = norm(cross([0, 1, 0], dir));
      mat(mb, jc(pick([0x5d8c36, 0x6a9a3e, 0x557f33], R), R, 0.1), 0.7, K.CARD, FLEX, 0, 0.9);
      strip(mb, top, dir, side, 3.6 + R(), 1.5, 0.55, lo ? 2 : 4, CELL.palm, 0, norm(ad(dir, [0, 1.2, 0])));
    }
    if (!lo) { mat(mb, 0x6a5030, 0.6, K.BARK); for (let i = 0; i < 4; i++) ellipsoid(mb, ad(top, [Math.cos(i * 1.7) * 0.3, -0.25, Math.sin(i * 1.7) * 0.3]), 0.14, 0.16, 0.14, 6, 4); }
  }
  function bamboo(mb, lod, R) {
    const n = lod ? 7 : 13;
    for (let i = 0; i < n; i++) {
      const a = R() * TAU, r = Math.sqrt(R()) * 0.9, h = 6 + R() * 3.5;
      const base = [Math.cos(a) * r, 0, Math.sin(a) * r], lean = [Math.cos(a) * 0.08, 1, Math.sin(a) * 0.08];
      const pts = [], rad = [];
      const ns = lod ? 3 : 9;
      for (let k = 0; k <= ns; k++) { const t = k / ns; pts.push(ad(ad(base, lean, h * t), [Math.cos(a) * t * t * 0.6, 0, Math.sin(a) * t * t * 0.6])); rad.push(0.055 * (1 - 0.5 * t)); }
      mat(mb, jc(pick([0x7f9d45, 0x93a94e, 0x6f8f3e], R), R, 0.08), 0.45, K.BARK, FLEX);
      const v0 = mb.vertexCount;
      tube(mb, pts, rad, lod ? 3 : 5);
      if (!lod) mb.recolor(v0, (x, y, z, nx, ny, nz, o) => { if ((y % 0.9) < 0.12) { o[0] *= 0.7; o[1] *= 0.75; o[2] *= 0.6; } });
      const nc = lod ? 3 : 7;
      for (let k = 0; k < nc; k++) {
        const t = 0.45 + 0.55 * (k / nc), p = lerp3(pts[0], pts[pts.length - 1], t);
        const d = norm([Math.cos(a + k * 2.1), 0.2, Math.sin(a + k * 2.1)]);
        mat(mb, jc(pick([0x6f9e3e, 0x86b04c], R), R, 0.1), 0.7, K.CARD, FLEX, 0, 0.85);
        strip(mb, p, norm(ad(d, [0, -0.8, 0])), norm(cross([0, 1, 0], d)), 1.4, lod ? 1.2 : 0.9, 0, 2, CELL.strand, 0, norm(ad(d, [0, 0.7, 0])));
      }
    }
  }
  function fronds(mb, lod, R, top, n, len, droop, cell, cols, flags, up = 0.9) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + R() * 0.5, dir = norm([Math.cos(a), up + R() * 0.3, Math.sin(a)]);
      mat(mb, jc(pick(cols, R), R, 0.1), 0.7, K.CARD, flags, 0, 0.85);
      strip(mb, top, dir, norm(cross([0, 1, 0], dir)), len * (0.8 + 0.4 * R()), len * 0.42, droop, lod ? 2 : 4, cell, 0, norm(ad(dir, [0, 1.5, 0])));
    }
  }
  function treefern(mb, lod, R) {
    const h = 3.5 + R() * 1.5, lean = [(R() - 0.5) * 0.5, h, (R() - 0.5) * 0.5];
    mat(mb, 0x4a3a2c, 0.95, K.BARK, 0, 0, 0.85);
    tube(mb, [[0, 0, 0], lerp3([0, 0, 0], lean, 0.5), lean], [0.26, 0.2, 0.22], lod ? 4 : 7);
    fronds(mb, lod, R, lean, lod ? 8 : 14, 2.6, 0.55, CELL.frond, [0x3f7a32, 0x4f8a3a, 0x467f36], FLEX, 0.5);
  }
  function fern(mb, lod, R) { fronds(mb, lod, R, [0, 0.05, 0], lod ? 6 : 11, 0.95, 0.5, CELL.frond, [0x4a8a3c, 0x3f7a34, 0x5a9444], FLEX, 1.1); }
  function flowers(mb, lod, R) {
    const n = lod ? 7 : 14;
    mat(mb, 0x4f7f34, 0.7, K.LEAF, FLEX, 0, 0.7);
    if (!lod) for (let i = 0; i < 8; i++) { const a = R() * TAU, d = [Math.cos(a), 0.9, Math.sin(a)]; strip(mb, [Math.cos(a) * 0.1, 0, Math.sin(a) * 0.1], norm(d), norm(cross([0, 1, 0], d)), 0.3, 0.07, 0.5, 2, -1, 1); }
    for (let i = 0; i < n; i++) {
      const a = R() * TAU, r = Math.sqrt(R()) * 0.45, h = 0.22 + R() * 0.3;
      const b = [Math.cos(a) * r, 0, Math.sin(a) * r], tp = ad(b, [(R() - 0.5) * 0.1, h, (R() - 0.5) * 0.1]);
      mat(mb, 0x4f7f34, 0.7, K.LEAF, FLEX);
      if (!lod) strip(mb, b, norm(sub(tp, b)), [1, 0, 0], h, 0.012, 0, 1, -1, 0);
      const hr = 0.05 + R() * 0.045, np = lod ? 4 : 6, w = 0.95 + R() * 0.05;
      mat(mb, [w, w, w * 0.97], 0.6, K.PETAL, FLEX);
      const c0 = mb.pushVertex(tp[0], tp[1] + 0.01, tp[2], 0, 1, 0);
      for (let k = 0; k <= np * 2; k++) {
        const ang = (k / (np * 2)) * TAU, rr = hr * (k % 2 ? 0.55 : 1);
        mb.pushVertex(tp[0] + Math.cos(ang) * rr, tp[1] - rr * 0.25, tp[2] + Math.sin(ang) * rr, 0, 1, 0);
      }
      for (let k = 0; k < np * 2; k++) mb.pushTri(c0, c0 + 2 + k, c0 + 1 + k);
      if (!lod) { mat(mb, 0xe8b830, 0.6, K.LEAF, FLEX); ellipsoid(mb, ad(tp, [0, 0.012, 0]), hr * 0.3, hr * 0.2, hr * 0.3, 5, 3); }
    }
  }
  function grassTuft(mb, lod, R) {
    const n = lod ? 6 : 14;
    for (let i = 0; i < n; i++) {
      const a = R() * TAU, d = norm([Math.cos(a) * 0.35, 1, Math.sin(a) * 0.35]);
      mat(mb, jc(pick([0x5d8f36, 0x7aa044, 0x6a9a3c], R), R, 0.12), 0.8, K.LEAF, FLEX, 0, 0.8);
      strip(mb, [Math.cos(a) * 0.06, 0, Math.sin(a) * 0.06], d, norm(cross([0, 1, 0], d)), 0.35 + R() * 0.3, 0.05, 0.25, 2, -1, 2);
    }
  }
  function reeds(mb, lod, R) {
    const n = lod ? 7 : 16;
    for (let i = 0; i < n; i++) {
      const a = R() * TAU, r = Math.sqrt(R()) * 0.4, d = norm([Math.cos(a) * 0.12, 1, Math.sin(a) * 0.12]);
      mat(mb, jc(pick([0x7f9a4a, 0x8fa856, 0x6f8a40], R), R, 0.1), 0.75, K.LEAF, FLEX, 0, 0.8);
      strip(mb, [Math.cos(a) * r, 0, Math.sin(a) * r], d, norm(cross([0, 1, 0], d)), 1.3 + R() * 0.7, 0.05, 0.12, lod ? 2 : 3, -1, 2);
    }
    for (let i = 0; i < (lod ? 2 : 4); i++) {
      const a = R() * TAU, r = R() * 0.3, b = [Math.cos(a) * r, 0, Math.sin(a) * r], h = 1.5 + R() * 0.5;
      mat(mb, 0x6f8a40, 0.8, K.BARK, FLEX);
      tube(mb, [b, ad(b, [0, h, 0])], [0.012, 0.01], 3);
      mat(mb, 0x6a4a2e, 0.9, K.BARK, FLEX);
      tube(mb, [ad(b, [0, h - 0.3, 0]), ad(b, [0, h - 0.02, 0])], [0.026, 0.026], lod ? 4 : 6);
    }
  }
  function lilypad(mb, lod, R) {
    const n = lod ? 3 : 5;
    for (let i = 0; i < n; i++) {
      const a = R() * TAU, r = i ? 0.35 + R() * 0.4 : 0, c = [Math.cos(a) * r, 0.02, Math.sin(a) * r];
      const pr = 0.18 + R() * 0.2, notch = R() * TAU, seg = lod ? 8 : 16;
      mat(mb, jc(0x4f8a3c, R, 0.12), 0.35, K.LEAF, STIFF);
      const c0 = mb.pushVertex(c[0], c[1], c[2], 0, 1, 0);
      for (let k = 0; k <= seg; k++) { const ang = notch + 0.3 + (k / seg) * (TAU - 0.6); mb.pushVertex(c[0] + Math.cos(ang) * pr, c[1], c[2] + Math.sin(ang) * pr, 0, 1, 0); }
      for (let k = 0; k < seg; k++) mb.pushTri(c0, c0 + 2 + k, c0 + 1 + k);
    }
    if (R() < 0.5) {
      mat(mb, 0xf5d0dc, 0.5, K.LEAF, STIFF);
      for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU, d = norm([Math.cos(a), 0.9, Math.sin(a)]); strip(mb, [0, 0.03, 0], d, norm(cross([0, 1, 0], d)), 0.1, 0.06, 0, 1, -1, 1); }
    }
  }
  function corkscrew(mb, lod, R) {
    const lo = lod > 0, h = 8 + R() * 2, pts = [], rad = [], n = lo ? 8 : 22;
    for (let i = 0; i <= n; i++) { const t = i / n, a = t * 9; pts.push([Math.cos(a) * 0.35 * (1 - t * 0.5), h * t, Math.sin(a) * 0.35 * (1 - t * 0.5)]); rad.push(0.32 * (1 - 0.7 * t) + 0.03); }
    mat(mb, 0x6a4a6a, 0.8, K.BARK, 0, 0, 0.9);
    const v0 = mb.vertexCount;
    tube(mb, pts, rad, lo ? 4 : 7);
    mb.recolor(v0, (x, y, z, nx, ny, nz, o) => { const k = 0.85 + 0.25 * Math.sin(Math.atan2(nz, nx) * 2 + y * 3); o[0] *= k; o[1] *= k * 0.95; o[2] *= k; });
    const turns = 3.2, m = lo ? 22 : 70;
    for (let i = 0; i < m; i++) {
      const t = 0.3 + 0.7 * (i / m), a = t * turns * TAU, r = 2.4 * (1 - t) + 0.4;
      const p = [Math.cos(a) * r, h * t + 0.3, Math.sin(a) * r];
      mat(mb, jc(pick([0xb86a9a, 0xc97fae, 0x9a5a8a, 0xd89ab8], R), R, 0.1), 0.6, K.CARD, 0, 0, 0.7 + 0.3 * t);
      card(mb, p, norm([Math.cos(a), 0.5, Math.sin(a)]), lo ? 1.3 : 0.85, lo ? 1.3 : 0.85, CELL.blossom, R);
      if (!lo && i % 3 === 0) { mat(mb, 0x6a4a6a, 0.8, K.BARK); tube(mb, [lerp3([0, p[1] - 0.3, 0], p, 0.1), p], [0.05, 0.02], 3); }
    }
  }
  function mushroom(mb, lod, R) {
    const seg = lod ? 8 : 18, n = lod ? 2 : 3;
    for (let i = 0; i < n; i++) {
      const s = i ? 0.35 + R() * 0.3 : 1, a = R() * TAU, b = i ? [Math.cos(a) * 0.7, 0, Math.sin(a) * 0.7] : [0, 0, 0];
      const h = 1.2 * s, cr = 0.75 * s;
      mb.pushTransform(T(b[0], b[1], b[2]));
      mat(mb, jc(0xe8e0d0, R, 0.05), 0.6, K.BARK, STIFF, 0, 0.9);
      mb.lathe([[0.16 * s, 0], [0.11 * s, h * 0.5], [0.09 * s, h * 0.95]], seg);
      mat(mb, 0xb89a80, 0.8, K.BARK, STIFF, 0, 0.6);
      mb.lathe([[cr * 0.98, h * 0.9], [cr * 0.5, h * 0.95], [0.08 * s, h * 0.97]], seg);
      const capCol = i % 2 ? 0x8a5ab0 : 0xc07a50;
      mat(mb, jc(capCol, R, 0.08), 0.5, K.BARK, STIFF);
      const v0 = mb.vertexCount;
      mb.lathe([[cr, h * 0.9], [cr * 0.95, h * 1.02], [cr * 0.75, h * 1.14], [cr * 0.4, h * 1.22], [0.01, h * 1.25]], seg);
      mb.recolor(v0, (x, y, z, nx, ny, nz, o) => { if (Math.sin(x * 23 / s) * Math.sin(z * 19 / s) > 0.7) { o[0] = 0.95; o[1] = 0.9; o[2] = 0.8; } });
      mat(mb, 0x6fe8ff, 0.3, K.GLOW, STIFF, 0.35);
      mb.lathe([[cr * 1.01, h * 0.885], [cr * 1.02, h * 0.93]], seg);
      mb.popTransform();
    }
  }
  function crystalfern(mb, lod, R) {
    const n = lod ? 6 : 10;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + R() * 0.4, dir = norm([Math.cos(a), 1.3 + R() * 0.5, Math.sin(a)]), side = norm(cross([0, 1, 0], dir));
      const len = 1.0 + R() * 0.5;
      mat(mb, jc(pick([0x7ad0c8, 0x8ae6dc, 0x5ab8b8], R), R, 0.08), 0.12, K.GLASSY, FLEX, 0.1);
      strip(mb, [0, 0, 0], dir, side, len, 0.22, 0.45, lod ? 3 : 6, -1, 1);
      const tipT = 1, tip = ad(ad([0, 0, 0], dir, len * tipT), [0, -0.45 * len, 0]);
      mat(mb, 0xb0fff4, 0.2, K.GLOW, FLEX, 0.5);
      ellipsoid(mb, tip, 0.045, 0.07, 0.045, lod ? 4 : 6, lod ? 3 : 4);
    }
    mat(mb, 0x9af0e8, 0.1, K.GLASSY, STIFF, 0.15);
    for (let i = 0; i < (lod ? 2 : 5); i++) {
      const a = R() * TAU;
      mb.pushTransform(H.m4.multiply(H.m4.create(), T(Math.cos(a) * 0.25, 0, Math.sin(a) * 0.25), H.m4.fromAxisAngle(H.m4.create(), [Math.sin(a), 0, -Math.cos(a)], 0.3)));
      mb.cone(0.07, 0.35 + R() * 0.3, 5);
      mb.popTransform();
    }
  }
  function vine(mb, lod, R) {
    const h = 5 + R() * 2, n = lod ? 5 : 14, pts = [];
    for (let i = 0; i <= n; i++) { const t = i / n; pts.push([Math.cos(t * 7) * 0.4 * t, h * t, Math.sin(t * 7) * 0.4 * t]); }
    mat(mb, 0x5a4a30, 0.9, K.BARK, FLEX);
    tube(mb, pts, pts.map((p, i) => 0.06 * (1 - i / n) + 0.015), 4);
    const m = lod ? 14 : 45;
    for (let i = 0; i < m; i++) {
      const p = pts[Math.floor(R() * pts.length)], q = ad(p, randSphere(R), 0.6);
      mat(mb, jc(pick([0x3f6a34, 0x4a7a3a, 0x557f3a], R), R, 0.1), 0.6, K.CARD, FLEX, 0, 0.8);
      card(mb, q, norm([q[0], 0.5, q[2]]), lod ? 1.0 : 0.65, lod ? 1.0 : 0.65, CELL.ivy, R);
    }
  }
  // Note: hanging vine strands along local -Y, 30 m long; the shader clamps them at the instance's hang length.
  function vinehang(mb, lod, R) {
    const ns = lod ? 3 : 6;
    for (let s = 0; s < ns; s++) {
      const x = (s - ns / 2) * 0.5 + (R() - 0.5) * 0.3, z = (R() - 0.5) * 0.4;
      mat(mb, 0x4a3a28, 0.9, K.BARK, FLEX);
      if (!lod) tube(mb, [[x, 0, z], [x, -15, z + 0.2], [x, -30, z]], [0.025, 0.02, 0.015], 3);
      const step = lod ? 0.9 : 0.4;
      for (let y = -0.2; y > -30; y -= step * (0.7 + R() * 0.6)) {
        mat(mb, jc(pick([0x3f6a34, 0x4a7a3a, 0x557f3a], R), R, 0.1), 0.6, K.CARD, FLEX, 0, 0.8);
        card(mb, [x + (R() - 0.5) * 0.3, y, z + 0.1 + R() * 0.15], norm([R() - 0.5, 0.3, 1]), lod ? 0.8 : 0.5, lod ? 0.8 : 0.5, CELL.ivy, R, norm([R() - 0.5, 0, 1]));
      }
    }
  }
  function succulent(mb, lod, R) {
    for (let r = 0; r < (lod ? 1 : 3); r++) {
      const s = r ? 0.45 + R() * 0.2 : 1, a0 = R() * TAU, off = r ? [Math.cos(a0) * 0.35, 0, Math.sin(a0) * 0.35] : [0, 0, 0];
      const n = lod ? 8 : 16, col = pick([0x6aa08a, 0x7ab09a, 0x8aa0b0], R);
      for (let i = 0; i < n; i++) {
        const a = i * 2.4, ring = i / n, d = norm([Math.cos(a), 0.5 + ring * 1.4, Math.sin(a)]);
        mat(mb, jc(col, R, 0.08), 0.45, K.LEAF, STIFF, 0, 0.6 + 0.4 * (1 - ring));
        const v0 = mb.vertexCount;
        strip(mb, off, d, norm(cross([0, 1, 0], d)), (0.45 - ring * 0.2) * s, 0.16 * s, -0.15, 3, -1, 1);
        mb.recolor(v0 + 4, (x, y, z, nx, ny, nz, o) => { o[0] = Math.min(1, o[0] * 1.35 + 0.1); o[1] *= 0.85; });
      }
    }
  }
  function hedge(mb, lod, R) {
    mat(mb, 0x4a3a2a, 0.9, K.BARK);
    if (!lod) for (let i = 0; i < 3; i++) tube(mb, [[(i - 1) * 0.3, 0, 0], [(i - 1) * 0.4, 0.8, 0]], [0.04, 0.02], 3);
    const n = lod ? 22 : 60, s = lod ? 0.75 : 0.5;
    for (let i = 0; i < n; i++) {
      const d = randSphere(R), p = [d[0] * 0.75, 0.2 + (d[1] * 0.5 + 0.5) * 1.05, d[2] * 0.6];
      mat(mb, jc(pick([0x335e2a, 0x3c6a30, 0x2f5627], R), R, 0.1), 0.75, K.CARD, 0, 0, 0.55 + 0.45 * (p[1] / 1.3));
      card(mb, p, norm([d[0], d[1] * 0.6 + 0.4, d[2]]), s, s, CELL.broad, R);
    }
  }
  // Note: crop varieties; each instance is a ~2 x 1.2 m bed patch (local X = row direction).
  const cropPos = (nx, nz, R) => { const out = []; for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) out.push([(i - (nx - 1) / 2) * (2 / nx) + (R() - 0.5) * 0.06, 0, (j - (nz - 1) / 2) * 0.55 + (R() - 0.5) * 0.06]); return out; };
  function leafHead(mb, c, n, len, w, col, R, rise, lod) {
    for (let i = 0; i < n; i++) {
      const a = i * 2.4 + R(), ring = i / n, d = norm([Math.cos(a), rise + ring * 1.2, Math.sin(a)]);
      mat(mb, jc(col, R, 0.1), 0.6, K.LEAF, FLEX, 0, 0.55 + 0.45 * (1 - ring));
      strip(mb, c, d, norm(cross([0, 1, 0], d)), len * (1 - ring * 0.4), w, 0.3, lod ? 2 : 3, -1, 3);
    }
  }
  const crop = {
    lettuce(mb, lod, R) { for (const p of cropPos(4, 2, R)) leafHead(mb, p, lod ? 5 : 11, 0.2, 0.14, pick([0x8fc25a, 0x7fb84c, 0x9a3f4a], R), R, 0.5, lod); },
    kale(mb, lod, R) { for (const p of cropPos(3, 2, R)) leafHead(mb, p, lod ? 5 : 10, 0.42, 0.14, pick([0x3f6a52, 0x4f7a60, 0x355e4a], R), R, 1.6, lod); },
    herbs(mb, lod, R) {
      for (const p of cropPos(4, 2, R)) {
        const kind = Math.floor(R() * 3);
        if (kind === 2) {
          leafHead(mb, p, lod ? 4 : 8, 0.22, 0.03, 0x8a9a8a, R, 2.5, lod);
          mat(mb, 0x8a6ac8, 0.6, K.LEAF, FLEX);
          for (let k = 0; k < (lod ? 3 : 7); k++) { const a = R() * TAU; tube(mb, [ad(p, [Math.cos(a) * 0.05, 0.2, Math.sin(a) * 0.05]), ad(p, [Math.cos(a) * 0.1, 0.42, Math.sin(a) * 0.1])], [0.015, 0.008], 3); }
        } else leafHead(mb, p, lod ? 5 : 12, 0.14, 0.07, kind ? 0x9aa890 : 0x4f9a3a, R, 0.9, lod);
      }
    },
    tomato(mb, lod, R) {
      for (const p of cropPos(3, 1, R)) {
        mat(mb, 0x9a7a4a, 0.8, K.BARK, STIFF);
        tube(mb, [p, ad(p, [0, 1.35, 0])], [0.02, 0.015], 4);
        for (let k = 0; k < (lod ? 5 : 12); k++) {
          const q = ad(p, [(R() - 0.5) * 0.5, 0.25 + R() * 1.05, (R() - 0.5) * 0.5]);
          mat(mb, jc(0x3f7a30, R, 0.1), 0.7, K.CARD, FLEX, 0, 0.8);
          card(mb, q, norm([q[0] - p[0], 0.6, q[2] - p[2]]), 0.45, 0.45, CELL.broad, R);
        }
        mat(mb, 0xd23a2a, 0.3, K.LEAF, FLEX);
        for (let k = 0; k < (lod ? 2 : 6); k++) ellipsoid(mb, ad(p, [(R() - 0.5) * 0.35, 0.35 + R() * 0.8, (R() - 0.5) * 0.35]), 0.045, 0.04, 0.045, 6, 4);
      }
    },
    beans(mb, lod, R) {
      for (const p of cropPos(4, 1, R)) {
        mat(mb, 0x8a6a40, 0.8, K.BARK, STIFF);
        tube(mb, [p, ad(p, [0, 1.8, 0])], [0.018, 0.012], 3);
        for (let k = 0; k < (lod ? 5 : 14); k++) {
          const t = R(), q = ad(p, [Math.cos(t * 20) * 0.12, 0.15 + t * 1.6, Math.sin(t * 20) * 0.12]);
          mat(mb, jc(0x5a8a3a, R, 0.1), 0.7, K.CARD, FLEX, 0, 0.85);
          card(mb, q, norm([Math.cos(t * 20), 0.4, Math.sin(t * 20)]), 0.35, 0.35, CELL.ivy, R);
        }
        if (!lod) { mat(mb, 0x6a9a3a, 0.6, K.LEAF, FLEX); for (let k = 0; k < 4; k++) strip(mb, ad(p, [0.1, 0.5 + R(), 0]), [0, -1, 0], [1, 0, 0], 0.16, 0.025, 0, 1, -1, 1); }
      }
    },
    squash(mb, lod, R) {
      for (const p of cropPos(2, 1, R)) {
        for (let k = 0; k < (lod ? 4 : 8); k++) {
          const a = R() * TAU, d = norm([Math.cos(a), 0.5, Math.sin(a)]);
          mat(mb, jc(0x4a7a34, R, 0.1), 0.6, K.LEAF, FLEX, 0, 0.75);
          mb.setColor(jc(0x3f6a2c, R, 0.1), 0.6);
          tube(mb, [p, ad(p, d, 0.35)], [0.015, 0.012], 3);
          strip(mb, ad(p, d, 0.3), norm([d[0], 0.25, d[2]]), norm(cross([0, 1, 0], d)), 0.35, 0.34, 0.2, 2, -1, 3);
        }
        mat(mb, 0xe0892a, 0.5, K.LEAF, STIFF);
        ellipsoid(mb, ad(p, [0.3 * (R() - 0.5), 0.1, 0.35]), 0.16, 0.11, 0.12, lod ? 6 : 10, lod ? 4 : 6);
        if (!lod) ellipsoid(mb, ad(p, [-0.3, 0.08, -0.3]), 0.12, 0.09, 0.2, 8, 5);
      }
    },
  };

  // ---------- species table ----------
  // Note: blob = LOD2 shape {y, rx, ry, col, th (trunk height)}; lodClass picks distance thresholds.
  const S = {
    oak: { height: 12, trunkRadius: 0.4, canopyRadius: 4.8, trunk: 0x5b4633, leaf: 0x4a7a34, blob: [7.5, 5, 3.8], gen: crownTree({ trunkH: 5, trunkR: 0.42, crownY: 7.5, rx: 4.8, ry: 3.6, limbs: 5, clusters: 34, cardN: 6, cardS: 1.3, cell: CELL.broad, lean: 0.8, flat: 0.6, bark: 0x5b4633, leaf: [0x3f6b2c, 0x4d7a33, 0x5a8a3a] }) },
    maple: { height: 13, trunkRadius: 0.4, canopyRadius: 5.2, trunk: 0x5a4535, leaf: 0xc9532b, blob: [8, 4.8, 4.6], gen: crownTree({ trunkH: 4.5, trunkR: 0.38, crownY: 8, rx: 4.8, ry: 4.4, limbs: 5, clusters: 34, cardN: 6, cardS: 1.3, cell: CELL.maple, lean: 0.6, bark: 0x5a4535, leaf: [0xc2452a, 0xd9682b, 0xe08f2f, 0xb8342a, 0xd8a038] }) },
    birch: { height: 14, trunkRadius: 0.22, canopyRadius: 3.2, trunk: 0xe6e2d8, leaf: 0x8db04c, blob: [9.5, 3, 4.5], gen: crownTree({ trunkH: 8, trunkR: 0.22, crownY: 9.5, rx: 3.0, ry: 4.4, limbs: 5, limbUp: 2, clusters: 30, cardN: 5, cardS: 1.0, cell: CELL.broad, lean: 1.0, bark: 0xe6e2d8, barkFn: birchBark, leaf: [0x8db04c, 0x9fbe58, 0x7ea344, 0xb0c060] }) },
    pine: { height: 18, trunkRadius: 0.35, canopyRadius: 3.4, trunk: 0x5e4330, leaf: 0x2f5530, blob: [10, 3.2, 7.5], lodClass: 'cone', gen: conifer({ h: 18, trunkR: 0.35, base: 4, r: 3.6, shape: 0.9, whorls: 12, cardS: 1.3, bark: 0x5e4330, leaf: [0x2c4f2e, 0x355c34, 0x3a6038] }) },
    cypress: { height: 14, trunkRadius: 0.25, canopyRadius: 1.6, trunk: 0x5a4030, leaf: 0x2e5234, blob: [7.5, 1.6, 6.5], lodClass: 'cone', gen: conifer({ h: 14, trunkR: 0.25, base: 0.8, r: 1.5, shape: 0.6, whorls: 16, cardS: 1.1, column: true, bark: 0x5a4030, leaf: [0x2d4d2f, 0x365a36, 0x2a4a2c] }) },
    palm: { height: 11, trunkRadius: 0.25, canopyRadius: 3.8, trunk: 0x8f7a5c, leaf: 0x5b8a3a, blob: [10.5, 3.5, 1.4], gen: palm },
    willow: { height: 10, trunkRadius: 0.45, canopyRadius: 5.5, trunk: 0x5d4a38, leaf: 0x86a84e, blob: [5.5, 5.3, 4.5], gen: crownTree({ trunkH: 3.5, trunkR: 0.45, crownY: 7, rx: 4.6, ry: 2.6, limbs: 6, clusters: 30, cardN: 4, cardS: 1.2, cell: CELL.strand, lean: 0.8, bark: 0x5d4a38, leaf: [0x86a84e, 0x9ab85c], extra: willowStrands }) },
    cherry: { height: 8, trunkRadius: 0.3, canopyRadius: 4.0, trunk: 0x4a3530, leaf: 0xeeb0c4, blob: [5.2, 4, 2.6], gen: crownTree({ trunkH: 2.6, trunkR: 0.3, crownY: 5.2, rx: 3.9, ry: 2.4, limbs: 6, limbUp: 1.3, clusters: 32, cardN: 6, cardS: 1.0, cell: CELL.blossom, lean: 1.0, flat: 0.5, bark: 0x4a3530, leaf: [0xf4bfd0, 0xeaa2bb, 0xf9dbe4, 0xe28fab, 0xf6c8d6] }) },
    bamboo: { height: 9, trunkRadius: 0.08, canopyRadius: 1.2, trunk: 0x7f9d45, leaf: 0x7aa846, blob: [5.5, 1.6, 4], gen: bamboo },
    treefern: { height: 5, trunkRadius: 0.2, canopyRadius: 2.6, trunk: 0x4a3a2c, leaf: 0x467f36, blob: [4.6, 2.5, 1.0], gen: treefern },
    fern: { height: 0.9, trunkRadius: 0, canopyRadius: 0.8, leaf: 0x4a8a3c, blob: [0.4, 0.8, 0.4], gen: fern },
    shrub: { height: 1.4, trunkRadius: 0, canopyRadius: 1.1, leaf: 0x4b7438, blob: [0.75, 1.0, 0.65], gen: crownTree({ trunkH: 0.3, trunkR: 0.06, crownY: 0.75, rx: 0.95, ry: 0.6, limbs: 4, clusters: 9, cardN: 6, cardS: 0.6, cell: CELL.broad, lean: 0.2, bark: 0x4a3a2a, leaf: [0x3f6e32, 0x4b7a38, 0x557f3a] }) },
    hedge: { height: 1.3, trunkRadius: 0, canopyRadius: 0.7, leaf: 0x335e2a, blob: [0.7, 0.8, 0.6], gen: hedge },
    flowers: { height: 0.4, trunkRadius: 0, canopyRadius: 0.5, leaf: 0xd98cb0, blob: [0.25, 0.5, 0.2], gen: flowers, petals: true },
    grass: { height: 0.5, trunkRadius: 0, canopyRadius: 0.4, leaf: 0x6a9a44, blob: [0.2, 0.3, 0.2], gen: grassTuft },
    reeds: { height: 1.8, trunkRadius: 0.03, canopyRadius: 0.5, leaf: 0x8a9a4a, blob: [0.9, 0.45, 0.9], gen: reeds },
    lilypad: { height: 0.02, trunkRadius: 0, canopyRadius: 0.6, leaf: 0x4f8a3c, blob: [0.02, 0.6, 0.02], gen: lilypad, flatBlob: true },
    lanterntree: { height: 7, trunkRadius: 0.25, canopyRadius: 3.0, trunk: 0x3d3350, leaf: 0x5c4f9a, blob: [4.8, 3, 2.2], gen: crownTree({ trunkH: 3, trunkR: 0.26, crownY: 5, rx: 3.0, ry: 2.0, limbs: 5, limbUp: 0.4, clusters: 16, cardN: 5, cardS: 1.0, cell: CELL.strand, lean: 1.2, bark: 0x3d3350, leaf: [0x5c4f9a, 0x6a5aa8, 0x4a4488], extra: lanternPods }) },
    corkscrew: { height: 9, trunkRadius: 0.3, canopyRadius: 2.2, trunk: 0x6a4a6a, leaf: 0xb86a9a, blob: [5, 2, 4], lodClass: 'cone', gen: corkscrew },
    mushroom: { height: 1.2, trunkRadius: 0.1, canopyRadius: 0.7, trunk: 0xe8e0d0, leaf: 0xc07a50, blob: [1.1, 0.8, 0.3], gen: mushroom },
    crystalfern: { height: 1.3, trunkRadius: 0, canopyRadius: 0.9, leaf: 0x7ad0c8, blob: [0.5, 0.8, 0.5], gen: crystalfern },
    vine: { height: 6, trunkRadius: 0, canopyRadius: 1.2, trunk: 0x5a4a30, leaf: 0x4a7a3a, blob: [3, 0.9, 3], gen: vine },
    vinehang: { height: 6, trunkRadius: 0, canopyRadius: 1.2, leaf: 0x4a7a3a, blob: [-15, 1.4, 15], gen: vinehang, hang: true, internal: true },
    crops: { height: 1.0, trunkRadius: 0, canopyRadius: 0.5, leaf: 0x8aa84a, blob: [0.2, 1, 0.2], gen: crop.lettuce, alias: true },
    lettuce: { height: 0.3, trunkRadius: 0, canopyRadius: 0.5, leaf: 0x8fc25a, blob: [0.12, 1, 0.12], gen: crop.lettuce },
    kale: { height: 0.6, trunkRadius: 0, canopyRadius: 0.5, leaf: 0x3f6a52, blob: [0.25, 1, 0.25], gen: crop.kale },
    tomato: { height: 1.4, trunkRadius: 0.02, canopyRadius: 0.5, leaf: 0x3f7a30, blob: [0.7, 1, 0.6], gen: crop.tomato },
    beans: { height: 1.8, trunkRadius: 0.02, canopyRadius: 0.5, leaf: 0x5a8a3a, blob: [0.9, 1, 0.9], gen: crop.beans },
    herbs: { height: 0.4, trunkRadius: 0, canopyRadius: 0.5, leaf: 0x6a9a50, blob: [0.15, 1, 0.15], gen: crop.herbs },
    squash: { height: 0.4, trunkRadius: 0, canopyRadius: 0.8, leaf: 0x4a7a34, blob: [0.15, 1, 0.15], gen: crop.squash },
    succulent: { height: 0.6, trunkRadius: 0, canopyRadius: 0.5, leaf: 0x7ab09a, blob: [0.2, 0.5, 0.2], gen: succulent },
  };
  const CROPS = ['lettuce', 'kale', 'tomato', 'beans', 'herbs', 'squash'];
  const GLOWING = { lanterntree: 1, mushroom: 1, crystalfern: 1 };
  for (const k in S) S[k].glow = GLOWING[k] ? 0.4 : 0;

  // ---------- LOD2 blob ----------
  function blobGen(sp) {
    return (mb, lod, R) => {
      const [y, rx0, ry0] = sp.blob, rx = rx0 * 1.2, ry = ry0 * 1.1;
      if (sp.trunk && sp.trunkRadius > 0.05) { mat(mb, sp.trunk, 0.9, K.BARK, 0); mb.cylinder(sp.trunkRadius, Math.max(0.5, y - ry * 0.5), 4, { capBottom: false, capTop: false }); }
      mat(mb, sp.leaf, 0.8, sp.glow ? K.LEAF : K.LEAF, sp.hang || sp.flatBlob ? STIFF : 0, 0, 0.75);
      if (sp.flatBlob) { mb.disc(rx, 0.02, 6); return; }
      if (sp.hang) { ellipsoid(mb, [0, y, 0], rx, ry, 0.5, 6, 4); return; }
      if (sp.lodClass === 'cone') { mb.cone(rx * 1.1, ry * 2, 6, { y0: y - ry }); return; }
      ellipsoid(mb, [0, y, 0], rx, ry, rx, 6, 3);
    };
  }

  // ---------- leaf atlas ----------
  let atlas = null;
  function makeAtlas() {
    const W = 1024, Hh = 512, cv = document.createElement('canvas');
    cv.width = W; cv.height = Hh;
    const g = cv.getContext('2d'), R = H.mulberry32(4242);
    const grey = (v, a = 1) => `rgba(${v | 0},${v | 0},${v | 0},${a})`;
    function cell(i, fn) { const x0 = (i % 4) * 256, y0 = Math.floor(i / 4) * 256; g.save(); g.beginPath(); g.rect(x0 + 3, y0 + 3, 250, 250); g.clip(); g.translate(x0, y0); fn(); g.restore(); }
    function leaf(x, y, len, wid, ang, v) {
      g.save(); g.translate(x, y); g.rotate(ang);
      g.fillStyle = grey(v); g.beginPath(); g.moveTo(0, 0);
      g.quadraticCurveTo(len * 0.4, -wid, len, 0); g.quadraticCurveTo(len * 0.4, wid, 0, 0); g.fill();
      g.strokeStyle = grey(v * 0.72); g.lineWidth = 1.2; g.beginPath(); g.moveTo(0, 0); g.lineTo(len * 0.9, 0); g.stroke();
      g.restore();
    }
    cell(0, () => { for (let k = 0; k < 60; k++) { const a = R() * TAU, r = Math.sqrt(R()) * 92; leaf(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 34 + R() * 26, 16 + R() * 8, a + (R() - 0.5) * 1.2, 165 + R() * 90); } });
    cell(1, () => {
      for (let s = 0; s < 3; s++) {
        const x = 70 + s * 58 + (R() - 0.5) * 20;
        g.strokeStyle = grey(120); g.lineWidth = 2; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 8, 256); g.stroke();
        for (let y = 6; y < 250; y += 9) { const sd = (y / 9) % 2 ? 1 : -1; leaf(x + y * 0.03, y, 26 + R() * 14, 5 + R() * 3, Math.PI / 2 - sd * (0.5 + R() * 0.4), 170 + R() * 85); }
      }
    });
    cell(2, () => {
      g.lineCap = 'round';
      for (let t = 0; t < 7; t++) {
        const x0 = 20 + R() * 60, y0 = 30 + R() * 200, x1 = 190 + R() * 60, y1 = y0 + (R() - 0.5) * 60;
        for (let k = 0; k < 40; k++) {
          const f = k / 40, x = x0 + (x1 - x0) * f, y = y0 + (y1 - y0) * f, a = (k % 2 ? 1 : -1) * (0.7 + R() * 0.5) - 0.2;
          g.strokeStyle = grey(150 + R() * 100); g.lineWidth = 2.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 26, y + Math.sin(a) * 26); g.stroke();
        }
      }
    });
    cell(3, () => {
      g.strokeStyle = grey(140); g.lineWidth = 3; g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 252); g.stroke();
      for (let y = 8; y < 248; y += 10) { const l = 100 * Math.sin(Math.PI * Math.min(1, 0.15 + y / 256)); for (const sd of [-1, 1]) leaf(128, y, l, 7, sd < 0 ? Math.PI + 0.35 : -0.35 + 0 * y, 170 + R() * 80); }
    });
    cell(4, () => {
      for (let k = 0; k < 110; k++) {
        const a = R() * TAU, r = Math.sqrt(R()) * 100, x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r, s = 7 + R() * 6, v = 205 + R() * 50;
        for (let p = 0; p < 5; p++) { const pa = (p / 5) * TAU + a; g.fillStyle = grey(v); g.beginPath(); g.ellipse(x + Math.cos(pa) * s * 0.7, y + Math.sin(pa) * s * 0.7, s * 0.6, s * 0.45, pa, 0, TAU); g.fill(); }
        g.fillStyle = grey(v * 0.7); g.beginPath(); g.arc(x, y, s * 0.28, 0, TAU); g.fill();
      }
    });
    cell(5, () => {
      for (let k = 0; k < 36; k++) {
        const a = R() * TAU, r = Math.sqrt(R()) * 88, x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r, s = 20 + R() * 12, rot = R() * TAU;
        g.fillStyle = grey(165 + R() * 90); g.beginPath();
        for (let p = 0; p <= 10; p++) { const pa = rot + (p / 10) * TAU, rr = p % 2 ? s * 0.45 : s; g.lineTo(x + Math.cos(pa) * rr, y + Math.sin(pa) * rr); }
        g.fill();
      }
    });
    cell(6, () => {
      for (let k = 0; k < 40; k++) {
        const a = R() * TAU, r = Math.sqrt(R()) * 92, x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r, s = 14 + R() * 10, rot = R() * TAU;
        g.fillStyle = grey(160 + R() * 90);
        for (let p = 0; p < 3; p++) { const pa = rot + (p - 1) * 0.9; g.beginPath(); g.ellipse(x + Math.cos(pa) * s * 0.5, y + Math.sin(pa) * s * 0.5, s * 0.55, s * 0.4, pa, 0, TAU); g.fill(); }
      }
    });
    cell(7, () => {
      g.strokeStyle = grey(150); g.lineWidth = 3; g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 252); g.stroke();
      for (let y = 6; y < 248; y += 7) { const l = 118 * Math.sin(Math.PI * Math.min(1, 0.2 + y / 300)); for (const sd of [-1, 1]) leaf(128, y, l, 4, sd < 0 ? Math.PI - 0.9 : 0.9, 170 + R() * 80); }
    });
    const img = g.getImageData(0, 0, W, Hh), d = img.data;
    // Note: fill transparent texels with mid grey so mips do not darken leaf edges.
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 8) { d[i] = d[i + 1] = d[i + 2] = 150; }
    const gl = H.gl.ctx;
    const t = H.gl.texture2D({ w: W, h: Hh, data: new Uint8Array(d.buffer), mips: false, minFilter: gl.LINEAR_MIPMAP_LINEAR, aniso: 4 });
    // Note: hand-built mip chain with boosted alpha so alpha-tested cards keep their coverage at distance.
    let w = W, h = Hh, src = d;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    for (let L = 1; w > 1 || h > 1; L++) {
      const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), dst = new Uint8Array(nw * nh * 4);
      for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
        let r = 0, g2 = 0, b = 0, a = 0;
        for (let k = 0; k < 4; k++) {
          const sx = Math.min(w - 1, x * 2 + (k & 1)), sy = Math.min(h - 1, y * 2 + (k >> 1)), o = (sy * w + sx) * 4, al = src[o + 3] + 1;
          r += src[o] * al; g2 += src[o + 1] * al; b += src[o + 2] * al; a += al;
        }
        const o = (y * nw + x) * 4;
        dst[o] = r / a; dst[o + 1] = g2 / a; dst[o + 2] = b / a; dst[o + 3] = Math.min(255, ((a - 4) / 4) * 1.3);
      }
      gl.texImage2D(gl.TEXTURE_2D, L, gl.RGBA8, nw, nh, 0, gl.RGBA, gl.UNSIGNED_BYTE, dst);
      src = dst; w = nw; h = nh;
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    return t;
  }

  // ---------- shaders ----------
  const VS = `
#include DEPTH_VS
#include NOISE
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec4 aMat;
#ifdef INSTANCED
layout(location = 4) in vec3 iPos;
layout(location = 5) in vec4 iRotScale;
#endif
uniform vec4 uBreeze;
uniform vec4 uFans[8];
uniform vec4 uFanDir[8];
uniform int uNFans;
uniform int uExtraMode;
uniform float uGrassR;
out vec3 vWorld;
out vec3 vNormal;
out vec4 vColor;
out vec2 vUV;
out float vEmis;
out float vSeed;
out float vAO;
flat out int vKind;
flat out float vFade;
const vec3 PETALS[8] = vec3[8](vec3(0.95, 0.22, 0.25), vec3(1.0, 0.55, 0.75), vec3(1.0, 0.85, 0.2), vec3(0.97, 0.96, 0.92), vec3(0.62, 0.38, 0.95), vec3(1.0, 0.55, 0.15), vec3(0.4, 0.55, 1.0), vec3(0.9, 0.2, 0.7));
vec3 veg_wind(vec3 anchor, vec3 up) {
  vec3 t = tangentAt(anchor);
  vec3 W = (t * uBreeze.x + vec3(0.0, uBreeze.y, 0.0)) * uBreeze.z;
  for (int i = LOOP_ZERO; i < min(uNFans, 8); i++) {
    float w = saturate(1.0 - distance(anchor, uFans[i].xyz) / uFans[i].w);
    W += uFanDir[i].xyz * uFanDir[i].w * w * w;
  }
  W -= up * dot(W, up);
  float L = length(W);
  vec3 Wn = L > 1e-4 ? W / L : t;
  float tm = timeSec();
  float g = vnoise3(anchor * 0.03 - Wn * tm * 0.8 + vec3(0.0, tm * 0.07, 0.0));
  float gust = 0.45 + uBreeze.w * g * g * 1.8;
  vec3 turb = (t * sin(tm * 1.7 + anchor.x * 0.31) + vec3(0.0, cos(tm * 1.3 + anchor.z * 0.27), 0.0)) * 0.12 * (0.3 + uBreeze.w);
  return W * gust + turb;
}
void main() {
  vec3 p = aPos, n = aNormal;
  vec4 col = aColor;
  int flags = int(aMat.w * 255.0 + 0.5);
  int kind = int(aMat.z * 255.0 + 0.5);
  vUV = vec2(aMat.x, aColor.a);
  vEmis = aMat.y;
  vAO = 1.0 - float((flags >> 5) & 7) * 0.1;
  bool flex = (flags & 8) != 0, stiff = (flags & 16) != 0;
  vec3 wp;
#ifdef INSTANCED
  vec3 up = upAt(iPos), t = tangentAt(iPos);
  float cy = cos(iRotScale.x), sy = sin(iRotScale.x);
  vec3 X = t * cy + vec3(0.0, sy, 0.0);
  vec3 Z = cross(X, up);
  float sc = iRotScale.y, seed = iRotScale.z, extra = iRotScale.w;
  vec3 lp = p;
  if (uExtraMode == 1) lp.y = max(lp.y, -extra / sc);
  lp *= sc;
  wp = iPos + X * lp.x + up * lp.y + Z * lp.z;
  n = X * n.x + up * n.y + Z * n.z;
  if (!stiff) {
    float h = abs(lp.y);
    float bend = flex ? 0.22 * min(h, 1.2) + h * h * 0.004 : h * h * 0.0045;
    vec3 W = veg_wind(iPos, up);
    vec3 d = W * bend;
    if (kind == 1 || kind == 2) {
      float tm = timeSec();
      d += (X * sin(tm * 5.3 + seed * 40.0 + lp.y * 2.1) + Z * cos(tm * 4.1 + lp.x * 1.7 + seed * 17.0)) * 0.02 * (0.4 + length(W));
    }
    wp += d - up * (dot(d, d) * 0.1 / (h + 0.3));
  }
  col.rgb *= 0.88 + 0.24 * fract(seed * 7.31);
  if (kind == 1 || kind == 2) {
    col.r *= 0.92 + 0.16 * fract(seed * 3.7);
    if (uExtraMode == 0 && extra > 0.5) {
      vec3 tc = vec3(floor(extra / 65536.0), mod(floor(extra / 256.0), 256.0), mod(extra, 256.0)) / 255.0;
      col.rgb = mix(col.rgb, tc * (0.55 + 0.9 * dot(col.rgb, vec3(0.333))), 0.7);
    }
  }
  if (kind == 3) {
    float hsh = fract(sin(seed * 91.7 + floor(aPos.x * 3.0) * 7.13 + floor(aPos.z * 3.0) * 3.31) * 43758.5453);
    int ci = int(floor((hsh < 0.65 ? fract(seed * 13.1) : hsh) * 7.999));
    col.rgb *= PETALS[ci];
  }
  vSeed = seed;
  // Note: LOD cross-fade code rides on whole turns of the yaw (see gather): 0 none, 1..16 fading out, 17..32 fading in.
  float fc = floor(iRotScale.x / TAU);
  vFade = fc < 0.5 ? 0.0 : fc < 16.5 ? (fc - 0.5) / 16.0 : -(fc - 16.5) / 16.0;
#else
  vFade = 0.0;
  vec3 up = upAt(p);
  float hf = aColor.a, bh = aMat.x;
  vec3 base = p - up * (hf * bh);
  float fade = saturate((uGrassR - distance(base, uCamPos.xyz)) / (uGrassR * 0.3));
  wp = mix(base, p, fade);
  vec3 d = veg_wind(base, up) * (0.3 * hf * hf * bh);
  wp += d - up * dot(d, d) * 0.5;
  vSeed = 0.0;
#endif
  vWorld = wp;
  vNormal = n;
  vColor = col;
  vKind = kind;
  gl_Position = toClip(wp - uCamPos.xyz);
}`;
  const FS = `
#include DEPTH_FS
#include LIGHTING
uniform sampler2D uLeafTex;
uniform int uZone;
uniform float uGlowBoost;
in vec3 vWorld;
in vec3 vNormal;
in vec4 vColor;
in vec2 vUV;
in float vEmis;
in float vSeed;
in float vAO;
flat in int vKind;
flat in float vFade;
out vec4 outColor;
void main() {
#ifdef INSTANCED
  // Note: dithered LOD cross-fade: the outgoing and incoming LOD of one instance cover complementary pixels.
  if (vFade != 0.0) {
    float dth = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (vFade > 0.0 ? dth >= vFade : dth < -vFade) discard;
  }
#endif
  vec3 alb = vColor.rgb;
  float rough = vColor.a, ao = vAO;
  if (vKind == 2) {
    vec4 tx = texture(uLeafTex, vUV);
    if (tx.a < 0.42) discard;
    alb *= tx.rgb * 1.15;
    rough = 0.7;
  } else if (vKind == 5) {
    ao *= 0.6 + 0.4 * vColor.a;
    rough = 0.8;
  }
  int zone = uZone;
  Surface s = surfaceDefault();
  s.albedo = srgbToLinear(alb);
  s.rough = rough;
  s.metal = 0.0;
  vec3 n = normalize(vNormal);
  if (vKind == 1 && !gl_FrontFacing) n = -n;
  s.normal = n;
  s.ao = ao;
  s.emissive = vec3(0.0);
  float art = artificialLevel();
  if (vKind == 4) s.emissive = s.albedo * vEmis * 10.0 * (0.12 + 0.88 * art) * (0.85 + 0.15 * sin(timeSec() * 1.4 + vSeed * 31.0)) * max(uGlowBoost, 1.0);
  if (vKind == 6) { s.rough = 0.12; s.emissive = s.albedo * vEmis * 10.0 * (0.3 + 0.7 * art); }
  vec3 V = normalize(uCamPos.xyz - vWorld);
  if (vKind == 1 || vKind == 2 || vKind == 3 || vKind == 5 || vKind == 6) {
    vec3 L = zoneLightDir(zone, vWorld);
    float tr = pow(saturate(dot(-V, L)), 3.0) * 0.7 + 0.1;
    s.emissive += s.albedo * zoneLightColor(zone) * tr * 0.3 * shadowAt(vWorld, n) * ao * (1.0 - interiorMask(vWorld, zone));
  }
  vec3 col = shade(s, vWorld, V, zone);
  outColor = vec4(applyFog(col, vWorld, zone), 1.0);
  writeDepth();
}`;
  const DFS = `
#include DEPTH_FS
uniform sampler2D uLeafTex;
in vec2 vUV;
flat in int vKind;
out vec4 outColor;
void main() {
  if (vKind == 2 && texture(uLeafTex, vUV).a < 0.42) discard;
  writeDepth();
  outColor = vec4(1.0);
}`;

  // ---------- state ----------
  const queue = new Map();
  const grassFields = {};
  const meshes = {};
  let finalized = false, dirty = false;
  let batches = [], bins = [], inst = null, ibatch = null;
  let progs = null;
  const breeze = { 0: [1, 0, 0.15, 0.6], 1: [0.94, 0.34, 0.25, 0.5], 2: [0.8, 0.6, 0.7, 1.0], 3: [1, 0, 0.1, 0.3] };
  const fans = [];
  const fanPos = new Float32Array(32), fanDir = new Float32Array(32);
  const zoneOf = (z) => (typeof z === 'string' ? (H.zone.IDS[z] !== undefined ? H.zone.IDS[z] : 2) : z | 0);

  function addInst(species, pos, opts = {}) {
    if (!S[species] || S[species].internal) { H.warn('veg.add: unknown species ' + species); return; }
    const zone = opts.zone === undefined ? H.zone.id(pos) : zoneOf(opts.zone);
    const seed = opts.seed === undefined ? H.hash3(Math.round(pos[0] * 10), Math.round(pos[1] * 10), Math.round(pos[2] * 10)) : opts.seed;
    let sp = species, extra = opts.tint ? +opts.tint : 0;
    if (sp === 'crops') sp = CROPS[Math.floor(H.hash(Math.floor(seed * 1e6) + 7) * CROPS.length) % CROPS.length];
    if (sp === 'vine' && opts.hang) { sp = 'vinehang'; extra = +opts.hang; }
    const key = sp + '|' + zone;
    if (!queue.has(key)) queue.set(key, { species: sp, zone, data: [] });
    const yaw = opts.yaw === undefined ? seed * TAU : opts.yaw;
    const scale = (opts.scale || 1) * (0.8 + 0.4 * H.hash(Math.floor(seed * 1e6)));
    queue.get(key).data.push(pos[0], pos[1], pos[2], yaw, scale, seed, extra);
    if (finalized) dirty = true;
  }

  function speciesMeshes(sp) {
    if (meshes[sp]) return meshes[sp];
    const s = S[sp], out = [];
    for (let lod = 0; lod < 3; lod++) {
      const mb = new H.MeshBuilder(lod === 2 ? 64 : 2048);
      const R = H.mulberry32(H.hashStr(sp) + lod * 0);
      (lod === 2 ? blobGen(s) : s.gen)(mb, lod, R);
      const m = mb.upload();
      m.tris = (m.count / 3) | 0;
      out.push(m);
    }
    meshes[sp] = out;
    return out;
  }

  // Note: LOD distances per species from H.Q.vegLod; big trees stay visible across the ring and the garden.
  function lodDists(sp) {
    const s = S[sp], q = H.Q.vegLod || [120, 520];
    let d;
    if (s.height >= 5) d = [q[0] * 0.6, q[1], 3200];
    else if (s.height >= 1.5) d = [q[0] * 0.35, q[1] * 0.35, 1100];
    else d = [Math.max(14, q[0] * 0.22), q[0] * 0.75, q[1] * 0.6];
    const e = 1 + LOD_BAND;
    return [d[0] * d[0], d[1] * d[1], d[2] * d[2], d[2] * e, d[0] * d[0] * e * e, d[1] * d[1] * e * e, d[2] * d[2] * e * e, d[0], d[1], d[2]];
  }
  // Note: cross-fade band beyond each LOD distance, as a fraction of it.
  const LOD_BAND = 0.14;

  function makeVAO(mesh, ib) {
    return H.gl.vao((g) => {
      H.mat.setupAttribs(g, mesh.vbo);
      g.bindBuffer(g.ARRAY_BUFFER, ib);
      g.enableVertexAttribArray(4); g.vertexAttribPointer(4, 3, g.FLOAT, false, 28, 0); g.vertexAttribDivisor(4, 1);
      g.enableVertexAttribArray(5); g.vertexAttribPointer(5, 4, g.FLOAT, false, 28, 12); g.vertexAttribDivisor(5, 1);
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, mesh.ibo);
    });
  }

  function disposeBatches() {
    const gl = H.gl.ctx;
    for (const b of batches) for (const l of b.lods) { gl.deleteBuffer(l.ib); gl.deleteVertexArray(l.obj.vao); }
    batches = []; bins = [];
  }

  function finalize() {
    const gl = H.gl.ctx;
    disposeBatches();
    let N = 0;
    for (const q of queue.values()) N += q.data.length / 7;
    inst = new Float32Array(N * 7); ibatch = new Int32Array(N);
    const binMap = new Map();
    let n = 0;
    for (const q of queue.values()) {
      const cnt = q.data.length / 7, ms = speciesMeshes(q.species), sp = S[q.species];
      const b = { sp: q.species, zone: q.zone, cap: cnt, lod: lodDists(q.species), shadow: sp.height > 1.2, mode: sp.hang ? 1 : 0, lods: [] };
      for (let l = 0; l < 3; l++) {
        const ib = H.gl.buffer(cnt * 28, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
        const vao = makeVAO(ms[l], ib);
        b.lods.push({ ib, data: new Float32Array(cnt * 7), n: 0, obj: { vao, count: ms[l].count, indexType: ms[l].indexType, mode: ms[l].mode, instanceCount: 0 } });
      }
      const bi = batches.push(b) - 1;
      for (let i = 0; i < cnt; i++) {
        const o = i * 7, x = q.data[o], y = q.data[o + 1], z = q.data[o + 2];
        inst.set(q.data.subarray ? q.data.subarray(o, o + 7) : q.data.slice(o, o + 7), n * 7);
        // Note: yaw kept inside one turn, so whole extra turns can carry the LOD fade code.
        let yw = inst[n * 7 + 3] % TAU;
        if (yw < 0) yw += TAU;
        inst[n * 7 + 3] = Math.min(TAU - 2e-3, Math.max(2e-3, yw));
        ibatch[n] = bi;
        let th = Math.atan2(z, x); if (th < 0) th += TAU;
        const key = q.zone === 1 ? 'r' + geo.chunkOf(th) : q.zone === 2 ? 'g' + (Math.floor((th / TAU) * 48) % 48) + ':' + Math.floor((y + 400) / 40) : 'o' + q.zone + ':' + (Math.floor((th / TAU) * 48) % 48);
        if (!binMap.has(key)) binMap.set(key, []);
        binMap.get(key).push(n);
        n++;
      }
    }
    for (const idx of binMap.values()) {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, hmax = 0, dmax = 0;
      for (const i of idx) {
        const o = i * 7, b = batches[ibatch[i]], s = S[b.sp];
        x0 = Math.min(x0, inst[o]); x1 = Math.max(x1, inst[o]); y0 = Math.min(y0, inst[o + 1]); y1 = Math.max(y1, inst[o + 1]); z0 = Math.min(z0, inst[o + 2]); z1 = Math.max(z1, inst[o + 2]);
        hmax = Math.max(hmax, (s.hang ? Math.max(inst[o + 6], s.height) : Math.max(s.height, s.canopyRadius)) * inst[o + 4] * 1.3);
        dmax = Math.max(dmax, b.lod[3]);
      }
      bins.push({ c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], r: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + hmax, idx: Int32Array.from(idx), maxD: dmax });
    }
    finalized = true; dirty = false;
  }

  function refreshLod() { for (const b of batches) b.lod = lodDists(b.sp); }

  // Note: fills per-batch LOD lists from visible bins; shadowR > 0 restricts to casters within that radius (LOD0/1 only).
  function gather(f, shadowR) {
    const cp = H.camera.pos, cx = cp[0], cy = cp[1], cz = cp[2];
    for (const b of batches) for (const l of b.lods) l.n = 0;
    for (const bin of bins) {
      const dc = Math.hypot(bin.c[0] - cx, bin.c[1] - cy, bin.c[2] - cz) - bin.r;
      if (dc > (shadowR > 0 ? shadowR : bin.maxD)) continue;
      if (!f.isVisible(bin.c, bin.r)) continue;
      const idx = bin.idx;
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k], o = i * 7, b = batches[ibatch[i]];
        if (shadowR > 0 && !b.shadow) continue;
        const dx = inst[o] - cx, dy = inst[o + 1] - cy, dz = inst[o + 2] - cz, d2 = dx * dx + dy * dy + dz * dz;
        const L = b.lod;
        let l = d2 < L[0] ? 0 : d2 < L[1] ? 1 : d2 < L[2] ? 2 : 3;
        if (shadowR > 0) {
          if (l > 1 || d2 > shadowR * shadowR) continue;
          put(b.lods[l], o, 0);
          continue;
        }
        // Note: inside the band past threshold l-1 the instance is drawn twice: LOD l-1 fading out and LOD l fading in (none past the last one).
        if (l > 0 && d2 < L[3 + l]) {
          const k = Math.min(15, Math.floor((1 - (Math.sqrt(d2) - L[6 + l]) / (L[6 + l] * LOD_BAND)) * 16));
          const q = Math.max(0, k);
          put(b.lods[l - 1], o, 1 + q);
          if (l <= 2) put(b.lods[l], o, 17 + q);
          continue;
        }
        if (l > 2) continue;
        put(b.lods[l], o, 0);
      }
    }
  }

  function put(ls, o, code) {
    const w = ls.n * 7, dd = ls.data;
    for (let j = 0; j < 7; j++) dd[w + j] = inst[o + j];
    if (code) dd[w + 3] += code * TAU;
    ls.n++;
  }
  function setCommon(p, f) {
    p.use();
    p.tex('uLeafTex', atlas, 5);
    p.set1i('uNFans', Math.min(8, fans.length));
    if (fans.length) { p.set4fv('uFans', fanPos); p.set4fv('uFanDir', fanDir); }
    p.set1f('uGrassR', H.Q.grassRange || 36);
    // Note: X31 eclipse staging: bioluminescent plants swell with H.env.eclipsePrep (up to 1.8x).
    p.set1f('uGlowBoost', 1 + 0.8 * (H.env.eclipsePrep || 0));
  }
  function drawBatches(p, depth) {
    const gl = H.gl.ctx;
    let zoneSet = -1, modeSet = -1;
    for (const b of batches) {
      for (let l = 0; l < 3; l++) {
        const ls = b.lods[l];
        if (!ls.n) continue;
        if (b.zone !== zoneSet) { zoneSet = b.zone; p.set1i('uZone', b.zone); const bz = breeze[b.zone] || breeze[2]; p.set4f('uBreeze', bz[0], bz[1], bz[2], bz[3]); }
        if (b.mode !== modeSet) { modeSet = b.mode; p.set1i('uExtraMode', b.mode); }
        gl.bindBuffer(gl.ARRAY_BUFFER, ls.ib);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, ls.data, 0, ls.n * 7);
        H.render.drawMesh(ls.obj, ls.n);
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  // ---------- grass field ----------
  const GT = 8;
  const tiles = new Map();
  let buildQ = [], lastC = null, lastZone = -1, forceBuild = false;
  function tileRef(zone) { return zone === 1 ? C.R_FLOOR : C.GARDEN_RHO0; }
  function buildTile(zone, cfg, ti, tj, nT) {
    const Rr = tileRef(zone), tw = (TAU * Rr) / nT;
    const R = H.mulberry32(H.hashInt(ti * 7919 + tj * 104729 + zone * 13));
    const mb = new H.MeshBuilder(4096);
    const nMax = Math.round(GT * GT * 28 * (H.Q.grassDensity || 0.6) * Math.min(1, Math.sqrt(18 / (H.Q.grassRange || 36))));
    const up = [0, 0, 0], lush = hexRGB(0x5a9434), dry = hexRGB(0x98a04a), deep = hexRGB(0x3f7a2a);
    for (let k = 0; k < nMax; k++) {
      const s = (ti + R()) * tw, y = (tj + R()) * GT, th = (s / Rr) % TAU;
      const dn = cfg.density(th, y);
      if (!(dn > 0) || R() > dn) continue;
      const rho = cfg.groundRho(th, y);
      if (!isFinite(rho)) continue;
      const c = geo.cyl(th, y, rho);
      geo.up(c, up);
      const tg = [-Math.sin(th), 0, Math.cos(th)];
      const patch = H.noise.value2(s * 0.09, y * 0.09) * 0.5 + 0.5, hN = 0.6 + 0.8 * (H.noise.value2(s * 0.21 + 9, y * 0.21) * 0.5 + 0.5);
      const pc = patch > 0.8 ? dry : lush;
      // Note: one tuft = 3 blades around the sample point.
      for (let b = 0; b < 3; b++) {
        const oa = R() * TAU, orr = R() * 0.07;
        const base = ad(ad(c, tg, Math.cos(oa) * orr), [0, 1, 0], Math.sin(oa) * orr);
        const h = (0.18 + 0.3 * R()) * hN * (0.55 + 0.45 * dn);
        const a = R() * TAU, side = [tg[0] * Math.cos(a), Math.sin(a), tg[2] * Math.cos(a)];
        const lean = 0.15 + R() * 0.35, la = a + Math.PI / 2, ld = [tg[0] * Math.cos(la) * lean, Math.sin(la) * lean, tg[2] * Math.cos(la) * lean];
        const wd = 0.012 + R() * 0.012, mx = R() * 0.6;
        const cr = [pc[0] * (1 - mx) + deep[0] * mx, pc[1] * (1 - mx) + deep[1] * mx, pc[2] * (1 - mx) + deep[2] * mx];
        const fn = norm(cross(side, up)), nn = norm(ad(up, fn, 0.3));
        mb.setMat(Math.min(1, h), 0, K.GRASS, 0);
        const pushV = (t, off) => {
          const p = ad(ad(ad(base, up, h * t), ld, h * t * t), side, off);
          const k2 = 0.7 + 0.45 * t;
          mb.setColor(Math.min(1, cr[0] * k2), Math.min(1, cr[1] * k2), Math.min(1, cr[2] * k2), t);
          return mb.pushVertex(p[0], p[1], p[2], nn[0], nn[1], nn[2]);
        };
        const i0 = pushV(0, -wd); pushV(0, wd); pushV(0.55, -wd * 0.75); pushV(0.55, wd * 0.75); pushV(1, 0);
        mb.pushTri(i0, i0 + 1, i0 + 3); mb.pushTri(i0, i0 + 3, i0 + 2); mb.pushTri(i0 + 2, i0 + 3, i0 + 4);
      }
    }
    if (!mb.vertexCount) return { mesh: null };
    const mesh = mb.upload();
    return { mesh, c: mesh.bounds.c, r: mesh.bounds.r + 1 };
  }
  function updateGrass() {
    const cam = H.camera.pos, zone = H.zone.id(cam), cfg = grassFields[zone];
    if (!cfg) { if (tiles.size) clearTiles(); return; }
    const Rr = tileRef(zone), nT = Math.max(1, Math.round((TAU * Rr) / GT)), tw = (TAU * Rr) / nT;
    const th = geo.theta(cam), s = th * Rr, y = cam[1], range = H.Q.grassRange || 36;
    if (zone !== lastZone || !lastC || Math.hypot(s - lastC[0], y - lastC[1]) > 3 || Math.abs(s - lastC[0]) > TAU * Rr * 0.5) {
      if (zone !== lastZone) clearTiles();
      lastZone = zone; lastC = [s, y];
      const want = new Set();
      buildQ = [];
      for (let ti = Math.floor((s - range) / tw); ti <= Math.floor((s + range) / tw); ti++) {
        for (let tj = Math.floor((y - range) / GT); tj <= Math.floor((y + range) / GT); tj++) {
          const ds = Math.max(0, Math.abs((ti + 0.5) * tw - s) - tw / 2), dy = Math.max(0, Math.abs((tj + 0.5) * GT - y) - GT / 2);
          if (ds * ds + dy * dy > range * range) continue;
          const wi = ((ti % nT) + nT) % nT, key = wi + ':' + tj;
          want.add(key);
          if (!tiles.has(key)) buildQ.push({ key, ti: wi, tj, d: ds * ds + dy * dy });
        }
      }
      for (const [key, t] of tiles) if (!want.has(key)) { if (t.mesh) deleteMesh(t.mesh); tiles.delete(key); }
      buildQ.sort((a, b) => b.d - a.d);
    }
    const t0 = performance.now();
    while (buildQ.length && (forceBuild || performance.now() - t0 < 3)) {
      const q = buildQ.pop();
      try { tiles.set(q.key, buildTile(zone, cfg, q.ti, q.tj, nT)); } catch (e) { H.error('veg.grass tile', e); tiles.set(q.key, { mesh: null }); }
    }
    forceBuild = false;
  }
  function deleteMesh(m) { const gl = H.gl.ctx; gl.deleteBuffer(m.vbo); gl.deleteBuffer(m.ibo); gl.deleteVertexArray(m.vao); }
  function clearTiles() { for (const t of tiles.values()) if (t.mesh) deleteMesh(t.mesh); tiles.clear(); lastC = null; }
  function drawGrass(f) {
    if (!tiles.size || !progs.grass) return;
    const p = progs.grass;
    setCommon(p, f);
    p.set1i('uZone', lastZone);
    const bz = breeze[lastZone] || breeze[2];
    p.set4f('uBreeze', bz[0], bz[1], bz[2], bz[3]);
    p.set1i('uExtraMode', 0);
    for (const t of tiles.values()) if (t.mesh && f.isVisible(t.c, t.r)) f.drawMesh(t.mesh);
  }

  // ---------- gallery (test only: ?veggallery=1) ----------
  function gallery() {
    const pl = H.places.get('plaza-A');
    if (!pl) return;
    const th0 = geo.theta(pl.pos), R0 = Math.hypot(pl.pos[0], pl.pos[2]);
    const rows = [
      ['grass', 'flowers', 'flowers', 'lilypad', 'succulent', 'fern', 'lettuce', 'kale', 'herbs', 'squash'],
      ['mushroom', 'crystalfern', 'reeds', 'shrub', 'hedge', 'tomato', 'beans', 'crops', 'vine', 'grass'],
      ['treefern', 'bamboo', 'lanterntree', 'corkscrew', 'palm', 'cypress'],
      ['oak', 'maple', 'birch', 'cherry', 'willow', 'pine'],
    ];
    const rowS = [6, 11, 22, 38], colW = [3, 3.2, 9, 12];
    rows.forEach((row, r) => row.forEach((sp, c) => {
      const y = pl.pos[1] + (c - (row.length - 1) / 2) * colW[r];
      H.veg.add(sp, geo.cyl(th0 + rowS[r] / R0, y, R0), { seed: (r * 17 + c * 5 + 1) / 97 });
    }));
    const hangTop = geo.cyl(th0 + 30 / R0, pl.pos[1] + 30, R0 - 8);
    H.veg.add('vine', hangTop, { hang: 7, seed: 0.3 });
    H.places.add({ id: 'veg-gallery', label: 'Vegetation gallery', pos: geo.cyl(th0 - 6 / R0, pl.pos[1], R0), look: geo.frameAt(th0).t });
  }
  function defaultGardenGrass() {
    const tmp = [0, 0, 0];
    return {
      density: (th, y) => (Math.abs(y) > 118 ? 0 : Math.max(0, Math.min(1, 0.55 + 0.6 * H.noise.value2(th * 20, y * 0.06)))),
      groundRho: (th, y) => { const g = H.phys.groundBelow(geo.cyl(th, y, C.SPHERE_INNER - 40, tmp)); return g && g.surface === 'grass' && !(g.waterRho < g.rho) ? g.rho : NaN; },
    };
  }

  return {
    species: S,
    add: addInst,
    addMany(species, positions, opts = {}) {
      for (let i = 0; i < positions.length; i++) addInst(species, positions[i], opts.seeds ? Object.assign({}, opts, { seed: opts.seeds[i] }) : opts);
    },
    info(species) {
      const s = S[species];
      return s ? { height: s.height, trunkRadius: s.trunkRadius, canopyRadius: s.canopyRadius } : null;
    },
    setGrassField(zone, cfg) { grassFields[zoneOf(zone)] = cfg; lastC = null; },
    grassFields,
    // Note: steady breeze per zone: yaw (rad, API yaw convention), strength (~0..1.5), gust (0..1.5).
    setBreeze(zone, o = {}) {
      const z = zoneOf(zone), b = breeze[z] || (breeze[z] = [1, 0, 0.3, 0.6]);
      if (o.yaw !== undefined) { b[0] = Math.cos(o.yaw); b[1] = Math.sin(o.yaw); }
      if (o.strength !== undefined) b[2] = o.strength;
      if (o.gust !== undefined) b[3] = o.gust;
      return b.slice();
    },
    // Note: local airflow source (circulation fan): pos, dir (world, pushed along), radius, strength; max 8 used.
    addBreezeSource(o) {
      const src = { pos: o.pos.slice(), dir: norm(o.dir), radius: o.radius || 30, strength: o.strength === undefined ? 1 : o.strength };
      fans.push(src);
      fans.slice(0, 8).forEach((f, i) => { fanPos.set([f.pos[0], f.pos[1], f.pos[2], f.radius], i * 4); fanDir.set([f.dir[0], f.dir[1], f.dir[2], f.strength], i * 4); });
      return src;
    },
    cropVarieties: CROPS.slice(),
    count() { let n = 0; for (const q of queue.values()) n += q.data.length / 7; return n; },
    _stats() {
      const o = { batches: batches.length, bins: bins.length, tiles: tiles.size, drawn: [0, 0, 0], fadeOut: [0, 0, 0], fadeIn: [0, 0, 0] };
      for (const b of batches) for (let l = 0; l < 3; l++) {
        const ls = b.lods[l];
        o.drawn[l] += ls.n;
        for (let i = 0; i < ls.n; i++) { const c = Math.floor(ls.data[i * 7 + 3] / TAU); if (c >= 17) o.fadeIn[l]++; else if (c >= 1) o.fadeOut[l]++; }
      }
      return o;
    },
    _internal: {
      init() {
        atlas = makeAtlas();
        progs = {
          inst: H.gl.program('veg-inst', VS, FS, { INSTANCED: 1 }),
          instDepth: H.gl.program('veg-inst-depth', VS, DFS, { INSTANCED: 1 }),
          grass: H.gl.program('veg-grass', VS, FS, {}),
        };
        if (H.url.flag('veggallery')) gallery();
        H.events.on('teleport', () => { forceBuild = true; lastC = null; });
        H.events.on('quality', () => { refreshLod(); clearTiles(); });
      },
      lateInit() {
        if (H.url.flag('veggallery') && !grassFields[2]) grassFields[2] = defaultGardenGrass();
        finalize();
      },
      update() {
        if (dirty) finalize();
        updateGrass();
      },
      drawShadow(f, cascade) {
        if (!progs || !progs.instDepth || !batches.length) return;
        const r = (H.render.shadow.radii && H.render.shadow.radii[cascade]) || 60;
        gather(f, r);
        H.gl.ctx.disable(H.gl.ctx.CULL_FACE);
        setCommon(progs.instDepth, f);
        drawBatches(progs.instDepth, true);
      },
      drawOpaque(f) {
        if (!progs || !progs.inst) return;
        H.gl.ctx.disable(H.gl.ctx.CULL_FACE);
        if (batches.length) {
          gather(f, 0);
          setCommon(progs.inst, f);
          drawBatches(progs.inst, false);
        }
        drawGrass(f);
      },
    },
  };
})();

H.addModule({
  name: 'veg',
  order: 40,
  label: 'Planting the groves',
  init() { H.veg._internal.init(); },
  lateInit() { H.veg._internal.lateInit(); },
  update() { H.veg._internal.update(); },
  drawShadow(f, c) { H.veg._internal.drawShadow(f, c); },
  drawOpaque(f) { H.veg._internal.drawOpaque(f); },
});
} catch (e) { __halcyonFileError("40-veg.js", e); } }
