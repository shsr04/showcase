'use strict';
// Targeted C-034 / G19 check (E-044, E-047/E-048): binding editing on the Ops tablet UI (87e) through the one G2 editor (87a), on the candidate simulation with the DOM stub (no browser).
// Usage: node scripts/guided-tablet-edit-check.cjs [--mutate=NAME | --mutate=__list__]
// Note: a mutant copies the JS directory, breaks one rule, and the check must then exit 1 with MUTANT-KILLED.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRenderer } = require('./lib/render-smoke.cjs');
const mu = require('./lib/mutate.cjs');
const REAL = path.join(__dirname, '../public/endurance/js');
const UI = '87e-ops-tablet-ui.js';
const MODEL = '95a-ops-tablet.js';

// Note: mutant = {file, from, to}; `from` must occur exactly once so a refactor cannot silently disarm it.
const MUTANTS = {
  kitbypass: { file: UI, from: 'open: kitOpen, save: kitSave };', to: 'open: kitOpen, save: (p, t, tid) => OPS.consoles.save(p, t, tid) };' },
  noreach: { file: MODEL, from: 'T.save = (programId, text, ctx) => { const r = reached(ctx);', to: 'T.save = (programId, text, ctx) => { const r = { ok: true };' },
  qclose: { file: UI, from: 'const typing = inRoot(e.target) && editable(e.target);', to: 'const typing = e.target === S.input;' },
  escclose: { file: UI, from: 'if (typing) { if (e.target.blur) e.target.blur(); render(); } else close();', to: 'close();' },
  confirm: { file: UI, from: 'const r = safe(() => T.retire(pid,', to: 'const r = S.armed !== pid ? (S.armed = pid, null) : safe(() => T.retire(pid,' },
  rail: { file: UI, from: 'switchView: kitSwitch, only: S.prog,', to: 'switchView: kitSwitch, only: null,' },
  procedit: { file: UI, from: "S.inspect = id; S.tab = 'control'; render();", to: 'S.prog = id; S.ed = {}; render();' },
  nowide: { file: UI, from: "(S.tab === 'program' ? ' wide' : '')", to: "''" },
  noaimed: { file: UI, from: 'const aimed = safe(() => T.aimed(), null);', to: 'const aimed = null;' },
  nodrafts: { file: UI, from: 'buffers: Object.fromEntries(S.buffers), migrated: S.migrated };', to: 'buffers: {}, migrated: S.migrated };' },
  nomigrate: { file: UI, from: "if (!S.buffers.has(k) && typeof v === 'string'", to: "if (false && typeof v === 'string'" },
  dupedit: { file: '87a-ops-progui.js', from: '(!termKit && only && pid === only ? null :', to: '(false ? null :' },
  herecap: { file: UI, from: '#ops-tablet .og-list.tall { max-height: none; overflow-y: visible; }', to: '' },
  noheader: { file: UI, from: "a && a.ok ? 'Editing as ' + a.label :", to: "a && a.ok ? 'Program' :" },
};
const arg = process.argv.find((a) => a.startsWith('--mutate='));
const MUT = arg ? arg.slice(9) : null;

const text = (e) => String(e.textContent || '').replace(/\s+/g, ' ').trim();
const all = (root) => { const out = []; const walk = (n) => { for (const c of n.childNodes || []) if (c.nodeType === 1) { out.push(c); walk(c); } }; walk(root); return out; };
const btnBy = (root, re) => all(root).find((e) => e.tagName === 'BUTTON' && re.test(text(e)));
const actBtn = (root, act) => all(root).find((e) => e.tagName === 'BUTTON' && e.getAttribute('data-act') === act);
// Note: a REPEAT swap is a valid edit of any binding (OPS-LANG §11 policies), so the edited control is chosen from data.
const SWAP = { BUSY: 'QUEUE', QUEUE: 'BUSY', IGNORE: 'BUSY', CANCEL: 'BUSY' };
const swapRepeat = (t) => t.replace(/REPEAT\s+(IGNORE|BUSY|QUEUE|CANCEL)/, (m, p) => 'REPEAT  ' + SWAP[p]);

async function check(dir) {
  const R = await createRenderer({ directory: dir });
  try {
    const ev = R.ev, sb = R.w.sandbox;
    // Note: walk-mode fixture: the tablet can open; keys go through OPS.tabletUi.key with an explicit target.
    ev(`H.app = { started: true, paused: false, opening: false, newAttemptBusy: false, console: null }; H.camera = { mode: 'walk', pos: [11, 0, 0] };
      H.time = H.time || { real: 0 }; H.input = { captured: false, touchActive: false, clear() {}, exitLock() {}, capture(on) { this.captured = !!on; } };
      globalThis.__mods = []; globalThis.__add0 = H.addModule; H.addModule = (m) => { globalThis.__mods.push(m); }; globalThis.addEventListener = () => {}; return 1;`);
    sb.__halcyonFileError = (f, e) => { throw e; };
    if (ev('return typeof H.ops.tabletUi;') === 'undefined') { const f = path.join(dir, UI); vm.runInContext(fs.readFileSync(f, 'utf8'), sb, { filename: f }); }
    ev('H.addModule = globalThis.__add0; for (const m of globalThis.__mods) m.init(); return 1;');
    assert.ok(ev('return !!H.ops.tabletUi && !!H.ops.ui.editorKit;'), 'the tablet UI and the console editor kit are loaded');
    // Note: the edited control: the first registered plate control with an installed binding that has a REPEAT line and an authorising terminal (no id named).
    const C = ev(`const T = H.ops.tablet;
      for (const c of H.ops.controls.list()) { if (!c.station) continue; const b = T.bindingsOf(c.id).find((p) => { const g = H.ops.prog.get(p); return g && g.active && /REPEAT\\s+\\w+/.test(g.active.text); });
        if (b && T.authority(c.id, b).ok) return { id: c.id, station: c.station, label: c.label, pid: b, A: T.authority(c.id, b).label }; }
      return null;`);
    assert.ok(C, 'fixture: a plate control with an editable binding exists');
    // Note: stations are not placed in the worker; the plate of the chosen station stands 0.5 m in front of the eye, same compartment.
    ev(`const T = H.ops.tablet; globalThis.__aim = null; T.aimed = () => globalThis.__aim; T.compartmentAt = () => 'atm.fixture';
      T.stationRecords = () => H.ops.panelControls.stations().map((s) => Object.assign({}, s, { pos: [10.5, 0, 0], normal: [1, 0, 0], hw: 1 })); return 1;`);
    const U = (src) => ev('const U = H.ops.tabletUi; ' + src);
    const root = ev('return H.ops.tabletUi.root();');
    const st = () => U('return U.state();');
    const key = (code, target, extra) => { sb.__k = Object.assign({ code, key: code === 'KeyQ' ? 'q' : code, target: target || null, pd: false, sp: false, preventDefault() { this.pd = true; }, stopPropagation() { this.sp = true; } }, extra || {}); ev('H.ops.tabletUi.key(globalThis.__k); return 1;'); return sb.__k; };
    const seq = () => ev('return H.ops.events.seq;');
    const nRuns = () => ev('return H.ops.runs.list().length;');

    // 1. G19.1: Q at an aimed control raises its Control tab; Q with nothing aimed raises Here.
    ev(`globalThis.__aim = ${JSON.stringify(C.id)}; H.events.emit('tablet'); return 1;`);
    assert.equal(U('return U.isOpen();'), true, 'Q raises the tablet');
    assert.equal(st().tab, 'control', 'Q at an aimed control opens the Control tab'); assert.equal(st().sel, C.id, 'on that control');
    for (const w of ['Bindings', C.pid, 'Edit binding', 'Remove binding', 'Add binding', 'Editing as ' + C.A]) assert.ok(text(root).includes(w), 'Control tab shows ' + w);
    assert.ok(/Installed r\d+/.test(text(root)), 'binding row names the installed revision');
    // Note: the Here list fills the tablet body (which scrolls); the 87c .og-list.tall cap would nest a 288 px scroll box inside it.
    assert.ok(/#ops-tablet \.og-list\.tall \{ max-height: none;/.test(ev("return document.getElementById('tb-css').textContent;")), 'tablet CSS lifts the tall list cap');
    key('Escape');
    ev(`globalThis.__aim = null; H.events.emit('tablet'); return 1;`);
    assert.equal(st().tab, 'here', 'Q with nothing aimed opens Here');
    assert.ok(text(root).includes(C.label), 'Here lists the controls of the stations within reach');
    // Note: Here search matches installed binding names too.
    ev(`const i = H.ops.tabletUi.root().querySelector('input'); i.value = ${JSON.stringify(C.pid)}; i.dispatch('input'); return 1;`);
    assert.ok(text(root).includes(C.label), 'search by binding name finds the control');
    const inp = ev("return H.ops.tabletUi.root().querySelector('input');");
    inp.focus();
    const kq = key('KeyQ', inp);
    assert.equal(U('return U.isOpen();'), true, 'Q typed into the search field is text'); assert.equal(kq.pd, false, 'and is not swallowed');
    key('Digit3', inp); assert.equal(st().tab, 'here', 'a digit in the search field does not switch tabs');
    key('Escape', inp); assert.equal(U('return U.isOpen();'), true, 'Esc first leaves the search field');
    key('Escape'); assert.equal(U('return U.isOpen();'), false, 'Esc again lowers the tablet');

    // 2. Edit binding opens the Program tab: the one G2 editor, locked to the binding, wide, "Editing as <terminal>".
    ev(`globalThis.__aim = ${JSON.stringify(C.id)}; H.events.emit('tablet'); return 1;`);
    actBtn(root, 'edit:' + C.pid).click();
    assert.equal(st().tab, 'program', 'Edit binding opens the Program tab'); assert.equal(st().prog, C.pid);
    assert.ok(String(root.className).split(/\s+/).includes('wide'), 'the Program tab widens the tablet');
    assert.ok(text(root).includes('Editing as ' + C.A), 'header names the authorising terminal');
    assert.ok(!root.querySelector('.pg-pick'), 'no Pick rail: the editor is locked to the binding');
    // Note: Starts-from must not offer to open the binding that is already open (no self-link button).
    assert.ok(!btnBy(root, /^Edit control binding$/i) && btnBy(root, /^Inspect procedure$/i), 'Starts-from offers Inspect procedure but no Edit control binding for the open binding');
    const ta = () => root.querySelector('section.pg-src [data-pane] textarea');
    assert.ok(ta(), 'the editor source is mounted');
    for (const p of ['starts', 'src', 'act']) assert.ok(root.querySelector('section.pg-' + p), 'editor panel ' + p);

    // 3. G19.7 keys: inside the source every key is text; Esc leaves it, then lowers.
    ta().focus();
    for (const k of ['KeyQ', 'Digit1', 'Slash', 'KeyL', 'Enter']) { const e = key(k, ta()); assert.equal(e.pd, false, k + ' in the source is text'); }
    assert.equal(U('return U.isOpen();'), true, 'Q typed into the source does not lower the tablet'); assert.equal(st().tab, 'program', 'digits typed into the source do not switch tabs');
    key('Escape', ta()); assert.equal(U('return U.isOpen();'), true, 'Esc first leaves the source');

    // 4. Save routes through the tablet (reach, then the checked command); never through the console Save.
    ev(`globalThis.__cs = 0; globalThis.__ts = 0; const K = H.ops.consoles, T = H.ops.tablet; const c0 = K.save, t0 = T.save; K.save = (...a) => { globalThis.__cs++; return c0(...a); }; T.save = (...a) => { globalThis.__ts++; return t0(...a); }; return 1;`);
    const g0 = ev(`return H.ops.prog.get(${JSON.stringify(C.pid)});`);
    const rev0 = g0.active.rev, newText = swapRepeat(g0.active.text);
    assert.notEqual(newText, g0.active.text, 'fixture: the REPEAT swap changes the text');
    // Note: out of reach first: refused, named, nothing installed, nothing fired.
    ev('H.camera.pos = [60, 0, 0]; return 1;');
    let s0 = seq(), r0 = nRuns();
    ta().value = newText; ta().dispatch('input');
    actBtn(root, 'save').click();
    assert.equal(ev(`return H.ops.prog.get(${JSON.stringify(C.pid)}).active.rev;`), rev0, 'out of reach: installed revision kept');
    assert.ok(/Save failed: Refused \(distance\)/.test(text(root.querySelector('section.pg-save') || root)), 'out of reach: the Save result names the reach check: ' + text(root.querySelector('section.pg-save') || root).slice(0, 120));
    assert.equal(seq(), s0, 'refused Save fires nothing'); assert.equal(nRuns(), r0, 'refused Save starts nothing');
    assert.ok(st().buffers[C.pid] === newText, 'the refused draft stays on the tablet');
    // Note: in reach: installs as the named terminal with the tablet route, fires and starts nothing.
    ev('H.camera.pos = [11, 0, 0]; return 1;');
    s0 = seq(); r0 = nRuns();
    actBtn(root, 'save').click();
    const g1 = ev(`return H.ops.prog.get(${JSON.stringify(C.pid)});`);
    assert.ok(g1.active.rev > rev0, 'in reach: Save installs a new revision');
    assert.equal(g1.active.text, newText, 'the installed text is the draft');
    const last = g1.revisions[g1.revisions.length - 1];
    assert.ok(last.authority && last.authority.terminal && ev(`return H.ops.term.get(${JSON.stringify(last.authority.terminal)}).role;`) === 'prog', 'revision authority is a programming terminal');
    assert.ok(last.route && last.route.via === 'tablet' && last.route.control === C.id, 'revision route names the tablet and the control');
    assert.equal(seq(), s0, 'Save fires no event'); assert.equal(nRuns(), r0, 'Save starts no run');
    assert.ok(/Revision r\d+ saved/.test(text(root)), 'G2 Save message under Save');
    assert.equal(ev('return globalThis.__cs;'), 0, 'the console Save is never called from the tablet');
    assert.ok(ev('return globalThis.__ts;') >= 2, 'every tablet Save goes through OPS.tablet.save');
    assert.equal(st().buffers[C.pid], undefined, 'an installed draft leaves the tablet buffers');

    // 5. Procedures are read only on the tablet: a chain pick of the procedure opens the read-only Inspect panel.
    const inspect = btnBy(root, /^Inspect procedure$/);
    assert.ok(inspect, 'the binding node offers Inspect procedure');
    inspect.click();
    assert.equal(st().tab, 'control', 'Inspect procedure returns to the Control tab'); assert.ok(st().inspect, 'with the procedure inspected');
    assert.equal(st().prog, C.pid, 'the edited binding stays selected');
    const proc = root.querySelector('section.tb-proc');
    assert.ok(proc && /Procedure \(read only\)/.test(text(proc)) && !proc.querySelector('textarea'), 'the procedure is shown read only');

    // 6. E-047 Remove binding: acts at once (no confirm), fires nothing, keeps history; Save restores.
    s0 = seq(); r0 = nRuns();
    const nRev = g1.revisions.length;
    actBtn(root, 'remove:' + C.pid).click();
    const g2 = ev(`return H.ops.prog.get(${JSON.stringify(C.pid)});`);
    assert.equal(g2.active, null, 'one click removes the binding (no confirm)');
    assert.equal(g2.revisions.length, nRev, 'history kept');
    assert.equal(seq(), s0, 'Remove fires nothing'); assert.equal(nRuns(), r0, 'Remove starts nothing');
    assert.ok(/Removed .* history kept/.test(text(root)), 'Remove result line');
    assert.ok(/Removed \(r\d+ kept in history\)/.test(text(root)), 'the binding row reads Removed');
    actBtn(root, 'edit:' + C.pid).click();
    actBtn(root, 'save').click();
    assert.ok(ev(`return !!H.ops.prog.get(${JSON.stringify(C.pid)}).active;`), 'Save on the Program tab restores a removed binding');

    // 7. Add binding: a new binding program with a draft naming the control; nothing installed until Save.
    U("U.setTab('control'); return 1;");
    const before = ev('return H.ops.prog.list().map((p) => p.id);');
    actBtn(root, 'add').click();
    const nid = st().prog;
    assert.ok(nid && !before.includes(nid), 'Add binding creates a new program');
    assert.equal(st().tab, 'program', 'and opens it on the Program tab');
    const g3 = ev(`return H.ops.prog.get(${JSON.stringify(nid)});`);
    assert.equal(g3.active, null, 'nothing installed until Save');
    assert.ok(g3.draft && g3.draft.text.includes(C.id), 'the draft names the control');

    // 8. Drafts persist in the tablet part; console drafts of binding programs migrate once.
    U(`U.edit(${JSON.stringify(C.pid)}); return 1;`);
    ta().value = newText + '\n'; ta().dispatch('input');
    U("U.setTab('here'); return 1;");
    const part = ev('return JSON.parse(JSON.stringify(H.ops.persist.snapshot().parts.tablet));');
    assert.equal(part.buffers[C.pid], newText + '\n', 'the unsaved binding draft rides in the tablet part');
    assert.equal(part.prog, C.pid, 'the edited binding rides in the tablet part');
    const snap = ev('return JSON.parse(JSON.stringify(H.ops.persist.snapshot()));');
    snap.parts.tablet = Object.assign({}, part, { buffers: {}, migrated: false });
    sb.__snap = snap;
    const s1 = seq();
    ev('H.ops.persist.restore(globalThis.__snap); return 1;');
    // Note: the console module is not initialised in the render sandbox, so its unsaved buffers are supplied through the read hook the tablet uses.
    ev(`H.ops.ui.buffers = () => ({ ${JSON.stringify(C.pid)}: 'BINDING migrated_draft\\nEND' }); return 1;`);
    assert.equal(seq(), s1, 'reload fires nothing');
    ev('H.camera.pos = [11, 0, 0]; globalThis.__aim = null; return 1;');
    U('U.close(); U.open(); return 1;');
    assert.equal(st().buffers[C.pid], 'BINDING migrated_draft\nEND', 'a console draft of a binding program migrates to the tablet on first open');
    const part2 = ev('return H.ops.persist.snapshot().parts.tablet;');
    assert.equal(part2.migrated, true, 'migration is recorded so a reload does not repeat it');
    U('U.close(); return 1;');

    // 9. H16 gate: the seeded service-B repair (spare cl2 link -> the cl1_04 link module) is solvable through the tablet: aim, Q, Edit binding, Save.
    {
      const CTL = 'comms.receiver_b.repair_button', PID = 'bind.receiver_b_repair_button', SPARE = 'stores.link_module_cl1_04';
      ev(`globalThis.__aim = ${JSON.stringify(CTL)}; H.camera.pos = [11, 0, 0]; H.events.emit('tablet'); return 1;`);
      assert.equal(st().sel, CTL, 'seeded repair: Q at the repair button opens its Control tab');
      actBtn(root, 'edit:' + PID).click();
      const t0 = ev(`return H.ops.prog.get(${JSON.stringify(PID)}).active.text;`);
      const t1 = t0.replace(/spare\s*=\s*\S+/, 'spare = ' + SPARE);
      assert.notEqual(t1, t0, 'fixture: the seeded binding names a spare');
      ta().value = t1; ta().dispatch('input');
      const s2 = seq();
      actBtn(root, 'save').click();
      const gs = ev(`return H.ops.prog.get(${JSON.stringify(PID)});`);
      assert.equal(gs.active.text, t1, 'seeded repair: the tablet Save installs the new spare');
      assert.equal(gs.revisions[gs.revisions.length - 1].authority.terminal, ev(`return H.ops.tablet.authority(${JSON.stringify(CTL)}, ${JSON.stringify(PID)}).terminal;`), 'seeded repair: authority is the registry-resolved programming terminal');
      assert.equal(seq(), s2, 'seeded repair: Save fires nothing');
      U('U.close(); return 1;');
    }
    console.log('PASS guided-tablet-edit-check (' + C.id + ' via ' + C.A + ')');
  } finally { R.close(); }
}

if (MUT) {
  mu.runMutant(MUT, Object.keys(MUTANTS), async () => { const m = MUTANTS[MUT]; await mu.withMutantDir({ edits: [[m.file, m.from, m.to]], prefix: 'tablet-edit-mutant' }, check); return { failed: 0, detail: 'tablet edit check passed' }; });
} else check(REAL).catch((e) => { console.error('FAIL guided-tablet-edit-check: ' + (e && e.stack || e)); process.exit(1); });
