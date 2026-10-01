'use strict';
/* ==== 35-props.js ==== */
window.__halcyonFile = "35-props.js";
{ try {
// Note: PROPS library (round 3): bevelled boxes and a detailed interior prop kit built on core patterns 0-15 only, so no new shader variant compiles.
(() => {
  const C = H.C, m4 = H.m4, v3 = H.v3, geo = H.geo, M = H.M;
  const DEG = Math.PI / 180;
  const X1 = [1, 0, 0], Y1 = [0, 1, 0], Z1 = [0, 0, 1];
  const KINDS = ['monitor', 'monitorArm', 'monitorWall', 'console', 'desk', 'table', 'chair', 'stool', 'bench', 'shelf', 'storage', 'locker', 'crate', 'serverRack', 'cabinet', 'plate', 'cup', 'tray', 'bin', 'cart'];
  // Note: default sizes (w along the width, d front-back, h height); only the kinds listed in SIZED read opts.w/d/h.
  const DEFAULTS = {
    monitor: { w: 0.53 }, monitorWall: { w: 1.0 }, console: { w: 1.6, d: 0.8, h: 0.76 }, desk: { w: 1.4, d: 0.7, h: 0.74 },
    table: { w: 1.2, d: 0.8, h: 0.75 }, bench: { w: 1.6, d: 0.4, h: 0.45 }, shelf: { w: 1.2, d: 0.45, h: 1.9 },
    storage: { w: 0.8, d: 0.6, h: 2.1 }, cabinet: { w: 0.8, d: 0.6, h: 1.0 },
  };
  const SIZED = new Set(Object.keys(DEFAULTS));
  const SCREEN_KINDS = new Set(['monitor', 'monitorArm', 'monitorWall', 'console']);
  const INSTANCEABLE = new Set(['monitor', 'monitorArm', 'chair', 'stool', 'locker', 'crate', 'serverRack', 'plate', 'cup', 'tray', 'bin', 'cart']);

  const COL = {
    white: 0xe6eaed, paper: 0xf2f4f5, light: 0xd3d9de, metal: 0x8d949b, steel: 0x6a7178, graphite: 0x2a2e33, black: 0x16191c,
    plastic: 0x1d2126, orange: 0xff7a1a, top: 0x3a4148, fabric: 0x3f6e9a,
  };

  // ------------------------------------------------------------------ rounded / chamfered box
  const _bm = new Float32Array(16), _ax = [0, 0, 0];
  function applyMat(mb, mat) {
    if (!mat) return;
    if (Array.isArray(mat)) { mb.setMat(mat[0] || 0, mat[1] || 0, mat[2] || 0); return; }
    mb.setMat(mat.metal || 0, mat.emissive || 0, mat.pattern || 0);
    if (mat.rough !== undefined) mb.setRough(mat.rough);
  }
  // Note: smooth rounded box: per face a (2·seg + 2)² grid whose points are pulled onto the inner box's r-offset surface (normals = pull direction).
  function smoothBox(mb, h, r, seg) {
    const ticks = h.map((hh) => {
      const a = [];
      for (let i = 0; i <= seg; i++) a.push(-(hh - r) - r * Math.tan((Math.PI / 4) * (1 - i / seg)));
      for (let i = seg; i >= 0; i--) a.push(hh - r + r * Math.tan((Math.PI / 4) * (1 - i / seg)));
      return a;
    });
    const FACES = [[0, 1, 1, 2], [0, -1, 2, 1], [1, 1, 2, 0], [1, -1, 0, 2], [2, 1, 0, 1], [2, -1, 1, 0]];
    const P = [0, 0, 0], I = [0, 0, 0];
    for (const [a, s, b, c] of FACES) {
      const tb = ticks[b], tc = ticks[c], n = tb.length, m = tc.length, base = mb.vertexCount;
      for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
        P[a] = s * h[a]; P[b] = tb[i]; P[c] = tc[j];
        for (let k = 0; k < 3; k++) I[k] = M.clamp(P[k], -(h[k] - r), h[k] - r);
        const dx = P[0] - I[0], dy = P[1] - I[1], dz = P[2] - I[2], l = Math.hypot(dx, dy, dz) || 1;
        mb.pushVertex(I[0] + (dx / l) * r, I[1] + (dy / l) * r, I[2] + (dz / l) * r, dx / l, dy / l, dz / l);
      }
      for (let j = 0; j < m - 1; j++) for (let i = 0; i < n - 1; i++) {
        const q = base + j * n + i;
        mb.pushTri(q, q + 1, q + n + 1).pushTri(q, q + n + 1, q + n);
      }
    }
  }
  function oriented(pts, hint) {
    const a = pts[0], b = pts[1], c = pts[2];
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = v3.cross([0, 0, 0], e1, e2);
    return v3.dot(n, hint) < 0 ? pts.slice().reverse() : pts;
  }
  function quadO(mb, a, b, c, d, hint) { const q = oriented([a, b, c, d], hint); mb.quad(q[0], q[1], q[2], q[3]); }
  // Note: hard chamfer (flat facets): 6 faces + 12 edge bevels + 8 corner triangles = 44 triangles.
  function chamferBox(mb, h, r) {
    const Q = (a, sg) => { const v = [0, 0, 0]; for (let k = 0; k < 3; k++) v[k] = k === a ? sg[k] * h[k] : sg[k] * (h[k] - r); return v; };
    const S = [-1, 1];
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3, c = (a + 2) % 3;
      for (const s of S) {
        const sg = (sb, sc) => { const g = [0, 0, 0]; g[a] = s; g[b] = sb; g[c] = sc; return g; };
        const hint = [0, 0, 0]; hint[a] = s;
        quadO(mb, Q(a, sg(-1, -1)), Q(a, sg(1, -1)), Q(a, sg(1, 1)), Q(a, sg(-1, 1)), hint);
        // Note: edge bevel between face (a, s) and face (b, sb), running along axis c.
        for (const sb of S) {
          const g1 = sg(sb, -1), g2 = sg(sb, 1), hint2 = [0, 0, 0]; hint2[a] = s; hint2[b] = sb;
          quadO(mb, Q(a, g1), Q(a, g2), Q(b, g2), Q(b, g1), hint2);
        }
      }
    }
    for (const sx of S) for (const sy of S) for (const sz of S) {
      const g = [sx, sy, sz], t = oriented([Q(0, g), Q(1, g), Q(2, g)], g);
      mb.tri(t[0], t[1], t[2]);
    }
  }
  // Note: roundedBox(mb, center, axes [ax, ay, az] | null, size [sx, sy, sz] (full extents), radius, color | null, mat | null, seg = 1); seg 0 = hard chamfer (44 tris), 1 = smooth (108 tris).
  function roundedBox(mb, center, axes, size, radius, color, mat, seg = 1) {
    if (color !== undefined && color !== null) mb.setColor(color);
    applyMat(mb, mat);
    const ax = axes ? axes[0] : X1, ay = axes ? axes[1] : Y1;
    let az = axes ? axes[2] : Z1;
    v3.cross(_ax, ax, ay);
    if (v3.dot(_ax, az) < 0) az = [-az[0], -az[1], -az[2]];
    m4.fromBasis(_bm, ax, ay, az, center, 1);
    const h = [size[0] / 2, size[1] / 2, size[2] / 2];
    const r = Math.min(radius || 0, 0.98 * Math.min(h[0], h[1], h[2]));
    mb.pushTransform(_bm);
    if (r < 4e-4) mb.box([0, 0, 0], h);
    else if (seg <= 0) chamferBox(mb, h, r);
    else smoothBox(mb, h, r, Math.min(4, seg | 0));
    mb.popTransform();
    return mb;
  }

  // Note: stack of rounded-rectangle rings (w × d outline, corner radius rc) from a bottom→top profile [[offset, y], ...]; flat caps close the first and last ring.
  function ringStack(mb, w, d, rc, cseg, prof, capBottom = true, capTop = true) {
    const outline = [];
    const cx = w / 2 - rc, cz = d / 2 - rc;
    const corners = [[cx, -cz, 0], [-cx, -cz, 90], [-cx, cz, 180], [cx, cz, 270]];
    for (const [x0, z0, a0] of corners) for (let i = 0; i <= cseg; i++) {
      const a = (a0 + (90 * i) / cseg) * DEG;
      outline.push([x0, z0, Math.cos(a), -Math.sin(a)]);
    }
    const N = outline.length, np = prof.length, base = mb.vertexCount;
    for (let k = 0; k < np; k++) {
      const pa = prof[Math.max(0, k - 1)], pb = prof[Math.min(np - 1, k + 1)];
      let tO = pb[0] - pa[0], tY = pb[1] - pa[1];
      const l = Math.hypot(tO, tY) || 1; tO /= l; tY /= l;
      const nO = tY, nY = -tO, [off, y] = prof[k];
      for (const [x0, z0, ox, oz] of outline) mb.pushVertex(x0 + ox * (rc + off), y, z0 + oz * (rc + off), ox * nO, nY, oz * nO);
    }
    for (let k = 0; k < np - 1; k++) for (let i = 0; i < N; i++) {
      const a = base + k * N + i, b = base + k * N + ((i + 1) % N), c = b + N, e = a + N;
      mb.pushTri(a, b, c).pushTri(a, c, e);
    }
    const cap = (k, up) => {
      const [off, y] = prof[k], c0 = mb.pushVertex(0, y, 0, 0, up ? 1 : -1, 0);
      for (const [x0, z0, ox, oz] of outline) mb.pushVertex(x0 + ox * (rc + off), y, z0 + oz * (rc + off), 0, up ? 1 : -1, 0);
      for (let i = 0; i < N; i++) { const a = c0 + 1 + i, b = c0 + 1 + ((i + 1) % N); if (up) mb.pushTri(c0, a, b); else mb.pushTri(c0, b, a); }
    };
    if (capBottom) cap(0, false);
    if (capTop) cap(np - 1, true);
    return mb;
  }

  // ------------------------------------------------------------------ kit context (local frame: X width, Y up, +Z front)
  let MB = null, ZF = 0, SCR = null, SEED = 0;
  const col = (c, rough = 0.5, metal = 0, e = 0, pat = 0) => MB.setColor(c, rough).setMat(metal, e, pat, ZF);
  const B = (x, y, z, sx, sy, sz) => MB.box([x, y, z], [sx / 2, sy / 2, sz / 2]);
  const RB = (x, y, z, sx, sy, sz, r, seg = 1) => roundedBox(MB, [x, y, z], null, [sx, sy, sz], r, null, null, seg);
  const tmpM = () => new Float32Array(16);
  function T(x, y, z, fn) { MB.pushTransform(m4.fromTranslation(tmpM(), [x, y, z])); fn(); MB.popTransform(); }
  function R(axis, a, fn) { MB.pushTransform(m4.fromAxisAngle(tmpM(), axis, a)); fn(); MB.popTransform(); }
  function S(sx, sy, sz, fn) { MB.pushTransform(m4.fromScale(tmpM(), sx, sy, sz)); fn(); MB.popTransform(); }
  const CYL = (x, y, z, r, h, seg, o) => T(x, y, z, () => MB.cylinder(r, h, seg, o));
  const LATHE = (x, y, z, prof, seg) => T(x, y, z, () => MB.lathe(prof, seg));
  const rnd = (k) => H.hash((SEED * 131 + k * 17) | 0);
  const pick = (arr, k) => arr[Math.floor(rnd(k) * arr.length) % arr.length];

  // Note: records a screen quad (local centre, local facing +Z) in world space through the builder's current transform.
  function screenHere(x, y, z, w, h) {
    if (!SCR) return;
    const m = MB.M || m4.create();
    const tp = (px, py, pz) => [m[0] * px + m[4] * py + m[8] * pz + m[12], m[1] * px + m[5] * py + m[9] * pz + m[13], m[2] * px + m[6] * py + m[10] * pz + m[14]];
    const td = (dx, dy, dz) => v3.normalize([0, 0, 0], [m[0] * dx + m[4] * dy + m[8] * dz, m[1] * dx + m[5] * dy + m[9] * dz, m[2] * dx + m[6] * dy + m[10] * dz]);
    SCR.push({ pos: tp(x, y, z), t: td(1, 0, 0), up: td(0, 1, 0), Y: td(0, 0, 1), w, h });
  }
  let TINT = null;
  // Note: fallback face colour for the screen of the next display (matches the atlas content's average so far screens do not pop).
  function tintFor(o, idx) {
    if (o.area && H.screens && H.screens.tint) return H.screens.tint(o.area, o.layout, idx);
    return { col: 0x10161c, e: 0.015, rough: 0.12 };
  }
  // Note: display body in local coords: the screen centre sits at the origin facing +Z (bezel lip front at z = 0, screen recessed 2.5 mm).
  function display(sw, sh, bez, slabD, houseD, idx) {
    const chin = bez * 0.7, W = sw + 2 * bez, Ht = sh + 2 * bez + chin, yc = -chin / 2;
    col(COL.plastic, 0.42);
    RB(0, yc, -0.004 - slabD / 2, W, Ht, slabD, Math.min(0.005, slabD * 0.45), 1);
    col(0x24282d, 0.38);
    const li = 0.0025, lw = bez - li;
    B(0, sh / 2 + lw / 2, -0.002, sw + 2 * lw, lw, 0.004);
    B(0, -sh / 2 - (lw + chin) / 2, -0.002, sw + 2 * lw, lw + chin, 0.004);
    for (const s of [-1, 1]) B(s * (sw / 2 + lw / 2), 0, -0.002, lw, sh, 0.004);
    col(0x9fd0ff, 0.3, 0, 0.5); B(sw / 2 - 0.015, -sh / 2 - (lw + chin) / 2, 0.0003, 0.004, 0.0025, 0.0012);
    if (houseD > 0) { col(0x2b3035, 0.5); RB(0, yc + Ht * 0.04, -0.004 - slabD - houseD / 2 + 0.002, W * 0.62, Ht * 0.58, houseD, houseD * 0.45, 1); }
    const tn = TINT || tintFor({}, 0);
    MB.setColor(tn.col, tn.rough === undefined ? 0.2 : tn.rough).setMat(0, tn.e, 0, ZF);
    const z = -0.0025;
    MB.quad([-sw / 2, -sh / 2, z], [sw / 2, -sh / 2, z], [sw / 2, sh / 2, z], [-sw / 2, sh / 2, z]);
    screenHere(0, 0, -0.0015, sw, sh);
    void idx;
  }
  // Note: flush screen (lip frame + recessed face) set into a panel whose front is local z = 0.
  function insetScreen(sw, sh, lip) {
    col(0x1a1d21, 0.4);
    B(0, sh / 2 + lip / 2, 0.002, sw + 2 * lip, lip, 0.004);
    B(0, -sh / 2 - lip / 2, 0.002, sw + 2 * lip, lip, 0.004);
    for (const s of [-1, 1]) B(s * (sw / 2 + lip / 2), 0, 0.002, lip, sh, 0.004);
    const tn = TINT || tintFor({}, 0);
    MB.setColor(tn.col, tn.rough === undefined ? 0.2 : tn.rough).setMat(0, tn.e, 0, ZF);
    MB.quad([-sw / 2, -sh / 2, 0.0015], [sw / 2, -sh / 2, 0.0015], [sw / 2, sh / 2, 0.0015], [-sw / 2, sh / 2, 0.0015]);
    screenHere(0, 0, 0.0025, sw, sh);
  }
  function keyboard() {
    col(0x2a2e33, 0.5); RB(0, 0.009, 0, 0.44, 0.018, 0.14, 0.006, 0);
    col(0x3c4349, 0.62);
    for (let r = 0; r < 3; r++) B(-0.02, 0.0185, -0.04 + r * 0.032, 0.36, 0.002, 0.024);
    B(0, 0.0185, 0.052, 0.17, 0.002, 0.018);
    B(0.19, 0.0185, 0.005, 0.04, 0.002, 0.1);
  }

  // ------------------------------------------------------------------ builders (return {hw, hd, h}); o = opts with defaults applied
  const BUILD = {
    monitor(o) {
      const sw = M.clamp(o.w, 0.3, 0.9), sh = sw * 0.5625, bez = 0.008, H0 = 0.1 + bez * 1.7 + sh / 2;
      col(COL.graphite, 0.45, 0.2);
      T(0, 0, -0.05, () => S(0.12, 1, 0.085, () => MB.cylinder(1, 0.012, 16)));
      col(0x30353b, 0.4, 0.4, 0, 2); RB(0, 0.012 + (H0 - 0.012) / 2, -0.05, 0.045, H0 - 0.012, 0.018, 0.006, 0);
      TINT = tintFor(o, 0);
      T(0, H0, 0, () => R(X1, -5 * DEG, () => display(sw, sh, bez, 0.012, 0.03, 0)));
      return { hw: sw / 2 + 0.02, hd: 0.11, h: H0 + sh / 2 + bez * 2 };
    },
    monitorArm() {
      const sw = 0.53, sh = sw * 0.5625;
      col(COL.graphite, 0.45, 0.3); RB(0, 0.02, -0.3, 0.07, 0.04, 0.09, 0.008, 0);
      col(0x9aa1a8, 0.35, 0.8, 0, 2); CYL(0, 0.04, -0.3, 0.018, 0.4, 10, { capBottom: false });
      col(COL.graphite, 0.45, 0.3);
      for (const s of [-1, 1]) {
        const x1 = s * 0.27, z1 = -0.07, dx = x1, dz = z1 + 0.3, len = Math.hypot(dx, dz), a = Math.atan2(dx, dz);
        T(dx / 2, 0.4, -0.3 + dz / 2, () => R(Y1, a, () => RB(0, 0, 0, 0.03, 0.03, len, 0.01, 0)));
      }
      for (const s of [-1, 1]) {
        TINT = tintFor(this._o || {}, s < 0 ? 0 : 1);
        T(s * 0.29, 0.4, -0.04, () => R(Y1, -s * 11 * DEG, () => R(X1, -3 * DEG, () => display(sw, sh, 0.008, 0.012, 0.028, s < 0 ? 0 : 1))));
      }
      return { hw: 0.6, hd: 0.34, h: 0.4 + sh / 2 + 0.03 };
    },
    monitorWall(o) {
      const sw = Math.max(0.3, o.w), sh = o.h > 0 ? o.h : sw * 0.5625, bez = 0.018;
      col(0x30353b, 0.45, 0.5, 0, 2); B(0, 0, 0.021, 0.2, 0.2, 0.042);
      TINT = tintFor(o, 0);
      T(0, 0, 0.075, () => display(sw, sh, bez, 0.03, 0, 0));
      if (o.floor > sh / 2 + 0.2) {
        const top = -0.1, bot = -o.floor, len = top - bot;
        col(0xe4e7ea, 0.5); B(0, (top + bot) / 2, 0.012, 0.06, len, 0.024);
        col(0xd0d5d9, 0.5); B(0, bot + 0.04, 0.015, 0.1, 0.08, 0.03);
      }
      return { hw: sw / 2 + bez, hd: 0.08, h: sh / 2 + bez };
    },
    console(o) {
      const w = Math.max(0.9, o.w), d = Math.max(0.6, o.d), h = o.h;
      col(0x2b3035, 0.6); B(0, 0.05, -0.03, w - 0.08, 0.1, d - 0.14);
      col(0xdfe3e6, 0.45); RB(0, 0.1 + (h - 0.135) / 2, -0.02, w - 0.02, h - 0.135, d - 0.08, 0.018, 0);
      col(COL.top, 0.35); RB(0, h - 0.0175, 0, w, 0.035, d, 0.012, 1);
      col(0x22262a, 0.75); RB(0, h + 0.011, d / 2 - 0.045, w - 0.04, 0.022, 0.06, 0.011, 1);
      // Note: rear riser with the display panel tilted 14° back, screens set flush into it.
      col(0x2b3035, 0.5); B(0, h + 0.15, -d / 2 + 0.085, w - 0.06, 0.3, 0.17);
      const n = w > 1.25 ? 2 : 1, sw = Math.min(0.46, (w - 0.16) / n - 0.05), sh = sw * 0.5625;
      T(0, h + 0.17, -d / 2 + 0.2, () => R(X1, -14 * DEG, () => {
        col(0x31363c, 0.45); RB(0, 0, -0.02, w - 0.06, 0.32, 0.04, 0.008, 0);
        for (let i = 0; i < n; i++) { TINT = tintFor(o, i); T((i - (n - 1) / 2) * (sw + 0.07), 0.01, 0, () => insetScreen(sw, sh, 0.012)); }
      }));
      col(0x1a1d21, 0.5); B(0, h + 0.004, -d / 2 + 0.33, Math.min(0.6, w - 0.4), 0.008, 0.05);
      for (let i = 0; i < 3; i++) { col(i === 1 ? COL.orange : 0xdfe8ee, 0.3, 0, 0.45); B(-0.12 + i * 0.12, h + 0.0085, -d / 2 + 0.33, 0.03, 0.002, 0.014); }
      T(-0.05, h, d / 2 - 0.2, keyboard);
      col(0x2a2e33, 0.5); RB(0.26, h + 0.012, d / 2 - 0.19, 0.06, 0.024, 0.1, 0.01, 0);
      return { hw: w / 2, hd: d / 2, h: h + 0.34 };
    },
    desk(o) {
      const w = Math.max(0.6, o.w), d = Math.max(0.4, o.d), h = o.h;
      col(o.color === undefined ? 0xe8ebee : o.color, 0.4); RB(0, h - 0.0125, 0, w, 0.025, d, 0.008, 1);
      col(0x5c636a, 0.45, 0.7, 0, 2);
      for (const s of [-1, 1]) {
        const x = s * (w / 2 - 0.08);
        B(x, 0.03 + (h - 0.085) / 2, 0, 0.06, h - 0.085, 0.05);
        RB(x, 0.015, 0, 0.07, 0.03, d - 0.06, 0.012, 0);
        B(x, h - 0.04, 0, 0.05, 0.03, d - 0.1);
      }
      col(0xd5dadf, 0.5); B(0, h * 0.56, -d / 2 + 0.05, w - 0.22, h * 0.48, 0.012);
      col(0x5c636a, 0.45, 0.7, 0, 2);
      const tw = w * 0.6;
      B(0, h - 0.13, -d / 2 + 0.12, tw, 0.004, 0.1); B(0, h - 0.1, -d / 2 + 0.17, tw, 0.06, 0.004); B(0, h - 0.1, -d / 2 + 0.07, tw, 0.06, 0.004);
      col(COL.graphite, 0.5); T(w / 2 - 0.2, h + 0.0006, -d / 2 + 0.08, () => MB.disc(0.03, 0, 10));
      return { hw: w / 2, hd: d / 2, h };
    },
    table(o) {
      const w = Math.max(0.4, o.w), d = Math.max(0.4, o.d), h = o.h;
      const tc = o.color === undefined ? 0xe8ebee : o.color;
      if (o.round) {
        const r = Math.min(w, d) / 2;
        col(tc, 0.4); LATHE(0, 0, 0, [[0, h - 0.03], [r - 0.008, h - 0.03], [r, h - 0.022], [r, h - 0.008], [r - 0.008, h], [0, h]], 32);
        col(0x6a7178, 0.4, 0.8, 0, 2); CYL(0, 0.03, 0, 0.04, h - 0.06, 10, { capBottom: false, capTop: false });
        col(0x4f565d, 0.5, 0.3, 0, 2); LATHE(0, 0, 0, [[0, 0], [Math.min(0.3, r * 0.7), 0], [Math.min(0.3, r * 0.7), 0.012], [0.12, 0.03], [0, 0.03]], 16);
        return { hw: r, hd: r, h };
      }
      col(tc, 0.4); T(0, h - 0.03, 0, () => ringStack(MB, w, d, Math.min(0.06, Math.min(w, d) * 0.2), 3, [[-0.008, 0], [0, 0.008], [0, 0.022], [-0.008, 0.03]]));
      col(0x6a7178, 0.4, 0.8, 0, 2);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        CYL(sx * (w / 2 - 0.08), 0.012, sz * (d / 2 - 0.08), 0.02, h - 0.042, 8, { capBottom: false, capTop: false });
        CYL(sx * (w / 2 - 0.08), 0, sz * (d / 2 - 0.08), 0.024, 0.012, 8, { capBottom: false });
      }
      B(0, h - 0.055, -(d / 2 - 0.08), w - 0.2, 0.05, 0.02); B(0, h - 0.055, d / 2 - 0.08, w - 0.2, 0.05, 0.02);
      for (const sx of [-1, 1]) B(sx * (w / 2 - 0.08), h - 0.055, 0, 0.02, 0.05, d - 0.2);
      return { hw: w / 2, hd: d / 2, h };
    },
    chair(o) {
      const fc = o.color === undefined ? COL.fabric : o.color;
      col(0x2a2e33, 0.45, 0.3);
      for (let i = 0; i < 5; i++) R(Y1, i * 72 * DEG, () => { B(0, 0.07, 0.15, 0.04, 0.03, 0.28); col(COL.black, 0.6); B(0, 0.03, 0.28, 0.03, 0.05, 0.05); col(0x2a2e33, 0.45, 0.3); });
      CYL(0, 0.05, 0, 0.045, 0.05, 8, { capBottom: false });
      col(0x9aa1a8, 0.3, 0.9, 0, 2); CYL(0, 0.1, 0, 0.02, 0.3, 8, { capBottom: false, capTop: false });
      col(0x2a2e33, 0.5); CYL(0, 0.1, 0, 0.03, 0.13, 8, { capBottom: false });
      B(0, 0.395, 0, 0.3, 0.03, 0.28); B(0, 0.41, -0.225, 0.07, 0.02, 0.08);
      col(fc, 0.85); RB(0, 0.445, 0.02, 0.48, 0.075, 0.46, 0.03, 1);
      col(0x2a2e33, 0.5); B(0, 0.52, -0.255, 0.07, 0.2, 0.02);
      col(fc, 0.85); T(0, 0.8, -0.265, () => R(X1, -8 * DEG, () => RB(0, 0, 0, 0.44, 0.5, 0.06, 0.028, 1)));
      col(0x2a2e33, 0.5);
      for (const s of [-1, 1]) { B(s * 0.255, 0.53, -0.02, 0.025, 0.17, 0.03); B(s * 0.255, 0.625, 0.0, 0.06, 0.028, 0.24); }
      return { hw: 0.33, hd: 0.33, h: 1.07 };
    },
    stool(o) {
      col(o.color === undefined ? 0x39434e : o.color, 0.7);
      LATHE(0, 0.62, 0, [[0, 0], [0.17, 0], [0.18, 0.015], [0.18, 0.045], [0.165, 0.06], [0, 0.06]], 12);
      col(0x8d949b, 0.35, 0.85, 0, 2);
      const legs = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
      for (const [a, b] of legs) MB.tube([[a * 0.14, 0, b * 0.14], [a * 0.1, 0.625, b * 0.1]], 0.013, 6);
      MB.tube(legs.map(([a, b]) => [a * 0.125, 0.25, b * 0.125]), 0.011, 5, { closed: true });
      return { hw: 0.18, hd: 0.18, h: 0.68 };
    },
    bench(o) {
      const w = Math.max(0.6, o.w), d = Math.max(0.3, o.d), h = o.h;
      col(o.color === undefined ? 0xb8a07e : o.color, 0.6);
      for (let i = 0; i < 3; i++) RB(0, h - 0.018, -d / 2 + d / 6 + (i * d) / 3, w, 0.035, d / 3 - 0.014, 0.008, 0);
      col(0x4f565d, 0.45, 0.6, 0, 2);
      for (const s of [-1, 1]) {
        const x = s * (w / 2 - 0.12);
        B(x, (h - 0.035) / 2, -d / 2 + 0.05, 0.04, h - 0.035, 0.04); B(x, (h - 0.035) / 2, d / 2 - 0.05, 0.04, h - 0.035, 0.04);
        B(x, h - 0.05, 0, 0.04, 0.03, d - 0.02); B(x, 0.015, 0, 0.05, 0.03, d - 0.02);
      }
      return { hw: w / 2, hd: d / 2, h };
    },
    shelf(o) {
      const w = Math.max(0.5, o.w), d = Math.max(0.25, o.d), h = Math.max(0.6, o.h);
      col(0x8d949b, 0.45, 0.6, 0, 2);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) B(sx * (w / 2 - 0.015), h / 2, sz * (d / 2 - 0.015), 0.03, h, 0.03);
      col(0x2a2e33, 0.6);
      for (const sx of [-1, 1]) B(sx * (w / 2 - 0.015), h / 2 + 0.02, d / 2 + 0.0006, 0.008, h - 0.14, 0.001);
      const n = Math.max(3, Math.round(h / 0.42)), gap = (h - 0.14) / (n - 1);
      const binCols = [0x3a78b5, 0x2e9a68, COL.orange, 0xd8dde2, 0x4a5058, 0xe0b020];
      for (let l = 0; l < n; l++) {
        const y = 0.1 + l * gap;
        col(0xc9ced3, 0.45, 0.4, 0, 2); B(0, y, 0, w - 0.012, 0.02, d - 0.012); B(0, y + 0.02, d / 2 - 0.007, w - 0.03, 0.02, 0.006);
        if (o.fill === false || l === n - 1 || gap < 0.3) continue;
        const bw = 0.3, k = Math.floor((w - 0.06) / (bw + 0.03)), bc = pick(binCols, l + 7), bd = Math.min(0.4, d - 0.05);
        for (let i = 0; i < k; i++) {
          if (rnd(l * 11 + i * 3 + 1) < 0.16) continue;
          T(-(k - 1) / 2 * (bw + 0.03) + i * (bw + 0.03), y + 0.01, 0.005, () => binGeo(bw, bd, Math.min(0.22, gap - 0.08), bc));
        }
      }
      return { hw: w / 2, hd: d / 2, h };
    },
    storage(o) {
      const w = Math.max(0.4, o.w), d = Math.max(0.3, o.d), h = Math.max(0.6, o.h), c0 = o.color === undefined ? 0xe3e7ea : o.color;
      col(0x2a2e33, 0.6); B(0, 0.04, -0.02, w - 0.04, 0.08, d - 0.06);
      col(c0, 0.45, 0.1); RB(0, 0.08 + (h - 0.08) / 2, 0, w, h - 0.08, d, 0.012, 0);
      const nd = w >= 0.6 ? 2 : 1, dw = (w - 0.03 - (nd - 1) * 0.004) / nd, yc = 0.08 + (h - 0.08) / 2, dh = h - 0.12;
      for (let i = 0; i < nd; i++) {
        const x = nd === 1 ? 0 : (i - 0.5) * (dw + 0.004);
        col(0xeef1f3, 0.42, 0.1); B(x, yc, d / 2 + 0.006, dw, dh, 0.012);
        const xh = nd === 1 ? dw / 2 - 0.06 : x + (i === 0 ? dw / 2 - 0.05 : -dw / 2 + 0.05), yh = 0.08 + (h - 0.08) * 0.5;
        col(0x9aa1a8, 0.3, 0.9, 0, 2); B(xh, yh, d / 2 + 0.032, 0.014, Math.min(0.28, dh * 0.2), 0.012);
        for (const e of [-1, 1]) B(xh, yh + e * Math.min(0.12, dh * 0.08), d / 2 + 0.021, 0.01, 0.01, 0.02);
      }
      if (nd === 2) { col(0x2a2e33, 0.6); B(0, yc, d / 2 + 0.0015, 0.004, dh, 0.003); }
      const xl = nd === 2 ? -(dw + 0.004) / 2 : 0;
      col(0xffffff, 0.3); B(xl, h - 0.22, d / 2 + 0.0125, 0.12, 0.05, 0.002);
      col(COL.orange, 0.5); B(xl - 0.055, h - 0.22, d / 2 + 0.0138, 0.01, 0.05, 0.001);
      return { hw: w / 2, hd: d / 2 + 0.04, h };
    },
    locker(o) {
      const c0 = o.color === undefined ? 0xc9d3dc : o.color;
      col(0x2a2e33, 0.6); B(0, 0.05, -0.02, 0.38, 0.1, 0.44);
      col(c0, 0.45, 0.2); RB(0, 0.1 + 0.925, 0, 0.4, 1.85, 0.5, 0.01, 0);
      col(c0, 0.4, 0.2); MB.setColor(Math.min(255, ((c0 >> 16) & 255) + 10) / 255, Math.min(255, ((c0 >> 8) & 255) + 10) / 255, Math.min(255, (c0 & 255) + 10) / 255);
      B(0, 1.025, 0.256, 0.37, 1.8, 0.012);
      col(0x23272b, 0.7);
      for (let i = 0; i < 5; i++) B(0, 1.74 - i * 0.034, 0.2625, 0.22, 0.012, 0.002);
      for (let i = 0; i < 3; i++) B(0, 0.3 - i * 0.034, 0.2625, 0.22, 0.012, 0.002);
      col(0x9aa1a8, 0.3, 0.9, 0, 2); B(0.13, 1.05, 0.275, 0.02, 0.12, 0.022);
      col(0xffffff, 0.3); B(0, 1.52, 0.2625, 0.1, 0.05, 0.002);
      col(COL.orange, 0.5); B(-0.045, 1.52, 0.2638, 0.01, 0.05, 0.001);
      return { hw: 0.2, hd: 0.28, h: 1.95 };
    },
    crate(o) {
      const sizes = [[0.6, 0.4, 0.4], [0.8, 0.5, 0.5], [1.0, 0.55, 0.6]], [cw, ch, cd] = sizes[Math.floor(rnd(1) * 3) % 3];
      col(o.color === undefined ? pick([0x5b6a4f, 0x3d5a78, 0xd9dde0, 0x4a5058], 2) : o.color, 0.62, 0.1);
      RB(0, ch / 2, 0, cw, ch, cd, 0.015, 0);
      col(0x2a2e33, 0.5);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) B(sx * (cw / 2 - 0.02), ch / 2, sz * (cd / 2 - 0.02), 0.05, ch + 0.002, 0.05);
      B(0, ch - 0.06, 0, cw - 0.08, 0.012, cd + 0.006); B(0, ch - 0.06, 0, cw + 0.006, 0.012, cd - 0.08);
      col(0x9aa1a8, 0.3, 0.9, 0, 2);
      for (const s of [-1, 1]) B(s * cw / 4, ch - 0.06, cd / 2 + 0.008, 0.05, 0.07, 0.014);
      for (const s of [-1, 1]) B(s * (cw / 2 + 0.008), ch * 0.6, 0, 0.014, 0.03, cd * 0.35);
      col(0xffffff, 0.3); B(0, ch * 0.42, cd / 2 + 0.0015, cw * 0.35, ch * 0.24, 0.002);
      col(COL.orange, 0.5); B(0, ch * 0.42 + ch * 0.12 - 0.008, cd / 2 + 0.0026, cw * 0.35, 0.012, 0.001);
      return { hw: cw / 2 + 0.015, hd: cd / 2 + 0.015, h: ch };
    },
    serverRack() {
      col(0x2a2f35, 0.45, 0.5, 0, 2); RB(0, 1.0, 0, 0.6, 2.0, 1.0, 0.012, 0);
      col(0x0f1215, 0.7); B(0, 1.0, 0.5004, 0.52, 1.8, 0.0008);
      col(0x454c54, 0.4, 0.6, 0, 2);
      B(0, 1.935, 0.503, 0.56, 0.05, 0.006); B(0, 0.075, 0.503, 0.56, 0.07, 0.006);
      for (const s of [-1, 1]) B(s * 0.27, 1.0, 0.503, 0.02, 1.81, 0.006);
      const U = 0.0445, units = [2, 4, 3, 2, 1, 6, 2, 4, 3, 1, 2, 4];
      const faces = [0x6b727a, 0x5a6068, 0x7d858d, 0x4a5058, 0x868e96], leds = [0x52d18c, 0x5fc8ff, 0x52d18c, COL.orange, 0xdfe8ee, 0x52d18c];
      let y = 0.13;
      for (let i = 0; y < 1.9 - U; i++) {
        let hu = units[(i + Math.floor(rnd(3) * 12)) % units.length];
        hu = Math.min(hu, Math.floor((1.9 - y) / U));
        if (hu < 1) break;
        const hh = hu * U, yc = y + hh / 2;
        if (rnd(10 + i) < 0.18) { col(0x1d2125, 0.6, 0.3); B(0, yc, 0.5024, 0.48, hh - 0.003, 0.004); }
        else {
          col(pick(faces, 20 + i), 0.45, 0.4, 0, 2); B(0, yc, 0.5026, 0.48, hh - 0.003, 0.004);
          col(pick(leds, 30 + i), 0.3, 0, 0.9); B(0.2, yc, 0.5053, 0.045, Math.min(0.008, hh * 0.3), 0.0015);
          if (hu >= 4) { col(0x2a2e33, 0.7); B(-0.06, yc, 0.5048, 0.3, hh * 0.55, 0.0006); }
        }
        y += hh;
      }
      col(0x9aa1a8, 0.3, 0.9, 0, 2); B(0.245, 1.0, 0.513, 0.015, 0.25, 0.02);
      col(0x2a2e33, 0.6); B(0, 2.0006, 0, 0.5, 0.001, 0.8);
      col(0x8d949b, 0.45, 0.6, 0, 2);
      B(0, 2.12, 0, 0.6, 0.004, 0.3); B(0, 2.15, -0.15, 0.6, 0.06, 0.004); B(0, 2.15, 0.15, 0.6, 0.06, 0.004);
      for (const s of [-1, 1]) B(s * 0.25, 2.06, 0, 0.01, 0.12, 0.01);
      col(0x2e6fb0, 0.6); RB(0, 2.142, -0.05, 0.6, 0.04, 0.12, 0.016, 0);
      col(0xe0b020, 0.55); RB(0, 2.138, 0.07, 0.6, 0.03, 0.05, 0.012, 0);
      return { hw: 0.3, hd: 0.52, h: 2.18 };
    },
    cabinet(o) {
      const w = Math.max(0.4, o.w), d = Math.max(0.3, o.d), h = Math.max(0.45, o.h);
      col(0x2a2e33, 0.6); B(0, 0.04, -0.02, w - 0.04, 0.08, d - 0.06);
      col(o.color === undefined ? 0xd5dbe0 : o.color, 0.45); RB(0, 0.08 + (h - 0.11) / 2, 0, w, h - 0.11, d, 0.01, 0);
      col(COL.top, 0.35); RB(0, h - 0.015, 0.01, w + 0.02, 0.03, d + 0.02, 0.008, 1);
      const n = M.clamp(Math.round((h - 0.15) / 0.22), 2, 6), dh = (h - 0.14) / n;
      for (let i = 0; i < n; i++) {
        const y = 0.09 + dh * (i + 0.5);
        col(0xe6eaed, 0.42); B(0, y, d / 2 + 0.006, w - 0.03, dh - 0.006, 0.012);
        col(0x9aa1a8, 0.3, 0.9, 0, 2); B(0, y + dh * 0.22, d / 2 + 0.02, Math.min(0.3, w * 0.4), 0.014, 0.014);
        col(0xffffff, 0.3); B(-w * 0.3, y + dh * 0.22, d / 2 + 0.0125, 0.06, 0.025, 0.002);
      }
      return { hw: w / 2 + 0.01, hd: d / 2 + 0.03, h };
    },
    plate(o) {
      col(o.color === undefined ? 0xf4f6f7 : o.color, 0.22);
      MB.lathe([[0, 0], [0.08, 0], [0.125, 0.015], [0.13, 0.019], [0.118, 0.017], [0.075, 0.008], [0, 0.008]], 20);
      return { hw: 0.13, hd: 0.13, h: 0.02 };
    },
    cup(o) {
      col(o.color === undefined ? pick([0xf4f6f7, 0xf4f6f7, COL.orange, 0x5d7f9e], 5) : o.color, 0.25);
      MB.lathe([[0, 0], [0.04, 0], [0.042, 0.01], [0.042, 0.095], [0.037, 0.095], [0.035, 0.015], [0, 0.015]], 14);
      const pts = [];
      for (let i = 0; i < 7; i++) { const a = (-100 + (i * 200) / 6) * DEG; pts.push([0.044 + Math.cos(a) * 0.024, 0.052 + Math.sin(a) * 0.024, 0]); }
      MB.tube(pts, 0.0055, 6);
      if (rnd(4) < 0.7) { col(0x3b2416, 0.15); MB.disc(0.0355, 0.078, 14); }
      return { hw: 0.075, hd: 0.045, h: 0.1 };
    },
    tray(o) {
      col(o.color === undefined ? 0xcfd5da : o.color, 0.4);
      ringStack(MB, 0.45, 0.33, 0.04, 2, [[-0.012, 0], [0, 0.005], [0, 0.022], [-0.006, 0.022], [-0.009, 0.008]]);
      return { hw: 0.225, hd: 0.165, h: 0.022 };
    },
    bin(o) {
      binGeo(0.3, 0.4, 0.22, o.color === undefined ? pick([0x3a78b5, 0x2e9a68, COL.orange, 0xd8dde2], 6) : o.color);
      return { hw: 0.16, hd: 0.21, h: 0.22 };
    },
    cart(o) {
      col(0x9aa1a8, 0.35, 0.85, 0, 2);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) CYL(sx * 0.37, 0.08, sz * 0.22, 0.012, 0.76, 6, { capBottom: false });
      for (const y of [0.28, 0.82]) {
        col(o.color === undefined ? 0xdfe3e6 : o.color, 0.4); B(0, y, 0, 0.8, 0.02, 0.5);
        for (const s of [-1, 1]) { B(0, y + 0.025, s * 0.245, 0.8, 0.03, 0.01); B(s * 0.395, y + 0.025, 0, 0.01, 0.03, 0.48); }
      }
      col(0x2a2e33, 0.5); MB.tube([[-0.37, 0.8, -0.2], [-0.46, 0.9, -0.2], [-0.46, 0.9, 0.2], [-0.37, 0.8, 0.2]], 0.012, 6);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        col(0x5c636a, 0.45, 0.6); B(sx * 0.37, 0.07, sz * 0.22, 0.03, 0.03, 0.04);
        col(COL.black, 0.7); B(sx * 0.37, 0.035, sz * 0.22, 0.025, 0.07, 0.07);
      }
      if (rnd(8) < 0.5) { col(pick([0x3d5a78, 0xd9dde0], 9), 0.6); RB(0.12, 0.83 + 0.1, 0, 0.3, 0.2, 0.25, 0.01, 0); }
      return { hw: 0.47, hd: 0.26, h: 0.92 };
    },
  };
  // Note: tapered tote bin (open top, inner walls, rim lip, label); bottom centred at local origin.
  function binGeo(w, d, h, c) {
    col(c, 0.55, 0.05);
    const tb = 0.018, x0 = w / 2 - tb, z0 = d / 2 - tb, x1 = w / 2, z1 = d / 2, xi = x1 - 0.008, zi = z1 - 0.008, xf = x0 - 0.008, zf = z0 - 0.008, yf = 0.012;
    const P = (x, y, z) => [x, y, z];
    const walls = (xa, za, ya, xb, zb, yb, inward) => {
      const s = inward ? -1 : 1;
      quadO(MB, P(-xa, ya, za), P(xa, ya, za), P(xb, yb, zb), P(-xb, yb, zb), [0, 0, s]);
      quadO(MB, P(-xa, ya, -za), P(xa, ya, -za), P(xb, yb, -zb), P(-xb, yb, -zb), [0, 0, -s]);
      quadO(MB, P(xa, ya, -za), P(xa, ya, za), P(xb, yb, zb), P(xb, yb, -zb), [s, 0, 0]);
      quadO(MB, P(-xa, ya, -za), P(-xa, ya, za), P(-xb, yb, zb), P(-xb, yb, -zb), [-s, 0, 0]);
    };
    walls(x0, z0, 0, x1, z1, h - 0.015, false);
    quadO(MB, P(-x0, 0, -z0), P(x0, 0, -z0), P(x0, 0, z0), P(-x0, 0, z0), [0, -1, 0]);
    walls(xf, zf, yf, xi, zi, h, true);
    quadO(MB, P(-xf, yf, -zf), P(xf, yf, -zf), P(xf, yf, zf), P(-xf, yf, zf), [0, 1, 0]);
    const xr = x1 + 0.008, zr = z1 + 0.008;
    walls(xr, zr, h - 0.018, xr, zr, h, false);
    const rim = [[P(-xr, h, zr), P(xr, h, zr), P(xi, h, zi), P(-xi, h, zi)], [P(-xr, h, -zr), P(xr, h, -zr), P(xi, h, -zi), P(-xi, h, -zi)],
      [P(xr, h, -zr), P(xr, h, zr), P(xi, h, zi), P(xi, h, -zi)], [P(-xr, h, -zr), P(-xr, h, zr), P(-xi, h, zi), P(-xi, h, -zi)]];
    for (const q of rim) quadO(MB, q[0], q[1], q[2], q[3], [0, 1, 0]);
    quadO(MB, P(-xr, h - 0.018, zr), P(xr, h - 0.018, zr), P(x1 - 0.001, h - 0.018, z1 - 0.001), P(-x1 + 0.001, h - 0.018, z1 - 0.001), [0, -1, 0]);
    col(0xffffff, 0.35);
    const lz = (z0 + (z1 - z0) * 0.62) + 0.0015, ly = h * 0.62, t = (z1 - z0) / (h - 0.015);
    quadO(MB, P(-w * 0.18, ly - 0.03, lz - t * 0.03 + 0.0005), P(w * 0.18, ly - 0.03, lz - t * 0.03 + 0.0005), P(w * 0.18, ly + 0.02, lz + t * 0.02 + 0.0005), P(-w * 0.18, ly + 0.02, lz + t * 0.02 + 0.0005), [0, 0, 1]);
  }

  // ------------------------------------------------------------------ frames, public API
  // Note: frame {pos, t, up, Y} → local basis (right = up × Y, up, front = Y orthogonalised); t is not needed (handedness is always right-handed).
  function frameMatrix(fr, out = new Float32Array(16)) {
    const U = v3.normalize([0, 0, 0], fr.up || geo.up(fr.pos));
    let F = fr.Y ? fr.Y.slice() : v3.cross([0, 0, 0], fr.t, U).map((x) => -x);
    const d = v3.dot(F, U);
    F = v3.normalize(F, [F[0] - U[0] * d, F[1] - U[1] * d, F[2] - U[2] * d]);
    const Rt = v3.cross([0, 0, 0], U, F);
    return m4.fromBasis(out, Rt, U, F, fr.pos, 1);
  }
  // Note: instance yaw (API §1 convention) that makes an instanced kit mesh face frame.Y: dir(yaw) = up × Y.
  function yawOf(fr) {
    const m = frameMatrix(fr), t = geo.tangent(fr.pos);
    return Math.atan2(m[1], m[0] * t[0] + m[1] * t[1] + m[2] * t[2]);
  }
  const stats = { added: {}, tris: {}, instanced: 0, screens: 0 };
  function withOpts(kind, opts) {
    const o = Object.assign({}, opts || {});
    const df = DEFAULTS[kind];
    if (df) for (const k of ['w', 'd', 'h']) if (!(o[k] > 0) && df[k] !== undefined) o[k] = df[k];
    if (!SIZED.has(kind)) { delete o.w; delete o.d; if (kind !== 'monitorWall') delete o.h; }
    return o;
  }
  // Note: add(kind, mb, frame {pos, t, up, Y}, opts {w, d, h, color, seed, area?, layout?, floor?, fill?, round?}) → {kind, hw, hd, h, screens, handles}.
  function add(kind, mb, frame, opts) {
    const fn = BUILD[kind];
    if (!fn) { H.error('props.add: unknown kind ' + kind); return null; }
    const o = withOpts(kind, opts);
    const state = mb.getState(), i0 = mb.indexCount;
    MB = mb; ZF = mb.matb[3] & 3; SEED = o.seed === undefined ? (H.hashStr(String(frame.pos.map((x) => x.toFixed(2)))) & 0xffff) : o.seed | 0;
    SCR = []; TINT = null;
    mb.pushTransform(frameMatrix(frame));
    let info;
    try { BUILD._o = o; info = fn.call(BUILD, o); } finally { mb.popTransform(); mb.setState(state); MB = null; }
    const screens = SCR; SCR = null;
    const handles = [];
    if (o.area && H.screens && screens.length) {
      screens.forEach((s, i) => { const h = H.screens.register(Object.assign({ area: o.area, layout: o.layout === undefined ? undefined : o.layout + i }, s)); if (h) handles.push(h); });
      stats.screens += handles.length;
    }
    stats.added[kind] = (stats.added[kind] || 0) + 1;
    stats.tris[kind] = (mb.indexCount - i0) / 3;
    return { kind, hw: info.hw, hd: info.hd, h: info.h, screens, handles };
  }
  // Note: screen placements of a display kind at a frame without keeping geometry (for instanced monitors).
  const scratch = { mb: null };
  function screensOf(kind, frame, opts) {
    if (!SCREEN_KINDS.has(kind)) return [];
    if (!scratch.mb) scratch.mb = new H.MeshBuilder(4096);
    const mb = scratch.mb;
    mb.nv = 0; mb.ni = 0; mb.setTransform(null); mb.stack.length = 0;
    const r = add(kind, mb, frame, Object.assign({}, opts, { area: undefined }));
    mb.nv = 0; mb.ni = 0;
    return r ? r.screens : [];
  }
  const instCache = new Map();
  // Note: shared mesh of a fixed-size kind in the instanced local frame (+X = dir(yaw), +Y = up, +Z = front = dir(yaw) × up).
  function instanced(kind, opts = {}) {
    if (!INSTANCEABLE.has(kind)) { H.error('props.instanced: kind is not instanceable ' + kind); return null; }
    const zone = opts.zone === undefined ? C.ZONE_RING : opts.zone;
    const variant = kind === 'crate' ? Math.floor(H.hash(((opts.seed | 0) * 131 + 17) | 0) * 3) % 3 : 0;
    const key = kind + '|' + (opts.color === undefined ? '' : opts.color) + '|' + zone + '|' + variant + '|' + (opts.area || '');
    if (instCache.has(key)) return instCache.get(key);
    const mb = new H.MeshBuilder(2048);
    mb.setMat(0, 0, 0, zone);
    const o = withOpts(kind, opts);
    MB = mb; ZF = zone & 3; SEED = opts.seed | 0; SCR = null; TINT = null;
    try { BUILD._o = o; BUILD[kind].call(BUILD, o); } finally { MB = null; }
    const mesh = mb.upload();
    mesh.propTris = mb.indexCount / 3;
    instCache.set(key, mesh);
    return mesh;
  }
  // Note: one instanced static item for many frames of a fixed-size kind; display kinds with opts.area also register their screens.
  function addInstances(kind, frames, opts = {}) {
    const base = instanced(kind, opts);
    if (!base || !frames.length) return null;
    const data = new Float32Array(frames.length * 7);
    frames.forEach((fr, i) => {
      data.set([fr.pos[0], fr.pos[1], fr.pos[2], yawOf(fr), 1, H.hash(i * 7 + 3), 0], i * 7);
      if (opts.area && SCREEN_KINDS.has(kind) && H.screens) {
        screensOf(kind, fr, opts).forEach((s, j) => { H.screens.register(Object.assign({ area: opts.area, layout: opts.layout === undefined ? undefined : opts.layout + j }, s)); stats.screens++; });
      }
    });
    const mesh = H.mat.instanced(base, data);
    stats.instanced += frames.length;
    return H.render.addStatic({ mesh, maxDist: opts.maxDist === undefined ? 70 : opts.maxDist, castShadow: !!opts.castShadow });
  }

  H.props = {
    KINDS, SIZED, INSTANCEABLE, SCREEN_KINDS, DEFAULTS, COL, stats,
    roundedBox, ringStack, add, instanced, addInstances, screensOf, yawOf, frameMatrix,
    // Note: triangle count of one prop of a kind (default options), for budgets.
    trisOf(kind, opts) { const mb = new H.MeshBuilder(1024); add(kind, mb, { pos: [0, 0, C.R_FLOOR], up: [0, 0, -1], Y: [0, 1, 0] }, opts); return mb.indexCount / 3; },
  };

  H.addModule({ name: 'props', order: 29 });
})();
} catch (e) { __halcyonFileError("35-props.js", e); } }
