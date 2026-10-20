#!/usr/bin/env node
// Note: Targeted RED/GREEN: diagnostics log is readable through the worker bridge (read-only, watched at <= 2 Hz).
// Note: Evidence class: Simulation verified (Node, candidate worker files).
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createSimulation } = require('./lib/simulation.cjs');
const { SRC, withMutantDir, replaceOnce } = require('./lib/mutate.cjs');
const mutate = require('./lib/mutate.cjs');
let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };
// Note: --push-rates runs only the slow E-033 push-rate measurement (own manifest entry, not --fast); the default run skips it.
const PUSH_RATES_ONLY = process.argv.includes('--push-rates');
async function main() {
  if (process.argv.includes('--engine-views') || mutate.mutantArg(process.argv)) return engineViewsMain();
  if (PUSH_RATES_ONLY) {
    await gatePushRates();
    if (failed) { console.error(failed + ' check(s) failed'); process.exitCode = 1; } else console.log('worker views push-rate checks passed');
    return;
  }
  const w = createSimulation({ seed: 731 });
  const ev = (code) => vm.runInContext(code, w.sandbox);
  try {
    await w.init();
    await w.jump(5);
    const code = ev(`H.ops.diag.defs()[0].code`);
    ev(`H.ops.diag.raise({ code: ${JSON.stringify(code)}, detail: 'worker-views-check' })`);
    const direct = await w.read('diag.log', []);
    ok('diag.log is readable through the worker read bridge', Array.isArray(direct) && direct.some((d) => d.detail === 'worker-views-check'), direct && direct.length);
    await assertRejects(() => w.command('diag.raise', [{ code }]), 'diag.raise stays unwritable (read-only)');
    await assertRejects(() => w.read('diag.raise', [{ code }]), 'diag.raise is not a readable view');
    // Note: Watch with the same interval the main thread uses; count how often the value is re-sent.
    const watch = await w.send('watch', { key: 'diag.log:[]', path: 'diag.log', args: [], every: 0.5 });
    ok('watch returns the current log', watch.value.some((d) => d.detail === 'worker-views-check'), watch.value.length);
    const dt = ev(`H.ops.clock.DT`);
    let sent = 0, n = 0, e1 = 0;
    for (let i = 0; i < Math.round(3 / dt); i++) {
      // Note: a new entry on every tick makes the value differ each time; the worker may re-send it only twice a second.
      ev(`H.ops.diag.raise({ code: ${JSON.stringify(code)}, detail: 'tick-${i}' })`);
      const r = await w.send('advance', { dt, maxTicks: 1, requestId: undefined });
      n++;
    }
    const states = w.messages.filter((m) => m.type === 'snapshot').slice(-n);
    for (const m of states) if (m.data.views.some((v) => v.key === 'diag.log:[]')) sent++;
    const seconds = n * dt;
    console.log('sent', sent, 'of', n, 'ticks');
    ok('re-send rate <= 2 Hz (+1 for the first sample)', sent <= Math.ceil(seconds * 2) + 1 && sent >= 1, { sent, seconds, n });
    // Note: Main-thread mirror wiring (source level): view registered and interval table present.
    const host = fs.readFileSync(path.join(__dirname, '../public/endurance/js/96-ops-sim-host.js'), 'utf8');
    // Note: RC16-hz-1: the host's own interval rule is evaluated (not regex-matched); only the wiring `every: intervalOf(path)` stays a source match.
    const ivl = hostIntervalOf(host);
    ok('host interval rule evaluated: every mirrored view 0.5 s, only world.gate realtime', !!ivl && ivl('diag.log') === 0.5 && ivl('services.state') === 0.5 && ivl('world.gateRelease') === 0.5 && ivl('world.gate') === 0, ivl && [ivl('diag.log'), ivl('world.gate'), ivl('world.gateRelease')]);
    ok('host mirrors diag.log and passes every: intervalOf(path) to each watch', /diag:\s*\['log'\]/.test(host) && /every: intervalOf\(path\)/.test(host) && !/INTERVAL_VIEW\[/.test(host), null);
    const mut = (a, b) => { const f = hostIntervalOf(host.replace(a, b)); return !!f && f('diag.log') === 0.5 && f('services.state') === 0.5 && f('world.gate') === 0 && f('world.gateRelease') === 0.5; };
    ok('hz-1 mutants: slower/faster interval, extra realtime view or realtime dropped are detected', !mut('VIEW_INTERVAL = 0.5', 'VIEW_INTERVAL = 2') && !mut("new Set(['world.gate'])", "new Set(['world.gate', 'services.state'])") && !mut("new Set(['world.gate'])", 'new Set([])') && !mut('REALTIME_VIEW.has(path) ? 0 : VIEW_INTERVAL', 'VIEW_INTERVAL') && mut('VIEW_INTERVAL = 0.5', 'VIEW_INTERVAL = 0.5'), null);
    // Note: E-020: five busy watches, 5 s of world time; unthrottled (every 0) versus the host's 0.5 s rule.
    const terms = ev(`H.ops.term.list().map((t) => t.id)`);
    const thermTerm = terms.find((t) => /thermal/.test(t)) || terms[0], workTerm = terms.find((t) => /robotics/.test(t)) || terms[0];
    const five = [['work.list', [{ terminal: workTerm }]], ['thermview.summary', [thermTerm]], ['services.state', []], ['robots.list', []], ['runs.list', [{ limit: 60 }]]];
    const measure = async (every) => {
      for (const [p, a] of five) await w.send('watch', { key: p + ':' + JSON.stringify(a) + ':' + every, path: p, args: a, every });
      const from = w.messages.length;
      for (let i = 0; i < Math.round(5 / dt); i++) await w.send('advance', { dt, maxTicks: 1, requestId: undefined });
      let bytes = 0, pushes = 0;
      for (const m of w.messages.slice(from)) if (m.type === 'snapshot') for (const v of m.data.views) if (v.key.endsWith(':' + every)) { bytes += JSON.stringify(v.value).length; pushes++; }
      return { bytes, pushes };
    };
    const before = await measure(0), after = await measure(0.5);
    console.log('bytes per 5 s, five watches: before (unthrottled) ' + before.bytes + ' in ' + before.pushes + ' pushes; after (0.5 s) ' + after.bytes + ' in ' + after.pushes + ' pushes');
    ok('five watches: throttled pushes <= 2 Hz per watch (<= 5 x 11 in 5 s)', after.pushes <= 5 * 11, after);
    ok('five watches: throttling cuts bytes per 5 s to at most 60 % of unthrottled', before.pushes > 0 && after.bytes <= before.bytes * 0.6, { before, after });
    // Note: Worker default: a watch with no interval is throttled as well.
    const dflt = await w.send('watch', { key: 'services.state:[]:default', path: 'services.state', args: [] });
    ok('worker applies the 0.5 s default when the watch names no interval', dflt && dflt.value !== undefined && /Number\.isFinite\(Number\(m\.every\)\)[^;]*: 0\.5/.test(fs.readFileSync(path.join(__dirname, '../public/endurance/js/sim-worker-runtime.js'), 'utf8')), null);
    // Note: B1b machine channels: lifts and belts ride the existing 4 Hz snapshot (E-020); the mirror rebuilt from the deltas equals the worker rows and no extra push type exists.
    {
      const R = 1675, th = 700 / R;
      await w.send('player', { value: { pos: [R * Math.cos(th), -1.5, R * Math.sin(th)], zone: 1 } });
      const from = w.messages.length, n = Math.round(12 / dt);
      for (let i = 0; i < n; i++) await w.send('advance', { dt, maxTicks: 1, requestId: undefined });
      const snaps = w.messages.slice(from).filter((m) => m.type === 'snapshot');
      const vals = {};
      for (const m of w.messages) for (const [key, d] of Object.entries((m.data && (m.data.machines || (m.data.state && m.data.state.machines))) || {})) { const v = vals[key] || (vals[key] = []); for (let i = 0; i < d.indices.length; i++) v[d.indices[i]] = d.values[i]; }
      const truth = (key) => ev(`(() => { const ch = H.machineChannels.find((c) => c.key === '${key}'); const o = []; ch.rows.forEach((r, i) => ch.fields.forEach((f, j) => { o[i * ch.fields.length + j] = +r.m[f] || 0; })); return o; })()`);
      const bad = {};
      const same = (key) => { const t = truth(key), v = vals[key] || []; bad[key] = t.map((x, i) => [i, x, v[i]]).filter(([, x, y]) => (y === undefined ? x !== 0 : Math.abs(y - x) >= 1e-9)).slice(0, 4); return t.length > 0 && bad[key].length === 0; };
      const liftFields = ev(`H.machineChannels.find((c) => c.key === 'lifts').fields.join()`);
      ok('machine channels: lifts and belts registered, lift fields unchanged (13)', ev(`H.machineChannels.map((c) => c.key).join()`) === 'lifts,belts' && liftFields === 'x,v,a,tq,brake,door,hatch,ring,hub,time,trips,supply,gear', liftFields);
      ok('mirror rebuilt from the snapshot deltas equals the worker rows (lifts, belts)', same('lifts') && same('belts'), bad);
      ok('a running belt reached the mirror (speed > 0)', (vals.belts || []).some((x, i) => x > 1 && i % ev(`H.machineChannels.find((c) => c.key === 'belts').fields.length`) === 0), null);
      const seconds = n * dt;
      ok('machine mirror rides the per-tick snapshot: <= 4 pushes per world second, no extra message type', snaps.length <= Math.ceil(seconds * 4) + 1 && !w.messages.slice(from).some((m) => /machine|belt|lift/.test(m.type)), { snaps: snaps.length, seconds });
    }
    // Note: F-ops-2: the watch table is an LRU (touch moves a key to the young end) and reports evicted keys so the host drops stale cached views.
    {
      const evicted = [];
      const grab = (m) => { const e = (m.data && m.data.evicted) || (m.data && m.data.state && m.data.state.evicted) || []; evicted.push(...e); };
      const from = w.messages.length;
      await w.send('watch', { key: 'lru:keep', path: 'services.state', args: [], every: 5 });
      for (let i = 0; i < 2100; i++) {
        await w.send('watch', { key: 'lru:' + i, path: 'services.state', args: [], every: 5 });
        if (i % 200 === 0) { await w.send('touch', { keys: ['lru:keep'] }); await w.send('advance', { dt, maxTicks: 1, requestId: undefined }); }
      }
      await w.send('advance', { dt, maxTicks: 1, requestId: undefined });
      for (const m of w.messages.slice(from)) grab(m);
      ok('F-ops-2 table at its cap evicts the oldest untouched watch and reports it', evicted.includes('lru:0') && evicted.length >= 1, evicted.slice(0, 5));
      ok('F-ops-2 LRU: a touched watch survives the eviction wave', !evicted.includes('lru:keep'), evicted.length);
      const wsrc = fs.readFileSync(path.join(__dirname, '../public/endurance/js/sim-worker-runtime.js'), 'utf8');
      const lruWired = (src) => /m\.type === 'touch'/.test(src) && /evicted\.push\(old\)/.test(src) && /evicted: evicted\.splice\(0\)/.test(src);
      ok('F-ops-2 mutants: dropping the touch handler, the eviction report or its delivery is detected', lruWired(wsrc) && !lruWired(wsrc.replace("m.type === 'touch'", "m.type === 'touch-x'")) && !lruWired(wsrc.replace('evicted.push(old)', 'void 0')) && !lruWired(wsrc.replace('evicted: evicted.splice(0)', '')), null);
      const hsrc = fs.readFileSync(path.join(__dirname, '../public/endurance/js/96-ops-sim-host.js'), 'utf8');
      ok('F-ops-2 host touches the keys it reads and forgets evicted views', /type: 'touch'/.test(hsrc) && /state\.evicted/.test(hsrc) && /touched\.add\(key\)/.test(hsrc), null);
    }
    // Note: F-OPS-9: control feedback text comes from the worker's event (the authority), not from the replica's own press result.
    const hostSrc = fs.readFileSync(path.join(__dirname, '../public/endurance/js/96-ops-sim-host.js'), 'utf8');
    const wired = (src) => /events:\s*\['get'\]/.test(src) && /WORKER_ONLY = new Set\(\[[^\]]*'events\.get'/.test(src) && /WORKER_ONLY\.has\(path\) \? null : original\.apply/.test(src);
    ok('F-OPS-9 host mirrors events.get and never falls back to the replica event for it', wired(hostSrc), null);
    ok('F-OPS-9 mutants: dropping the view, the worker-only rule or the null fallback is detected', !wired(hostSrc.replace("events: ['get'],", '')) && !wired(hostSrc.replace("new Set(['events.get'])", 'new Set([])')) && !wired(hostSrc.replace('WORKER_ONLY.has(path) ? null : original.apply', 'original.apply')), null);
    const cb = ev(`H.ops.power.circuit(H.ops.power.circuitOf('bnd.gate_a1_door_1')).feeder`), rid = 'bnd.gate_a1.release_a_button';
    await w.command('dispatch.call', [cb, 'open', {}, { terminal: 'term.power.prog' }]);
    await w.send('jump', { seconds: 30 });
    const press = async () => { await w.command('panelControls.operate', [rid, 'lift', { by: 'player' }]); await w.command('panelControls.operate', [rid, undefined, { by: 'player' }]); const s = await w.read('controls.state', [rid]); const e = await w.read('events.get', [s.last]); const wt = await w.send('watch', { key: 'events.get:' + JSON.stringify([s.last]), path: 'events.get', args: [s.last], every: 0.5 }); return { e, wt: wt.value }; };
    const first = await press();
    const d1 = first.e && first.e.delivered && first.e.delivered[0];
    ok('F-OPS-9 worker event of a release press is readable and carries the worker text (leaf released ... cycles left)', !!d1 && /released/.test(d1.result || '') && JSON.stringify(first.wt) === JSON.stringify(first.e), first.e);
    for (let k = 0; k < 3; k++) { await w.send('jump', { seconds: 125 }); if (k < 2) await press(); }
    const last = await press();
    const d4 = last.e && last.e.delivered && last.e.delivered[0];
    ok('F-OPS-9 worker event of the refused press names the depleted battery (E-BND-0410) through read and watch', !!d4 && d4.error === 'E-BND-0410' && /[Bb]attery depleted/.test(d4.result || '') && JSON.stringify(last.wt) === JSON.stringify(last.e), last.e);
    const wr = await w.read('events.get', ['no-such-event']).catch((e) => e);
    ok('F-OPS-9 unknown event id reads as null (no replica fallback)', wr === null, wr);
  } finally { w.close(); }
  await compatForward();
  if (failed) { console.error(failed + ' check(s) failed'); process.exitCode = 1; } else console.log('worker views checks passed');
}
// Note: T022 bridge: every mirrored view resolves in a booted worker, is cloneable, is on the allowlist, throttled and names no story id; mutants edit a temp copy of the product tree.
const ENGINE_MUTANTS = {
  'view-missing-provider': { prop: 'provider', edits: [['96-ops-sim-host.js', "diag: ['log'],", "diag: ['log', 'noSuchProvider'],"]] },
  'allowlist-drift': { prop: 'allowlist', edits: [['sim-worker-runtime.js', "'receiver', ", '']] },
  'non-cloneable-view': { prop: 'cloneable', edits: [['94a-ops-source.js', 'datasets: () => [...datasets.values()],', 'datasets: () => [...datasets.values()].map((d) => Object.assign({ hook() {} }, d)),']] },
  'story-id-in-view': { prop: 'generality', edits: [['96-ops-sim-host.js', "diag: ['log'],", "diag: ['log', 'tl118'],"]] },
  'required-view-dropped': { prop: 'required', edits: [['96-ops-sim-host.js', "traffic: ['progress', 'queue', 'offers', 'pending', 'config'],", "traffic: ['offers', 'pending', 'config'],"]] },
  'allowlist-extra-name': { prop: 'allowlist', edits: [['sim-worker-runtime.js', "'receiver', ", "'receiver', 'zzUnusedRead', "]] },
  'unthrottled-view': { prop: 'throttle', edits: [['96-ops-sim-host.js', 'VIEW_INTERVAL = 0.5', 'VIEW_INTERVAL = 0']] },
};
// Note: views whose provider is not built yet may be listed here with their owner; a listed view that resolves is fine, an unlisted missing one fails.
const PENDING_PROVIDERS = {
  // Note: legacy guards: these providers come from non-headless or optional modules, absent in the booted worker; the host skips them.
  'world.irrigation': 'legacy guard', 'world.riverSpeed': 'legacy guard', 'world.waterDesign': 'legacy guard', 'world.hum': 'legacy guard', 'world.pumpRpm': 'legacy guard', 'atmo.doseRate': 'legacy guard', 'player.condition': 'legacy guard', 'prog.sources': 'legacy guard', 'prog.draft': 'legacy guard',
};
// Note: engine reads the UI needs from the worker (T022 wave 4); each must be a mirrored view.
const REQUIRED_VIEWS = ['provenance.view', 'reception.status', 'reception.gather', 'sources.list', 'sources.offers', 'sources.datasets', 'sources.dataset', 'plans.resolve', 'plans.match', 'plans.stale', 'plans.list', 'traffic.progress', 'traffic.queue', 'analysis.profiles', 'analysis.evaluate', 'evidence.conclusions', 'science.rows'];
// Note: names the worker allowlist keeps for direct bridge reads (w.read / OPS.sim.read) without a mirrored view.
const DIRECT_READS = new Set(['observe', 'gate', 'trace', 'catalogue', 'meta', 'snapshot', 'pressure', 'controlRecord', 'alarm', 'docking', 'health', 'mask', 'carry', 'source', 'marks', 'power']);
function hostViews(src) {
  const a = src.indexOf('const views = {'); if (a < 0) return null;
  let depth = 0, i = src.indexOf('{', a);
  for (let j = i; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}') { depth--; if (depth === 0) { i = [i, j]; break; } } }
  if (!Array.isArray(i)) return null;
  const body = src.slice(i[0], i[1] + 1).split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  try { return new Function('return ' + body)(); } catch (e) { return null; }
}
function plainProblem(v, seen = new Set(), at = '$') {
  if (typeof v === 'function' || typeof v === 'symbol') return at + ' is a ' + typeof v;
  if (v === null || typeof v !== 'object') return typeof v === 'number' && !Number.isFinite(v) ? at + ' is ' + v : null;
  if (seen.has(v)) return at + ' is circular';
  seen.add(v);
  const tag = Object.prototype.toString.call(v);
  if (tag !== '[object Object]' && tag !== '[object Array]') return at + ' is ' + tag;
  for (const k of Object.keys(v)) { const r = plainProblem(v[k], seen, at + '.' + k); if (r) { seen.delete(v); return r; } }
  seen.delete(v);
  return null;
}
async function engineViewsBody(dir) {
  const fails = [];
  const bad = (prop, msg) => fails.push(prop + ': ' + msg);
  const host = fs.readFileSync(path.join(dir, '96-ops-sim-host.js'), 'utf8'), runtime = fs.readFileSync(path.join(dir, 'sim-worker-runtime.js'), 'utf8');
  const views = hostViews(host);
  if (!views) { bad('views', 'host view table not parseable'); return fails; }
  const paths = Object.entries(views).flatMap(([r, ms]) => ms.map((m) => r + '.' + m));
  for (const r of REQUIRED_VIEWS) if (!paths.includes(r)) bad('required', r + ' is not a mirrored view');
  const al = /const READABLE = \[([^\]]*)\];/.exec(runtime);
  const allow = al ? [...al[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : null;
  if (!allow || !/READABLE\.includes\(method\)/.test(runtime)) { bad('allowlist', 'READABLE allowlist or its use missing in the worker runtime'); return fails; }
  for (const p of paths) if (!allow.includes(p.split('.')[1])) bad('allowlist', p + ' is mirrored but its method is not readable in the worker');
  const usedNames = new Set(paths.map((p) => p.split('.')[1]));
  for (const n of allow) if (!usedNames.has(n) && !DIRECT_READS.has(n)) bad('allowlist', n + ' is readable but no mirrored view uses it');
  const ivl = hostIntervalOf(host);
  const realtime = /const REALTIME_VIEW = new Set\(\[([^\]]*)\]\)/.exec(host);
  if (!ivl || !realtime || realtime[1].trim() !== "'world.gate'") bad('throttle', 'interval rule missing or realtime set is not exactly world.gate');
  else for (const p of paths) if (p !== 'world.gate' && !(ivl(p) >= 0.5)) bad('throttle', p + ' interval ' + ivl(p) + ' s is faster than 2 Hz');
  const w = createSimulation({ seed: 731, directory: dir });
  const ev = (code) => vm.runInContext(code, w.sandbox);
  try {
    await w.init(); await w.jump(5);
    const ids = ev(`(() => { const O = H.ops, f = (fn) => { try { return fn(); } catch (e) { return undefined; } };
      return { dataset: f(() => O.sources.datasets()[0].datasetId), record: f(() => O.records.list()[0].id), program: f(() => O.prog.list()[0].id), pos: f(() => O.flight.state().r), plan: f(() => O.plans.list()[0].planId), profile: f(() => O.analysis.profiles()[0].id),
        story: [].concat(f(() => O.sources.datasets().map((d) => d.datasetId)) || [], f(() => O.records.list().map((r) => r.id)) || [], f(() => O.prog.list().map((r) => r.id)) || [], f(() => O.sources.list().map((s) => s.id)) || []) }; })()`);
    const SAMPLE = {
      'sources.dataset': [ids.dataset], 'sources.manifest': [ids.dataset], 'sources.text': [ids.dataset], 'sources.received': [ids.dataset], 'sources.offers': [{}],
      'provenance.view': [ids.record], 'plans.resolve': ['do nothing'], 'plans.match': [ids.plan || 'none', []], 'plans.stale': [ids.plan || 'none'],
      'traffic.progress': ['none', {}], 'analysis.profile': [ids.profile], 'analysis.evaluate': [ids.profile, ids.record ? [ids.record] : []],
      'world.gate': [1], 'world.gateRelease': [0], 'flight.sunFrac': [ids.pos], 'science.rows': [ids.program], 'science.schedule': [ids.program], 'science.reception': [ids.program],
    };
    const pending = [], skipped = new Set();
    for (const p of paths) {
      const [r, m] = p.split('.');
      const exists = ev(`typeof (H.ops[${JSON.stringify(r)}] || {})[${JSON.stringify(m)}] === 'function'`);
      if (!exists) { if (PENDING_PROVIDERS[p]) pending.push(p); else bad('provider', p + ' does not resolve in the booted worker'); continue; }
      let value;
      // Note: a view that needs arguments the check cannot sample throws on none; it is skipped for cloning and measuring, not failed.
      try { value = ev(`H.ops.${r}.${m}(...${JSON.stringify(SAMPLE[p] || [])})`); } catch (e) { skipped.add(p); if (SAMPLE[p]) bad('provider', p + ' threw ' + e.message); continue; }
      let cloned = true; try { structuredClone(value); } catch (e) { cloned = false; }
      const problem = cloned ? plainProblem(value) : 'structuredClone failed';
      if (problem) bad('cloneable', p + ': ' + problem);
      // Note: the worker reads through the allowlist; a readable view must also answer a bridge read.
      try { await w.read(p, SAMPLE[p] || []); } catch (e) { skipped.add(p); bad('allowlist', p + ' bridge read failed: ' + e.message); }
    }
    const storyRe = /\b(?:[A-Z]{1,4}-?\d{2,5}|F\d{1,2})\b/i;
    const lowStory = new Set((ids.story || []).filter((x) => typeof x === 'string').map((x) => x.toLowerCase()));
    for (const p of paths) for (const part of p.split('.')) if (lowStory.has(part.toLowerCase()) || (/\d/.test(part) && storyRe.test(part))) bad('generality', p + ' names a story id');
    // Note: measured: each resolving view watched with the host interval re-sends at most twice a second.
    if (ivl && !fails.some((f) => f.startsWith('throttle'))) {
      const dt = ev('H.ops.clock.DT'), live = paths.filter((p) => !pending.includes(p) && !skipped.has(p) && ev(`typeof (H.ops[${JSON.stringify(p.split('.')[0])}] || {})[${JSON.stringify(p.split('.')[1])}] === 'function'`));
      const keyOf = (p) => 'ev:' + p;
      for (const p of live) await w.send('watch', { key: keyOf(p), path: p, args: SAMPLE[p] || [], every: ivl(p) });
      const from = w.messages.length, n = Math.round(3 / dt);
      for (let i = 0; i < n; i++) await w.send('advance', { dt, maxTicks: 1, requestId: undefined });
      const counts = {};
      for (const m of w.messages.slice(from)) if (m.type === 'snapshot') for (const v of m.data.views) if (v.key.startsWith('ev:')) counts[v.key] = (counts[v.key] || 0) + 1;
      for (const p of live) if ((counts[keyOf(p)] || 0) > Math.ceil(n * dt * 2) + 1) bad('throttle', p + ' pushed ' + counts[keyOf(p)] + ' times in ' + (n * dt).toFixed(1) + ' s');
    }
    if (pending.length) console.log('PENDING providers (not built yet): ' + pending.join(', '));
    console.log('engine views: ' + paths.length + ' mirrored, ' + pending.length + ' pending, ' + skipped.size + ' skipped (need arguments): ' + [...skipped].join(', '));
  } finally { w.close(); }
  return fails;
}
async function engineViewsMain() {
  const name = mutate.mutantArg(process.argv);
  if (name || process.argv.includes('--mutate=__list__')) mutate.checkName(name || '__list__', Object.keys(ENGINE_MUTANTS));
  if (!name) {
    let fails; try { fails = await engineViewsBody(SRC); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    if (fails.length) { for (const f of fails) console.log('FAIL ' + f); process.exit(1); }
    console.log('ok engine views: all properties hold');
    return;
  }
  const spec = ENGINE_MUTANTS[name], m = mutate.mutantDir({ edits: spec.edits, prefix: 'wv-' + name });
  try {
    let fails; try { fails = await engineViewsBody(m.dir); } catch (e) { fails = ['crash: ' + (e && e.message)]; }
    // Note: a mutant dies only through its own property, never through an unrelated crash.
    mutate.judge(name, fails.filter((f) => f.startsWith(spec.prop + ':')), fails.join(' | '));
  } finally { m.cleanup(); }
}

// Note: RC16-hz-2 / E-033: measured push rates of the two gate views; the host rule is read from 96-ops-sim-host.js, so removing world.gate from REALTIME_VIEW or making gateRelease realtime changes the measurement and fails.
async function gatePushRates() {
  const hostSrc = fs.readFileSync(path.join(__dirname, '../public/endurance/js/96-ops-sim-host.js'), 'utf8');
  const everyOf = (src, p) => { const f = hostIntervalOf(src); return f ? f(p) : NaN; };
  const run = async (src) => {
    const w = createSimulation({ seed: 731 });
    const ev = (code) => vm.runInContext(code, w.sandbox);
    try {
      await w.init(); await w.jump(5);
      const dt = ev('H.ops.clock.DT'), rid = 'bnd.gate_a1.release_a_button';
      // Note: gate 0 holds a running release (holdLeft, battery change every tick); gate 1 is requested open and closed so its leaf keeps moving.
      await w.command('panelControls.operate', [rid, 'lift', { by: 'player' }]); await w.command('panelControls.operate', [rid, undefined, { by: 'player' }]);
      await w.send('watch', { key: 'g', path: 'world.gate', args: [1], every: everyOf(src, 'world.gate') });
      await w.send('watch', { key: 'r', path: 'world.gateRelease', args: [0], every: everyOf(src, 'world.gateRelease') });
      const from = w.messages.length, n = Math.round(10 / dt), c = { g: 0, r: 0, gTicks: 0, rTicks: 0 };
      let lg = null, lr = null;
      for (let i = 0; i < n; i++) {
        if (i % 12 === 0) ev(`H.ops.world.requestGate(1, '${(i / 12) % 2 ? 'closed' : 'open'}')`);
        await w.send('advance', { dt, maxTicks: 1, requestId: undefined });
        const g = JSON.stringify(ev('H.ops.world.gate(1)')), r = JSON.stringify(ev('H.ops.world.gateRelease(0)'));
        if (g !== lg) c.gTicks++; if (r !== lr) c.rTicks++; lg = g; lr = r;
      }
      for (const m of w.messages.slice(from)) if (m.type === 'snapshot') for (const v of m.data.views) if (v.key === 'g' || v.key === 'r') c[v.key]++;
      return Object.assign(c, { seconds: n * dt });
    } finally { w.close(); }
  };
  const good = await run(hostSrc);
  console.log('gate pushes in ' + good.seconds + ' s: world.gate ' + good.g + ' of ' + good.gTicks + ' changed ticks; gateRelease ' + good.r + ' of ' + good.rTicks + ' changed ticks');
  const realtimeOk = (c) => c.gTicks >= 10 && c.g === c.gTicks, throttledOk = (c) => c.rTicks >= 10 && c.r <= Math.ceil(c.seconds * 2) + 1 && c.r >= 1;
  ok('E-033 measured: world.gate is pushed on every tick its value changes (leaf moving, >= 10 changes)', realtimeOk(good), good);
  ok('E-033 measured: world.gateRelease is pushed at most 2 Hz although its value changes every tick', throttledOk(good), good);
  const slowGate = await run(hostSrc.replace("new Set(['world.gate'])", 'new Set([])'));
  ok('E-033 mutant: world.gate dropped from the realtime set is detected by the measurement', !realtimeOk(slowGate), slowGate);
  const fastRelease = await run(hostSrc.replace("new Set(['world.gate'])", "new Set(['world.gate', 'world.gateRelease'])"));
  ok('E-033 mutant: world.gateRelease made realtime is detected by the measurement', !throttledOk(fastRelease), fastRelease);
}
// Note: RC17-boot-2: an ops-save-compat raised while the worker restores (lateInit) must reach the host as an 'event' message; evidence class: Simulation verified.
async function compatForward() {
  const compatEvents = async (dir) => {
    const w = createSimulation({ seed: 731, directory: dir, search: '', storage: { 'endurance.run.v1': 'not a save record' } });
    try { await w.init(); return w.messages.filter((m) => m.type === 'event' && m.data && m.data.name === 'ops-save-compat'); } finally { w.close(); }
  };
  const good = await compatEvents(SRC);
  ok('RC17-boot-2: an unreadable save raised during worker init is forwarded as ops-save-compat', good.length === 1 && !!good[0].data.payload && good[0].data.payload.problem === 'unreadable', good.map((m) => m.data));
  // Note: the mutant restores the late attach (listeners after lateInit), the old behaviour.
  const src = require('node:fs').readFileSync(path.join(SRC, 'sim-worker-runtime.js'), 'utf8');
  const attach = /^ *for \(const name of forwarded\) H\.events\.on\(name,[^\n]*\n/m.exec(src);
  ok('RC17-boot-2: the forwarded-listener attach line is present exactly once', !!attach && src.split('for (const name of forwarded)').length === 2, null);
  if (!attach) return;
  const late = await withMutantDir({ edits: [['sim-worker-runtime.js', attach[0], ''], ['sim-worker-runtime.js', "    H.events.on('ops-tick'", attach[0] + "    H.events.on('ops-tick'"]], prefix: 'compat-forward' }, compatEvents);
  ok('RC17-boot-2 mutant: attaching the listeners after lateInit loses the compat event (detected)', late.length === 0, late.map((m) => m.data));
}
// Note: evaluates the host's VIEW_INTERVAL, REALTIME_VIEW and intervalOf declarations as written in 96-ops-sim-host.js.
function hostIntervalOf(src) {
  const parts = ['VIEW_INTERVAL', 'REALTIME_VIEW', 'intervalOf'].map((n) => new RegExp('^\\s*const ' + n + ' = [^\\n]*;$', 'm').exec(src));
  if (parts.some((x) => !x)) return null;
  try { return new Function(parts.map((x) => x[0]).join('\n') + '\nreturn intervalOf;')(); } catch (e) { return null; }
}
async function assertRejects(fn, name) { try { await fn(); ok(name, false, 'did not reject'); } catch (e) { ok(name, /not writable|not readable|unknown/.test(e.message), e.message); } }
main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
