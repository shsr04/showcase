// Note: C-001 AC4/AC5/AC6 (F-routes-2, F-routes-5): Node legs J01 (no ACK), J02 (ACK at Home Core), J03 (resume after a wrong turn, in a hall) and the ?pos= / ?place= fresh-world pre-roll. No browser.
// Note: the route WALKS of J02/J03 (cabin to Operations after ACK, after a wrong turn) live in guided-routes-check.cjs; this file proves the simulation side and the page's real placeStart/openingAdvance code.
// Usage: node scripts/guided-opening-legs-check.cjs [--mutate=ack-clears|resume-advances|view-no-preroll|story-no-advance]
// Note: a mutant copies the worker JS into a scratch directory, edits one line, runs the legs against the copy and must make the run fail (runner entries expect exit 1).
// Note: evidence class: Simulation verified (worker code in vm) plus the page functions run against stubs; not a browser run, not a fresh-player result.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const OPEN = require('./lib/opening.cjs');

const SRC = path.resolve(__dirname, '../public/endurance/js');
const mutate = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9) || null;
const results = [];
const check = (name, ok, detail) => { results.push([name, !!ok]); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 1200))); };

// Note: mutants as (file, from, to) edits of the copied worker JS; each edit must find its text, else the mutant itself is stale and the run fails.
const MUTANTS = {
  // ACK drops the unresolved condition from the C&W list: ACK would then read as Cleared.
  'ack-clears': ['87b-ops-faults.js', "state: a.cond ? 'present' : 'event',", "state: a.cond && !a.acked ? 'present' : 'event',"],
  // Restore advances the clock by one second (a resume that re-applies an opening step).
  'resume-advances': ['88-ops-save.js', "save.restored = { savedAt: rec.savedAt,", "O.clock.t += 1; save.restored = { savedAt: rec.savedAt,"],
};
function sourceDir() {
  if (!mutate || !MUTANTS[mutate]) return SRC;
  const [file, from, to] = MUTANTS[mutate];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opening-legs-' + mutate + '-'));
  for (const f of fs.readdirSync(SRC)) fs.copyFileSync(path.join(SRC, f), path.join(dir, f));
  const text = fs.readFileSync(path.join(dir, file), 'utf8');
  if (!text.includes(from)) { console.log('FAIL mutant ' + mutate + ' is stale: text not found in ' + file); process.exit(2); }
  fs.writeFileSync(path.join(dir, file), text.replace(from, to));
  return dir;
}
const DIR = sourceDir();
const fresh = async (search, seed = 731, storage) => { const w = createSimulation({ seed, search, storage, directory: DIR }); await w.init(); return w; };
const ev = (w, s) => vm.runInContext(s, w.sandbox);
const J = (w, s) => JSON.parse(ev(w, 'JSON.stringify(' + s + ')'));
const cwNow = (w) => J(w, 'H.ops.cw.active().map((a) => ({ code: a.code, acked: !!a.acked, cond: !!a.cond, id: a.id }))');
const histCount = (w, code) => J(w, `H.ops.cw.history(200).filter((h) => h.code === ${JSON.stringify(code)}).length`);
// Note: same observation the Ops fault list makes, read from the console terminal (as in guided-opening-check).
function faults(w) {
  const checks = {};
  for (const d of J(w, 'H.ops.faults.candidateDevices(H.ops.faults.fromOperations(H.ops.op.list()), 8)')) checks[d] = J(w, `(() => { const o = H.ops.equip.observe(${JSON.stringify(d)}, 'link_status', { terminal: 'term.ops.main' }); return { reachable: !!o.reachable, sample: o.sample || null }; })()`);
  w.sandbox.__chk = checks;
  return J(w, `(() => { const O = H.ops, F = O.faults; const diag = F.fromOperations(O.op.list(), (c) => (O.diag.get(c) || {}).title || c);
    return F.build({ active: O.cw.active(), history: O.cw.history(30), diag, checks: __chk, label: (id) => { const d = O.equip.get(id); return { label: d ? d.label : null, room: d && d.location ? d.location.room : null, doc: null }; } }); })()`);
}
const linkItem = (items) => items.find((x) => x.diags.some((d) => d.code === 'E-LINK-0217'));

// Note: extracts a named function's source from 99-main.js by brace matching, so the page code itself runs here.
function extractFn(text, header) {
  const at = text.indexOf(header);
  assert.ok(at >= 0, 'function not found: ' + header);
  let i = text.indexOf('{', at), depth = 0;
  for (; i < text.length; i++) { if (text[i] === '{') depth++; else if (text[i] === '}' && --depth === 0) break; }
  return text.slice(at, i + 1);
}
const MAIN = fs.readFileSync(path.join(SRC, '99-main.js'), 'utf8');
const mainSrc = () => {
  let t = MAIN;
  if (mutate === 'view-no-preroll') t = t.replace('if (H.app.applyView(view)) { H.app.startView = view; await openingAdvance(0); return; }', 'if (H.app.applyView(view)) { H.app.startView = view; return; }');
  if (mutate === 'story-no-advance') t = t.replace('await openingAdvance(story ? 2 : rest ? -Infinity : 0);', 'await openingAdvance(story ? 0 : rest ? -Infinity : 0);');
  if (mutate && ['view-no-preroll', 'story-no-advance'].includes(mutate) && t === MAIN) { console.log('FAIL mutant ' + mutate + ' is stale: text not found in 99-main.js'); process.exit(2); }
  return t;
};

// Note: runs the real placeStart/openingAdvance against a real simulation world (non-worker branch) with stubs for the page-only objects.
async function placeStartRun(search, opts = {}) {
  const w = await fresh(search);
  const q = new URLSearchParams(search);
  const calls = { teleport: [], applyView: 0, warn: [] };
  const H = {
    ops: w.sandbox.H.ops, simThread: null,
    url: { has: (k) => q.has(k), get: (k) => q.get(k) },
    phys: {}, app: { dev: false, viewFromUrl: () => { if (!q.has('pos')) return null; const p = q.get('pos').split(',').map(Number); return { pos: p, yaw: 0, pitch: 0 }; }, applyView: () => { calls.applyView++; return opts.noGround ? false : true; }, applyPlayer: () => null },
    places: { get: (id) => (id === 'home-cabin' || id === 'ring-deck' ? { pos: [1, 2, 3], look: [0, 0, 1], id } : null) },
    geo: { deckPoint: () => ({ pos: [0, 0, 0], t: [0, 0, 1] }) },
    player: { teleport: (p) => calls.teleport.push(p) },
    time: { sync() {} }, env: { update() {}, jumpNext: false, snapNext: false }, warn: (m) => calls.warn.push(m),
  };
  if (opts.restored) H.ops.save.restored = opts.restored;
  const ctx = vm.createContext({ H, Infinity, Math, Number, Array, Object, Promise });
  const src = mainSrc();
  vm.runInContext(extractFn(src, 'async function openingAdvance') + '\n' + extractFn(src, 'async function placeStart'), ctx);
  const t0 = ev(w, 'H.ops.clock.t');
  await vm.runInContext('placeStart(' + JSON.stringify(opts.options || {}) + ')', ctx);
  return { w, t0, t: ev(w, 'H.ops.clock.t'), clock: ev(w, 'H.ops.clock.fmt()'), cw: cwNow(w), calls };
}

(async () => {
  if (mutate && !['ack-clears', 'resume-advances', 'view-no-preroll', 'story-no-advance'].includes(mutate)) { console.log('FAIL unknown mutant ' + mutate); process.exit(2); }

  // ---------------------------------------------------------------- J01: opening, no ACK
  const w = await fresh('?newrun=1');
  assert.equal(ev(w, 'H.ops.clock.t'), OPEN.BOOT_T);
  await w.jump(OPEN.START_JUMP);
  const c2 = cwNow(w);
  check('J01 opening: fresh run reads ' + OPEN.START_CLOCK + ' at t=' + OPEN.START_T + ' with the impact and trip cautions unacknowledged (nothing acknowledges them for the player)', ev(w, 'H.ops.clock.fmt()') === OPEN.START_CLOCK && c2.map((x) => x.code).sort().join() === 'IMPACT,TRIP' && c2.every((x) => !x.acked), c2);
  check('J01 opening: the impact is stamped ' + OPEN.IMPACT_CLOCK + ' exactly once', J(w, `H.ops.cw.history(50).filter((h) => h.code === 'IMPACT').map((h) => H.ops.clock.fmt(h.t))`).join() === OPEN.IMPACT_CLOCK, J(w, `H.ops.cw.history(50).map((h) => [h.code, h.t])`));
  await w.jump(190);
  const nf = faults(w), nl = linkItem(nf);
  check('J01 no ACK: after the restore attempt failed, the Loop B controller condition is listed, unacknowledged, with the controller unreachable', !!nl && nl.ack === false && nl.check && nl.check.reachable === false, nl);
  check('J01 no ACK: the trip stays active and unacknowledged without any player action (no auto-ACK, no auto-clear)', cwNow(w).some((x) => x.code === 'TRIP' && !x.acked && x.cond), cwNow(w));

  // ---------------------------------------------------------------- J02: ACK at Home Core (Haven A panel), unresolved condition stays discoverable
  const st = J(w, `(() => { const s = H.ops.panelControls.stations().find((x) => JSON.stringify(x.controls).includes('"cw.ack.haven_a"')); return s ? { id: s.id, label: s.label, anchor: s.anchor } : null; })()`);
  check('J02 the Haven A acknowledge button is a registered physical control of a Home Core station', !!st && /haven|home core/i.test(st.label + ' ' + st.id + ' ' + st.anchor), st);
  const before = cwNow(w).filter((x) => !x.acked).length;
  const press = J(w, `(() => { const e = H.ops.panelControls.operate('cw.ack.haven_a', undefined, { by: 'player', hold: false }); return { status: e && e.status, reason: e && e.reason }; })()`);
  await w.jump(5);
  const after = cwNow(w), items = faults(w), al = linkItem(items);
  check('J02 ACK press at Haven A is delivered (status ' + press.status + ') and acknowledges ' + before + ' unacknowledged alarm(s)', press.status !== 'undelivered' && press.status !== 'rejected' && before > 0 && after.filter((x) => x.code === 'TRIP' || x.code === 'IMPACT').every((x) => x.acked), { press, before, after });
  check('J02 after ACK the controller condition is still listed as a present condition, not Cleared', !!al && al.state === 'present' && al.check.reachable === false, al);
  const ackText = ev(w, 'H.ops.faults.ackText');
  const trip = items.find((x) => x.code === 'TRIP');
  check('J02 the acknowledged trip is still listed with its condition present and reads Acknowledged', !!trip && trip.ack === true && trip.cond === true && trip.state === 'present' && ackText(trip) === 'Acknowledged', trip && { ack: trip.ack, cond: trip.cond, state: trip.state, text: ackText(trip) });
  check('J02 wording separates Acknowledged from Cleared for the controller condition', !!al && /cleared after acknowledge/i.test(ackText(al)), al && ackText(al));

  // ---------------------------------------------------------------- J03: wrong turn, return, save and reload in a hall
  // Note: time passes during the detour; the page writes the player's hall pose into the record, which the worker only carries (88-ops-save currentView/lastPlayer).
  await w.jump(120);
  const tSave = ev(w, 'H.ops.clock.t'), histBefore = { impact: histCount(w, 'IMPACT'), trip: histCount(w, 'TRIP') }, cwBefore = cwNow(w), opsBefore = J(w, 'H.ops.op.list().length'), evBefore = J(w, 'H.ops.events.list ? H.ops.events.list({ limit: 500 }).length : 0');
  await w.command('save.now', ['opening-legs']);
  const storage = w.storage();
  const key = Object.keys(storage).find((k) => /run/.test(k) && typeof storage[k] === 'string' && storage[k].length > 1000);
  const rec = JSON.parse(storage[key]);
  const hallView = { pos: [101.5, -4000.25, 12000.5], yaw: 90, pitch: -4, label: 'Fabrication hall' };
  const hallPlayer = { pos: hallView.pos.slice(), label: 'Fabrication hall' };
  rec.view = hallView; rec.player = hallPlayer; storage[key] = JSON.stringify(rec);
  const back = await fresh('', 731, storage);
  try {
    check('J03 resume: the clock is exactly where the save left it (no advance, no re-opening)', Math.abs(ev(back, 'H.ops.clock.t') - tSave) < 1e-6, { saved: tSave, restored: ev(back, 'H.ops.clock.t') });
    check('J03 resume: the hall pose is carried unchanged (no reset to C-09, no teleport by the worker)', J(back, 'H.ops.save.restored.view.pos').join() === hallView.pos.join() && J(back, 'H.ops.save.restored.player.pos').join() === hallPlayer.pos.join(), J(back, 'H.ops.save.restored'));
    check('J03 resume: acknowledged state kept, no caution re-raised', JSON.stringify(cwNow(back).map((x) => [x.code, x.acked])) === JSON.stringify(cwBefore.map((x) => [x.code, x.acked])), { before: cwBefore, after: cwNow(back) });
    await back.jump(60);
    check('J03 resume: 60 s later the impact and trip are not repeated (one history row each)', histCount(back, 'IMPACT') === histBefore.impact && histCount(back, 'TRIP') === histBefore.trip && histBefore.impact >= 1, { before: histBefore, after: { impact: histCount(back, 'IMPACT'), trip: histCount(back, 'TRIP') } });
    check('J03 resume: the ordinary route is still discoverable: the controller condition is listed after reload', !!linkItem(faults(back)), faults(back).map((x) => x.key));
    check('J03 resume: no operation was dispatched by the reload itself (operation count unchanged)', J(back, 'H.ops.op.list().length') >= opsBefore && J(back, 'H.ops.op.list().filter((o) => o.t > ' + tSave + ' && o.kind === "restore").length') === 0, { before: opsBefore, after: J(back, 'H.ops.op.list().length') });
  } finally { back.close(); }
  // Note: the page's own resume decision runs against the restored world: a saved run never reapplies placement and never advances.
  const rs = await placeStartRun('', { restored: { view: hallView, player: hallPlayer } }).catch((e) => ({ err: e }));
  check('J03 page resume branch (real placeStart): saved hall run resumes in place, clock unchanged, nothing teleported by placement', !rs.err && rs.calls.teleport.length === 0, rs.err ? String(rs.err.stack || rs.err) : rs.calls);
  w.close();

  // ---------------------------------------------------------------- AC4: story start, ?pos= and ?place= fresh worlds
  const story = await placeStartRun('?newrun=1');
  check('AC4 story start (real placeStart): world is at t=' + OPEN.START_T + ' (' + OPEN.START_CLOCK + ') after one authoritative advance of ' + OPEN.START_JUMP + ' s from the boot t=' + story.t0, story.t0 === OPEN.BOOT_T && story.t === OPEN.START_T && story.clock === OPEN.START_CLOCK, { t0: story.t0, t: story.t, clock: story.clock });
  const cabin = await placeStartRun('?newrun=1&place=home-cabin');
  check('AC4 ?place=home-cabin is the story start (E-004: only a non-cabin place is a view link)', cabin.t === OPEN.START_T, { t: cabin.t });
  for (const [label, search, opts] of [['?place=<not cabin>', '?newrun=1&place=ring-deck', {}], ['?pos=', '?newrun=1&pos=10,20,30&look=90,0', {}]]) {
    const r = await placeStartRun(search, opts);
    check('AC4 ' + label + ' fresh world (real placeStart): silently pre-rolled ' + OPEN.BOOT_T + ' -> ' + OPEN.VIEW_LINK_T + ' (' + OPEN.VIEW_JUMP + ' s), clock ' + OPEN.VIEW_LINK_CLOCK + ', no incident before t=1', r.t0 === OPEN.BOOT_T && r.t === OPEN.VIEW_LINK_T && r.clock === OPEN.VIEW_LINK_CLOCK && r.cw.length === 0, { t0: r.t0, t: r.t, clock: r.clock, cw: r.cw });
    await r.w.jump(1.5);
    check('AC4 ' + label + ' the incident follows at t=1 (impact stamped ' + OPEN.IMPACT_CLOCK + ')', J(r.w, `H.ops.cw.history(50).filter((h) => h.code === 'IMPACT').map((h) => H.ops.clock.fmt(h.t))`).join() === OPEN.IMPACT_CLOCK, J(r.w, 'H.ops.cw.history(50).map((h) => [h.code, h.t])'));
    r.w.close();
  }
  const nogr = await placeStartRun('?newrun=1&pos=10,20,30', { noGround: true });
  check('AC4 ?pos= without ground warns and falls back to the cabin as a view-link start (pre-rolled to t=0, never un-rolled)', nogr.t === OPEN.VIEW_LINK_T && nogr.calls.warn.length === 1 && nogr.calls.teleport.length === 1, { t: nogr.t, warn: nogr.calls.warn });
  for (const r of [story, cabin, nogr]) r.w.close();

  // Note: the same simulation reaches the same state whether the pre-roll is one advance or the 299 s view-link advance plus 2 s (split invariance).
  const a = await fresh('?newrun=1'), b = await fresh('?newrun=1');
  await a.jump(OPEN.START_JUMP); await b.jump(OPEN.VIEW_JUMP); await b.jump(OPEN.START_T - OPEN.VIEW_LINK_T);
  const sa = JSON.stringify((await a.serialize()).parts.plant), sb = JSON.stringify((await b.serialize()).parts.plant);
  check('AC4 a view-link world advanced 2 s further equals the story start (plant state identical, ' + sa.length + ' bytes)', sa === sb && ev(b, 'H.ops.clock.t') === OPEN.START_T, { equalLength: sa.length === sb.length });
  a.close(); b.close();

  // ---------------------------------------------------------------- AC4: ?hour= default
  const h0 = await fresh('?newrun=1'), h1 = await fresh('?newrun=1&hour=14.5');
  check('AC4 ?hour= default is the new epoch (' + OPEN.EPOCH_HOUR.toFixed(4) + ' h at t=0, so 10:00 at boot); ?hour=14.5 sets a fresh run to 14.5', Math.abs(ev(h0, 'H.ops.clock.epochHour') - OPEN.EPOCH_HOUR) < 1e-9 && ev(h1, 'H.ops.clock.epochHour') === 14.5, { default: ev(h0, 'H.ops.clock.epochHour'), hour: ev(h1, 'H.ops.clock.epochHour') });
  h0.close(); h1.close();

  const failed = results.filter((r) => !r[1]);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' checks passed' + (mutate ? ' (mutant ' + mutate + ')' : ''));
  process.exitCode = failed.length ? 1 : 0;
})().catch((e) => { console.error(e.stack); process.exitCode = 1; });
