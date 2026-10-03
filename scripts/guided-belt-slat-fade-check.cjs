#!/usr/bin/env node
'use strict';
// Note: RC17-belts-slats-1 (RC16-g8-1): belt slats (period 0.5 m) strobe when the slat phase advances >= 0.25 period per frame; the per-unit fade uniform uBeltFd blends the slat grooves to their mean.
// Note: Usage: node scripts/guided-belt-slat-fade-check.cjs [--mutate=<name>].
// Note: Exit 0 = all PASS, 1 = any FAIL; mutant contract (lib/mutate.cjs): killed = exit 1 + MUTANT-KILLED, survived = exit 3, stale anchor / unknown name / crash = exit 2.
// Attention: evidence class is simulation + source inspection: the real source text of 30-ring.js (fade block, updateBeltSkin), 09-render.js and 03-glsl.js is cut out and evaluated in Node; nothing is compiled or drawn.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { runMutant, replaceOnce } = require('./lib/mutate.cjs');

const JS = path.join(__dirname, '../public/endurance/js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8');
const argv = process.argv.slice(2);
const ONE = (argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);

// Note: mutants patch the source text in memory; each must change the text (else exit 2) and must make at least one assertion fail.
const MUTANTS = {
  'fade-ignores-dt': { file: '30-ring.js', from: 'Math.abs(vRel) * dt / SLAT_PERIOD', to: 'Math.abs(vRel) / 30 / SLAT_PERIOD' },
  'fade-always-1': { file: '30-ring.js', from: 'return 1 - k * k * (3 - 2 * k);', to: 'return 1;' },
  'fade-late-threshold': { file: '30-ring.js', from: 'SLAT_FADE_HI = 0.5', to: 'SLAT_FADE_HI = 1.0' },
  'fade-early-threshold': { file: '30-ring.js', from: 'SLAT_FADE_LO = 0.25', to: 'SLAT_FADE_LO = 0.1' },
  'fade-not-monotone': { file: '30-ring.js', from: 'return 1 - k * k * (3 - 2 * k);', to: 'return 1 - Math.abs(Math.sin(k * 7)) * k;' },
  'select-unit-offset': { file: '30-ring.js', from: 'float bfd = ring_pick(${beltSel(\'uBeltFd\')}, bu & 3);', to: 'float bfd = ring_pick(${beltSel(\'uBeltFd\')}, (bu + 1) & 3);' },
  'select-last-unit': { file: '30-ring.js', from: '${beltSel(\'uBeltFd\')}', to: '${beltSel(\'uBeltFd\').replace(\'uBeltFd[\' + (BELT_U.nq - 1) + \']\', \'uBeltFd[\' + (BELT_U.nq - 2) + \']\')}' },
  'select-dynamic-index': { file: '30-ring.js', from: 'float bfd = ring_pick(${beltSel(\'uBeltFd\')}, bu & 3);', to: 'float bfd = ring_pick(uBeltFd[bu >> 2], bu & 3);' },
  'select-wrong-array': { file: '30-ring.js', from: '${beltSel(\'uBeltFd\')}', to: '${beltSel(\'uBeltAmt\')}' },
  'player-speed-ignored': { file: '30-ring.js', from: 'rows[i].dir * v - vp', to: 'rows[i].dir * v' },
  'player-sign-flipped': { file: '30-ring.js', from: 'rows[i].dir * v - vp', to: 'rows[i].dir * v + vp' },
  'dir-ignored': { file: '30-ring.js', from: 'rows[i].dir * v - vp', to: 'v - vp' },
  'nan-fade-unguarded': { file: '30-ring.js', from: 'if (!(a >= 0)) return 1;', to: '' },
  'lane-fade-uninit': { file: '30-ring.js', from: 'amount: null, fade: null, force: null', to: 'amount: null, force: null' },
  'fade-slot-shifted': { file: '30-ring.js', from: 'beltFd[i] = slatFade(', to: 'beltFd[i + 1] = slatFade(' },
  'fade-scales-amount': { file: '30-ring.js', from: 'beltAmt[i] = Math.min(1, v / full);', to: 'beltAmt[i] = Math.min(1, v / full) * slatFade(rows[i].dir * v - vp, dt);' },
  'shader-no-fade-groove': { file: '30-ring.js', from: 'float bgv = mix(0.1, ring_line(sa - bph, 0.5, 0.025, w), bfd)', to: 'float bgv = ring_line(sa - bph, 0.5, 0.025, w)' },
  'shader-wrong-mean': { file: '30-ring.js', from: 'mix(0.04, ring_line(sa - bph + 0.12, 0.5, 0.01, w), bfd)', to: 'mix(0.0, ring_line(sa - bph + 0.12, 0.5, 0.01, w), bfd)' },
  'render-no-upload': { file: '09-render.js', from: 'd.set(env.beltFd, OFF.beltFd)', to: 'd.set(env.beltAmt, OFF.beltFd)' },
  'render-small-ubo': { file: '09-render.js', from: 'UBO_FLOATS = 188 + 12 * BELT_Q', to: 'UBO_FLOATS = 188 + 8 * BELT_Q' },
};

// Note: the body below runs as run(SRC) (not re-indented, to keep the property diff small); it returns the counts and the first failed property.
function run(SRC) {
let failed = 0, passed = 0, firstFail = null;
const T = (name, cond, detail) => {
  if (cond) passed++; else { failed++; if (!firstFail) firstFail = name + ' :: ' + JSON.stringify(detail); }
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail)));
};
// Note: a missing anchor in the real source is a setup error (exit 2), never a failed property.
const die = (msg) => { throw new Error('SETUP ' + msg); };

// Note: real constants (00-namespace.js only: C.BELTS, C.BELT)
const sb = { console, setTimeout, performance, URLSearchParams, location: { search: '', href: 'http://x/' }, navigator: { userAgent: 'node' }, addEventListener() {} };
sb.window = sb; sb.self = sb; vm.createContext(sb);
for (const f of ['app-bootstrap.js', '00-namespace.js']) vm.runInContext(read(f), sb, { filename: f });
const C = sb.H.C, ROWS = C.BELTS, N = ROWS.length, NQ = Math.ceil(N / 4), BELT_U = { n: N, nq: NQ };

// Note: cut the real code out of 30-ring.js
const ring = SRC['30-ring.js'];
const selLine = /\n\s*const beltSel = [^\n]*;\n/.exec(ring);
const blockM = /\/\/ Note: slat-fade:begin\n([\s\S]*?)\/\/ Note: slat-fade:end/.exec(ring);
const updM = /function updateBeltSkin\(dt\) \{[\s\S]*?\n  \}\n/.exec(ring);
if (!selLine || !blockM || !updM) die('anchors missing in 30-ring.js (beltSel line ' + !!selLine + ', slat-fade block ' + !!blockM + ', updateBeltSkin ' + !!updM + ')');
const beltSel = new Function('BELT_U', selLine[0] + '; return beltSel;')(BELT_U);
const F = new Function('beltSel', 'BELT_U', blockM[1] + '; return { SLAT_PERIOD, SLAT_FADE_LO, SLAT_FADE_HI, slatFade, FADE_GLSL };')(beltSel, BELT_U);
const { SLAT_PERIOD, slatFade, FADE_GLSL } = F;
const adv = (vRel, dt) => Math.abs(vRel) * dt / SLAT_PERIOD;

// Note: 1: pure fade: thresholds, monotone, dt, symmetry
T('slat period is 0.5 m (shader and fade agree)', SLAT_PERIOD === 0.5 && /ring_line\(sa - bph, 0\.5, 0\.025, w\)/.test(ring.replace(/float bgv = mix\([\d.]+, /, 'float bgv = ')), SLAT_PERIOD);
T('fade = 1 at 0 relative speed', slatFade(0, 1 / 60) === 1 && slatFade(0, 1 / 30) === 1, [slatFade(0, 1 / 60), slatFade(0, 1 / 30)]);
const edge = [];
for (const dt of [1 / 120, 1 / 60, 1 / 30, 1 / 20]) {
  edge.push(['lo', dt, slatFade(0.25 * SLAT_PERIOD / dt, dt)], ['below lo', dt, slatFade(0.2 * SLAT_PERIOD / dt, dt)], ['hi', dt, slatFade(0.5 * SLAT_PERIOD / dt, dt)], ['above hi', dt, slatFade(0.8 * SLAT_PERIOD / dt, dt)], ['2 periods', dt, slatFade(2 * SLAT_PERIOD / dt, dt)]);
}
T('fade = 1 when the advance per frame is <= 0.25 period (all dt)', edge.filter((e) => e[0] === 'lo' || e[0] === 'below lo').every((e) => e[2] === 1), edge.filter((e) => (e[0] === 'lo' || e[0] === 'below lo') && e[2] !== 1));
T('fade = 0 when the advance per frame is >= 0.5 period (all dt)', edge.filter((e) => e[0] === 'hi' || e[0] === 'above hi' || e[0] === '2 periods').every((e) => e[2] === 0), edge.filter((e) => e[0] !== 'lo' && e[0] !== 'below lo' && e[2] !== 0));
T('fade = 0.5 at the midpoint 0.375 period (smooth blend, not a step)', Math.abs(slatFade(0.375 * SLAT_PERIOD * 60, 1 / 60) - 0.5) < 1e-9, slatFade(0.375 * SLAT_PERIOD * 60, 1 / 60));
let monoBad = null, last = 2;
for (let a = 0; a <= 2.0001 && !monoBad; a += 0.001) { const f = slatFade(a * SLAT_PERIOD * 60, 1 / 60); if (f > last + 1e-12 || f < 0 || f > 1) monoBad = { a, f, last }; last = f; }
T('fade is monotone non-increasing in the advance and stays in [0, 1] (0..2 periods, step 0.001)', !monoBad, monoBad);
let dtBad = null;
for (const v of [3, 8, 14, 16, 22, 30]) { let l = 2; for (const dt of [1 / 240, 1 / 120, 1 / 90, 1 / 60, 1 / 45, 1 / 30, 1 / 20]) { const f = slatFade(v, dt); if (f > l + 1e-12) dtBad = { v, dt, f, l }; l = f; } }
T('fade is non-increasing in dt at every speed', !dtBad, dtBad);
T('fade depends on dt: 8 m/s relative is full-ish at 120 fps and plain at 30 fps', slatFade(8, 1 / 120) === 1 && slatFade(8, 1 / 30) === 0 && slatFade(8, 1 / 60) > 0.9 && slatFade(8, 1 / 60) < 1, [slatFade(8, 1 / 120), slatFade(8, 1 / 60), slatFade(8, 1 / 30)]);
T('fade is symmetric in the sign of the relative speed', [1, 5, 8, 12, 16, 30].every((v) => slatFade(v, 1 / 60) === slatFade(-v, 1 / 60)), null);

// Note: 2: the Review cases: 8 m/s ride, 16 m/s relative, 22 m/s total, 30 and 60 fps
const BELT = C.BELT.speed;
const cases = [
  ['ride own half, 8 m/s (relative 0)', 0, { 30: 1, 60: 1 }],
  ['walk 2.4 m/s on own half (relative 2.4)', 2.4, { 30: 1, 60: 1 }],
  ['opposite half while riding (relative 16)', 2 * BELT, { 30: 0, 60: 0 }],
  ['sprint 22 m/s total vs opposite half (relative 30)', 22 + BELT, { 30: 0, 60: 0 }],
  ['sprint 14 m/s on own belt, relative 14', 14, { 30: 0, 60: 'mid' }],
  ['stand still beside an 8 m/s unit (relative 8)', BELT, { 30: 0, 60: 'mid' }],
];
const table = [];
for (const [name, vr, want] of cases) {
  for (const fps of [30, 60]) {
    const f = slatFade(vr, 1 / fps), a = adv(vr, 1 / fps), w = want[fps];
    table.push({ name, fps, advPerFrame: +a.toFixed(3), fade: +f.toFixed(3) });
    T(name + ' at ' + fps + ' fps: advance ' + a.toFixed(3) + ' period, fade ' + f.toFixed(3), w === 'mid' ? f > 0 && f < 1 : f === w, { want: w, f });
  }
}
T('apparent advance numbers match the Review (1.07 and 2.0 periods per frame at 30 fps)', Math.abs(adv(16, 1 / 30) - 1.0667) < 1e-3 && Math.abs(adv(30, 1 / 30) - 2.0) < 1e-9 && Math.abs(adv(16, 1 / 60) - 0.5333) < 1e-3, [adv(16, 1 / 30), adv(30, 1 / 30)]);

// Note: 3: GLSL select: unrolled, constant indices, equal to the JS fade for every unit
const lineM = /float bfd = ring_pick\(([^;]*), bu & 3\);/.exec(FADE_GLSL);
T('FADE_GLSL is one `float bfd = ring_pick(<select>, bu & 3);` line', !!lineM && FADE_GLSL.trim().split('\n').length === 1, FADE_GLSL);
const selText = lineM ? lineM[1] : '';
const idxs = [...selText.matchAll(/uBeltFd\[([^\]]*)\]/g)].map((m) => m[1]);
T('select reads only uBeltFd, with literal indices 0..' + (NQ - 1) + ' once each (no runtime index, no loop)', lineM && idxs.length === NQ && idxs.every((s, k) => s === String(k)) && !/uBelt(?!Fd)/.test(FADE_GLSL) && !/\bfor\b|\bwhile\b/.test(FADE_GLSL) && !/\[\s*[^\]\d\s][^\]]*\]/.test(FADE_GLSL), { idxs, FADE_GLSL: FADE_GLSL.slice(0, 160) });
const pick = (q, c) => (c === 0 ? q[0] : c === 1 ? q[1] : c === 2 ? q[2] : q[3]);
const bfdOf = lineM ? new Function('bu', 'ring_pick', 'uBeltFd', 'uBeltPh', 'uBeltAmt', 'return ' + FADE_GLSL.trim().replace(/^float bfd = /, '').replace(/;$/, '') + ';') : null;
// Note: decoy arrays with other values, so a select that reads the wrong array evaluates and differs instead of throwing.
const decoy = (k) => Array.from({ length: NQ }, (_, q) => [0.11 * k + q, 0.11 * k + q + 0.25, 0.11 * k + q + 0.5, 0.11 * k + q + 0.75]);
// Note: emulation of the uniform upload: units fill beltFd by flat index i, vec4 slot i >> 2, component i & 3 (same packing as uBeltPh/uBeltAmt).
const vrelOf = (i) => (i < 3 ? 0 : i >= N - 3 ? 20 : 5.7 + i * 0.15);
const flat = new Float32Array(4 * NQ);
for (let i = 0; i < N; i++) flat[i] = slatFade(vrelOf(i), 1 / 45);
const slots = Array.from({ length: NQ }, (_, k) => [flat[4 * k], flat[4 * k + 1], flat[4 * k + 2], flat[4 * k + 3]]);
const selBad = [];
for (let bu = 0; bu < N && bfdOf; bu++) { let g; try { g = bfdOf(bu, pick, slots, decoy(1), decoy(2)); } catch (e) { g = String(e.message); } const want = flat[bu]; if (!Object.is(g, want)) selBad.push({ bu, got: g, want }); }
T('select equals the JS fade for every unit index 0..' + (N - 1) + ' (distinct values per unit)', bfdOf && selBad.length === 0 && new Set(Array.from(flat.slice(0, N), (x) => x.toFixed(6))).size > N / 2, selBad.slice(0, 4));
const sample = Array.from(flat.slice(0, N), (x) => +x.toFixed(2));
T('test data covers full, partial and zero fade', sample.some((x) => x === 1) && sample.some((x) => x === 0) && sample.some((x) => x > 0 && x < 1), sample);

// Note: 4: updateBeltSkin: real code, fake world (player velocity, unit speeds)
// Note: RM19-16: the lane object a step receives starts with the product's own null-initialised keys (read from the real literal), so a key missing there shows as undefined before the first update.
const laneLit = /const lane = \{([^\n]*)\}/.exec(ring);
if (!laneLit) die('anchor missing in 30-ring.js: const lane = {...}');
const laneInit = {};
for (const m of laneLit[1].matchAll(/\b(\w+): null\b/g)) laneInit[m[1]] = null;
function runSkin(units, vp, dt) {
  const rows = ROWS;
  const beltAcc = new Float64Array(4 * NQ), beltPh = new Float32Array(4 * NQ), beltAmt = new Float32Array(4 * NQ), beltFd = new Float32Array(4 * NQ), beltLive = [];
  const lane = Object.assign({}, laneInit), env = {}, fadeBefore = lane.fade;
  const H = { env, player: { pos: [C.R_FLOOR, 0, 0], vel: [0, 0, vp] } };
  // Note: tangent at (R, 0, 0) is +z (th = atan2(z, x), s grows with th), so a +z velocity is +s.
  const geo = { tangent: (p, out) => { const l = Math.hypot(p[0], p[2]); out[0] = -p[2] / l; out[1] = 0; out[2] = p[0] / l; return out; } };
  const v3 = { dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] };
  const beltView = (row) => (units[row.n] > 0 ? { v: units[row.n], on: true } : null);
  const fn = new Function('C', 'rows', 'beltView', 'beltAcc', 'beltPh', 'beltAmt', 'beltFd', 'beltLive', 'H', 'lane', 'slatFade', 'geo', 'v3', 'tgv', updM[0] + '; return updateBeltSkin;');
  const step = fn(C, rows, beltView, beltAcc, beltPh, beltAmt, beltFd, beltLive, H, lane, slatFade, geo, v3, [0, 0, 0]);
  step(dt);
  return { fd: beltFd, am: beltAmt, ph: beltPh, env, lane, fadeBefore };
}
const half0 = ROWS.findIndex((r) => r.dir > 0), half1 = ROWS.findIndex((r) => r.dir < 0);
{
  const u = new Array(N).fill(0); u[half0] = BELT; u[half1] = BELT;
  const r30 = runSkin(u, BELT, 1 / 30), r60 = runSkin(u, BELT, 1 / 60);
  T('player riding +s at 8 m/s: unit moving with him keeps full slats (fade 1), 30 and 60 fps', r30.fd[half0] === 1 && r60.fd[half0] === 1, [r30.fd[half0], r60.fd[half0]]);
  T('player riding +s at 8 m/s: the opposite-dir unit is plain (relative 16 m/s), 30 and 60 fps', r30.fd[half1] === 0 && r60.fd[half1] === 0, [r30.fd[half1], r60.fd[half1]]);
  const stand30 = runSkin(u, 0, 1 / 30), stand60 = runSkin(u, 0, 1 / 60);
  T('standing player: 8 m/s units plain at 30 fps, partly faded at 60 fps (dt matters)', stand30.fd[half0] === 0 && stand60.fd[half0] > 0 && stand60.fd[half0] < 1, [stand30.fd[half0], stand60.fd[half0]]);
  const sprint = runSkin(u, 22, 1 / 60);
  T('sprint 22 m/s total: both halves faded (relative 14 and 30 m/s)', sprint.fd[half0] < 0.2 && sprint.fd[half1] === 0, [sprint.fd[half0], sprint.fd[half1]]);
  T('uploaded fade array is published (env.beltFd and lane.fade), one float per unit slot', r60.env.beltFd === r60.fd && r60.lane.fade === r60.fd && r60.fd.length === 4 * NQ, null);
  T('lane.fade is null (not undefined) on the lane object before the first update, then the published array', r60.fadeBefore === null && r60.lane.fade === r60.fd, { before: r60.fadeBefore === undefined ? 'undefined' : r60.fadeBefore });
  const lowDt = runSkin(u, 0, 1 / 240);
  T('smaller frame time gives a larger fade for the same unit (dt reaches the uniform)', lowDt.fd[half0] > stand60.fd[half0] && stand60.fd[half0] > stand30.fd[half0], [lowDt.fd[half0], stand60.fd[half0], stand30.fd[half0]]);
  // Note: E-041: the fade never touches the skin amount; a stopped unit keeps amount 0 (plain floor), a moving one follows the real speed.
  const slow = new Array(N).fill(0); slow[half0] = 0.5 * BELT; slow[half1] = 0;
  const rs = runSkin(slow, 0, 1 / 60);
  T('E-041: skin amount follows the real speed (half speed -> 1, stopped -> 0), independent of the fade', rs.am[half0] === 1 && rs.am[half1] === 0 && Math.abs(runSkin(Object.assign(new Array(N).fill(0), { [half0]: 0.25 * BELT * 0.5 }), 0, 1 / 60).am[half0] - 0.5) < 1e-6, [rs.am[half0], rs.am[half1]]);
  // Note: RC17 audit F1: a NaN player speed or frame time must never reach the uniform (NaN colour).
  const nanVp = runSkin(u, NaN, 1 / 60), nanDt = runSkin(u, 0, NaN);
  T('NaN player speed or NaN dt leaves every fade slot finite and in 0..1', [nanVp.fd, nanDt.fd].every((f) => Array.from(f).every((x) => Number.isFinite(x) && x >= 0 && x <= 1)) && slatFade(NaN, 1 / 60) === 1 && slatFade(5, NaN) === 1, [Array.from(nanVp.fd).slice(0, 3), Array.from(nanDt.fd).slice(0, 3)]);
  const one = Object.assign(new Array(N).fill(0), { [half0]: BELT });
  const ro = runSkin(one, 0, 1 / 30), rn = runSkin(one, 0, 1 / 240);
  T('E-041: amount identical for plain-faded (30 fps) and full-slat (240 fps) frames', ro.am[half0] === rn.am[half0] && ro.am[half0] === 1 && ro.fd[half0] === 0 && rn.fd[half0] === 1, [ro.am[half0], rn.am[half0], ro.fd[half0], rn.fd[half0]]);
  // Note: every unit slot: a distinct unit speed per unit lands in its own fade slot
  const per = new Array(N).fill(0).map((_, i) => (i % 5 === 0 ? 0 : 0.3 + (i % 7) * 0.6)), rp = runSkin(per, 0, 1 / 60);
  const slotBad = [];
  for (let i = 0; i < N; i++) { const want = per[i] > 0 ? slatFade(ROWS[i].dir * per[i], 1 / 60) : slatFade(0, 1 / 60); if (per[i] > 0 && !Object.is(rp.fd[i], Math.fround(want))) slotBad.push({ i, got: rp.fd[i], want }); }
  T('every moving unit gets its own fade in its own slot (slot i holds the fade of unit i)', slotBad.length === 0 && rp.fd.length === 4 * NQ, slotBad.slice(0, 3));
}

// Note: 5: shader text, Frame UBO layout
const patM = /float bgv = mix\(([\d.]+), ring_line\(sa - bph, ([\d.]+), ([\d.]+), w\), bfd\), bhl = mix\(([\d.]+), ring_line\(sa - bph \+ 0\.12, ([\d.]+), ([\d.]+), w\), bfd\);/.exec(ring);
T('shader: both slat lines blend to their mean by bfd (mean = 2 * halfwidth / period)', !!patM && Math.abs(+patM[1] - 2 * +patM[3] / +patM[2]) < 1e-9 && Math.abs(+patM[4] - 2 * +patM[6] / +patM[5]) < 1e-9 && +patM[2] === SLAT_PERIOD && +patM[5] === SLAT_PERIOD, patM && patM.slice(1));
T('shader: ${FADE_GLSL} sits after the unit lookup (bu) and before the slat lines', /\$\{BELT_IDX_GLSL\}[\s\S]*\$\{FADE_GLSL\}[\s\S]*float bgv = mix\(/.test(ring), null);
const render = SRC['09-render.js'], glsl = SRC['03-glsl.js'];
T('Frame UBO: three belt arrays (12 floats per 4 units) at consecutive offsets, uploaded from env.beltFd', /UBO_FLOATS = 188 \+ 12 \* BELT_Q/.test(render) && /beltAmt: 188 \+ 4 \* BELT_Q, beltFd: 188 \+ 8 \* BELT_Q/.test(render) && /d\.set\(env\.beltFd, OFF\.beltFd\)/.test(render), null);
T('Frame UBO: uBeltFd declared in 03-glsl.js after uBeltAmt with the same size', /vec4 uBeltAmt\[\$\{Math\.max\(1, Math\.ceil\(C\.BELTS\.length \/ 4\)\)\}\];\s*\n\s*vec4 uBeltFd\[\$\{Math\.max\(1, Math\.ceil\(C\.BELTS\.length \/ 4\)\)\}\];/.test(glsl), null);

console.log((failed ? 'FAIL' : 'ALL PASS') + ': ' + passed + ' pass, ' + failed + ' fail' + (ONE ? ' (mutant ' + ONE + ')' : ''));
return { failed, passed, firstFail, table };
}

const loadSrc = () => ({ '30-ring.js': read('30-ring.js'), '09-render.js': read('09-render.js'), '03-glsl.js': read('03-glsl.js') });
if (argv.some((a) => a.startsWith('--mutate='))) {
  // Note: the SRC patch is the whole mutation; replaceOnce makes a stale or duplicated anchor exit 2.
  runMutant(ONE, Object.keys(MUTANTS), () => {
    const SRC = loadSrc(), m = MUTANTS[ONE];
    SRC[m.file] = replaceOnce(SRC[m.file], m.from, m.to, m.file);
    const r = run(SRC);
    return { failed: r.failed, detail: r.firstFail };
  });
} else {
  let r;
  try { r = run(loadSrc()); } catch (e) { console.error(e && e.stack || e); process.exit(2); }
  if (!r.failed) console.log('TABLE ' + JSON.stringify(r.table));
  process.exit(r.failed ? 1 : 0);
}
