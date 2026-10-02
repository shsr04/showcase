const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { INCIDENT_T, EPOCH_HOUR, IMPACT_CLOCK } = require('./lib/opening.cjs');

const graph = require('./lib/source-graph.cjs').sourceGraph('public/endurance/index.html');
const html = graph.map(asset => asset.source).join('\n');

// Note: E4 removed records.ops.wayfinding, the only holder of the other readable addresses; arch re-publishes them through directories/labels (F2) and owns their check.
const required = [
  ['Operations address', 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE'],
  ['Stores address', 'HYDROPONICS · SECTOR 3 : RING DECK / AQUAPONICS & STORES / OFFICE / STORES'],
  ['Deck −2 entry route', 'ENTRY VIA: RING DECK / SECTOR 6 / SPARES VAULT · DECK −2 ↓'],
  ['Science Offices address', 'LABS · SECTOR 2 : RING DECK / SCIENCE WING / SCIENCE OFFICES / INFO LABS'],
  ['Haven D address', 'POWER · SECTOR 4 : DECK −2 / HAVEN D / ALT OPS / ALTERNATE OPS CONSOLE'],
  ['Haven D entry route', 'ENTRY VIA: RING DECK / SECTOR 4 / HAVEN D · ALT OPS ↓'],
  ['provenance labels', 'CONSULT AT:'],
  ['source label', 'SOURCE:'],
  ['copy-holder label', 'COPY HELD:'],
  ['G-2 external source', 'external moored buoy gateway G-2'],
];

for (const [name, value] of required) {
  assert.ok(html.includes(value), `${name} is missing`);
}

// Note: the run epoch is D214 10:04:59 at t=0, so the t=1 opening incident reads 10:05:00 and control at t=2 reads 10:05:01.
// Note: the epoch is checked by numeric value, so a literal, a constant expression or a named constant of the bundle all pass.
const clockStart = html.indexOf('    epochHour:');
const epochMatch = clockStart >= 0 ? /^\s*epochHour:\s*([^,\n]+),/.exec(html.slice(clockStart, clockStart + 200)) : null;
// Note: H.C.RUN_EPOCH_SHIFT_S is resolved to its literal definition in the bundle, so the epoch is still compared by value.
const shiftMatch = /RUN_EPOCH_SHIFT_S:\s*(\d+(?:\.\d+)?)\s*,/.exec(html);
const evalEpoch = (expr, depth = 0) => {
  const text = expr.replace(/\/\/.*$/, '').replace(/\bH\.C\.RUN_EPOCH_SHIFT_S\b/g, shiftMatch ? shiftMatch[1] : 'NaN').trim();
  const named = /^[A-Za-z_$][\w$]*$/.exec(text);
  if (named && depth < 3) {
    const def = new RegExp('(?:const|let|var)\\s+' + named[0].replace(/\$/g, '\\$') + '\\s*=\\s*([^;\\n]+);').exec(html);
    return def ? evalEpoch(def[1], depth + 1) : NaN;
  }
  return /^[\d\s.+\-*/()]+$/.test(text) ? vm.runInNewContext(text) : NaN;
};
const epochHour = epochMatch ? evalEpoch(epochMatch[1]) : NaN;
assert.ok(Math.abs(epochHour - EPOCH_HOUR) < 1e-9, `the world clock epoch must be D214 10:04:59 (epochHour ${EPOCH_HOUR}) so the t=${INCIDENT_T} opening incident reads ${IMPACT_CLOCK.slice(5)}; found ${epochMatch ? epochMatch[1].trim() : 'no epochHour entry'} = ${epochHour}`);
const newAttemptStart = html.indexOf('O.newAttempt =');
const newAttemptEnd = html.indexOf('// ------------------------------------------------------------ restore', newAttemptStart);
assert.ok(newAttemptStart >= 0 && newAttemptEnd > newAttemptStart, 'new-attempt handler is missing');
const newAttempt = html.slice(newAttemptStart, newAttemptEnd);
assert.match(newAttempt, /H\.simThread\.restart/, 'new attempts must restart the simulation worker in place');
assert.doesNotMatch(newAttempt, /location\.reload\s*\(/, 'new-attempt handling must not reload the scene and textures');
// Note: E4 removed the wayfinding and debris-report records.
assert.ok(!html.includes('records.ops.wayfinding'), 'bundle must not contain the removed records.ops.wayfinding');

assert.match(html, /H\.url\.get\('place'\)\s*\|\|\s*'home-cabin'/);
assert.match(html, /H\.ops\.advance\(remaining,\s*Math\.ceil\(remaining\s*\/\s*H\.ops\.clock\.DT\)\s*\+\s*2\)/);
const overviewStart = html.indexOf('  RENDER.overview = (main, t, full) => {');
const overviewEnd = html.indexOf('\n  // -- runs and traces', overviewStart);
assert.ok(overviewStart >= 0 && overviewEnd > overviewStart, 'Operations overview renderer is missing');
const overview = html.slice(overviewStart, overviewEnd);
assert.ok(!overview.includes('records.ops.active_debris_report'), 'Operations overview must work without the convenience debris record');
// Note: E-008 removed the debris report record from the whole bundle, not only from the overview.
assert.ok(!html.includes('records.ops.active_debris_report'), 'bundle must not contain the removed records.ops.active_debris_report');
assert.match(overview, /overviewData\(t\)/, 'Operations overview must render the shared live snapshot');
assert.match(overview, /workRowsFor\(t/, 'Operations overview must render current work from the shared work model');
assert.match(overview, /faultData\(t\)/, 'Operations overview must render the shared fault model (active faults independent of acknowledgement)');
assert.match(overview, /Recent C&W history/, 'Operations overview must retain timestamped C&W history');
assert.match(html, /read\('cw\.active', \[\]\)/, 'Operations live snapshot must read worker-authoritative active faults');
assert.match(html, /read\('cw\.history', \[30\]\)/, 'Operations live snapshot must read worker-authoritative C&W history');
assert.match(html, /read\('runs\.list', \[\{ limit: 60 \}\]\)/, 'Operations live snapshot must read worker-authoritative current work');
assert.match(html, /read\('equip\.observe'/, 'Operations live snapshot must read worker-authoritative equipment samples');
assert.match(html, /observe\(id, field, context\)/, 'Equipment observation view must be network-aware and read-only');
assert.doesNotMatch(html, /PORT B · EXTERNAL SERVICE COVER · crawler camera/);
// Note: E-007 restored the Haven A console (H10); its roster entry and ack mapping must exist.
assert.match(html, /\['term\.ops\.haven', 'altops',/, 'term.ops.haven roster entry is missing');
assert.match(html, /'term\.ops\.haven':\s*'cw\.ack\.haven_a'/, 'term.ops.haven must map to cw.ack.haven_a');
assert.doesNotMatch(html, /SURVEY_IMAGE/);
assert.doesNotMatch(html, /PORT B · EXTERNAL SERVICE COVER/);
assert.doesNotMatch(html, /image viewer/i);
for (const [label, phrase] of [
  ['first story stop', /FIRST STORY STOP/i],
  ['first-stop destination prompt', /FIRST STOP\s*·\s*OPERATIONS/i],
  ['deferred Fabrication repair stage', /Fabrication Hall is a later robot repair stage/i],
  ['instruction to avoid Fabrication', /Do not go there for this report/i],
  ['report-gated Fabrication/Hull Access', /Do not go to Fabrication Hall or Hull Access for this report/i],
  ['opening-destination label', /not the opening fault destination/i],
  ['forced Thermal order', /Go to Thermal DOC first/i],
  ['first diagnostic stop label', /FIRST DIAGNOSTIC STOP/i],
]) assert.ok(!phrase.test(html), `superseded route guidance remains: ${label}`);
assert.match(html, /H\.url\.flag\('debug'\) \|\| H\.url\.flag\('gputime'\).*EXT_disjoint_timer_query_webgl2/);
for (const pass of ['prepare', 'shadow', 'statics', 'modules', 'sky', 'copy', 'transp', 'post']) {
  assert.ok(html.includes(`H.gl.gpuTime.mark('${pass}')`), `GPU timer is missing the ${pass} pass`);
}
assert.match(html, /H\.gl\.gpuTime\.line\(\)/);
assert.match(html, /gpu: H\.gl\.gpuTime\.results\(\)/);
assert.match(html, /R\.stats\.frames % 120/);
assert.match(html, /if \(ms > 16\)/);
assert.match(html, /Math\.max\(0\.3, \+\(R\.renderScale - 0\.1\)\.toFixed\(2\)\)/);
// Note: C-021 / RC16-g6-1: index.html carries no inline script, and the worker manifest lists its files in the same relative order as index.html loads them (main-thread mirror and worker init must not diverge).
const MUTATE = (process.argv.find(x => x.startsWith('--mutate=')) || '').slice(9) || null;
if (MUTATE && !['inline-script', 'manifest-order'].includes(MUTATE)) { console.error('unknown mutant ' + MUTATE + '; known: inline-script, manifest-order'); process.exit(2); }
const scriptDiscipline = (indexHtml, manifestSource) => {
  const problems = [];
  const tags = [...indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  const inline = tags.filter(t => !/\bsrc\s*=/i.test(t[1]) || t[2].trim() !== '');
  if (inline.length) problems.push(inline.length + ' inline script(s) in index.html: ' + inline.map(t => t[0].slice(0, 40)).join(' ; '));
  const htmlOrder = tags.map(t => (/\bsrc\s*=\s*['"]([^'"]+)['"]/i.exec(t[1]) || [])[1]).filter(Boolean).map(u => u.replace(/^\.?\//, '').split(/[?#]/)[0]);
  const listed = /__HALCYON_WORKER_FILES\s*=\s*(\[[^;]*\]);/.exec(manifestSource);
  const files = listed ? JSON.parse(listed[1]).map(f => 'js/' + f) : [];
  if (!files.length) problems.push('worker manifest lists no files');
  const positions = files.map(f => htmlOrder.indexOf(f));
  const absent = files.filter((f, i) => positions[i] < 0);
  if (absent.length) problems.push('manifest files not loaded by index.html: ' + absent.join(', '));
  for (let i = 1; i < positions.length; i++) if (positions[i] >= 0 && positions[i - 1] >= 0 && positions[i] < positions[i - 1]) { problems.push('manifest order differs from index.html order at ' + files[i - 1] + ' -> ' + files[i]); break; }
  return problems;
};
{
  const root = path.join(__dirname, '../public/endurance');
  let indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  let manifest = fs.readFileSync(path.join(root, 'js/worker-manifest.js'), 'utf8');
  if (MUTATE === 'inline-script') indexHtml = indexHtml.replace('</body>', '<script>window.__late = 1;</script></body>');
  if (MUTATE === 'manifest-order') manifest = manifest.replace('"81-ops-core.js", "82-ops-lang.js"', '"82-ops-lang.js", "81-ops-core.js"');
  const problems = scriptDiscipline(indexHtml, manifest);
  if (MUTATE) { console.error(problems.length ? 'mutant ' + MUTATE + ' detected: ' + problems.join(' | ') : 'mutant ' + MUTATE + ' NOT detected'); if (problems.length) console.log('MUTANT-KILLED ' + MUTATE + ': ' + problems[0].slice(0, 160)); process.exit(problems.length ? 1 : 0); } // Note: runner kill marker (lib/mutate.cjs contract).
  assert.deepEqual(problems, [], 'index.html script discipline: ' + problems.join(' | '));
  // Note: the same function must reject each defect class on synthetic input, so a weakened regex fails here even without --mutate.
  const sample = '<script src="js/a.js"></script><script src="js/b.js"></script>';
  const man = (list) => 'globalThis.__HALCYON_WORKER_FILES = ' + JSON.stringify(list) + ';';
  assert.deepEqual(scriptDiscipline(sample, man(['a.js', 'b.js'])), [], 'discipline accepts a clean page');
  assert.ok(scriptDiscipline(sample + '<script>var x;</script>', man(['a.js', 'b.js'])).length, 'discipline rejects an inline script');
  assert.ok(scriptDiscipline(sample + '<script src="js/c.js">var x;</script>', man(['a.js', 'b.js'])).length, 'discipline rejects a src script with a body');
  assert.ok(scriptDiscipline(sample, man(['b.js', 'a.js'])).length, 'discipline rejects a reordered manifest');
  assert.ok(scriptDiscipline(sample, man(['a.js', 'z.js'])).length, 'discipline rejects a manifest file index.html does not load');
}
const scripts = graph.filter(asset => asset.name.endsWith('.js'));
assert.ok(scripts.length, 'external JavaScript is missing');
for (const asset of scripts) new vm.Script(asset.source, { filename: asset.file });
console.log(`guided exploration checks passed (${required.length} content assertions, ${scripts.length} script parse checks)`);
