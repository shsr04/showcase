// Targeted C-034 / A60 check: handheld Ops tablet model on the candidate simulation (Node only, no browser).
// Usage: node scripts/guided-tablet-check.cjs [--mutate=NAME | --mutate=all | --list-mutants]
// Note: a mutant copies the JS directory, breaks one guard, and the check must then exit non-zero; --mutate=all runs every mutant and passes only when each one fails.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const vm = require('node:vm');
const { createDocument } = require('./lib/dom-stub.cjs');
const { createSimulation } = require('./lib/simulation.cjs');
const mu = require('./lib/mutate.cjs');
const REAL = path.join(__dirname, '../public/endurance/js');
const MODEL = '95a-ops-tablet.js';
const UI = '87e-ops-tablet-ui.js';

// Note: mutant = {file, from, to}; the lib requires `from` exactly once so a refactor cannot silently disarm the mutant.
const MUTANTS = {
  idlit: { file: MODEL, from: 'for (const d of OPS.controls.list()) {', to: "for (const d of OPS.controls.list().filter((q) => !q.id.startsWith('docking.'))) {" },
  noguardlift: { file: MODEL, from: 'const r = localOp(id, act, {', to: "const r = d.kind === 'button' ? OPS.controls.press(id, { by: 'player', via: 'tablet', local: d.station }, { hold: false }) : localOp(id, act, {" },
  radius3: { file: '95-ops-controls.js', from: 'const w = 2 + (st.hw || 0);', to: 'const w = 3 * (2 + (st.hw || 0));' },
  nofront: { file: '95-ops-controls.js', from: '* st.normal[2] <= 0;', to: '* st.normal[2] <= 1e9;' },
  noroom: { file: MODEL, from: 'if (a && b && a !== b) return { ok: false, check: \'room\'', to: 'if (false) return { ok: false, check: \'room\'' },
  noorigin: { file: '81-ops-core.js', from: "'by', 'via', 'remote']", to: "'by']" },
  nohonest: { file: MODEL, from: 'const live = !!rec.powered && rec.hostReachable !== false;', to: 'const live = true;' },
  uiesc: { file: UI, from: "if (e.code === 'Escape') { stop();", to: "if (e.code === 'EscapeX') { stop();" },
  uiconsole: { file: UI, from: '&& !H.app.console && !(H.input && H.input.captured)', to: '&& !(H.input && H.input.captured)' },
  uicapture: { file: UI, from: "if (H.input.capture) safe(() => H.input.capture(true));", to: '' },
  uirate: { file: UI, from: 'H.time.real - S.last >= 1 &&', to: 'true &&' },
  uidirect: { file: UI, from: 'const r = safe(() => T.operate(id, action,', to: 'OPS.controls.press(id, {}); const r = safe(() => T.operate(id, action,' },
  uiregister: { file: UI, from: "OPS.persist.register('tablet', {", to: "OPS.persist.register('tabletX', {" },
  uiload: { file: UI, from: 'if (d && TABS.some((t) => t[0] === d.tab)) S.tab = d.tab;', to: '' },
  uisave: { file: UI, from: 'save: () => { stashEditor(); return { tab: S.tab, sel: S.sel,', to: 'save: () => { stashEditor(); return { sel: S.sel,' },
  newwrite: { file: MODEL, from: 'const localOp = PC.operate;', to: 'const localOp = PC.operate; OPS.prog.save && OPS.prog.save({ id: "x" });' },
};

const arg = process.argv.find((a) => a.startsWith('--mutate='));
const mutate = arg ? arg.slice(9) : null;
if (process.argv.includes('--list-mutants')) { console.log(Object.keys(MUTANTS).join('\n')); process.exit(0); }

if (mutate === 'all') {
  // Note: every mutant runs in its own process, up to 4 at a time; a child gets CHILD_MS before it is killed and counted as broken.
  const CHILD_MS = 150000;
  const names = Object.keys(MUTANTS);
  let running = 0, next = 0, finished = 0; const bad = [], broken = [], children = new Set();
  const t0 = Date.now();
  // Note: a signal to this parent ends the children too, so no mutant run or temp copy outlives it.
  let stopping = false;
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    for (const c of children) c.kill('SIGTERM');
    const done = () => { if (!children.size) process.exit(code); };
    for (const c of children) c.on('close', done);
    setTimeout(() => { for (const c of children) c.kill('SIGKILL'); process.exit(code); }, 3000).unref();
    done();
  });
  const launch = () => {
    while (!stopping && running < 4 && next < names.length) {
      const name = names[next++];
      running++;
      const c = cp.spawn(process.execPath, [__filename, '--mutate=' + name], { stdio: ['ignore', 'pipe', 'pipe'] });
      children.add(c);
      let out = '', timedOut = false;
      const timer = setTimeout(() => { timedOut = true; c.kill('SIGTERM'); setTimeout(() => c.kill('SIGKILL'), 3000).unref(); }, CHILD_MS);
      c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
      c.on('close', (code) => {
        clearTimeout(timer);
        children.delete(c); running--; finished++;
        // Note: only exit 1 with the MUTANT-KILLED marker is a kill; exit 2, a timeout or a signal is a broken mutant, exit 3 a survivor.
        const marker = out.split('\n').find((l) => l.startsWith('MUTANT-')) || '';
        if (stopping) return;
        if (code === 1 && marker) console.log('killed   ' + name + '  <- ' + marker.replace(/^MUTANT-\w+ [^:]*: ?/, '').slice(0, 140));
        else if (code === 3) { bad.push(name); console.log('SURVIVED ' + name); }
        else { broken.push(name); console.log('BROKEN   ' + name + ' (' + (timedOut ? 'timeout after ' + CHILD_MS / 1000 + ' s' : 'exit ' + code) + ')  <- ' + (marker || out.trim().split('\n').pop() || '').slice(0, 140)); }
        if (finished >= names.length) {
          console.log(bad.length || broken.length ? 'FAIL: surviving mutants: ' + (bad.join(', ') || 'none') + '; broken mutants: ' + (broken.join(', ') || 'none') : 'PASS: all ' + names.length + ' mutants killed in ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
          process.exitCode = bad.length || broken.length ? 1 : 0;
        }
        launch();
      });
    }
  };
  launch();
  return;
}

const P = (lines) => lines.join('\n');
const check = async (dir) => {
  const world = createSimulation({ seed: 731, directory: dir });
  try {
    await world.init();
    await world.jump(5);
    const H = world.sandbox.H, O = H.ops, PC = O.panelControls, T = O.tablet;
    assert.ok(T, 'OPS.tablet is registered');
    const seq = () => O.events.seq;
    const SRC = fs.readFileSync(path.join(dir, MODEL), 'utf8');

    // 1. A61 registry coverage: every registered control is listed by its registered label and legend, grouped; no id literal in the tablet code.
    const E = T.entries();
    const reg = O.controls.list().filter((d) => !(PC.list().find((p) => p.id === d.id) || {}).foreign);
    assert.equal(E.length, reg.length, 'one tablet entry per registered control');
    for (const d of reg) {
      const e = E.find((x) => x.id === d.id);
      assert.ok(e, 'entry for ' + d.id);
      assert.equal(e.label, d.label, 'registered label verbatim for ' + d.id);
      assert.equal(e.kind, d.kind);
    }
    const sv = E.find((e) => e.id === 'docking.sequencer.survey_radiator_b_button');
    assert.equal(sv.label, 'Hull crawler · survey radiator b mission');
    assert.equal(JSON.stringify(sv.legendLines), JSON.stringify(['SURVEY', 'RADIATOR B']));
    assert.equal(sv.station, 'station.docking');
    assert.ok(sv.room, 'room is named');
    const G = T.groups(E);
    assert.ok(G.length > 20, 'many station groups');
    assert.equal(G.reduce((n, g) => n + g.rows.length, 0), E.length, 'every entry is in exactly one group');
    assert.ok(G.every((g) => g.rows.every((r) => (r.station || null) === (g.station || null))), 'groups are by station');
    // Note: a control added by data only (no plate) appears without code.
    O.controls.add({ id: 'zz.fixture.button', label: 'Fixture · extra mission', kind: 'button', host: 'ctl.docking', subsystem: 'docking', location: { area: 'Fixture hall', room: 'Fixture room', pos: null } });
    const E2 = T.entries();
    const fx = E2.find((e) => e.id === 'zz.fixture.button');
    assert.ok(fx && fx.label === 'Fixture · extra mission' && fx.onPlate === false, 'fixture control appears by data only');
    assert.ok(!/['"`](station|docking|bnd|power|cw|thermal|water|transport|science|fire|robots|comms|ctl|term|panel|zz)\.[a-z_]/.test(SRC.replace(/\/\/.*$/gm, '')), 'no control or equipment id literal in tablet code');

    // 2. A62 equivalence with the plate: the same events, the guard cover, detents.
    let tabEv = null;
    const eye = [11, 0, 0], st = { id: 'fixture.station', pos: [10.5, 0, 0], normal: [1, 0, 0], hw: 0.4 };
    const unbind = (id) => { for (const s of O.events.subscribers(id, '*')) O.events.unsubscribe(s.id); };
    // Note: stations are not placed in the worker; the tablet reads placed records through stationRecords, which the check replaces by fixtures.
    const shape = (ev) => ({ event: ev.event === 'ON' || ev.event === 'OFF' ? 'TOGGLE' : ev.event, status: ev.status, origin: Object.keys(ev.origin).filter((k) => k !== 'via').sort(), by: ev.origin.by, delivered: ev.delivered.length });
    const pool = (kind, guard) => PC.list().filter((c) => c.kind === kind && !!c.guard === guard && !c.foreign && !/^cw\./.test(c.id));
    const mk = (id) => { const c = O.controls.get(id); st.id = c.station; T.stationRecords = () => [Object.assign({}, st, { id: c.station })]; };
    for (const [kind, guard] of [['button', false], ['switch', false], ['key', false], ['selector', false]]) {
      const [a, b] = pool(kind, guard);
      assert.ok(a && b, 'pool for ' + kind);
      unbind(a.id); unbind(b.id);
      mk(a.id);
      const rT = T.operate(a.id, undefined, { eye, hold: false, mode: 'local' });
      assert.ok(rT.ok && rT.event, kind + ': tablet contact fires an event ' + JSON.stringify(rT));
      assert.equal(rT.event.origin.via, 'tablet', 'origin records the tablet');
      tabEv = rT.event;
      assert.equal(rT.event.origin.local, O.controls.get(a.id).station);
      const rP = PC.operate(b.id, undefined, { by: 'player', hold: false });
      assert.equal(JSON.stringify(shape(rT.event)), JSON.stringify(shape(rP)), kind + ': tablet and plate events have the same shape');
      assert.ok(!('via' in rP.origin), 'plate event has no tablet origin');
    }
    {
      const [g] = pool('button', true);
      unbind(g.id); mk(g.id);
      const before = seq();
      const r1 = T.operate(g.id, undefined, { eye, hold: false, mode: 'local' });
      assert.equal(r1.lifted, true, 'guarded button: first contact only lifts the cover');
      assert.equal(seq(), before, 'lifting fires no event');
      const r2 = T.operate(g.id, undefined, { eye, hold: false, mode: 'local' });
      assert.ok(r2.event && r2.event.status === 'no-receiver', 'second contact presses ' + JSON.stringify(r2.event && r2.event.status));
    }
    {
      const [s] = pool('selector', false);
      mk(s.id);
      const d = O.controls.get(s.id);
      const to = d.values[d.values.length - 1];
      const r = T.operate(s.id, to, { eye, mode: 'local' });
      assert.ok(r.event && r.event.event === 'SELECTED' && r.event.payload.value === to, 'selector honours the detent label');
      const again = T.operate(s.id, to, { eye, mode: 'local' });
      assert.equal(again.ok, false, 'a detent already set fires nothing');
    }

    // 3. A63 local reach: one function, shared with the plate.
    const PSTN = { id: 'fixture.station', pos: [10.5, 0, 0], normal: [1, 0, 0], hw: 0.4 };
    T.compartmentAt = () => 'atm.fixture';
    const near = T.reachLocal([11.5, 0, 0], null, PSTN);
    assert.ok(near.ok, 'in front, inside the envelope: reachable');
    assert.equal(T.reachLocal([14.5, 0, 0], null, PSTN).check, 'distance', 'beyond 2 m + half width: not reachable');
    assert.equal(T.reachLocal([9.5, 0, 0], null, PSTN).check, 'side', 'behind the plate: not reachable');
    let cc = 0; T.compartmentAt = () => (cc++ === 0 ? 'atm.a' : 'atm.b');
    assert.equal(T.reachLocal([11.5, 0, 0], null, PSTN).check, 'room', 'another room: not reachable');
    T.compartmentAt = () => 'atm.fixture';
    assert.equal(T.reachLocal(null, null, PSTN).ok, false, 'unknown position: not reachable');
    assert.equal(T.reachLocal([11.5, 0, 0], null, { id: 'x', pos: null }).check, 'placed', 'unplaced panel: not reachable');
    assert.ok(PC.reachDist([12.89, 0, 0], PSTN) && !PC.reachDist([12.91, 0, 0], PSTN), 'envelope edge is 2 m + hw');
    assert.ok(PC.reachSide([11, 0, 0], PSTN, PSTN.pos) && !PC.reachSide([10, 0, 0], PSTN, PSTN.pos), 'front side test');
    {
      const [a] = pool('button', false); mk(a.id);
      const before = seq();
      const far = T.operate(a.id, undefined, { eye: [30, 0, 0], mode: 'local' });
      assert.equal(far.ok, false); assert.equal(far.check, 'distance'); assert.equal(seq(), before, 'a refusal fires no event');
    }
    const CTL = fs.readFileSync(path.join(dir, '95-ops-controls.js'), 'utf8');
    const it = CTL.slice(CTL.indexOf('function interactTest'), CTL.indexOf('function sideOf'));
    assert.ok(/reachDist\(eye, st\)/.test(it) && /reachSide\(eye, st, c\.pos\)/.test(it), 'the aim test uses the shared reach functions');
    assert.ok(!/\(2 \+ st\.hw\)/.test(CTL), 'no second reach radius in the controls file');

    const net = O.net;
    // 4. E-044: no remote reach: away from the plate every control is refused, names the reach check and fires nothing (no flag, no link).
    T.stationRecords = () => PC.stations();
    {
      const before = seq();
      const far = T.operate('docking.sequencer.survey_radiator_b_button', undefined, { eye: [9999, 0, 0], link: 'term.docking.prog' });
      assert.equal(far.ok, false, 'no remote contact'); assert.equal(far.event, null); assert.ok(far.check && far.reason, 'names the reach check'); assert.equal(seq(), before, 'refusal fires nothing');
      assert.ok(!('remoteState' in T) && !('operateRemote' in T), 'remote reach API retired');
      assert.ok(T.entries().every((e) => !('remote' in e)), 'no remote flag on entries');
      assert.ok(O.controls.list().every((c) => !c.remote || /^zz\./.test(c.id)), 'no shipped control carries a remote flag');
    }

    // Note: 5: A60 no new authority: one write path into the plant, nothing else.
    const code = SRC.replace(/\/\/.*$/gm, '');
    assert.ok(!/\b(prog|dispatch|runs|op)\.(save|saveDraft|install|create|call|set|write|start|inject)\b/.test(code), 'no program save, dispatch or run start in the tablet');
    assert.equal((code.match(/\blocalOp\(/g) || []).length, 1, 'one call into panelControls.operate');
    assert.equal((code.match(/\bRAW\.(press|set|select)\(/g) || []).length, 0, 'no raw contact primitives (remote contact retired)');
    const UIC = fs.readFileSync(path.join(dir, UI), 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/['"`](station|docking|bnd|power|cw|thermal|water|transport|science|fire|robots|comms|ctl|term|panel|zz)\.[a-z_]/.test(UIC), 'no control or equipment id literal in the tablet UI');
    assert.ok(!/\b(prog|dispatch|runs|controls|panelControls)\.(save|saveDraft|install|create|call|set|write|start|press|select|operate)\b/.test(UIC) && !/\.(press|select)\(/.test(UIC), 'the UI reaches the plant only through OPS.tablet.operate');
    assert.equal((UIC.match(/\bT\.operate\(/g) || []).length, 1, 'one operate call in the UI');
    const sw = O.persist.snapshot();
    // Note: headless worlds never run the UI module (87e), so the model alone adds no save part; the browser part is checked in section 8.
    assert.ok(!sw.parts.tablet, 'headless: no tablet save part without the UI module');

    // Note: 6: A60 honest information: source, time, quality; unreachable reads Unknown, never a made-up value.
    const R = 'docking.sequencer.survey_radiator_b_button';
    const s1 = T.state(R, {});
    assert.equal(s1.source, R); assert.equal(s1.quality, 'live'); assert.ok(Number.isFinite(s1.t));
    const h = O.controls.get(R).host, eid = R + '~' + h, e1 = net.get(eid);
    net.edge(Object.assign({}, e1, { ok: () => false }));
    const s2 = T.state(R, {});
    net.edge(e1);
    assert.notEqual(s2.quality, 'live', 'cut path: not live'); assert.match(s2.text, /^Unknown/); assert.equal(s2.position, null, 'no position shown when unreachable');
    assert.equal(s2.operable, false);
    const rowSrc = code.slice(code.indexOf('T.state ='), code.indexOf('T.verb ='));
    assert.ok(!/panelControls\.record|PC\.record/.test(code), 'rows never read the mirrored record view');
    assert.ok(/OPS\.controls\.record\(id\)/.test(rowSrc), 'one record per asked control');

    // Note: 7: A60 persistence: the origin survives save and reload; reload fires nothing.
    await world.command('save.now', ['tablet-check']);
    const snap = await world.serialize();
    const again = createSimulation({ seed: 731, directory: dir, storage: world.storage(), search: '' });
    try {
      await again.init();
      const O2 = again.sandbox.H.ops;
      const sOld = O2.events.get(tabEv.id);
      assert.ok(sOld && sOld.origin.via === 'tablet' && sOld.origin.local, 'saved event keeps its tablet origin');
      assert.equal(snap.schema, O.SCHEMA, 'no schema bump');
    } finally { again.close(); }
    // Note: 8: A60 UI smoke on a fake DOM: Q and Esc, console exclusion, keyboard operation, registry-named rows, one refresh per second.
    {
      const doc = createDocument(), handlers = {}, bus = {}, mods = [];
      const Hf = { ops: O, app: { started: true, paused: false, opening: false, newAttemptBusy: false, console: null }, camera: { mode: 'walk', pos: [11, 0, 0] }, time: { real: 0 }, audio: null,
        input: { captured: false, touchActive: false, clear() {}, exitLock() {}, capture(on) { this.captured = !!on; } },
        events: { on(n, f) { (bus[n] = bus[n] || []).push(f); }, emit(n, d) { for (const f of bus[n] || []) f(d || {}); } },
        addModule(m) { mods.push(m); }, error(e) { throw new Error(String(e)); }, warn() {} };
      const ctx = vm.createContext({ H: Hf, window: { addEventListener(n, f) { (handlers[n] = handlers[n] || []).push(f); }, getComputedStyle() { return {}; } }, document: doc, __halcyonFileError: (f, e) => { throw e; } });
      for (const f of ['87c-ops-grid.js', UI]) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
      assert.equal(mods.length, 1, 'the tablet UI registers one module');
      // Note: capture the persist registration of the UI module while still passing it through to the real registry.
      const reg0 = O.persist.register, regs = {};
      O.persist.register = (k, h) => { regs[k] = h; return reg0.call(O.persist, k, h); };
      try { mods[0].init(); } finally { O.persist.register = reg0; }
      assert.ok(regs.tablet && typeof regs.tablet.save === 'function' && typeof regs.tablet.load === 'function', 'the UI module registers a tablet persist part with save and load');
      assert.ok(O.persist.keys().includes('tablet'), 'the real registry now holds the tablet part');
      assert.ok(/OPS\.persist\.register\('tablet', \{\s*save:[^]*?\bload\(/.test(UIC), 'source: 87e registers the tablet part with save and load');
      const U = O.tabletUi;
      assert.ok(U, 'OPS.tabletUi exists');
      const key = (code, o) => { const ev = Object.assign({ code, key: code, target: null, preventDefault() { ev.pd = true; }, stopPropagation() { ev.sp = true; } }, o || {}); for (const f of handlers.keydown || []) f(ev); return ev; };
      const root = doc.getElementById('ops-tablet'), chip = doc.getElementById('tb-chip');
      mods[0].update(); assert.equal(!!chip.hidden, false, 'the Q chip shows while walking');
      // Note: a station in front of the eye, so Here lists its controls.
            T.stationRecords = () => [{ id: 'station.docking', pos: [10.5, 0, 0], normal: [1, 0, 0], hw: 1 }];
      T.compartmentAt = () => 'atm.fixture';
      Hf.app.console = 'term.x'; Hf.events.emit('tablet'); assert.equal(U.isOpen(), false, 'no tablet while a console is open'); Hf.app.console = null;
      Hf.app.paused = true; Hf.events.emit('tablet'); assert.equal(U.isOpen(), false, 'no tablet while paused'); Hf.app.paused = false;
      Hf.events.emit('tablet');
      assert.equal(U.isOpen(), true, 'Q raises the tablet'); assert.equal(Hf.input.captured, true, 'it takes the keyboard'); assert.equal(!!root.hidden, false); mods[0].update(); assert.equal(!!chip.hidden, true, 'chip hides while raised');
      const txt = () => root.textContent;
      assert.equal(U.state().tab, 'here', 'Q with nothing aimed opens Here');
      assert.ok(txt().includes('Hull crawler · survey radiator b mission'), 'Here lists the registered label verbatim');
      assert.ok(txt().includes('SURVEY · RADIATOR B'), 'and the plate legend');
      assert.ok(!txt().includes('station.docking'), 'no internal id as a title');
      key('Digit1'); assert.equal(U.state().tab, 'control'); key('Digit3'); assert.equal(U.state().tab, 'program'); key('Digit2'); assert.equal(U.state().tab, 'here');
      // Note: keyboard operation: select the survey row in Here, Enter opens its Control tab, Enter again operates through the plate path with the tablet as origin.
      let guard = 0; const sv = 'docking.sequencer.survey_radiator_b_button';
      while (U.state().cur !== sv && guard++ < 60) key('ArrowDown');
      assert.equal(U.state().cur, sv, 'arrow keys reach the control');
      key('Enter');
      assert.equal(U.state().sel, sv, 'Enter selects it');
      assert.equal(U.state().tab, 'control', 'Enter on a Here row opens its Control tab');
      const before = O.events.history().length;
      const ek = key('Enter');
      assert.ok(ek.pd, 'Enter is handled');
      const evs = O.events.history().slice(before);
      assert.ok(evs.length >= 1 && evs[0].origin.via === 'tablet' && evs[0].origin.local === 'station.docking', 'Enter operates through the plate path with the tablet as origin');
      assert.match(txt(), /Result/); assert.match(txt(), /Delivered|No binding|Not delivered/);
      assert.match(txt(), /Bindings/, 'the Control tab shows the bindings'); assert.match(txt(), /Record/, 'and the record');
      // Note: A60 tab restore: the saved part carries tab and selection; a fresh load puts them back; bad data is tolerated; load never fires a control.
      {
        const part = () => JSON.parse(JSON.stringify(O.persist.snapshot().parts.tablet));
        assert.deepEqual([part().tab, part().sel], ['control', sv], 'snapshot carries the open tab and the selection');
        assert.deepEqual(part().buffers, {}, 'snapshot carries the (empty) binding drafts');
        const saved = part(), evN = O.events.history().length;
        U.setTab('program'); regs.tablet.load({ tab: 'here', sel: null });
        assert.equal(U.state().tab, 'here', 'fixture: state was reset');
        regs.tablet.load(saved);
        assert.equal(U.state().tab, 'control', 'load restores the tab'); assert.equal(U.state().sel, sv, 'load restores the selection');
        regs.tablet.load({ tab: 'bogus', sel: 7, buffers: 3 });
        assert.equal(U.state().tab, 'control', 'an unknown tab keeps the current one'); assert.equal(U.state().sel, null, 'a non-string selection becomes none'); assert.equal(Object.keys(U.state().buffers).length, 0, 'bad drafts are dropped');
        regs.tablet.load(null); assert.equal(U.state().sel, null, 'null part is tolerated');
        regs.tablet.load(saved);
        assert.equal(O.events.history().length, evN, 'reload fires no control');
      }
      key('Digit1');
      const esc = key('Escape');
      assert.equal(U.isOpen(), false, 'Esc lowers the tablet'); assert.ok(esc.sp && esc.pd, 'Esc is swallowed so the game does not open the pause menu'); assert.equal(Hf.input.captured, false);
      Hf.events.emit('tablet'); assert.equal(U.isOpen(), true); key('KeyQ'); assert.equal(U.isOpen(), false, 'Q lowers it');
      // Note: reading is bounded: no refresh while closed, one per second while raised.
      let renders = 0; const mv = T.entries; T.entries = (...a) => { renders++; return mv.apply(T, a); };
      mods[0].update(); mods[0].update(); assert.equal(renders, 0, 'closed tablet reads nothing');
      Hf.events.emit('tablet'); const r0 = renders; Hf.time.real = 0.4; mods[0].update(); assert.equal(renders, r0, 'no refresh inside one second'); Hf.time.real = 1.2; mods[0].update(); assert.ok(renders > r0, 'refresh after one second');
      T.entries = mv; key('Escape');
      // Note: a console opening lowers the tablet.
      Hf.events.emit('tablet'); Hf.app.console = 'term.x'; mods[0].update(); assert.equal(U.isOpen(), false, 'a console and the tablet are never open together'); Hf.app.console = null;
      // Note: last on purpose: a full restore rewinds the world under the rest of the smoke.
      const snapAll = O.persist.snapshot(); snapAll.parts.tablet = { tab: 'here', sel: null };
      U.setTab('control'); O.persist.restore(snapAll);
      assert.equal(U.state().tab, 'here', 'O.persist.restore reaches the tablet part');
    }
    console.log('PASS guided-tablet-check');
  } finally {
    world.close();
  }
};
if (mutate) {
  const m = MUTANTS[mutate];
  // Note: runMutant exits 2 for an unknown name, an anchor miss or a crash, 1 + marker for an assertion failure, 3 when the mutant survives.
  mu.runMutant(mutate, Object.keys(MUTANTS), async () => { await mu.withMutantDir({ edits: [[m.file, m.from, m.to]], prefix: 'tablet-mutant' }, check); return { failed: 0, detail: 'tablet check passed' }; });
} else check(REAL).catch((e) => { console.error('FAIL guided-tablet-check: ' + (e && e.message || e)); process.exit(1); });
