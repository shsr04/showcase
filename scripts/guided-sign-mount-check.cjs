#!/usr/bin/env node
'use strict';
// Note: G22.6/V-061 (C-010 AC7, C-022): every stacked or hanging sign (mount post, hang, free, board, beam) is carried by a visible registered support (post, rod, frame, bracket, board, beam, fascia) that touches each of its plates.
// Note: evidence class Simulation verified (Node, headless ship with ops-fx stations, real sign and support registries); no browser. Built-in mutants prove each detector can fail.
// Note: Usage: node scripts/guided-sign-mount-check.cjs [--mutate=no-frame|short-post|thin-rod|no-board-posts|bare-lift|post-front|bracket-front]   (exit 1 on failure; a mutant must exit 1 with MUTANT-KILLED)
const { loadShip, DEFAULT_MODULES } = require('./lib/ship-headless.cjs');
const { replaceOnce, checkName, killed, survived } = require('./lib/mutate.cjs');

const MUTANT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
// Note: CARRIED = mounts that need a support; VISIBLE = least half-thickness of a support (m); REACH = lateral slack beyond the plate edge and depth range behind it (m).
const CARRIED = new Set(['post', 'hang', 'free', 'board', 'beam']);
const VISIBLE = 0.015, REACH = 0.06, DEPTH = 0.35, TOUCH = 0.02;
// Note: kinds that stand behind the plate need a real overlap; rods (from above) and fascias (from below) only need to touch its edge.
const EDGE_KINDS = new Set(['rod', 'fascia']);
// Note: kinds that stand behind a plate's face area (S5); frames, boards and beams are backings by design.
const FRONT_KINDS = new Set(['post', 'bracket']);

const MUTANTS = {
  // Note: no-frame: the station/console stack frame is not registered (and not drawn): the upper lines lose their carrier where posts are hidden.
  'no-frame': ['30-ring.js', "    supportAdd({ owner, s, y, base, h0: lo - FRAME_M, h1: hi + FRAME_M, hw: w / 2 + FRAME_M, kind: 'frame' });", ''],
  // Note: short-post: the station posts end at the lowest plate again (the pre-G22.6 state) and the frame is gone.
  'short-post': ['30-ring.js', 'const h1 = fit[0].h + 5.5 * fit[0].px, wv', 'const h1 = fit[ls.length - 1].h - 5.5 * fit[ls.length - 1].px + 0.01 + 0 * fit[0].h, wv'],
  // Note: thin-rod: hanging blade rods back to 1.2 cm.
  'thin-rod': ['30-ring.js', "cy(mb, rs, ry, 0.015, hC + px * 5.5, 3.0, 6, base); supportAdd({ owner: 'hang:' + label, s: rs, y: ry, base, h0: hC + px * 5.5, h1: 3.0, hw: 0.015, kind: 'rod' });", "cy(mb, rs, ry, 0.006, hC + px * 5.5, 3.0, 6, base); supportAdd({ owner: 'hang:' + label, s: rs, y: ry, base, h0: hC + px * 5.5, h1: 3.0, hw: 0.006, kind: 'rod' });"],
  // Note: no-board-posts: route boards lose their registered posts.
  // Note: bare-lift: the level lift sign drawn as bare text on the shaft wall again (V-061).
  // Note: post-front: station posts back at 2 cm behind the plate origin, through the 3 cm boards (the first G22.6 draft).
  'post-front': ['30-ring.js', '    const pb = POST_BEHIND(0.03);', '    const pb = 0.02;'],
  // Note: bracket-front: exit-board brackets back at U(-9.42), front face on the plate origin (in front of the board).
  'bracket-front': ['30-ring.js', '        const bk = bs - (0.005 + po.depth + 0.05);', '        const bk = U(-9.42);'],
  'bare-lift': ['30-ring.js', "    sign(mb, U(SH.uFront0 - 0.02), yc, 2.62, 't-', 'LIFT ↑ RING DECK', 0.035, undefined, undefined, FR, undefined, LIFT_SIGN);", "    text(mb, 'LIFT ↑ RING DECK', plateM(U(SH.uFront0 - 0.02), yc, 2.45, 't-', FR), 0.035);"],
  'no-board-posts': ['37-routes.js', "      for (const e of [-1, 1]) K.supportLocal('spoke-board:' + b.key,", "      for (const e of []) K.supportLocal('spoke-board:' + b.key,"],
};

// Note: S4 (V-061): wall-facing text that names a way (LIFT, STAIRS, EXIT) sits on a sign board; the check records every text() call in memory.
const WAYFIND = /\b(LIFT|LIFTS|STAIRS|EXIT)\b/;
const TXT_AT = '    floorTextRec(str, M, w, 7 * px * ys, align);\n';
const TXT_REC = TXT_AT + '    (globalThis.__TXT = globalThis.__TXT || []).push({ str, p: [M[12], M[13], M[14]], n: [M[8], M[9], M[10]] });\n';

function evaluate(H, texts) {
  const geo = H.geo, R = H.C.R_FLOOR, signs = H.ring.signs, sup = H.ring.platePosts || [];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // Note: support centre point at a height above its floor, in world coordinates.
  const at = (p, hgt) => geo.cyl(p.s / R, p.y, p.base - hgt);
  const res = { unsupported: [], thin: [], through: [], counts: { signs: 0, supports: sup.length } };
  const byKind = {};
  for (const g of signs) {
    if (!CARRIED.has(g.mount) || g.desk) continue;
    res.counts.signs++;
    byKind[g.site + '/' + g.mount] = (byKind[g.site + '/' + g.mount] || 0) + 1;
    const base = g.base, hc = base - geo.rho(g.pos), lo = hc - g.h / 2, hi = hc + g.h / 2, x = [g.up[1] * g.n[2] - g.up[2] * g.n[1], g.up[2] * g.n[0] - g.up[0] * g.n[2], g.up[0] * g.n[1] - g.up[1] * g.n[0]];
    let carried = null, thin = null;
    // Note: S5: no post or bracket behind a plate's face area crosses the board front plane (5 mm behind the plate origin), so none shows through the lettering.
    for (const p of sup) {
      if (!FRONT_KINDS.has(p.kind) || Math.abs(p.base - base) > 0.5) continue;
      const q = at(p, hc), d = [q[0] - g.pos[0], q[1] - g.pos[1], q[2] - g.pos[2]];
      if (Math.abs(dot(d, x)) > g.w / 2 - 0.01 || Math.min(hi, p.h1) - Math.max(lo, p.h0) < 0.01) continue;
      const dep = -dot(d, g.n), hd = p.hd || p.hw || 0;
      if (dep - hd < 0.005 - 1e-4 && dep + hd > 0.005) { res.through.push({ site: g.site, label: String(g.label).slice(0, 30), owner: p.owner, theta: +(geo.theta(g.pos) * 180 / Math.PI).toFixed(2), front: +(dep - hd).toFixed(3) }); break; }
    }
    for (const p of sup) {
      if (Math.abs(p.base - base) > 0.5) continue;
      const q = at(p, hc), d = [q[0] - g.pos[0], q[1] - g.pos[1], q[2] - g.pos[2]];
      if (Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]) > g.w + 8) continue;
      const lat = Math.abs(dot(d, x)) - (p.hw || 0), dep = -dot(d, g.n);
      if (lat > g.w / 2 + REACH || dep < -0.02 || dep > DEPTH) continue;
      const ov = Math.min(hi, p.h1) - Math.max(lo, p.h0), need = EDGE_KINDS.has(p.kind) ? -TOUCH : Math.min(0.05, 0.3 * (hi - lo));
      if (ov < need) continue;
      if ((p.hw || 0) + 1e-9 < VISIBLE) { thin = thin || p; continue; }
      carried = p; break;
    }
    if (!carried) (thin ? res.thin : res.unsupported).push({ site: g.site, mount: g.mount, label: String(g.label).slice(0, 40), theta: +(geo.theta(g.pos) * 180 / Math.PI).toFixed(2), h: [+lo.toFixed(2), +hi.toFixed(2)], thin: thin ? thin.hw : undefined });
  }
  res.byKind = byKind;
  // Note: S3: a stack frame is itself carried by a visible non-frame support of the same owner whose height range meets it (no floating frame).
  res.floatingFrames = sup.filter((f) => f.kind === 'frame' && !sup.some((p) => p !== f && p.owner === f.owner && p.kind !== 'frame' && (p.hw || 0) + 1e-9 >= VISIBLE && Math.min(f.h1, p.h1) - Math.max(f.h0, p.h0) > -TOUCH))
    .map((f) => ({ owner: f.owner, theta: +(f.s / R * 180 / Math.PI).toFixed(2), h: [+f.h0.toFixed(2), +f.h1.toFixed(2)] }));
  res.counts.frames = sup.filter((f) => f.kind === 'frame').length;
  res.bare = [];
  let way = 0;
  for (const t of texts) {
    if (!WAYFIND.test(t.str)) continue;
    const rl = Math.hypot(t.p[0], t.p[2]);
    if (Math.abs((t.n[0] * t.p[0] + t.n[2] * t.p[2]) / rl) > 0.7) continue;
    way++;
    const on = signs.some((g) => { const d = [t.p[0] - g.pos[0], t.p[1] - g.pos[1], t.p[2] - g.pos[2]]; return Math.abs(dot(d, g.n)) < 0.03 && Math.hypot(d[0], d[1], d[2]) < g.w / 2 + 0.05; });
    if (!on) res.bare.push({ str: t.str, theta: +(geo.theta(t.p) * 180 / Math.PI).toFixed(2) });
  }
  res.counts.wayTexts = way;
  return res;
}

(async () => {
  let patchErr = null;
  const patch = (f, src) => {
    try {
      if (f === '30-ring.js') src = replaceOnce(src, TXT_AT, TXT_REC, f);
      const m = MUTANT && MUTANTS[MUTANT];
      return m && m[0] === f ? replaceOnce(src, m[1], m[2], f) : src;
    } catch (e) { patchErr = e; return src; }
  };
  if (MUTANT) checkName(MUTANT, Object.keys(MUTANTS));
  const { H, sandbox } = await loadShip({ log: () => {}, patch, modules: DEFAULT_MODULES.concat(['ops-fx']) });
  if (patchErr) throw patchErr;
  const r = evaluate(H, (sandbox && sandbox.__TXT) || []);
  if (!r.counts.wayTexts) throw new Error('S4 recorded no wayfinding texts (instrumentation broken)');
  const bad = r.unsupported.length + r.thin.length + r.floatingFrames.length + r.bare.length + r.through.length;
  if (MUTANT) {
    if (!bad) survived(MUTANT);
    killed(MUTANT, 'unsupported ' + r.unsupported.length + ' thin ' + r.thin.length + ' floatingFrames ' + r.floatingFrames.length + ' bare ' + r.bare.length + ' through ' + r.through.length);
  }
  console.log('counts ' + JSON.stringify(r.counts) + ' ' + JSON.stringify(r.byKind));
  console.log((r.unsupported.length ? 'FAIL' : 'PASS') + ' S1 every stacked/hanging plate touches a registered support' + (r.unsupported.length ? ' :: ' + r.unsupported.length + ' ' + JSON.stringify(r.unsupported.slice(0, 12)) : ''));
  console.log((r.thin.length ? 'FAIL' : 'PASS') + ' S2 the support is visible (half-thickness >= ' + VISIBLE + ' m)' + (r.thin.length ? ' :: ' + r.thin.length + ' ' + JSON.stringify(r.thin.slice(0, 8)) : ''));
  console.log((r.floatingFrames.length ? 'FAIL' : 'PASS') + ' S3 every stack frame is carried by a visible post/bracket of its owner' + (r.floatingFrames.length ? ' :: ' + r.floatingFrames.length + ' ' + JSON.stringify(r.floatingFrames.slice(0, 8)) : ''));
  console.log((r.bare.length ? 'FAIL' : 'PASS') + ' S4 wall text naming a way (LIFT/STAIRS/EXIT) sits on a sign board (' + r.counts.wayTexts + ')' + (r.bare.length ? ' :: ' + r.bare.length + ' ' + JSON.stringify(r.bare.slice(0, 8)) : ''));
  console.log((r.through.length ? 'FAIL' : 'PASS') + ' S5 no post or bracket stands through a plate board' + (r.through.length ? ' :: ' + r.through.length + ' ' + JSON.stringify(r.through.slice(0, 8)) : ''));
  console.log(bad ? 'FAIL guided-sign-mount-check' : 'PASS guided-sign-mount-check');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
