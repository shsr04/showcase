'use strict';
// Note: RC17-shots2-3: every string drawn through the 5x7 pixel font (K.text: sign, console/station plates, routes, lifts, floor stencils) uses only mapped glyphs; an unmapped character is a silent gap ("A–D" printed "A D").
// Note: evidence class: Source/simulation (real placement code via lib/ship-headless.cjs; text() records misses in H.ringKit.glyphMisses).
// Note: Usage: node scripts/guided-label-glyph-check.cjs [--json] [--mutate=noendash|norecord|__list__]   (exit 1 on FAIL, about 20 s; mutant contract: lib/mutate.cjs)
const { loadShip } = require('./lib/ship-headless.cjs');
const { runMutant, replaceOnce } = require('./lib/mutate.cjs');
const JSON_OUT = process.argv.includes('--json');
const MUTANT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);

// Note: noendash = U+2013 glyph removed from the table; norecord = text() stops recording misses (the injected probe must still catch it).
const MUTANTS = {
  noendash: ["GLYPH['–'] = GLYPH['-'];", ''],
  norecord: ['for (const ch of str) if (!GLYPH[ch]) {', 'for (const ch of str) if (false) {'],
};
// Note: replaceOnce throws a MutantAnchorError for a stale anchor; the loader may wrap it, so the error is kept and rethrown after loadShip.
let patchErr = null, patched = false;
function patch(f, src) {
  if (f !== '30-ring.js' || !MUTANT || !MUTANTS[MUTANT]) return src;
  try { const out = replaceOnce(src, MUTANTS[MUTANT][0], MUTANTS[MUTANT][1], f); patched = true; return out; } catch (e) { patchErr = e; throw e; }
}

async function main() {
  let H;
  try { ({ H } = await loadShip({ log: () => {}, patch })); } catch (e) { throw patchErr || e; }
  if (patchErr) throw patchErr;
  if (MUTANT && !patched) throw new Error('mutant ' + MUTANT + ': target file was never loaded');
  const K = H.ringKit, fails = [], notes = [];
  // Warning: a missing registry API is a setup error (exit 2), not a failed property.
  if (!K || !K.text || !K.glyphMisses) throw new Error('G0 H.ringKit.text / glyphMisses missing');
  const real = JSON.parse(JSON.stringify(K.glyphMisses));
  // Note: injected probe: a synthetic string with a known unmapped character must land in the registry, otherwise a silent registry would pass the real run.
  const stubMb = { pushTransform() {}, popTransform() {}, quad() {} };
  const PROBE = '§';
  delete K.glyphMisses[PROBE];
  K.text(stubMb, 'probe ' + PROBE + ' x', [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 0.01);
  const hit = K.glyphMisses[PROBE];
  if (!hit || hit.n !== 1 || !/probe/i.test(hit.sample)) fails.push('G1 registry did not record the injected unmapped character U+00A7');
  delete K.glyphMisses[PROBE];
  const keys = K.glyphKeys();
  notes.push(keys.length + ' glyphs; ' + Object.keys(real).length + ' unmapped character(s) in real strings');
  for (const ch of Object.keys(real)) fails.push('G2 unmapped U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + ' "' + ch + '" x' + real[ch].n + ' in "' + real[ch].sample + '"');
  const ok = fails.length === 0;
  if (JSON_OUT) console.log(JSON.stringify({ ok, notes, fails }));
  else { for (const n of notes) console.log('note: ' + n); for (const f of fails) console.log('FAIL ' + f); console.log(ok ? 'PASS label-glyph' : 'FAIL label-glyph (' + fails.length + ')'); }
  return { ok, fails };
}
// Note: runner contract (lib/mutate.cjs): a killed mutant exits 1 with MUTANT-KILLED, a survivor 3, a stale anchor or crash 2.
if (process.argv.some((a) => a.startsWith('--mutate='))) {
  runMutant(MUTANT, Object.keys(MUTANTS), async () => { const r = await main(); return { failed: r.fails.length, detail: r.fails[0] }; });
} else {
  main().then((r) => process.exit(r.ok ? 0 : 1), (e) => { console.error(e && e.stack || e); process.exit(2); });
}
