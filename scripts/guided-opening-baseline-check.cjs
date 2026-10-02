// Note: C-001 AC3 / F-routes-1: Node baseline proving the same-seed opening state is unchanged against a committed pre-change reference. No browser.
// Usage: node scripts/guided-opening-baseline-check.cjs [--stages=t2,1h,12h] [--seed=731] [--belts-open] [--tree-dir=<other checkout>]
//        node scripts/guided-opening-baseline-check.cjs --write-reference --ref-dir=<checkout holding public/endurance/js of the reference commit>
//        node scripts/guided-opening-baseline-check.cjs --add-extras --ref-dir=<same>   (adds only the record-stamp and protected-end extras to the existing reference file)
//        node scripts/guided-opening-baseline-check.cjs --mutate=stamp|protected   (runs t2 against a mutated copy of the tree; must exit 1)
// Note: reference = git 98bc6f1 (thread-014 checkpoint, the Thread 015 base); bundle 7685a38b of the Concept is not a git object here, 98bc6f1 differs from it only by the audited E-026 sentinel.
// Note: stages are WORLD times: t2 (opening, 301 s advance), 1h (t=3600), 12h (t=43200, past CW-4 and the flare).
// Note: tolerance: |a-b| <= TOL_ABS + TOL_REL * max(|a|,|b|) per numeric leaf; the simulation is deterministic, so the tolerance only absorbs float re-ordering. Strings, booleans and nulls compare exactly.
// Note: a leaf that exists in the reference but not in the tree, or differs beyond tolerance, fails unless an EXPECTED row names it; leaves only in the tree (new equipment) are listed, never failed.
// Note: RC16-g1-1: the comparer names the leaf of the max |dev| and the worst leaves by tolerance use (ratio = dev / allowed; below 1 passes), so a 9e-10 relative drift is located while it still passes.
// Note: RC16-g1-2: EXCLUDE_PARTS drops the content part, so AC2 is asserted separately: record stamps (provenance and copy times of every ops record) equal the reference, and the protected 6 h end equals D214 16:00:00 (run boot + 6 h) and the reference value.
// Note: belts are idle at start, so no belt may add load; --belts-open additionally proves the comparison with every belt breaker open once belts exist (SKIP otherwise).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { createSimulation } = require('./lib/simulation.cjs');
const { runMutant, withMutantDir } = require('./lib/mutate.cjs');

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

// Note: AC2 extras of the dropped content part: numeric stamps of every ops record (provenance and copy times, top-level numbers) and the protected 6 h end read from its source line.
const RECORD_STAMPS_JS = `JSON.stringify(H.ops.records.list().map((r) => { const st = []; const walk = (o, p) => { if (typeof o === 'number') st.push([p, o]); else if (o && typeof o === 'object') for (const k of Object.keys(o)) walk(o[k], p + '/' + k); }; walk(r.provenance, 'provenance'); walk(r.copies, 'copies'); for (const k of Object.keys(r)) if (typeof r[k] === 'number') st.push([k, r[k]]); return [r.id, st]; }))`;
function protectedSource(dir) {
  const src = fs.readFileSync(path.join(dir, 'public/endurance/js/94-ops-campaign.js'), 'utf8');
  const m = /const PROTECTED_S\s*=\s*([^;]+);/.exec(src);
  return { expr: m ? m[1].trim() : null, used: /\.open\s*>=\s*PROTECTED_S\b/.test(src) };
}
function collectExtras(w, dir) {
  const records = {};
  for (const [id, st] of JSON.parse(vm.runInContext(RECORD_STAMPS_JS, w.sandbox))) records[id] = st;
  const ps = protectedSource(dir);
  let value = null, clock = null;
  if (ps.expr) { try { value = vm.runInContext('(' + ps.expr + ')', w.sandbox); clock = vm.runInContext('H.ops.clock.fmt(' + value + ')', w.sandbox); } catch (e) { value = null; } }
  return { records, protectedExpr: ps.expr, protectedUsed: ps.used, protectedS: value, protectedClock: clock, shiftS: vm.runInContext('H.C.RUN_EPOCH_SHIFT_S', w.sandbox), bootClock: vm.runInContext('H.ops.clock.fmt(-H.C.RUN_EPOCH_SHIFT_S)', w.sandbox) };
}
// Note: pure: reference vs tree extras. Records missing or with another stamp fail; records only in the tree are listed.
function compareExtras(ref, cur) {
  const fails = [];
  let same = 0;
  for (const [id, st] of Object.entries(ref.records)) {
    const c = cur.records[id];
    if (!c) { fails.push({ id, why: 'record missing in tree' }); continue; }
    const cm = new Map(c);
    for (const [k, v] of st) { if (cm.has(k) && cm.get(k) === v) same++; else fails.push({ id, stamp: k, ref: v, tree: cm.has(k) ? cm.get(k) : null }); }
  }
  const added = Object.keys(cur.records).filter((id) => !ref.records[id]);
  return { fails, same, added };
}
const PROTECTED_CLOCK = 'D214 16:00:00';
// Note: pure: the protected end must be the run boot plus 6 h on the ship clock, equal the reference value, and still be used by the window filter.
function checkProtected(ref, cur) {
  const bad = [];
  if (cur.protectedS === null) bad.push('PROTECTED_S not found or not evaluable in 94-ops-campaign.js');
  if (cur.protectedClock !== PROTECTED_CLOCK) bad.push('protected end reads ' + cur.protectedClock + ', want ' + PROTECTED_CLOCK);
  if (cur.protectedS !== 6 * 3600 - cur.shiftS) bad.push('protected end ' + cur.protectedS + ' s is not 6 h minus the epoch shift ' + cur.shiftS + ' s');
  if (ref.protectedS !== undefined && cur.protectedS !== ref.protectedS) bad.push('protected end ' + cur.protectedS + ' != reference ' + ref.protectedS);
  if (!cur.protectedUsed) bad.push('the window filter no longer compares w.open >= PROTECTED_S');
  return bad;
}

// Note: the lib copy is flat; the check reads <root>/public/endurance/js, so move the files into that layout inside the copy (cleanup removes it all).
function nestTree(dir) {
  const js = path.join(dir, 'public/endurance/js');
  fs.mkdirSync(js, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (f !== 'public') fs.renameSync(path.join(dir, f), path.join(js, f));
  return dir;
}

// Note: runs one world through the stages and returns {stages: {stage: {t, leaves}}, extras}.
async function collect(dir, seed, stages, setup) {
  const w = createSimulation({ seed, search: '?newrun=1', directory: path.join(dir, 'public/endurance/js') });
  const out = {};
  let extras = null;
  try {
    await w.init();
    if (setup) await setup(w);
    await w.jump(301);
    extras = collectExtras(w, dir);
    let t = 2;
    for (const st of stages) {
      if (STAGES[st] > t) { await w.jump(STAGES[st] - t); t = STAGES[st]; }
      const snap = await w.serialize();
      out[st] = { t: snap.clock.t, leaves: pick(snap) };
    }
  } finally { w.close(); }
  return { stages: out, extras };
}

const TOP_N = 8;
const allowed = (a, b) => TOL_ABS + TOL_REL * Math.max(Math.abs(a), Math.abs(b));
const near = (a, b) => a === b || Math.abs(a - b) <= allowed(a, b);
// Note: pure comparison, exported shape reused by the mutant legs.
function compare(ref, cur) {
  const m = new Map(cur);
  const fails = [], expected = [], added = [];
  let maxDev = 0, maxPath = null, same = 0, nDev = 0;
  const worst = [];
  const seen = new Set();
  for (const [p, a] of ref) {
    seen.add(p);
    if (VOLATILE.some((re) => re.test(p))) continue;
    if (!m.has(p)) { fails.push({ p, why: 'missing in tree', a }); continue; }
    const b = m.get(p);
    const ok = typeof a === 'number' && typeof b === 'number' ? near(a, b) : a === b;
    if (typeof a === 'number' && typeof b === 'number' && a !== b) {
      const dev = Math.abs(a - b);
      nDev++;
      if (dev > maxDev) { maxDev = dev; maxPath = p; }
      worst.push({ p, a, b, dev, rel: dev / Math.max(Math.abs(a), Math.abs(b)), ratio: dev / allowed(a, b) });
    }
    if (ok) { same++; continue; }
    const ex = EXPECTED.find((e) => e.re.test(p) && e.accept(a, b));
    const num = typeof a === 'number' && typeof b === 'number';
    if (ex) expected.push({ p, a, b, why: ex.why }); else fails.push(num ? { p, a, b, why: 'differs', dev: Math.abs(a - b), ratio: Math.abs(a - b) / allowed(a, b) } : { p, a, b, why: 'differs' });
  }
  for (const [p, b] of cur) if (!seen.has(p)) added.push({ p, b });
  worst.sort((x, y) => y.ratio - x.ratio);
  // Note: worst first: non-numeric differences (ratio Infinity), then numeric ones by tolerance use.
  const key = (r) => (r.ratio === undefined ? Infinity : r.ratio);
  fails.sort((x, y) => (key(y) > key(x)) - (key(y) < key(x)));
  return { fails, expected, added, maxDev, maxPath, nDev, worst: worst.slice(0, TOP_N), same };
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
    for (const [k, v] of Object.entries(got.stages)) stages[k] = { t: v.t, paths: v.leaves.map((x) => x[0]), values: v.leaves.map((x) => x[1]) };
    const doc = { format: 1, ref: REF_COMMIT, seed, tolAbs: TOL_ABS, tolRel: TOL_REL, excludeParts: [...EXCLUDE_PARTS], extras: got.extras, stages };
    fs.writeFileSync(REF_FILE, pack(doc));
    console.log('wrote ' + REF_FILE + ' ' + fs.statSync(REF_FILE).size + ' bytes; leaves ' + Object.entries(stages).map(([k, v]) => k + '=' + v.paths.length).join(' '));
    return;
  }
  if (flag('add-extras')) {
    const dir = arg('ref-dir', '');
    if (!dir || !fs.existsSync(path.join(dir, 'public/endurance/js/sim-worker.js'))) { console.log('FAIL --add-extras needs --ref-dir=<checkout of ' + REF_COMMIT + '>'); process.exit(2); }
    const old = unpack(REF_FILE);
    const got = await collect(path.resolve(dir), old.seed, ['t2']);
    old.extras = got.extras;
    fs.writeFileSync(REF_FILE, pack(old));
    console.log('added extras to ' + REF_FILE + '; records ' + Object.keys(got.extras.records).length + ', protected end ' + got.extras.protectedS + ' s = ' + got.extras.protectedClock);
    return;
  }
  const results = [];
  const check = (name, ok, detail) => { results.push([name, !!ok]); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 1500))); };
  const doc = unpack(REF_FILE);
  check('reference file is the committed pre-change dump (' + doc.ref + ', seed ' + doc.seed + ')', doc.format === 1 && doc.ref === REF_COMMIT && Object.keys(doc.stages).length === Object.keys(STAGES).length, { ref: doc.ref, stages: Object.keys(doc.stages) });
  const seed = Number(arg('seed', doc.seed));
  const mutate = arg('mutate', '');
  const want = String(arg('stages', mutate ? 't2' : Object.keys(STAGES).join(','))).split(',').filter(Boolean);
  let treeDir = path.resolve(arg('tree-dir', path.join(__dirname, '..')));
  // Note: --mutate: copies the tree's js into a temp dir and breaks one AC2 fact in the source; the run must then exit 1 (manifest mutant contract).
  const MUTANTS = {
    stamp: ['86-ops-content.js', 't: at(141, 15, 20)', 't: at(141, 15, 21)'],
    protected: ['94-ops-campaign.js', 'const PROTECTED_S = 6 * 3600 - H.C.RUN_EPOCH_SHIFT_S;', 'const PROTECTED_S = 6 * 3600;'],
  };
  // Note: the checks run on one tree root (<root>/public/endurance/js); a mutant runs them on a mutated copy of that tree.
  async function runChecks(treeDir) {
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
        // Note: RC16-g1-1: a 9e-10 relative drift passes (inside 1e-9) but is located; 3e-9 fails and is located.
        'drift-9e-10-passes': [bump(num, (v) => v * (1 + 9e-10)), true],
        'drift-3e-9': [bump(num, (v) => v * (1 + 3e-9)), false],
      };
    })();
    for (const [name, [cur, expectOk, ref]] of Object.entries(probes)) {
      const r = compare(ref || refLeaves('t2'), cur);
      check('comparer probe ' + name + ' -> ' + (expectOk ? 'accepted' : 'rejected'), (r.fails.length === 0) === expectOk, { fails: r.fails.slice(0, 3) });
    }
    // Note: RC16-g1-1: the comparer names the max-deviation leaf and ranks the worst leaves, also for drifts that still pass.
    for (const rel of [9e-10, 3e-9]) {
      const base = refLeaves('t2');
      const i = base.findIndex(([p, v]) => typeof v === 'number' && /\/plant\//.test(p) && Math.abs(v) > 1);
      const r = compare(base, base.map((x, j) => (j === i ? [x[0], x[1] * (1 + rel)] : x)));
      const w0 = r.worst[0];
      check('comparer locates a ' + rel + ' relative drift: max |dev| leaf ' + base[i][0], r.maxPath === base[i][0] && w0 && w0.p === base[i][0] && Math.abs(w0.rel - rel) < rel * 1e-3 && r.worst.length <= TOP_N, { maxPath: r.maxPath, worst: r.worst.slice(0, 2) });
    }
    // Note: RC16-g1-2 probes of the pure AC2 comparers (no simulation): a one-second stamp change, a missing record and a wrong protected end must be rejected.
    const exRef = doc.extras;
    check('reference file carries the AC2 extras (record stamps, protected end); run --add-extras once if missing', exRef && exRef.records && Object.keys(exRef.records).length > 0 && exRef.protectedS === 6 * 3600 - 299, { has: !!exRef });
    if (exRef && exRef.records) {
      const clone = () => JSON.parse(JSON.stringify(exRef));
      const withStamp = clone(); { const id = Object.keys(withStamp.records).find((k) => withStamp.records[k].length); withStamp.records[id][0][1] += 1; check('extras probe: one record stamp +1 s -> rejected', compareExtras(exRef, withStamp).fails.length === 1, {}); }
      const noRec = clone(); delete noRec.records[Object.keys(noRec.records)[0]]; check('extras probe: record missing -> rejected', compareExtras(exRef, noRec).fails.length === 1, {});
      const extra = clone(); extra.records['rec.new'] = [['t', 5]]; check('extras probe: record only in the tree -> listed, not failed', compareExtras(exRef, extra).fails.length === 0 && compareExtras(exRef, extra).added.length === 1, {});
      check('extras probe: self -> accepted', compareExtras(exRef, clone()).fails.length === 0 && checkProtected(exRef, clone()).length === 0, checkProtected(exRef, clone()));
      const p1 = clone(); p1.protectedS = 6 * 3600; p1.protectedClock = 'D214 16:04:59'; check('extras probe: protected end without the epoch shift -> rejected', checkProtected(exRef, p1).length >= 2, checkProtected(exRef, p1));
      const p2 = clone(); p2.protectedUsed = false; check('extras probe: protected end no longer used by the window filter -> rejected', checkProtected(exRef, p2).length === 1, checkProtected(exRef, p2));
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
    const got = await collect(treeDir, seed, want, setup);
    const cur = got.stages;
    console.log('INFO ' + want.join(',') + ' collected in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
    if (exRef && exRef.records) {
      const ce = compareExtras(exRef, got.extras);
      check('C-001 AC2 record stamps: ' + ce.same + ' stamps of ' + Object.keys(exRef.records).length + ' reference records identical (' + ce.fails.length + ' differ)', ce.fails.length === 0, { count: ce.fails.length, first: ce.fails.slice(0, 12) });
      if (ce.added.length) console.log('INFO tree-only records ' + ce.added.length + ': ' + ce.added.slice(0, 6).join(', '));
      const bad = checkProtected(exRef, got.extras);
      check('C-001 AC2 protected period end ' + got.extras.protectedS + ' s reads ' + got.extras.protectedClock + ' (run boot ' + got.extras.bootClock + ' + 6 h), reference ' + exRef.protectedS + ' s', bad.length === 0, bad);
    }
    for (const st of want) {
      const r = compare(refLeaves(st), cur[st].leaves);
      check('C-001 AC3 ' + st + ': world t ' + cur[st].t + ' (' + r.same + ' of ' + doc.stages[st].paths.length + ' reference leaves identical, ' + r.nDev + ' deviate, max |dev| ' + r.maxDev + (r.maxPath ? ' at ' + r.maxPath : '') + ', tolerance abs/rel ' + TOL_ABS + ')', r.fails.length === 0, { fails: r.fails.length, first: r.fails.slice(0, 12) });
      if (r.worst.length) console.log('INFO ' + st + ' worst leaves by tolerance use (dev, rel, ratio to allowed): ' + r.worst.slice(0, 5).map((x) => x.p + ' ' + x.dev.toExponential(2) + ' ' + x.rel.toExponential(1) + ' ' + x.ratio.toExponential(1)).join(' | '));
      if (r.expected.length) console.log('INFO ' + st + ' expected differences ' + r.expected.length + ': ' + [...new Set(r.expected.map((e) => e.why))].join('; '));
      if (r.added.length) console.log('INFO ' + st + ' tree-only leaves ' + r.added.length + ' (new equipment, not failed): ' + r.added.slice(0, 6).map((x) => x.p).join(', '));
    }
  return results.filter((r) => !r[1]);
  }

  if (mutate) {
    // Note: a crash or a stale anchor is exit 2 via the lib; only a failed check kills the mutant.
    const [file, from, to] = MUTANTS[mutate] || [];
    return runMutant(mutate, Object.keys(MUTANTS), () => withMutantDir({ src: path.join(treeDir, 'public/endurance/js'), edits: [[file, from, to]], prefix: 'baseline-mutant' }, async (flat) => {
      const failed = await runChecks(nestTree(flat));
      return { failed: failed.length, detail: failed.length ? failed[0][0] : '' };
    }));
  }
  const failed = await runChecks(treeDir);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' checks passed');
  process.exitCode = failed.length ? 1 : 0;
})().catch((e) => { console.error(e.stack); process.exitCode = 1; });
