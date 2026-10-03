#!/usr/bin/env node
'use strict';
// Note: bxs seam audit (stillsjudge-4 dP plate rod): neighbouring chunks of every bxs()-split box must butt, never overlap; an overlap wedge with coplanar faces shows as a pale line (z-fight).
// Note: usage: node scripts/guided-wall-seam-check.cjs [--mutate=overlap|hexa-no-inward-assert|hexa-no-planar-assert] [--json]; exit 0 PASS, 1 FAIL (or MUTANT-KILLED), 2 broken guard, 3 MUTANT-SURVIVED.
const { loadRing } = require('./lib/ring-headless.cjs');
const { replaceOnce, runMutant } = require('./lib/mutate.cjs');

const MUT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const KNOWN = ['overlap', 'hexa-no-inward-assert', 'hexa-no-planar-assert'];
// Note: tolerances in metres: an overlap deeper than TOL is a defect; coplanar means within COPLANAR of a face plane.
const TOL = 0.001, COPLANAR = 0.0005, PANEL_GROW = 0.3, MIN_SPLIT_CALLS = 50;

// Note: the old flat chunking (pre Thread 019): every chunk end square, so neighbouring ends overlap in a wedge; the mutant edits only the end-x line.
const MITRE = 'const xe = (sg, h) => sg * ((sg < 0 ? k > 0 : k < n - 1) ? (base - h) * tn : l / 2);';
const SQUARE = 'const xe = (sg, h) => sg * (l / 2);';
const HEAD = 'function bxs(mb, s0, s1, y, hy, h0, h1, base';
// Note: recorder: the vertices of one bxs call are split into n equal per-chunk groups (every chunk emits the same vertex count).
const REC = `function bxs(mb, s0, s1, y, hy, h0, h1, base) {
    const n0 = mb.vertexCount, n = Math.max(1, Math.ceil((s1 - s0) / 8 - 1e-6));
    bxs__(mb, s0, s1, y, hy, h0, h1, base);
    if (n > 1) { const per = (mb.vertexCount - n0) / n, ch = []; for (let k = 0; k < n; k++) { const v = []; for (let i = n0 + k * per; i < n0 + (k + 1) * per; i++) v.push(mb.vertexAt(i)); ch.push(v); } (globalThis.__seams = globalThis.__seams || []).push({ s0, s1, y, hy, h0, h1, ch }); }
  }
  function bxs__(mb, s0, s1, y, hy, h0, h1, base`;
const PANEL_CAP = `
;(function () { const pl = globalThis.__seamPanels = []; const pp = H.panel.place; H.panel.place = function (pn, o) { pl.push({ pos: o.pos.slice(), w: o.width || 0, h: o.height || o.width || 0 }); return pp.apply(this, arguments); }; })();`;

// Note: RM19-3 mutants remove one MeshBuilder.hexa assert each; the contract probe below must then fail.
const HEXA_INWARD = "throw new Error('hexa: face ' + f.join(',') + ' faces inward (corner order)');";
const HEXA_PLANAR = "throw new Error('hexa: face ' + f.join(',') + ' is not planar (corner order)');";
function patch(f, src) {
  if (f === '04-material.js') {
    if (MUT === 'hexa-no-inward-assert') src = replaceOnce(src, HEXA_INWARD, 'void 0;', '04-material.js');
    if (MUT === 'hexa-no-planar-assert') src = replaceOnce(src, HEXA_PLANAR, 'void 0;', '04-material.js');
  }
  if (f === '30-ring.js') {
    if (MUT === 'overlap') src = replaceOnce(src, MITRE, SQUARE, '30-ring.js');
    src = replaceOnce(src, HEAD, REC, '30-ring.js');
  }
  // Note: panel capture must exist before the ring init places its panels, so it is appended to the panel module file.
  if (f === '36-screens.js') src += PANEL_CAP;
  return src;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
// Note: the face planes of one chunk, from its per-vertex face normals (outward), deduplicated.
function planes(v) {
  const out = [];
  for (const p of v) {
    const n = [p[3], p[4], p[5]], d = dot(n, p);
    if (!out.some((q) => dot(q.n, n) > 0.99999 && Math.abs(q.d - d) < 1e-4)) out.push({ n, d });
  }
  return out;
}
const corners = (v) => { const out = []; for (const p of v) if (!out.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-4)) out.push([p[0], p[1], p[2]]); return out; };
// Note: depth of point x inside the convex chunk (positive = inside), plus how many planes it lies on.
function inside(pl, x) { let m = Infinity, on = 0; for (const q of pl) { const s = q.d - dot(q.n, x); if (s < m) m = s; if (Math.abs(s) < COPLANAR) on++; } return { depth: m, on }; }
// Note: sample points: convex combinations of the corners (pairs, triples) cover the end faces and the volume near the seam.
function samples(c) {
  const out = c.slice();
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) for (const t of [0.25, 0.5, 0.75]) out.push(c[i].map((x, k) => x + (c[j][k] - x) * t));
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) for (let k = j + 1; k < c.length; k++) out.push(c[i].map((x, a) => (x + c[j][a] + c[k][a]) / 3));
  return out;
}

// Note: MeshBuilder.hexa contract (RM19-1/3): a unit box gives 24 vertices and 12 triangles with outward normals; a wrong corner order, a non-planar face and an inside-out box must throw.
function hexaProbe(H) {
  const box = (x0, x1, h0, h1, z) => [[x0, h0, -z], [x1, h0, -z], [x1, h1, -z], [x0, h1, -z], [x0, h0, z], [x1, h0, z], [x1, h1, z], [x0, h1, z]];
  const throwsFor = (p) => { try { new H.MeshBuilder().hexa(p); return false; } catch (e) { return /^hexa:/.test(e.message); } };
  const good = new H.MeshBuilder().hexa(box(-1, 1, 0, 2, 1));
  let outward = true;
  for (let i = 0; i < good.vertexCount; i++) { const v = good.vertexAt(i); if (v[0] * v[3] + (v[1] - 1) * v[4] + v[2] * v[5] < 0.99) outward = false; }
  const swapped = box(-1, 1, 0, 2, 1); [swapped[1], swapped[3]] = [swapped[3], swapped[1]];
  const warped = box(-1, 1, 0, 2, 1); warped[6] = [1, 2, 1.6];
  const r = { count: good.vertexCount === 24 && good.ni === 36, outward, swapped: throwsFor(swapped), warped: throwsFor(warped), inside: throwsFor(box(-1, 1, 2, 0, 1)) };
  return { failed: Object.keys(r).filter((k) => !r[k]), r };
}

async function analyse() {
  const { sandbox } = await loadRing({ patch, log: (m) => { if (process.env.SEAM_VERBOSE) console.error('[headless] ' + m); } });
  const calls = sandbox.__seams || [], panels = sandbox.__seamPanels || [];
  // Warning: a guard that saw nothing proves nothing (Thread 019 G2 lesson).
  if (calls.length < MIN_SPLIT_CALLS) throw new Error('only ' + calls.length + ' split bxs calls captured (< ' + MIN_SPLIT_CALLS + ')');
  if (!panels.length) throw new Error('no panel placements captured');
  let seams = 0, bad = 0, coplanarBad = 0, worst = [];
  const nearPanel = [];
  for (const c of calls) for (let k = 0; k + 1 < c.ch.length; k++) {
    seams++;
    const A = c.ch[k], B = c.ch[k + 1], pa = planes(A), pb = planes(B), ca = corners(A), cb = corners(B);
    let depth = 0, cop = 0, at = null;
    for (const [P, Q] of [[pa, samples(cb)], [pb, samples(ca)]]) for (const x of Q) { const r = inside(P, x); if (r.depth > depth) { depth = r.depth; at = x; } }
    // Note: coplanar overlap = a point of one chunk's face that lies on a face plane of the other and deep inside its remaining extent.
    for (const [P, Q, PQ] of [[pa, samples(cb), pb], [pb, samples(ca), pa]]) for (const x of Q) { const own = inside(PQ, x); if (Math.abs(own.depth) > COPLANAR) continue; let m = Infinity, on = 0; for (const q of P) { const s = q.d - dot(q.n, x); if (Math.abs(s) < COPLANAR) on++; else if (s < m) m = s; } if (on === 1 && m > TOL) cop++; }
    if (depth <= TOL) continue;
    bad++; if (cop) coplanarBad++;
    const sc = ca.filter((p) => cb.some((q) => Math.hypot(...sub(p, q)) < 0.2)).concat(cb.filter((p) => ca.some((q) => Math.hypot(...sub(p, q)) < 0.2)));
    const seamPt = (sc.length ? sc : [at]).reduce((s, p) => s.map((x, i) => x + p[i] / (sc.length || 1)), [0, 0, 0]);
    const rec = { s: +((c.s0 + (c.s1 - c.s0) * (k + 1) / c.ch.length)).toFixed(2), y: +c.y.toFixed(2), h: [c.h0, c.h1].map((x) => +x.toFixed(2)), depth: +depth.toFixed(4), coplanar: cop };
    worst.push(rec);
    for (const p of panels) {
      const r = Math.max(p.w, p.h) / 2 + PANEL_GROW, d = Math.hypot(...sub(seamPt, p.pos));
      if (d < r + (c.h1 - c.h0) / 2) nearPanel.push(Object.assign({ panel: p.pos.map((x) => +x.toFixed(1)), pw: p.w, dist: +d.toFixed(2) }, rec));
    }
  }
  worst.sort((a, b) => b.depth - a.depth);
  const hexa = hexaProbe(sandbox.H);
  return { hexa, calls: calls.length, seams, bad, coplanarBad, nearPanel, worst, panels: panels.length };
}

function report(r) {
  const { calls, seams, bad, coplanarBad, nearPanel, worst, panels } = r;
  console.log('MeshBuilder.hexa contract failures: ' + (r.hexa.failed.length ? r.hexa.failed.join(',') : 'none'));
  // Note: nearPanel and coplanarBad are diagnostics only (RM19-8); the verdict is `bad > 0`.
  const lines = [];
  lines.push('bxs split calls ' + calls + ', seams ' + seams + ', panels ' + panels);
  lines.push('overlapping seams (depth > ' + TOL + ' m): ' + bad + ' (with coplanar face overlap: ' + coplanarBad + ')');
  for (const w of worst.slice(0, 8)) lines.push('  seam s ' + w.s + ' y ' + w.y + ' h ' + w.h.join('..') + ': overlap ' + (w.depth * 100).toFixed(2) + ' cm, coplanar samples ' + w.coplanar);
  lines.push('diagnostic, overlapping seams near a mounted panel (grown ' + PANEL_GROW + ' m): ' + nearPanel.length);
  for (const w of nearPanel.slice(0, 8)) lines.push('  seam s ' + w.s + ' y ' + w.y + ' h ' + w.h.join('..') + ' overlap ' + (w.depth * 100).toFixed(2) + ' cm, panel at ' + w.panel.join(',') + ' w ' + w.pw + ' (' + w.dist + ' m)');
  if (process.argv.includes('--json')) console.log(JSON.stringify({ calls, seams, bad, coplanarBad, nearPanel: nearPanel.length, worst: worst.slice(0, 20) }));
  else for (const l of lines) console.log(l);
}

async function main() {
  const r = await analyse();
  report(r);
  const fail = r.bad > 0 || r.hexa.failed.length > 0;
  console.log(fail ? 'FAIL: ' + r.bad + ' bxs seams overlap, hexa failures ' + r.hexa.failed.join(',') : 'PASS: all ' + r.seams + ' bxs seams butt (no overlap > ' + TOL + ' m)');
  process.exit(fail ? 1 : 0);
}
if (MUT) runMutant(MUT, KNOWN, async () => { const r = await analyse(); report(r); return { failed: r.bad > 0 || r.hexa.failed.length > 0, detail: 'hexa ' + r.hexa.failed.join(',') + '; ' + r.bad + ' overlapping seams' + (r.worst[0] ? ', worst ' + (r.worst[0].depth * 100).toFixed(2) + ' cm' : '') }; });
else main().catch((e) => { console.error('BROKEN: ' + (e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e)); process.exit(2); });
