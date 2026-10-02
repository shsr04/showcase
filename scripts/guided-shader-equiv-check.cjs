#!/usr/bin/env node
'use strict';
// Note: RC17-shader-1 equivalence check: the constant-index select form of areaLight (03-glsl.js) must read the same uAreaLight component as the reference uAreaLight[i >> 2][i & 3] for every area index.
// Note: the GLSL function text is taken from the real source, checked statically (constant indices only, inside the declared array), then emulated in JS (GLSL select syntax is valid JS for this subset).
// Note: evidence class: Source inspected plus emulation (Node only, no GPU, no compile).
// Note: Usage: node scripts/guided-shader-equiv-check.cjs [--mutate=NAME] [--self-test]   exit 0 = equivalent, 1 = violation, 2 = crash; mutant contract (lib/mutate.cjs): killed = exit 1 + MUTANT-KILLED, survived = 3, stale anchor / unknown name / crash = 2
const fs = require('node:fs');
const path = require('node:path');
const { runMutant, replaceOnce } = require('./lib/mutate.cjs');

const FILE = path.join(__dirname, '..', 'public', 'endurance', 'js', '03-glsl.js');
const argv = process.argv.slice(2);
const MUTATE = (argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const MUTATING = argv.some((a) => a.startsWith('--mutate='));

function matchBracket(s, open, o, c) { let d = 0; for (let k = o; k < s.length; k++) { if (s[k] === open) d++; else if (s[k] === c) { d--; if (d === 0) return k; } } return -1; }
function extractFn(src, name) {
  const m = new RegExp('\\bfloat\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{').exec(src);
  if (!m) throw new Error('function ' + name + ' not found');
  const o = src.indexOf('{', m.index), e = matchBracket(src, '{', o, '}');
  return src.slice(o + 1, e).replace(/\/\/[^\n]*/g, '');
}

// Note: returns a list of failure strings (empty = equivalent).
function check(src) {
  const fails = [];
  const decl = /\bvec4\s+uAreaLight\s*\[\s*(\d+)\s*\]/.exec(src);
  if (!decl) return ['uAreaLight declaration not found'];
  const size = +decl[1];
  const body = extractFn(src, 'areaLight');
  // Note: static: every uAreaLight index in areaLight is a literal inside the declared array (no runtime index)
  const idxs = [...body.matchAll(/\buAreaLight\s*\[([^\]]*)\]/g)].map((m) => m[1].trim());
  if (!idxs.length) fails.push('areaLight reads no uAreaLight element');
  for (const ix of idxs) {
    if (!/^\d+$/.test(ix)) fails.push('uAreaLight[' + ix + '] is not a constant index (runtime uniform-array index, ANGLE/D3D11 rule)');
    else if (+ix >= size) fails.push('uAreaLight[' + ix + '] is outside the declared array of ' + size);
  }
  // Note: emulation: whitelist tokens, transpile the GLSL subset to JS
  const allowed = /^(int|vec4|float|return|if|i|q|c|p|uAreaLight|areaIndex|[xyzw]|\d+(\.\d+)?)$/;
  const bad = (body.match(/[A-Za-z_]\w*/g) || []).filter((t) => !allowed.test(t));
  if (bad.length) throw new Error('areaLight uses tokens the emulation does not cover: ' + [...new Set(bad)].join(', '));
  const js = body
    .replace(/\bareaIndex\s*\(\s*p\s*\)/g, '__i')
    .replace(/\b(?:int|vec4|float)\s+(\w+)\s*=/g, 'let $1 =')
    .replace(/\bq\.([xyzw])\b/g, (_, k) => 'q[' + 'xyzw'.indexOf(k) + ']');
  let fn;
  // Warning: an emulation that cannot run is a setup error (exit 2), never a failed property.
  try { fn = new Function('uAreaLight', '__i', js); } catch (e) { throw new Error('emulation transpile failed: ' + e.message); }
  const U = Array.from({ length: size }, (_, k) => [0, 1, 2, 3].map((j) => 100 * k + j + 1));
  let n = 0;
  for (let i = -1; i < 4 * size; i++) {
    const want = i < 0 ? 1.0 : U[i >> 2][i & 3];
    let got;
    try { got = fn(U, i); } catch (e) { got = 'throws ' + e.message; }
    n++;
    if (got !== want) fails.push('areaLight(i=' + i + ') = ' + got + ', reference uAreaLight[' + (i >> 2) + '][' + (i & 3) + '] = ' + want);
  }
  check.cases = n;
  return fails;
}

// Note: each mutant rewrites the real source text in memory; a rewrite that changes nothing is a crash (the mutant would be vacuous).
const MUT = {
  'runtime-index': ['vec4 q = i < 4 ? uAreaLight[0] : i < 8 ? uAreaLight[1] : i < 12 ? uAreaLight[2] : uAreaLight[3];', 'vec4 q = uAreaLight[i >> 2];'],
  'wrong-index-mid': ['i < 8 ? uAreaLight[1]', 'i < 8 ? uAreaLight[2]'],
  'wrong-index-last': [': uAreaLight[3];', ': uAreaLight[2];'],
  'boundary-off-high': ['i < 4 ?', 'i < 5 ?'],
  'boundary-off-low': ['i < 8 ?', 'i < 7 ?'],
  'boundary-off-last': ['i < 12 ?', 'i < 13 ?'],
  'out-of-range-index': [': uAreaLight[3];', ': uAreaLight[4];'],
  'component-swap': ['c == 1 ? q.y', 'c == 1 ? q.z'],
};
function mutate(src, nm) {
  const m = MUT[nm];
  if (!m) throw new Error('unknown mutant ' + nm);
  return replaceOnce(src, m[0], m[1], 'mutant ' + nm);
}

function main() {
  const src = fs.readFileSync(FILE, 'utf8');
  if (argv.includes('--self-test')) {
    let bad = 0;
    const h = check(src);
    console.log((h.length === 0 ? 'PASS' : 'FAIL') + ' healthy tree equivalent (' + h.length + ' failures, ' + check.cases + ' cases)'); bad += h.length ? 1 : 0; for (const f of h) console.log('  ' + f);
    for (const nm of Object.keys(MUT)) { const v = check(mutate(src, nm)); console.log((v.length ? 'PASS' : 'FAIL') + ' mutant ' + nm + ' flagged (' + v.length + ' failures)'); bad += v.length ? 0 : 1; }
    return bad ? 1 : 0;
  }
  const v = check(src);
  for (const f of v) console.log('FAIL ' + f);
  console.log((v.length ? 'FAIL' : 'PASS') + ' shader equivalence: areaLight select vs uAreaLight[i >> 2][i & 3], ' + (check.cases || 0) + ' cases, ' + v.length + ' failure(s)');
  return v.length ? 1 : 0;
}
if (MUTATING) {
  runMutant(MUTATE, Object.keys(MUT), () => {
    const v = check(mutate(fs.readFileSync(FILE, 'utf8'), MUTATE));
    for (const f of v) console.log('FAIL ' + f);
    return { failed: v.length, detail: v[0] };
  });
} else {
  try { process.exit(main()); } catch (e) { console.error('CRASH ' + (e && e.stack || e)); process.exit(2); }
}
