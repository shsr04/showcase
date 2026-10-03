'use strict';
// Note: G18/H15/A59: every wall-attached label (H.ring.signs) is intersected with the built prop geometry and with other labels; zero overlaps, zero hidden labels.
// Note: evidence class: geometry/grid proof (real builders via lib/ship-headless.cjs, mesh capture of every near-LOD static item and instanced prop); not a walkthrough.
// Note: Usage: node scripts/guided-wall-label-check.cjs [--json] [--all] [--ring-only] [--no-hidden] [--explain=TEXT] [--mutant=resolver-off|hidden-blind|near-all|wallclear-false|console-fallback|no-door-gap|partial-blind|dp-font-12]   (default loads ring + ops modules so stations, terminals and control cabinets count as props; --ring-only is faster)   (exit 1 on FAIL)
const { loadRing } = require('./lib/ring-headless.cjs');
const { loadShip, DEFAULT_MODULES } = require('./lib/ship-headless.cjs');
const JSON_OUT = process.argv.includes('--json');
const ALL = process.argv.includes('--all');
const RING_ONLY = process.argv.includes('--ring-only');
const MUTANT = (process.argv.find((a) => a.startsWith('--mutant=')) || '').slice(9);
const { killed, survived, broken, unknown } = require('./lib/mutate.cjs');
// Note: a mutant is killed by its own finding: the self-test mutants by their P0 line, the resolver, placement and door mutants by the finding class they provoke (P1 covered, P4 placement, P2 hidden).
const MUTANT_KILL = { 'resolver-off': /^P1 /, 'hidden-blind': /^P0 self test: a slab/, 'near-all': /^P0 self test: near eyes/, 'wallclear-false': /^P4 /, 'console-fallback': /^P1 /, 'no-door-gap': /^P2 /, 'dp-font-12': /^P6 /, 'partial-blind': /^P0 self test: a rod/ };
if (MUTANT && !MUTANT_KILL[MUTANT]) unknown(MUTANT, Object.keys(MUTANT_KILL));
const EXPLAIN = (process.argv.find((a) => a.startsWith('--explain=')) || '').slice(10);
// Note: --explain accepts several label fragments separated by '|'.
const explains = (sg) => EXPLAIN && EXPLAIN.split('|').some((x) => x && sg.label.includes(x));

// Note: appended to the last script before init: records vertex/index data of every near-LOD static item and the geometry of every instanced prop.
const CAPTURE = `
;(function () {
  const cap = globalThis.__cap = { meshes: [], dyn: [] };
  const grab = (nv, ni, f32, idx) => { const pos = new Float32Array(nv * 3); for (let i = 0; i < nv; i++) { pos[i * 3] = f32[i * 8]; pos[i * 3 + 1] = f32[i * 8 + 1]; pos[i * 3 + 2] = f32[i * 8 + 2]; } return { pos, idx: idx.slice(0, ni), nv, ni }; };
  const up = H.MeshBuilder.prototype.upload;
  H.MeshBuilder.prototype.upload = function (o) { const m = up.call(this, o); try { m.__g = grab(this.nv, this.ni, this.f32, this.idx); } catch (e) {} return m; };
  const as = H.render.addStatic;
  H.render.addStatic = function (it) { if (it) { const m = it.lods ? it.lods[0].mesh : it.mesh; if (m && m.__g) cap.meshes.push(m.__g); } return as.apply(this, arguments); };
  const ad = H.render.addDynamic;
  H.render.addDynamic = function (it) { if (it && it.mesh && it.mesh.__g && it.getModel) cap.dyn.push({ g: it.mesh.__g, getModel: it.getModel }); return ad.apply(this, arguments); };
  const ai = H.props.addInstances;
  H.props.addInstances = function (kind, frames, opts) {
    const o2 = Object.assign({}, opts, { area: undefined });
    for (const fr of frames) { const sb = new H.MeshBuilder(256); try { H.props.add(kind, sb, fr, o2); cap.meshes.push(grab(sb.nv, sb.ni, sb.f32, sb.idx)); } catch (e) {} }
    return ai.apply(this, arguments);
  };
  // Note: panel capture (RC16-stillsjudge-4): every H.panel.create draw is run once against a recording context (fonts and texts), every H.panel.place records its centre and physical width.
  const pl = globalThis.__panels = { created: [], placed: [] };
  const recCtx = (rec) => {
    const st = { font: '10px sans-serif' };
    const mk = () => new Proxy(function () {}, {
      get: (t, k) => { if (k === Symbol.toPrimitive) return () => 0; if (k === 'font') return st.font; if (k === 'measureText') return (s) => ({ width: String(s).length * 6 }); if (k === 'fillText' || k === 'strokeText') return (s) => { rec.push({ text: String(s), font: st.font }); }; return mk(); },
      set: (t, k, v) => { if (k === 'font') st.font = String(v); return true; },
      apply: () => mk(),
    });
    return mk();
  };
  const pc = H.panel.create;
  H.panel.create = function (w, h, draw, opts) {
    const rec = [], d2 = function (ctx, ww, hh, S, pn) { rec.length = 0; return draw.call(this, recCtx(rec), ww, hh, S, pn); };
    const pn = pc.call(this, w, h, d2, opts); pl.created.push({ pn, w, h, rec }); return pn;
  };
  const pp = H.panel.place;
  H.panel.place = function (pn, o) { pl.placed.push({ pn, pos: o.pos.slice(), width: o.width, height: o.height }); return pp.apply(this, arguments); };
})();`;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Note: triangle store with a uniform grid over triangle AABBs; very large triangles go to a short list tested every time.
function buildStore(meshes) {
  let nt = 0; for (const m of meshes) nt += m.ni / 3;
  const V = new Float32Array(nt * 9), own = new Int32Array(nt); let k = 0, ti = 0;
  meshes.forEach((m, mi) => { for (let i = 0; i < m.ni; i += 3) { own[ti++] = mi; for (let c = 0; c < 3; c++) { const v = m.idx[i + c] * 3; V[k++] = m.pos[v]; V[k++] = m.pos[v + 1]; V[k++] = m.pos[v + 2]; } } });
  const CELL = 4, CB = 32, grid = new Map(), bigGrid = new Map(), big = [];
  const key = (x, y, z) => x * 73856093 ^ y * 19349663 ^ z * 83492791;
  for (let t = 0; t < nt; t++) {
    const o = t * 9; let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let c = 0; c < 3; c++) for (let a = 0; a < 3; a++) { const x = V[o + c * 3 + a]; if (x < lo[a]) lo[a] = x; if (x > hi[a]) hi[a] = x; }
    const i0 = lo.map((x) => Math.floor(x / CELL)), i1 = hi.map((x) => Math.floor(x / CELL));
    if ((i1[0] - i0[0] + 1) * (i1[1] - i0[1] + 1) * (i1[2] - i0[2] + 1) > 27) { big.push(t); const c0 = lo.map((x) => Math.floor(x / CB)), c1 = hi.map((x) => Math.floor(x / CB)); for (let x = c0[0]; x <= c1[0]; x++) for (let y = c0[1]; y <= c1[1]; y++) for (let z = c0[2]; z <= c1[2]; z++) { const kk = key(x, y, z); let a = bigGrid.get(kk); if (!a) bigGrid.set(kk, a = []); a.push(t); } continue; }
    for (let x = i0[0]; x <= i1[0]; x++) for (let y = i0[1]; y <= i1[1]; y++) for (let z = i0[2]; z <= i1[2]; z++) { const kk = key(x, y, z); let a = grid.get(kk); if (!a) grid.set(kk, a = []); a.push(t); }
  }
  const query = (lo, hi) => {
    const out = new Set(), i0 = lo.map((x) => Math.floor(x / CELL)), i1 = hi.map((x) => Math.floor(x / CELL));
    for (let x = i0[0]; x <= i1[0]; x++) for (let y = i0[1]; y <= i1[1]; y++) for (let z = i0[2]; z <= i1[2]; z++) { const a = grid.get(key(x, y, z)); if (a) for (const t of a) out.add(t); }
    const b0 = lo.map((x) => Math.floor(x / CB)), b1 = hi.map((x) => Math.floor(x / CB));
    for (let x = b0[0]; x <= b1[0]; x++) for (let y = b0[1]; y <= b1[1]; y++) for (let z = b0[2]; z <= b1[2]; z++) { const a = bigGrid.get(key(x, y, z)); if (a) for (const t of a) out.add(t); }
    return out;
  };
  const cellAt = (x, y, z, set) => { let a = grid.get(key(Math.floor(x / CELL), Math.floor(y / CELL), Math.floor(z / CELL))); if (a) for (const t of a) set.add(t); a = bigGrid.get(key(Math.floor(x / CB), Math.floor(y / CB), Math.floor(z / CB))); if (a) for (const t of a) set.add(t); };
  return { V, nt, query, cellAt, big, bigCount: big.length, own, meshes };
}

// Note: Sutherland-Hodgman clip of a polygon of [a,b,z] points against one half-space coord*sgn <= lim (or >= for sgn -1 via negation).
function clip(poly, axis, lim, keepBelow) {
  const out = [], inside = (p) => (keepBelow ? p[axis] <= lim : p[axis] >= lim);
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], pi = inside(p), qi = inside(q);
    if (pi) out.push(p);
    if (pi !== qi) { const t = (lim - p[axis]) / (q[axis] - p[axis]); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]); }
  }
  return out;
}
const area2 = (poly) => { let s = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; s += p[0] * q[1] - q[0] * p[1]; } return Math.abs(s) / 2; };

// Note: label frame: centre, right = up x n, up, normal, half sizes (the rectangle in the wall plane).
function frame(sg) { const n = norm(sg.n), u = norm(sg.up), r = norm(cross(u, n)); return { c: sg.pos, n, u, r, hw: sg.w / 2, hh: sg.h / 2 }; }

// Note: props in the slab in front of the label face: z in [Z0, DEPTH], rectangle shrunk by INSET; returns {area, n, zmin} of the clipped triangles.
const Z0 = 0.02, DEPTH = 0.5, INSET = 0.02, MIN_AREA = 0.01;
function propsOverLabel(store, sg) {
  const F = frame(sg), pts = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const z of [0, DEPTH]) pts.push([0, 1, 2].map((a) => F.c[a] + F.r[a] * sx * F.hw + F.u[a] * sy * F.hh + F.n[a] * z));
  const lo = [0, 1, 2].map((a) => Math.min(...pts.map((p) => p[a]))), hi = [0, 1, 2].map((a) => Math.max(...pts.map((p) => p[a])));
  let area = 0, hits = 0, zmin = Infinity; const polys = [];
  for (const t of store.query(lo, hi)) {
    const o = t * 9, poly = [0, 1, 2].map((c) => { const d = [store.V[o + c * 3] - F.c[0], store.V[o + c * 3 + 1] - F.c[1], store.V[o + c * 3 + 2] - F.c[2]]; return [dot(d, F.r), dot(d, F.u), dot(d, F.n)]; });
    let p = clip(poly, 2, Z0, false); if (p.length < 3) continue;
    p = clip(p, 2, DEPTH, true); if (p.length < 3) continue;
    p = clip(p, 0, F.hw - INSET, true); if (p.length < 3) continue;
    p = clip(p, 0, -(F.hw - INSET), false); if (p.length < 3) continue;
    p = clip(p, 1, F.hh - INSET, true); if (p.length < 3) continue;
    p = clip(p, 1, -(F.hh - INSET), false); if (p.length < 3) continue;
    const a = area2(p); if (a < MIN_AREA) continue;
    area += a; hits++; for (const q of p) if (q[2] < zmin) zmin = q[2];
    if (EXPLAIN) polys.push({ a: +a.toFixed(4), mesh: (() => { const m = store.meshes[store.own[t]]; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < m.nv; i++) for (let ax = 0; ax < 3; ax++) { const x = m.pos[i * 3 + ax]; if (x < lo[ax]) lo[ax] = x; if (x > hi[ax]) hi[ax] = x; } const d = [(lo[0] + hi[0]) / 2 - F.c[0], (lo[1] + hi[1]) / 2 - F.c[1], (lo[2] + hi[2]) / 2 - F.c[2]]; return 'mesh#' + store.own[t] + ' ' + m.nv + 'v centre(r,u,n) ' + [dot(d, F.r), dot(d, F.u), dot(d, F.n)].map((x) => x.toFixed(1)) + ' size ' + hi.map((x, i) => (x - lo[i]).toFixed(1)); })(), box: [0, 1, 2].map((ax) => [Math.min(...p.map((q) => q[ax])), Math.max(...p.map((q) => q[ax]))].map((x) => +x.toFixed(3))) });
  }
  return { area, hits, zmin, polys };
}

// Note: ray (segment p->q) against the triangles near it, ignoring everything closer than STOP to the label plane; true when blocked.
function blocked(store, p, q, F, stop) {
  // Note: --mutant=hidden-blind makes every ray free, to prove the hidden-channel self test notices.
  if (MUTANT === 'hidden-blind') return false;
  const d = sub(q, p), L = Math.hypot(...d), cand = new Set();
  // Note: collect triangles from the grid cells along the segment (cell size 4 m, sampled every 1.5 m so no cell is skipped).
  const steps = Math.max(1, Math.ceil(L / 1.5));
  for (let i = 0; i <= steps; i++) { const f = i / steps; store.cellAt(p[0] + d[0] * f, p[1] + d[1] * f, p[2] + d[2] * f, cand); }
  for (const t of cand) {
    const o = t * 9, V = store.V;
    const e1x = V[o + 3] - V[o], e1y = V[o + 4] - V[o + 1], e1z = V[o + 5] - V[o + 2], e2x = V[o + 6] - V[o], e2y = V[o + 7] - V[o + 1], e2z = V[o + 8] - V[o + 2];
    const hx = d[1] * e2z - d[2] * e2y, hy = d[2] * e2x - d[0] * e2z, hz = d[0] * e2y - d[1] * e2x, det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-9) continue;
    const sx = p[0] - V[o], sy = p[1] - V[o + 1], sz = p[2] - V[o + 2], u = (sx * hx + sy * hy + sz * hz) / det; if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det; if (v < 0 || u + v > 1) continue;
    const tt = (e2x * qx + e2y * qy + e2z * qz) / det; if (tt <= 0.001 || tt >= 1) continue;
    // Note: hits within STOP of the label plane are the wall, the board and the text, not an obstruction.
    const hit = [p[0] + d[0] * tt, p[1] + d[1] * tt, p[2] + d[2] * tt];
    if (dot(sub(hit, F.c), F.n) < stop) continue;
    return EXPLAIN ? { t, at: [dot(sub(hit, F.c), F.r), dot(sub(hit, F.c), F.u), dot(sub(hit, F.c), F.n)].map((x) => +x.toFixed(2)), tri: [0, 1, 2].map((c) => { const v = sub([V[o + c * 3], V[o + c * 3 + 1], V[o + c * 3 + 2]], F.c); return [dot(v, F.r), dot(v, F.u), dot(v, F.n)].map((x) => +x.toFixed(1)); }) } : true;
  }
  return false;
}

// Note: eye positions straight in front of the label centre at several distances (facade plates are read from afar) and 1.5 m to either side, 1.65 m above the floor the label stands on; hidden = every eye sees at most 2 of 5 sample points.
// Note: E-032: the near eyes 0.8 and 1.2 m count only for station and console plates (read from the operator spot in front of the cabinet); door, room-glass and room-inside plates need a far eye.
const NEAR_SITES = new Set(MUTANT === 'near-all' ? ['room', 'room-glass', 'room-inside', 'station-role', 'console-role'] : ['station-role', 'console-role']);
const EYE_D = [1.5, 3, 5, 8, 12, 20], EYE_NEAR = [0.8, 1.2], EYE_FAR = [30, 45], EYE_LAT = [0, -1.5, 1.5], EYE_LAT_WIDE = [0, -1.5, 1.5, -4, 4, -8, 8], EYE_H = 1.65, SEEN_MAX = 2;
// Note: returns the best sample count seen from the far eyes and from the near eyes (0 when the site gets none); a plate is hidden when the best of both is at most SEEN_MAX, near-only when only the near eyes see it.
function eyesSee(store, sg) {
  const F = frame(sg), rad = Math.hypot(sg.pos[0], sg.pos[2]), hLab = sg.base - rad, dz = hLab - EYE_H;
  const samples = [[0, 0], [-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]].map(([sx, sy]) => [0, 1, 2].map((a) => F.c[a] + F.r[a] * sx * F.hw + F.u[a] * sy * F.hh + F.n[a] * 0.03));
  const best = { far: 0, near: 0 };
  // Note: from 20 m on the eye also moves 4 and 8 m to either side, so a single bench or tree on the line does not decide it. Boards at least 3 m wide are facade-scale and read from afar, so they also get the far eye distances 30 and 45 m.
  const near = NEAR_SITES.has(sg.site);
  for (const d of (near ? EYE_NEAR : []).concat(EYE_D, sg.w >= 3 ? EYE_FAR : [])) for (const lat of d >= 20 ? EYE_LAT_WIDE : EYE_LAT) {
    const eye = [0, 1, 2].map((a) => F.c[a] + F.n[a] * d - F.u[a] * dz + F.r[a] * lat);
    let vis = 0, why = null; for (const s of samples) { const b = blocked(store, eye, s, F, 0.04); if (!b) vis++; else why = b; }
    if (EXPLAIN && explains(sg) && why && vis <= SEEN_MAX) console.error('HIDDEN ' + sg.label + ' [' + sg.site + '] eye d=' + d + ' vis ' + vis + ' blocker at (r,u,n) ' + JSON.stringify(why.at) + ' tri ' + JSON.stringify(why.tri));
    const k = EYE_NEAR.includes(d) ? 'near' : 'far'; best[k] = Math.max(best[k], vis);
  }
  return best;
}
const hiddenLabel = (store, sg) => { const b = eyesSee(store, sg); return Math.max(b.far, b.near) <= SEEN_MAX; };

// Note: label-vs-label: two labels facing the same way within 30 cm depth whose rectangles intersect.
function labelClashes(signs) {
  const Fs = signs.map(frame), out = [];
  for (let i = 0; i < Fs.length; i++) for (let j = i + 1; j < Fs.length; j++) {
    const A = Fs[i], B = Fs[j], d = sub(B.c, A.c);
    if (dot(A.n, B.n) < 0.9 || Math.abs(dot(d, A.n)) > 0.3) continue;
    const dx = Math.abs(dot(d, A.r)), dy = Math.abs(dot(d, A.u));
    const ox = A.hw + B.hw - dx, oy = A.hh + B.hh - dy;
    if (ox > 0.02 && oy > 0.02) out.push({ a: signs[i], b: signs[j], area: ox * oy });
  }
  return out;
}

const WALL = new Set(['wall', 'board', 'beam']);

// Note: RC16-stillsjudge-4 partial-visibility tier (P5): a panel is legible only if every one of 9 sample points (3 x 3 grid at -0.9, 0, 0.9 of the half sizes, edges included) is seen from a frontal standing eye (1.65 m above the floor, on the panel normal, no lateral offset) at 1.5 m and at 3 m; the P2 rule ("at most 2 of 5 seen from every eye") lets a half-covered plate pass.
// Note: scope = PARTIAL_NAMES (always, plus a coverage failure when one is missing) and, generically, every wall/board/beam panel with site 'panel' (the mountPanel default) at least PARTIAL_MIN_W wide.
const PARTIAL_NAMES = ['CONTAINMENT DP'], PARTIAL_MIN_W = 1.5, PARTIAL_EYES = [1.5, 3], PARTIAL_GRID = [-0.9, 0, 0.9];
const partialScope = (sg) => WALL.has(sg.mount) && (PARTIAL_NAMES.includes(sg.label) || (sg.site === 'panel' && sg.w >= PARTIAL_MIN_W));
function partialSee(store, sg) {
  const F = frame(sg), rad = Math.hypot(sg.pos[0], sg.pos[2]), dz = (sg.base - rad) - EYE_H;
  const samples = []; for (const sy of PARTIAL_GRID) for (const sx of PARTIAL_GRID) samples.push([0, 1, 2].map((a) => F.c[a] + F.r[a] * sx * F.hw + F.u[a] * sy * F.hh + F.n[a] * 0.03));
  return PARTIAL_EYES.map((d) => {
    const eye = [0, 1, 2].map((a) => F.c[a] + F.n[a] * d - F.u[a] * dz);
    let vis = 0, why = null; for (const sm of samples) { const b = MUTANT === 'partial-blind' ? false : blocked(store, eye, sm, F, 0.04); if (!b) vis++; else why = why || b; }
    return { d, vis, total: samples.length, why };
  });
}
// Note: caption rule: the smallest font on the panel canvas, in physical em height (px x width / canvas width), must be at least MIN_EM (0.06 m: about 20 screen px at 3 m on a 1080 p, 60 degree view) and at least 20 canvas px.
const MIN_EM = 0.06, MIN_PX = 20;
function captionOf(pls, sg) {
  const pl = pls.placed.find((q) => Math.hypot(q.pos[0] - sg.pos[0], q.pos[1] - sg.pos[1], q.pos[2] - sg.pos[2]) < 1e-3 && Math.abs(q.width - sg.w) < 1e-6);
  const cr = pl && pls.created.find((c) => c.pn === pl.pn);
  if (!cr) return null;
  const px = cr.rec.map((r) => +((/(\d+(?:\.\d+)?)px/.exec(r.font) || [0, 0])[1])).filter((x) => x > 0);
  if (!px.length) return { n: 0 };
  const m = Math.min(...px);
  return { n: px.length, minPx: m, em: m * pl.width / cr.w };
}
function audit(store, signs, only) {
  const rows = [];
  for (const sg of signs) {
    if (only && !only(sg)) continue;
    const pr = propsOverLabel(store, sg);
    rows.push({ sg, area: pr.area, hits: pr.hits, zmin: pr.zmin, hidden: false });
    if (EXPLAIN && explains(sg) && pr.polys.length) console.error('EXPLAIN ' + sg.label + ' [' + sg.site + '] half ' + (sg.w / 2).toFixed(2) + 'x' + (sg.h / 2).toFixed(2) + ' ' + JSON.stringify(pr.polys.slice(0, 6)));
  }
  return rows;
}

// Note: self test: a deliberately overlapping fixture (a box standing 0.1 m in front of a real label) must be reported by the same audit.
function fixtureProof(store, signs, extraMeshes) {
  const sg = signs.find((s) => WALL.has(s.mount) && s.w > 0.5);
  const F = frame(sg), at = (x, y, z) => [0, 1, 2].map((a) => F.c[a] + F.r[a] * x + F.u[a] * y + F.n[a] * z);
  const corners = []; for (const x of [-0.2, 0.2]) for (const y of [-0.1, 0.1]) for (const z of [0.1, 0.2]) corners.push(at(x, y, z));
  const pos = new Float32Array(corners.length * 3); corners.forEach((c, i) => pos.set(c, i * 3));
  const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]], idx = [];
  for (const q of quads) idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  const fx = { pos, idx: Uint32Array.from(idx), nv: 8, ni: idx.length };
  const s2 = buildStore(extraMeshes.concat([fx]));
  const before = propsOverLabel(store, sg), after = propsOverLabel(s2, sg);
  return { label: sg.label, before: before.area, after: after.area, ok: before.area < MIN_AREA && after.area > 0.01 };
}

// Note: axis-aligned box in the label frame (r, u, n ranges) as a closed mesh.
function boxMesh(F, [x0, x1], [y0, y1], [z0, z1]) {
  const at = (x, y, z) => [0, 1, 2].map((a) => F.c[a] + F.r[a] * x + F.u[a] * y + F.n[a] * z);
  const corners = []; for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) corners.push(at(x, y, z));
  const pos = new Float32Array(corners.length * 3); corners.forEach((c, i) => pos.set(c, i * 3));
  const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]], idx = [];
  for (const q of quads) idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  return { pos, idx: Uint32Array.from(idx), nv: 8, ni: idx.length };
}

// Note: self tests of the hidden channel (rm-F5, E-032) against the load-time scene: (1) a wide slab 0.1 m in front of a visible plate must hide it; (2) a wide slab 0.9 m in front leaves only the 0.8 m eye free: a station plate then passes by the near eye alone, the same plate as a room-inside plate is hidden.
function hiddenFixtures(viewMeshes, signs, viewStore) {
  const out = { slab: null, near: null };
  const cand = signs.filter((s) => WALL.has(s.mount) && s.w > 0.5 && s.w < 3);
  const wide = (F, z0, z1) => boxMesh(F, [-4, 4], [-4, 4], [z0, z1]);
  for (const sg of cand) {
    const F = frame(sg), b0 = eyesSee(viewStore, sg);
    if (Math.max(b0.far, b0.near) <= SEEN_MAX) continue;
    const s1 = buildStore(viewMeshes.concat([wide(F, 0.1, 0.2)]));
    out.slab = { label: sg.label, before: Math.max(b0.far, b0.near), after: Math.max(...Object.values(eyesSee(s1, sg))), ok: hiddenLabel(s1, sg) && !hiddenLabel(viewStore, sg) };
    break;
  }
  // Note: at most 8 candidates (each builds a store); a healthy scene succeeds on the first.
  for (const sg of cand.slice(0, 8)) {
    const F = frame(sg), s2 = buildStore(viewMeshes.concat([wide(F, 0.9, 1.0)]));
    const asStation = eyesSee(s2, Object.assign({}, sg, { site: 'station-role' }));
    if (!(asStation.near > SEEN_MAX && asStation.far <= SEEN_MAX)) continue;
    const asDoor = hiddenLabel(s2, Object.assign({}, sg, { site: 'room-inside' })), asDoorPlate = hiddenLabel(s2, Object.assign({}, sg, { site: 'room' })), stationHidden = hiddenLabel(s2, Object.assign({}, sg, { site: 'station-role' }));
    out.near = { label: sg.label, station: !stationHidden, nearOnly: asStation.near > SEEN_MAX && asStation.far <= SEEN_MAX, roomInside: asDoor, room: asDoorPlate, ok: !stationHidden && asDoor && asDoorPlate };
    break;
  }
  return out;
}

// Note: rm-F4/rm-P1: the placement records of cabinets (OPS.panelControls.stations) and consoles (OPS.ui.terminals) carry wallClear; false (relaxed pass or fallback spot), unknown on a searched placement or no position at all fail.
function placementAudit(H) {
  const rep = { stations: { total: 0, clear: 0, relaxed: 0, fixed: 0, unknown: 0, unplaced: 0 }, consoles: { total: 0, clear: 0, fallback: 0, unknown: 0, unplaced: 0 }, fails: [] };
  const O = H.ops, st = O && O.panelControls && O.panelControls.stations ? O.panelControls.stations() : [], tm = O && O.ui && O.ui.terminals ? O.ui.terminals() : [];
  if (!st.length) rep.fails.push('P0 coverage: no station records (H.ops.panelControls.stations)');
  if (!tm.length) rep.fails.push('P0 coverage: no console records (H.ops.ui.terminals)');
  for (const x of st) {
    const b = rep.stations; b.total++;
    if (!x.placed) { b.unplaced++; rep.fails.push('P4 station ' + x.id + ' is not placed'); }
    else if (x.fixed) b.fixed++;
    else if (x.wallClear === true) b.clear++;
    else if (x.wallClear === false) { b.relaxed++; rep.fails.push('P4 station ' + x.id + ' was placed by the relaxed pass (wallClear false): its cabinet may stand over a wall label'); }
    else { b.unknown++; rep.fails.push('P4 station ' + x.id + ' has no wallClear record'); }
  }
  for (const x of tm) {
    const b = rep.consoles; b.total++;
    if (!x.pos) { b.unplaced++; rep.fails.push('P4 console ' + x.id + ' is not placed'); }
    else if (x.wallClear === true) b.clear++;
    else if (x.wallClear === false) { b.fallback++; rep.fails.push('P4 console ' + x.id + ' stands on the fallback spot (wallClear false): no spot cleared the wall-label rule'); }
    else { b.unknown++; rep.fails.push('P4 console ' + x.id + ' has no wallClear record'); }
  }
  return rep;
}


// Note: labels that are not in H.ring.signs: lift call plates (probe H.levelLifts.signage()) and, per gate and face, the status panel (square, GATE_KIT.panelW) and the gauge dial (diameter 2 x gaugeR); base = ring radius of the floor so the eye height works.
function extraLabels(H) {
  const list = []; let lifts = 0, gates = 0;
  const lf = H.levelLifts;
  if (lf && lf.signage) for (const s of lf.signage()) {
    const car = lf.get(s.lift), bh = car && car.shaft && car.shaft.button ? car.shaft.button.h : 1.1;
    const pos = s.centre, rad = Math.hypot(pos[0], pos[2]);
    list.push({ site: 'lift-call', label: 'lift ' + s.lift + ' ' + s.end + ' call', pos, n: s.normal, up: s.up, w: s.w, h: s.h, mount: 'wall', route: null, wing: 'lifts', base: rad + bh });
    lifts++;
  }
  const kit = H.structure && H.structure.gateKit, C = H.C, geo = H.geo;
  if (kit && C && C.GATE_THETA) C.GATE_THETA.forEach((th, gi) => {
    const f = geo.frameAt(th);
    for (const sg of [-1, 1]) {
      const n = [f.t[0] * sg, 0, f.t[2] * sg];
      const mk = (y, hAbove, off, w, h, label, site) => { const o = geo.cyl(th, y, C.R_FLOOR - hAbove); list.push({ site, label: label + ' gate ' + gi + (sg < 0 ? 'a' : 'b'), pos: [o[0] + f.t[0] * sg * off, o[1], o[2] + f.t[2] * sg * off], n, up: f.up, w, h, mount: 'wall', route: null, wing: 'gates', base: C.R_FLOOR }); gates++; };
      mk(kit.panelY, kit.panelH, 0.43, kit.panel.w, kit.panel.w, 'status panel', 'gate-panel');
      mk(kit.gaugeY, kit.gaugeH, 0.4, 2 * kit.gaugeR, 2 * kit.gaugeR, 'gauge dial', 'gate-gauge');
    }
  });
  return { list, lifts, gates };
}

async function main() {
  const load = RING_ONLY ? loadRing : loadShip;
  // Note: the level lifts (61-level-lifts.js) are initialised too in the full load, so their call plates exist (H.levelLifts.signage()).
  const { H, sandbox } = await load({ modules: RING_ONLY ? undefined : DEFAULT_MODULES.concat(['level-lifts']), log: (m) => { if (!JSON_OUT) console.error('[headless] ' + m); }, patch: (f, src) => {
    // Note: --mutant=resolver-off disables the wall-plate placement rule and the station wall-label pass, to prove this audit notices (expects FAIL with more findings).
    if (MUTANT === 'resolver-off') {
      if (f === '30-ring.js') { if (!src.includes("if (mount === 'wall' && !o.fixed)")) throw new Error('mutant anchor missing in 30-ring.js'); src = src.replace("if (mount === 'wall' && !o.fixed)", "if (false)"); }
      if (f === '95-ops-controls.js') { if (!src.includes('(strict && wallLabelWhy(')) throw new Error('mutant anchor missing in 95-ops-controls.js'); src = src.replace('(strict && wallLabelWhy(', '(false && wallLabelWhy('); }
      if (f === '87-ops-ui.js') { const a = ' && !(small ? wallLabelHit(c, base, 0.42, 0.18, 2.1) : wallLabelHit(c, base, 0.62, 0.3, 2.5))'; if (!src.includes(a)) throw new Error('mutant anchor missing in 87-ops-ui.js'); src = src.replace(a, ''); }
    }
    // Note: --mutant=wallclear-false records the relaxed pass on every searched station (and the fallback on every console): the placement audit must fail.
    if (MUTANT === 'wallclear-false') {
      if (f === '95-ops-controls.js') { if (!src.includes('wallClear: strict')) throw new Error('mutant anchor missing in 95-ops-controls.js'); src = src.replace('wallClear: strict', 'wallClear: false'); }
      if (f === '87-ops-ui.js') { const a = 'wallClear: c.wallClear'; if (!src.includes(a)) throw new Error('mutant anchor missing in 87-ops-ui.js'); src = src.replace(a, 'wallClear: false'); }
    }
    // Note: --mutant=console-fallback makes no console candidate fit, so every console takes the fallback spot of choose(): the audit must fail on it.
    if (MUTANT === 'console-fallback' && f === '87-ops-ui.js') { const a = 'const fits = (c) => '; if (!src.includes(a)) throw new Error('mutant anchor missing in 87-ops-ui.js'); src = src.replace(a, 'const fits = (c) => false && '); }
    // Note: --mutant=no-door-gap puts the cabinet rows back in front of the room doors (the E-032 repair in fCabs), so the room-inside plates are hidden again.
    if (MUTANT === 'no-door-gap' && f === '30-ring.js') { const a = '(bayOf(rm) === null && t >= rm.depth / 2)'; if (!src.includes(a)) throw new Error('mutant anchor missing in 30-ring.js'); src = src.replace(a, '(bayOf(rm) === null && t >= 0)'); }
    // Note: --mutant=dp-font-12 puts the dP gauge captions back to 12 px (RC16-stillsjudge-4): the P6 caption rule must fail.
    if (MUTANT === 'dp-font-12' && f === '30-ring.js') { const a = "ctx.fillStyle = S.dim; ctx.font = `20px ${S.mono}`"; if (!src.includes(a)) throw new Error('mutant anchor missing in 30-ring.js'); src = src.replace(a, "ctx.fillStyle = S.dim; ctx.font = `12px ${S.mono}`"); }
    return f === '37-routes.js' ? src + CAPTURE : src;
  } });
  const cap = sandbox.__cap;
  if (process.argv.includes('--list-panels')) {
    const pls = sandbox.__panels;
    for (const pl of pls.placed) { const cr = pls.created.find((c) => c.pn === pl.pn); const px = cr ? cr.rec.map((r) => +((/(\d+(?:\.\d+)?)px/.exec(r.font) || [0, 0])[1])) : []; console.log(JSON.stringify({ pos: pl.pos.map((x) => +x.toFixed(1)), w: pl.width, cw: cr && cr.w, minpx: px.length ? Math.min(...px) : null, n: px.length, em: px.length ? +(Math.min(...px) * pl.width / cr.w).toFixed(4) : null })); }
    process.exit(0);
  }
  if (!cap || cap.meshes.length < 10) throw new Error('mesh capture failed: ' + (cap && cap.meshes.length));
  const T0 = Date.now(), lap = (m) => { if (!JSON_OUT) console.error('[t+' + ((Date.now() - T0) / 1000).toFixed(1) + ' s] ' + m); };
  // Note: dynamic items (door leaves, lamps) enter with their model matrix as of load time (doors closed).
  const dynMeshes = [], dynBase = [];
  // Note: a dynamic item that travels (translation differs between three clock readings) is swept: its pose is sampled every 0.45 s over 140 s, so a gantry that passes a plate counts as an overlap.
  const bake = (g, M) => { const pos = new Float32Array(g.nv * 3); for (let i = 0; i < g.nv; i++) { const x = g.pos[i * 3], y = g.pos[i * 3 + 1], z = g.pos[i * 3 + 2]; pos[i * 3] = M[0] * x + M[4] * y + M[8] * z + M[12]; pos[i * 3 + 1] = M[1] * x + M[5] * y + M[9] * z + M[13]; pos[i * 3 + 2] = M[2] * x + M[6] * y + M[10] * z + M[14]; } return { pos, idx: g.idx, nv: g.nv, ni: g.ni }; };
  const at = (d, t) => { H.time.real = t; let M = null; try { M = d.getModel(); } catch (e) { M = null; } return M && M.length === 16 ? Array.from(M) : null; };
  let swept = 0, poses = 0;
  for (const d of cap.dyn) {
    const M = at(d, 0); if (!M) continue;
    const b0 = bake(d.g, M); dynMeshes.push(b0); dynBase.push(b0);
    const M1 = at(d, 37.3), M2 = at(d, 91.1);
    const travels = M1 && M2 && (Math.hypot(M1[12] - M[12], M1[13] - M[13], M1[14] - M[14]) > 0.5 || Math.hypot(M2[12] - M[12], M2[13] - M[13], M2[14] - M[14]) > 0.5);
    if (!travels) continue;
    swept++;
    for (let t = 0.45; t < 140; t += 0.45) { const Mt = at(d, t); if (Mt) { dynMeshes.push(bake(d.g, Mt)); poses++; } }
  }
  H.time.real = 0;
  const allMeshes = cap.meshes.concat(dynMeshes);
  const store = buildStore(allMeshes); lap('triangle store ' + store.nt);
  // Note: visibility is judged against the load-time scene (a gantry that passes by does not hide a plate for good); overlaps use the swept store.
  const viewStore = swept ? buildStore(cap.meshes.concat(dynBase)) : store;
  // Note: RR-8 / G18: lift call plates (H.levelLifts.signage) and gate status panels and gauge dials (H.structure.gateKit on both faces of every gate) join the registered labels.
  const extra = extraLabels(H);
  const signs = H.ring.signs.concat(extra.list);
  const notes = [], fails = [];
  notes.push('extra labels: ' + extra.lifts + ' lift call plates, ' + extra.gates + ' gate panels/gauges (' + (extra.gates ? extra.gates / 4 : 0) + ' gates)');
  if ((!RING_ONLY && !extra.lifts) || !extra.gates) fails.push('P0 coverage: lift call plates ' + extra.lifts + ', gate panels/gauges ' + extra.gates + ' (both must be audited; lifts only in the full load)');
  notes.push(cap.meshes.length + ' captured static + ' + dynMeshes.length + ' dynamic meshes (' + swept + ' travelling items swept, ' + poses + ' extra poses), ' + store.nt + ' triangles (' + store.bigCount + ' oversize), ' + signs.length + ' registered labels (' + signs.filter((s) => WALL.has(s.mount)).length + ' wall/board/beam)');
  const rows = audit(store, signs, ALL ? null : (s) => WALL.has(s.mount)); lap('overlap audit');
  const noHidden = process.argv.includes('--no-hidden');
  if (!noHidden) {
    for (const r of rows) { const b = eyesSee(viewStore, r.sg); r.hidden = Math.max(b.far, b.near) <= SEEN_MAX; r.nearOnly = !r.hidden && b.far <= SEEN_MAX; }
    lap('hidden audit');
  }
  const byWing = {};
  for (const r of rows) {
    const w = r.sg.wing || '(outside wings)', b = byWing[w] || (byWing[w] = { labels: 0, overlaps: 0, hidden: 0, labelClash: 0 });
    b.labels++; if (r.area >= MIN_AREA) b.overlaps++; if (r.hidden) b.hidden++;
  }
  const clashes = labelClashes(rows.map((r) => r.sg));
  for (const c of clashes) { const w = c.a.wing || '(outside wings)'; if (byWing[w]) byWing[w].labelClash++; }
  for (const [w, b] of Object.entries(byWing).sort()) notes.push('wing ' + w.padEnd(16) + ' labels ' + String(b.labels).padStart(3) + '  prop overlaps ' + String(b.overlaps).padStart(3) + '  hidden ' + String(b.hidden).padStart(3) + '  label clashes ' + String(b.labelClash).padStart(3));
  const bad = rows.filter((r) => r.area >= MIN_AREA);
  for (const r of bad) fails.push('P1 label "' + r.sg.label + '" [' + r.sg.site + '/' + r.sg.mount + ', wing ' + (r.sg.wing || '-') + '] covered by props: ' + r.hits + ' triangles, area ' + r.area.toFixed(3) + ' m2, nearest z ' + r.zmin.toFixed(2) + ' m at ' + r.sg.pos.map((x) => x.toFixed(1)).join(','));
  for (const r of rows.filter((q) => q.hidden)) fails.push('P2 label "' + r.sg.label + '" [' + r.sg.site + ', wing ' + (r.sg.wing || '-') + '] hidden from every eye position at ' + r.sg.pos.map((x) => x.toFixed(1)).join(','));
  for (const c of clashes) fails.push('P3 labels overlap: "' + c.a.label + '" x "' + c.b.label + '" area ' + c.area.toFixed(3) + ' m2 at ' + c.a.pos.map((x) => x.toFixed(1)).join(','));
  // Note: E-032: plates that pass only through the near eyes (station and console plates at their operator spot; every other class is judged by far eyes alone).
  const nearOnly = rows.filter((r) => r.nearOnly);
  if (!noHidden) {
    const bySite = {}; for (const r of nearOnly) bySite[r.sg.site] = (bySite[r.sg.site] || 0) + 1;
    notes.push('near-eye-only plates: ' + nearOnly.length + ' of ' + rows.length + ' audited (' + (Object.entries(bySite).map(([k, v]) => k + ' ' + v).join(', ') || 'none') + ')' + (nearOnly.length ? ': ' + nearOnly.map((r) => r.sg.label).join(', ') : ''));
    const hf = hiddenFixtures(cap.meshes.concat(dynBase), signs, viewStore);
    notes.push('hidden-channel fixture: ' + (hf.slab ? '"' + hf.slab.label + '" seen ' + hf.slab.before + ' -> behind slab ' + hf.slab.after + (hf.slab.ok ? ' (hidden, detected)' : ' (NOT detected)') : 'no candidate plate'));
    notes.push('near-eye rule fixture: ' + (hf.near ? '"' + hf.near.label + '" station plate ' + (hf.near.station ? 'visible by the near eye' : 'hidden') + ', room-inside copy ' + (hf.near.roomInside ? 'hidden' : 'VISIBLE') + ', room copy ' + (hf.near.room ? 'hidden' : 'VISIBLE') + (hf.near.ok ? ' (rule holds)' : ' (rule BROKEN)') : 'no candidate plate'));
    if (!hf.slab || !hf.slab.ok) fails.push('P0 self test: a slab between the eyes and a visible plate did not hide it (hidden channel blind)');
    if (!hf.near || !hf.near.ok) fails.push('P0 self test: near eyes must clear a station plate but never a door or room-inside plate');
  }
  // Note: P5 partial-visibility tier and caption rule (RC16-stillsjudge-4).
  {
    const pls = sandbox.__panels, scope = signs.filter(partialScope), rep = [];
    for (const nm of PARTIAL_NAMES) if (!scope.some((s) => s.label === nm)) fails.push('P0 coverage: partial-tier panel "' + nm + '" is not registered');
    for (const sg of scope) {
      const eyes = partialSee(viewStore, sg), cp = PARTIAL_NAMES.includes(sg.label) ? captionOf(pls, sg) : null;
      rep.push(sg.label + ' [' + sg.site + '] ' + eyes.map((e) => e.d + ' m ' + e.vis + '/' + e.total).join(', ') + (cp ? ', caption min ' + cp.minPx + ' px = ' + (cp.em * 100).toFixed(1) + ' cm em' : ''));
      for (const e of eyes) if (e.vis < e.total) fails.push('P5 panel "' + sg.label + '" [' + sg.site + ', wing ' + (sg.wing || '-') + '] only ' + e.vis + ' of ' + e.total + ' sample points visible from a frontal eye at ' + e.d + ' m' + (e.why && e.why.at ? ' (first blocker at r,u,n ' + JSON.stringify(e.why.at) + ')' : '') + ' at ' + sg.pos.map((x) => x.toFixed(1)).join(','));
      if (PARTIAL_NAMES.includes(sg.label)) {
        if (!cp || !cp.n) fails.push('P0 coverage: no captions recorded for panel "' + sg.label + '" (H.panel.create capture)');
        else if (cp.em < MIN_EM || cp.minPx < MIN_PX) fails.push('P6 panel "' + sg.label + '" captions too small: smallest font ' + cp.minPx + ' px = ' + (cp.em * 100).toFixed(1) + ' cm em (rule: at least ' + MIN_PX + ' px and ' + (MIN_EM * 100) + ' cm)');
      }
    }
    notes.push('partial tier (frontal eye ' + PARTIAL_EYES.join('/') + ' m, all 9 samples) over ' + scope.length + ' panels: ' + (rep.join('; ') || 'none'));
    // Note: self test: a 6 cm wide rod 0.3 m in front of the first scoped panel (through its centre line) must drop the 9-sample count while the 5-sample P2 rule stays silent.
    const t0 = scope.find((sg) => partialSee(viewStore, sg).every((e) => e.vis === e.total));
    if (!t0) fails.push('P0 self test: no fully visible panel to run the partial-tier fixture on');
    else {
      const F0 = frame(t0), rod = buildStore(cap.meshes.concat(dynBase, [boxMesh(F0, [-0.03, 0.03], [-F0.hh - 0.2, F0.hh + 0.2], [0.3, 0.36])])), seen = partialSee(rod, t0);
      const ok = seen.every((e) => e.vis < e.total) && !hiddenLabel(rod, t0);
      notes.push('partial-tier fixture: "' + t0.label + '" ' + seen.map((e) => e.d + ' m ' + e.vis + '/' + e.total).join(', ') + ' behind a rod (P2 hidden: ' + hiddenLabel(rod, t0) + ')' + (ok ? ' (detected)' : ' (NOT detected)'));
      if (!ok) fails.push('P0 self test: a rod in front of a panel was not detected by the partial tier');
    }
  }
  // Note: rm-F4/rm-P1: the placement records of cabinets and consoles are audited in every run except --ring-only; --all only widens the overlap audit to their post-mounted plates.
  const pa = RING_ONLY ? { stations: 'n/a (--ring-only)', consoles: 'n/a', fails: [] } : placementAudit(H);
  notes.push('stations ' + JSON.stringify(pa.stations) + ' consoles ' + JSON.stringify(pa.consoles));
  for (const f of pa.fails) fails.push(f);
  const fx = fixtureProof(store, signs, allMeshes);
  notes.push('fixture: "' + fx.label + '" clear ' + fx.before.toFixed(4) + ' m2 -> with box ' + fx.after.toFixed(3) + ' m2 ' + (fx.ok ? '(detected)' : '(NOT detected)'));
  if (!fx.ok) fails.push('P0 self test: the deliberately overlapping fixture was not detected');
  const rep = { notes, fails };
  if (JSON_OUT) console.log(JSON.stringify(rep, null, 1));
  else { console.log(notes.join('\n')); for (const f of fails) console.log('FAIL ' + f); console.log(fails.length ? 'FAIL (' + fails.length + ')' : 'PASS'); }
  if (MUTANT) { const hit = fails.find((x) => MUTANT_KILL[MUTANT].test(x)); if (hit) killed('wall-label ' + MUTANT, hit); survived('wall-label ' + MUTANT, fails.length + ' unrelated finding(s)'); }
  process.exit(fails.length ? 1 : 0);
}
main().catch((e) => {
  // Warning: a crash is never a kill; under a mutant it is a broken mutant (exit 2).
  if (MUTANT) broken('wall-label ' + MUTANT, e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e);
  console.error(e); process.exit(2);
});
