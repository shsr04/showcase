#!/usr/bin/env node
'use strict';
// Note: V-059 (C-022): a vertex whose clip w is exactly 0 (eye on its view plane, e.g. a hall-centre pose y 0 on a slab grid row) is drawn as a huge wrong polygon with a triangular hole by the rasterizer.
// Note: rule = the shared vertex helper toClip (03-glsl.js DEPTH_VS) moves |w| < E to -E, and every world-space gl_Position goes through toClip, so no shader bypasses the guard.
// Note: evidence class Source inspected + Simulation verified (float32 port of the guard); the rendered proof is ledger thread-020 stills w4-V-059-*.
// Note: usage: node scripts/guided-clip-w-check.cjs [--mutate=noguard|narrow|t020|wide|bypass|__list__]; exit 0 PASS, 1 FAIL (or MUTANT-KILLED), 2 broken, 3 MUTANT-SURVIVED.
const fs = require('fs');
const path = require('path');
const { replaceOnce, runMutant } = require('./lib/mutate.cjs');

const MUT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const KNOWN = ['noguard', 'narrow', 't020', 'wide', 'bypass'];
const JS = path.join(__dirname, '..', 'public', 'endurance', 'js');
const GUARD = '  if (abs(c.w) < 5e-3) c.w = -5e-3;\n';
// Note: MIN_EPS = the least guard that clears the Switchgear vestibule wedge in SwiftShader (V-051/RC20-rc-5: 1e-3 leaves it, 5e-3 removes it); MAX_EPS keeps the moved vertex far inside the 5 cm near plane.
const MIN_EPS = 5e-3, MAX_EPS = 1e-2;
const MAT_LINE = 'gl_Position = toClip(wp.xyz - uCamPos.xyz);';
// Note: screen-space positions (full-screen quads) and the constant off-screen discard (w 1) are allowed; everything else must call toClip.
const SCREEN_OK = [/toClip\(/, /vec4\(\s*p\s*\*\s*2\.0\s*-\s*1\.0/, /farClipZ\(\)/, /gl_Position = vec4\(2\.0, 2\.0, 2\.0, 1\.0\);/];

function sources() {
  const out = {};
  for (const f of fs.readdirSync(JS).filter((x) => x.endsWith('.js'))) {
    let src = fs.readFileSync(path.join(JS, f), 'utf8');
    if (MUT === 'noguard' && f === '03-glsl.js') src = replaceOnce(src, GUARD, '', f);
    if (MUT === 'narrow' && f === '03-glsl.js') src = replaceOnce(src, GUARD, '  if (abs(c.w) < 1e-5) c.w = -1e-5;\n', f);
    // Note: t020 = the Thread 020 guard that left the Switchgear wedge; wide = a guard that reaches the near plane.
    if (MUT === 't020' && f === '03-glsl.js') src = replaceOnce(src, GUARD, '  if (abs(c.w) < 1e-3) c.w = -1e-3;\n', f);
    if (MUT === 'wide' && f === '03-glsl.js') src = replaceOnce(src, GUARD, '  if (abs(c.w) < 5e-2) c.w = -5e-2;\n', f);
    if (MUT === 'bypass' && f === '04-material.js') src = replaceOnce(src, MAT_LINE, 'gl_Position = uViewProj * vec4(wp.xyz - uCamPos.xyz, 1.0);', f);
    out[f] = src;
  }
  return out;
}

function evaluate() {
  const src = sources(), fails = [];
  // Note: P1 the guard sits in toClip between the projection and the return.
  const glsl = src['03-glsl.js'];
  const m = /vec4 toClip\(vec3 rel\) \{([\s\S]*?)\n\}/.exec(glsl || '');
  if (!m) throw new Error('toClip not found in 03-glsl.js');
  const body = m[1], g = /if \(abs\(c\.w\) < ([0-9.eE+-]+)\) c\.w = (-?[0-9.eE+-]+);/.exec(body);
  const iProj = body.indexOf('uViewProj'), iRet = body.indexOf('return c;');
  let E = 0, W = 0;
  if (!g) fails.push('P1 toClip has no |w| guard');
  else {
    E = Number(g[1]); W = Number(g[2]);
    if (!(E >= MIN_EPS)) fails.push('P1 guard epsilon ' + g[1] + ' < ' + MIN_EPS);
    if (!(E <= MAX_EPS && Math.abs(W) <= MAX_EPS)) fails.push('P1 guard epsilon ' + g[1] + ' > ' + MAX_EPS + ' (too close to the near plane)');
    if (!(W < 0 && Math.abs(W) >= E)) fails.push('P1 guard must move w behind the eye by >= epsilon (got ' + g[2] + ')');
    if (!(body.indexOf(g[0]) > iProj && body.indexOf(g[0]) < iRet)) fails.push('P1 guard is not between the projection and the return');
  }
  // Note: P2 no world-space gl_Position bypasses toClip.
  let n = 0;
  for (const [f, s] of Object.entries(src)) {
    s.split('\n').forEach((line, i) => {
      if (!/gl_Position\s*=/.test(line)) return;
      n++;
      if (!SCREEN_OK.some((re) => re.test(line))) fails.push('P2 ' + f + ':' + (i + 1) + ' gl_Position without toClip: ' + line.trim().slice(0, 90));
    });
  }
  if (n < 2) throw new Error('P2 found only ' + n + ' gl_Position lines');
  // Note: P3 float32 port: Spares hall pose (eye y 0, yaw +90 so forward = +y) against the slab row y 0 gives w exactly 0; after the guard |w| >= E.
  const f = Math.fround, guard = (w) => (g && Math.abs(w) < E ? W : w);
  const rel = [f(1466.9 - 1465.738), f(0 - 0), f(-830.2 + 828.832)], fwd = [0, 1, 0];
  const w = f(-(rel[0] * -fwd[0] + rel[1] * -fwd[1] + rel[2] * -fwd[2]));
  if (w !== 0) throw new Error('P3 RED case lost: w ' + w);
  for (const x of [w, 1e-9, -1e-9, 1.149e-5, 2e-4, -2e-4, 1.5e-3, -4e-3]) if (!(Math.abs(guard(x)) >= MIN_EPS && guard(x) < 0)) fails.push('P3 w ' + x + ' stays at ' + guard(x));
  for (const x of [0.05, 3, -2]) if (guard(x) !== x) fails.push('P3 guard changes a regular w ' + x);
  return { fails, n, E, W };
}

if (MUT) runMutant(MUT, KNOWN, async () => { const r = evaluate(); return { failed: r.fails.length, detail: r.fails.join('; ') }; });
else {
  let r;
  try { r = evaluate(); } catch (e) { console.error('BROKEN ' + e.message); process.exit(2); }
  for (const x of r.fails) console.log('FAIL ' + x);
  if (r.fails.length) { console.log('FAIL: ' + r.fails.length + ' clip-w defects'); process.exit(1); }
  console.log('PASS clip-w guard (epsilon ' + r.E + ', w -> ' + r.W + '); ' + r.n + ' gl_Position lines all via toClip or screen space');
}
