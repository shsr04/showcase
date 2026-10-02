// Note: C-001 AC3 / F-routes-1: Node baseline proving the same-seed opening state is unchanged against a committed pre-change reference. No browser.
// Usage: node scripts/guided-opening-baseline-check.cjs [--stages=t2,1h,12h] [--seed=731] [--belts-open] [--tree-dir=<other checkout>]
//        node scripts/guided-opening-baseline-check.cjs --write-reference --ref-dir=<checkout holding public/endurance/js of the reference commit>
// Note: reference = git 98bc6f1 (thread-014 checkpoint, the Thread 015 base); bundle 7685a38b of the Concept is not a git object here, 98bc6f1 differs from it only by the audited E-026 sentinel.
// Note: stages are WORLD times: t2 (opening, 301 s advance), 1h (t=3600), 12h (t=43200, past CW-4 and the flare).
// Note: tolerance: |a-b| <= TOL_ABS + TOL_REL * max(|a|,|b|) per numeric leaf; the simulation is deterministic, so the tolerance only absorbs float re-ordering. Strings, booleans and nulls compare exactly.
// Note: a leaf that exists in the reference but not in the tree, or differs beyond tolerance, fails unless an EXPECTED row names it; leaves only in the tree (new equipment) are listed, never failed.
// Note: belts are idle at start, so no belt may add load; --belts-open additionally proves the comparison with every belt breaker open once belts exist (SKIP otherwise).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { createSimulation } = require('./lib/simulation.cjs');

const REF_FILE = path.resolve(__dirname, 'guided-opening-baseline.json.gz');
const REF_COMMIT = '98bc6f1';
const TOL_ABS = 1e-9, TOL_REL = 1e-9;
const STAGES = { t2: 2, '1h': 3600, '12h': 43200 };
// Note: parts compared are every plant/control/cascade part; program source text, docs content and view-only state are excluded.
const EXCLUDE_PARTS = new Set(['lang', 'content', 'terminals', 'panelStations', 'panelViewed']);
// Note: reviewed differences, each with its reason; a path regexp and the exact old/new values it may take.
// Note: volatile leaves: the run id and creation stamp come from the wall clock, not the simulation.
const VOLATILE = [/^\/run\/id$/, /^\/parts\/run\/created$/];
const EXPECTED = [
  { re: /^\/parts\/plant\/.*\/hold$/, why: 'E-026 gate release hold sentinel -1 -> -1e9 (thread 014)', accept: (a, b) => a === -1 && b === -1e9 },
];
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const flag = (n) => process.argv.includes('--' + n);

const leaves = (o, p, out) => {
  if (o === null || o === undefined) { out.push([p, null]); return out; }
  if (typeof o === 'object') { for (const k of Object.keys(o)) leaves(o[k], p + '/' + k, out); } else out.push([p, o]);
  return out;
};
const pick = (snap) => {
  const sel = { clock: snap.clock, rng: snap.rng, seq: snap.seq, run: snap.run, parts: {} };
  for (const k of Object.keys(snap.parts)) if (!EXCLUDE_PARTS.has(k)) sel.parts[k] = snap.parts[k];
  return leaves(sel, '', []);
};
const sleepless = (w, s) => vm.runInContext(s, w.sandbox);

// Note: runs one world through the stages and returns {stage: Map(path -> leaf)}.
async function collect(dir, seed, stages, setup) {
  const w = createSimulation({ seed, search: '?newrun=1', directory: path.join(dir, 'public/endurance/js') });
  const out = {};
  try {
    await w.init();
    if (setup) await setup(w);
    await w.jump(301);
    let t = 2;
    for (const st of stages) {
      if (STAGES[st] > t) { await w.jump(STAGES[st] - t); t = STAGES[st]; }
      const snap = await w.serialize();
      out[st] = { t: snap.clock.t, leaves: pick(snap) };
    }
  } finally { w.close(); }
  return out;
}

const near = (a, b) => a === b || Math.abs(a - b) <= TOL_ABS + TOL_REL * Math.max(Math.abs(a), Math.abs(b));
// Note: pure comparison, exported shape reused by the mutant legs.
function compare(ref, cur) {
  const m = new Map(cur);
  const fails = [], expected = [], added = [];
  let maxDev = 0, same = 0;
  const seen = new Set();
  for (const [p, a] of ref) {
    seen.add(p);
    if (VOLATILE.some((re) => re.test(p))) continue;
    if (!m.has(p)) { fails.push({ p, why: 'missing in tree', a }); continue; }
    const b = m.get(p);
    const ok = typeof a === 'number' && typeof b === 'number' ? near(a, b) : a === b;
    if (typeof a === 'number' && typeof b === 'number') maxDev = Math.max(maxDev, Math.abs(a - b));
    if (ok) { same++; continue; }
    const ex = EXPECTED.find((e) => e.re.test(p) && e.accept(a, b));
    if (ex) expected.push({ p, a, b, why: ex.why }); else fails.push({ p, a, b, why: 'differs' });
  }
  for (const [p, b] of cur) if (!seen.has(p)) added.push({ p, b });
  return { fails, expected, added, maxDev, same };
}

const pack = (o) => zlib.gzipSync(Buffer.from(JSON.stringify(o)), { level: 9 });
const unpack = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());

(async () => {
  if (flag('write-reference')) {
    const dir = arg('ref-dir', '');
    if (!dir || !fs.existsSync(path.join(dir, 'public/endurance/js/sim-worker.js'))) { console.log('FAIL --write-reference needs --ref-dir=<checkout of ' + REF_COMMIT + '>'); process.exit(2); }
    const seed = Number(arg('seed', 731));
    const got = await collect(path.resolve(dir), seed, Object.keys(STAGES));
    const stages = {};
    for (const [k, v] of Object.entries(got)) stages[k] = { t: v.t, paths: v.leaves.map((x) => x[0]), values: v.leaves.map((x) => x[1]) };
    const doc = { format: 1, ref: REF_COMMIT, seed, tolAbs: TOL_ABS, tolRel: TOL_REL, excludeParts: [...EXCLUDE_PARTS], stages };
    fs.writeFileSync(REF_FILE, pack(doc));
    console.log('wrote ' + REF_FILE + ' ' + fs.statSync(REF_FILE).size + ' bytes; leaves ' + Object.entries(stages).map(([k, v]) => k + '=' + v.paths.length).join(' '));
    return;
  }
  const results = [];
  const check = (name, ok, detail) => { results.push([name, !!ok]); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 1500))); };
  const doc = unpack(REF_FILE);
  check('reference file is the committed pre-change dump (' + doc.ref + ', seed ' + doc.seed + ')', doc.format === 1 && doc.ref === REF_COMMIT && Object.keys(doc.stages).length === Object.keys(STAGES).length, { ref: doc.ref, stages: Object.keys(doc.stages) });
  const seed = Number(arg('seed', doc.seed));
  const want = String(arg('stages', Object.keys(STAGES).join(','))).split(',').filter(Boolean);
  const treeDir = path.resolve(arg('tree-dir', path.join(__dirname, '..')));
  const refLeaves = (st) => doc.stages[st].paths.map((p, i) => [p, doc.stages[st].values[i]]);

  // Note: a mutant of the comparison itself: a weak comparer (hash of key set only, or a loose tolerance) must not pass these perturbations.
  const probes = (() => {
    const base = refLeaves('t2');
    const num = base.findIndex(([p, v]) => typeof v === 'number' && /\/plant\//.test(p) && Math.abs(v) > 1);
    const str = base.findIndex(([p, v]) => typeof v === 'string' && /\/plant\//.test(p));
    const bump = (i, f) => base.map((x, j) => (j === i ? [x[0], f(x[1])] : x));
    return {
      'self-identical': [base, true],
      'float-noise-1e-12': [bump(num, (v) => v * (1 + 1e-12)), true],
      'plant-number-1e-6': [bump(num, (v) => v * (1 + 1e-6)), false],
      'plant-string-changed': [bump(str, (v) => v + 'x'), false],
      'leaf-dropped': [base.filter((_, j) => j !== num), false],
      'sentinel-wrong-direction': [[['/parts/plant/grel/0/hold', -1]], false, [['/parts/plant/grel/0/hold', -1e9]]],
      'leaf-added-is-listed-not-failed': [base.concat([['/parts/plant/new/equip', 1]]), true],
    };
  })();
  for (const [name, [cur, expectOk, ref]] of Object.entries(probes)) {
    const r = compare(ref || refLeaves('t2'), cur);
    check('comparer probe ' + name + ' -> ' + (expectOk ? 'accepted' : 'rejected'), (r.fails.length === 0) === expectOk, { fails: r.fails.slice(0, 3) });
  }
  const sentinel = compare([['/parts/plant/grel/0/hold', -1]], [['/parts/plant/grel/0/hold', -1e9]]);
  check('comparer probe E-026 sentinel -1 -> -1e9 is the only accepted hold change', sentinel.fails.length === 0 && sentinel.expected.length === 1, sentinel);

  const t0 = Date.now();
  let setup = null;
  if (flag('belts-open')) {
    setup = async (w) => {
      const ids = JSON.parse(sleepless(w, 'JSON.stringify(Object.keys((H.ops.power && H.ops.power.breakers) ? H.ops.power.breakers() : {}).filter((k) => /^power\\.cb\\.s\\d+\\.belts$/.test(k)))'));
      if (!ids.length) { console.log('SKIP --belts-open: no power.cb.s<N>.belts breaker registered in this tree'); return; }
      for (const id of ids) await w.command('power.breaker.open', [id]);
    };
  }
  const cur = await collect(treeDir, seed, want, setup);
  console.log('INFO ' + want.join(',') + ' collected in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  for (const st of want) {
    const r = compare(refLeaves(st), cur[st].leaves);
    check('C-001 AC3 ' + st + ': world t ' + cur[st].t + ' (' + r.same + ' of ' + doc.stages[st].paths.length + ' reference leaves identical, max |dev| ' + r.maxDev + ', tolerance abs/rel ' + TOL_ABS + ')', r.fails.length === 0, r.fails.slice(0, 12));
    if (r.expected.length) console.log('INFO ' + st + ' expected differences ' + r.expected.length + ': ' + [...new Set(r.expected.map((e) => e.why))].join('; '));
    if (r.added.length) console.log('INFO ' + st + ' tree-only leaves ' + r.added.length + ' (new equipment, not failed): ' + r.added.slice(0, 6).map((x) => x.p).join(', '));
  }
  const failed = results.filter((r) => !r[1]);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' checks passed');
  process.exitCode = failed.length ? 1 : 0;
})().catch((e) => { console.error(e.stack); process.exitCode = 1; });
