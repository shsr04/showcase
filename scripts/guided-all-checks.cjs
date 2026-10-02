#!/usr/bin/env node
'use strict';
// Note: aggregate runner (Thread 014, RR-8/N-7g): runs every Node check of scripts/guided-*.cjs one after another and prints name, expected cost, measured wall time and exit status.
// Note: evidence class Simulation verified / static (Node only, no browser); browser probes (*.fast.cjs, *-probe.cjs) are not part of it.
// Usage: node scripts/guided-all-checks.cjs [--list] [--all] [--fast] [--only id,id] [--stop] [--lock DIR] [--json]
//   --list  print the manifest (id, cost, class, opt-in) without running anything
//   --all   also run the opt-in entries (speed22 baseline, second regress seed, ...)
//   --fast  run only the default entries with a measured cost of at most FAST_MAX_S seconds (the quick set, no long simulations)
//   --only  run only the listed ids (comma separated, implies the opt-in ones if named)
//   --stop  stop at the first failure
//   --lock DIR  take the directory lock DIR (mkdir) around every single run and release it between runs, so several agents can share one machine
// Note: an entry with expect 'fail' is a mutant run: exit status != 0 is the PASS condition.
// Note: a guided-*.cjs file that is neither in the manifest nor in EXCLUDED fails the run, so a new check cannot be forgotten.
// Note: logs of each run go to $GUIDED_ALL_LOG_DIR (default os.tmpdir()/guided-all-checks), never into scripts/.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const DIR = __dirname;
// Note: cost = seconds of one measured wall-clock run (README-endurance.md, Thread 014, WSL2, shared machine); null = never measured.
const MANIFEST = [
  { id: 'exploration', file: 'guided-exploration-check.cjs', cost: 0.3, cls: 'static/source' },
  { id: 'change-selection', file: 'guided-change-selection-check.cjs', cost: 0.2, cls: 'static/source' },
  { id: 'typography', file: 'guided-typography-check.cjs', cost: 0.1, cls: 'static/source' },
  { id: 'simulation', file: 'guided-simulation-check.cjs', cost: 1, cls: 'candidate-simulation' },
  { id: 'opening', file: 'guided-opening-check.cjs', cost: 3, cls: 'candidate-simulation' },
  { id: 'control-feedback', file: 'guided-control-feedback-check.cjs', cost: 3, cls: 'candidate-simulation' },
  { id: 'docs', file: 'guided-docs-check.cjs', cost: 0.5, cls: 'candidate-simulation' },
  { id: 'worker-views', file: 'guided-worker-views-check.cjs', cost: 1, cls: 'candidate-simulation' },
  { id: 'programming-ui', file: 'guided-programming-ui-check.cjs', cost: 9, cls: 'candidate-simulation' },
  { id: 'stores', file: 'guided-stores-check.cjs', cost: 4, cls: 'candidate-simulation' },
  { id: 'thermal', file: 'guided-thermal-check.cjs', cost: 9, cls: 'candidate-simulation' },
  { id: 'work', file: 'guided-work-check.cjs', cost: 11, cls: 'candidate-simulation' },
  { id: 'supply-cause', file: 'guided-supply-cause-check.cjs', cost: 3, cls: 'candidate-simulation' },
  { id: 'level-lift-views', file: 'guided-level-lift-views-check.cjs', cost: 1, cls: 'candidate-simulation' },
  { id: 'level-lift', file: 'guided-level-lift-check.cjs', cost: 50, cls: 'candidate-simulation' },
  { id: 'level-lift-walk', file: 'guided-level-lift-walk-check.cjs', cost: 12, cls: 'geometry/grid proof' },
  { id: 'level-lift-walk-mutant-hole', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=hole'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'level-lift-walk-mutant-opendoor', file: 'guided-level-lift-walk-check.cjs', args: ['--mutate=opendoor'], expect: 'fail', cost: 12, cls: 'geometry/grid proof (mutant)' },
  { id: 'breaker-links', file: 'guided-breaker-links-check.cjs', cost: 41, cls: 'candidate-simulation (E-025, with mutant)' },
  { id: 'wall-label', file: 'guided-wall-label-check.cjs', cost: 45, cls: 'source/geometry (G18/H15 audit)' },
  { id: 'lane-arrows', file: 'guided-lane-arrows-check.cjs', cost: 7, cls: 'geometry (headless ring)' },
  { id: 'hall-sync', file: 'guided-hall-sync-check.cjs', cost: 12, cls: 'geometry (headless ship)' },
  { id: 'label-overlap', file: 'guided-label-overlap-check.cjs', cost: 12, cls: 'source/geometry' },
  { id: 'arch-walk', file: 'guided-arch-walk-check.cjs', cost: 8, cls: 'geometry/grid proof' },
  { id: 'service-groups', file: 'guided-service-groups-check.cjs', cost: 37, cls: 'geometry/grid proof' },
  { id: 'regress', file: 'guided-regress-check.cjs', cost: 41, cls: 'candidate-simulation (one seed)' },
  { id: 'regress-2seeds', file: 'guided-regress-check.cjs', args: ['--seeds', '731,4242'], cost: 82, cls: 'candidate-simulation (two seeds)', optIn: true },
  { id: 'routes', file: 'guided-routes-check.cjs', cost: 77, cls: 'geometry/grid proof (default legs)' },
  { id: 'routes-homecore', file: 'guided-routes-check.cjs', args: ['homecore'], cost: 14, cls: 'geometry/grid proof' },
  { id: 'routes-speed', file: 'guided-routes-check.cjs', args: ['speed'], cost: 13, cls: 'geometry/grid proof (14 m/s, margin floor)' },
  { id: 'routes-power', file: 'guided-routes-check.cjs', args: ['power'], cost: 8, cls: 'geometry/grid proof' },
  { id: 'routes-negative', file: 'guided-routes-check.cjs', args: ['negative'], cost: 23, cls: 'geometry/grid proof' },
  { id: 'routes-register', file: 'guided-routes-check.cjs', args: ['register'], cost: 1, cls: 'candidate-simulation' },
  { id: 'routes-persist', file: 'guided-routes-check.cjs', args: ['persist'], cost: 2, cls: 'candidate-simulation' },
  { id: 'routes-release', file: 'guided-routes-check.cjs', args: ['release'], cost: 33, cls: 'geometry/grid proof (gate release)' },
  { id: 'routes-speed22', file: 'guided-routes-check.cjs', args: ['speed22'], cost: 17, cls: 'informational baseline, not asserted', optIn: true },
];
// Note: guided-*.cjs files that are deliberately not checks of this runner (CLI tools, servers, daemons).
const EXCLUDED = new Set(['guided-all-checks.cjs', 'guided-run.cjs', 'guided-simulation.cjs', 'guided-static-server.cjs']);
const FAST_MAX_S = 15; // Note: threshold of --fast, in measured seconds.
const isProbe = (f) => /\.fast\.cjs$|-probe\.cjs$/.test(f);

// Note: pure helper (self-tested below): guided-*.cjs files of a directory listing that no entry accounts for.
const unlisted = (files, manifest, excluded) => {
  const known = new Set(manifest.map((m) => m.file));
  return files.filter((f) => /^guided-.*\.cjs$/.test(f) && !isProbe(f) && !excluded.has(f) && !known.has(f));
};
// Note: pure helper: did this run satisfy its entry (exit 0, or non-zero for a mutant entry)?
const passed = (entry, status) => (entry.expect === 'fail' ? status !== 0 : status === 0);

function selfTest() {
  const bad = [];
  if (unlisted(['guided-new-check.cjs'], MANIFEST, EXCLUDED).length !== 1) bad.push('a new unlisted check is not reported');
  if (unlisted(['guided-run.cjs', 'guided-x.fast.cjs', 'guided-y-probe.cjs', 'README.md'], MANIFEST, EXCLUDED).length !== 0) bad.push('excluded files are reported');
  if (unlisted([MANIFEST[0].file], MANIFEST, EXCLUDED).length !== 0) bad.push('a listed file is reported');
  if (!passed({}, 0) || passed({}, 1) || passed({}, null)) bad.push('plain entry verdict');
  if (passed({ expect: 'fail' }, 0) || !passed({ expect: 'fail' }, 1)) bad.push('mutant entry verdict');
  if (new Set(MANIFEST.map((m) => m.id)).size !== MANIFEST.length) bad.push('duplicate ids');
  return bad;
}

function main() {
  const argv = process.argv.slice(2);
  const flag = (n) => argv.includes(n);
  const onlyIx = argv.indexOf('--only');
  const only = onlyIx >= 0 ? String(argv[onlyIx + 1] || '').split(',').filter(Boolean) : null;
  const st = selfTest();
  if (st.length) { console.log('FAIL runner self-test: ' + st.join('; ')); process.exit(1); }
  const missing = MANIFEST.filter((m) => !fs.existsSync(path.join(DIR, m.file))).map((m) => m.file);
  const extra = unlisted(fs.readdirSync(DIR), MANIFEST, EXCLUDED);
  let problems = 0;
  if (missing.length) { console.log('FAIL manifest lists missing files: ' + missing.join(', ')); problems++; }
  if (extra.length) { console.log('FAIL unlisted guided-*.cjs (add to MANIFEST or EXCLUDED): ' + extra.join(', ')); problems++; }
  if (only) { const unknown = only.filter((o) => !MANIFEST.some((m) => m.id === o)); if (unknown.length) { console.log('FAIL unknown ids: ' + unknown.join(', ')); process.exit(2); } }
  const picked = MANIFEST.filter((m) => (only ? only.includes(m.id) : (!m.optIn || flag('--all')) && (!flag('--fast') || (m.cost !== null && m.cost <= FAST_MAX_S))));
  if (flag('--list')) {
    for (const m of MANIFEST) console.log(`${m.id.padEnd(34)} ${(m.cost === null ? 'unmeasured' : '~' + m.cost + ' s').padEnd(11)} ${m.optIn ? 'opt-in ' : '        '}${m.expect === 'fail' ? 'mutant ' : '       '}${m.cls}`);
    console.log(`${MANIFEST.length} entries, ${MANIFEST.filter((m) => !m.optIn).length} in the default run, expected default cost about ${Math.round(MANIFEST.filter((m) => !m.optIn).reduce((a, m) => a + (m.cost || 0), 0))} s (unmeasured entries counted as 0)`);
    process.exit(problems ? 1 : 0);
  }
  const lockIx = argv.indexOf('--lock'), lockDir = lockIx >= 0 ? argv[lockIx + 1] : null;
  const logDir = process.env.GUIDED_ALL_LOG_DIR || path.join(os.tmpdir(), 'guided-all-checks');
  fs.mkdirSync(logDir, { recursive: true });
  const rows = [];
  const t0 = Date.now();
  for (const m of picked) {
    if (lockDir) while (true) { try { fs.mkdirSync(lockDir); break; } catch (e) { if (e.code !== 'EEXIST') throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); } } // Note: wait for the shared heavy-run lock, one run at a time.
    const t = Date.now();
    let r;
    try { r = cp.spawnSync(process.execPath, [path.join(DIR, m.file), ...(m.args || [])], { cwd: path.join(DIR, '..'), encoding: 'utf8', maxBuffer: 1 << 28, env: Object.assign({}, process.env, { ROUTES_LOG_DIR: logDir }) }); } finally { if (lockDir) { try { fs.rmdirSync(lockDir); } catch (e) { /* lock already gone */ } } }
    const sec = (Date.now() - t) / 1000;
    const log = path.join(logDir, m.id + '.log');
    fs.writeFileSync(log, (r.stdout || '') + (r.stderr ? '\n--- stderr ---\n' + r.stderr : ''));
    const ok = passed(m, r.status);
    rows.push({ id: m.id, ok, status: r.status, signal: r.signal || null, sec: +sec.toFixed(1), cost: m.cost, mutant: m.expect === 'fail', log });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${m.id.padEnd(34)} exit ${String(r.status === null ? r.signal : r.status).padEnd(4)} ${sec.toFixed(1).padStart(6)} s (expected ${m.cost === null ? 'unmeasured' : '~' + m.cost + ' s'})${m.expect === 'fail' ? ' [mutant: must exit non-zero]' : ''}${ok ? '' : '  log ' + log}`);
    if (!ok) problems++;
    if (!ok && flag('--stop')) break;
  }
  const failed = rows.filter((r) => !r.ok);
  console.log(`${rows.length} run, ${rows.length - failed.length} pass, ${failed.length} fail, ${((Date.now() - t0) / 1000).toFixed(0)} s total` + (problems && !failed.length ? ' (manifest problems above)' : ''));
  if (flag('--json')) console.log(JSON.stringify(rows));
  process.exit(problems ? 1 : 0);
}

main();
