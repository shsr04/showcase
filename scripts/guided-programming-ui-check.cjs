// Targeted check for the programming terminal model (spec G2, H4b, A09, A10, A34, A35). No browser: real sim + source inspection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const JS = path.resolve(__dirname, '../public/endurance/js');
const RED = process.env.PROGUI_RED === '1';
// Note: PROGUI_MUTANT breaks the G20 layout in the sources under test; the check must then exit 1.
const MUTANT = process.env.PROGUI_MUTANT || '';
const readJs = (f) => {
  let t = fs.readFileSync(path.join(JS, f), 'utf8');
  if (MUTANT === 'pane-first' && f === '87a-ops-progui.js') t = t.replace('G.stack(rail, pane)', 'G.stack(pane, rail)');
  if (MUTANT === 'row' && f === '87a-ops-progui.js') t = t.replace("class: 'og-stack pg-pane'", "class: 'og-row pg-pane'");
  if (MUTANT === 'no-refocus' && f === '87a-ops-progui.js') t = t.replace("if (it) { X.focusEl(it, false); X.roveAll(); }", '');
  if (MUTANT === 'split-css' && f === '87-ops-ui.js') t += '\n#ops-ws .pgsplit > .pglist { width: 240px; }';
  if (MUTANT === 'flex-row' && f === '87c-ops-grid.js') t = t.replace('.og-stack { display: flex; flex-direction: column;', '.og-stack { display: flex; flex-direction: row;');
  return t;
};
const B = 'bind.receiver_b_repair_button', B2 = 'bind.receiver_b2_repair_button', PROC = 'replace_service_link', TERM = 'term.robotics.prog';
(async () => {
  const w = createSimulation({ seed: 731 });
  try {
    await w.init();
    const ev = (src) => JSON.parse(vm.runInContext('JSON.stringify((() => { ' + src + ' })())', w.sandbox));
    // Rows: grouped, human name first, search over labels, ids, equipment.
    const rows = ev(`return H.ops.progui.rows(${JSON.stringify(TERM)});`);
    assert.deepEqual([...new Set(rows.map((r) => r.group))], ['binding', 'procedure', 'auto'].filter((g) => rows.some((r) => r.group === g)), 'group order');
    const rb = rows.find((r) => r.id === B);
    assert.equal(rb.name, 'Button REPAIR · LINK B / MAIN → Replace service link');
    for (const [q, id] of [['link b', B], ['REPAIR', B], ['CL-2', 'bind.printer_a_start_button'], ['stores.locker_a.link_03', B], ['service connection b2', B2], ['replace_service_link', PROC], ['Receiver B service panel', B]]) {
      const hit = ev(`return H.ops.progui.rows(${JSON.stringify(TERM)}, ${JSON.stringify(q)}).map((r) => r.id);`);
      assert.ok(hit.includes(id), `search "${q}" must find ${id}, got ${hit.join(',')}`);
    }
    assert.equal(ev(`return H.ops.progui.rows(${JSON.stringify(TERM)}, 'zzzz-no-such').length;`), 0);
    // Start control text (H4b).
    const sc = ev(`return H.ops.progui.startControlText('comms.receiver_b.repair_button', ${JSON.stringify(TERM)});`);
    assert.equal(sc, 'Start control: REPAIR · LINK B / MAIN — Receiver B service panel · robot jobs, beside this terminal');
    // Parameter table: binding value overrides the procedure default; a default-only edit does not change the effective value (A09).
    const pt = ev(`return H.ops.progui.paramTable({ procId: ${JSON.stringify(PROC)}, bindingId: ${JSON.stringify(B)} });`);
    const spare = pt.rows.find((r) => r.name === 'spare');
    assert.equal(spare.value, 'stores.locker_a.link_03');
    assert.equal(spare.source, 'From binding');
    assert.equal(spare.note, 'overrides procedure default');
    const procText = ev(`return H.ops.prog.get(${JSON.stringify(PROC)}).active.text;`);
    const editedProc = procText.replace('spare           : STOCK<CTL_LINK> = stores.locker_a.link_03', 'spare           : STOCK<CTL_LINK> = stores.locker_c.link_09');
    assert.notEqual(editedProc, procText, 'fixture: procedure default line present');
    const pd = ev(`return H.ops.progui.paramTable({ procId: ${JSON.stringify(PROC)}, bindingId: ${JSON.stringify(B)}, draftProc: ${JSON.stringify(editedProc)} });`);
    const sd = pd.rows.find((r) => r.name === 'spare');
    assert.equal(sd.value, 'stores.locker_a.link_03', 'effective value is still the binding value');
    assert.equal(sd.draft, undefined, 'draft default edit must not change the effective spare');
    assert.equal(sd.draftDefault, 'stores.locker_c.link_09');
    const bText = ev(`return H.ops.prog.get(${JSON.stringify(B)}).active.text;`);
    const newB = bText.replace('spare = stores.locker_a.link_03', 'spare = stores.service_link_module_b');
    assert.notEqual(newB, bText);
    const pb = ev(`return H.ops.progui.paramTable({ procId: ${JSON.stringify(PROC)}, bindingId: ${JSON.stringify(B)}, draftBinding: ${JSON.stringify(newB)} });`);
    assert.equal(pb.rows.find((r) => r.name === 'spare').draft, 'stores.service_link_module_b');
    // Save: valid binding edit installs a revision and dispatches nothing (A10); B2 is untouched.
    const counts = () => ev('return [H.ops.runs.list().length, H.ops.op.list().length, H.ops.prog.get(' + JSON.stringify(B2) + ').active.rev, H.ops.prog.get(' + JSON.stringify(B2) + ').active.text];');
    const before = counts();
    const revB = ev(`return H.ops.prog.get(${JSON.stringify(B)}).active.rev;`);
    const VIA = `{ control: H.ops.tablet.controlOf(${JSON.stringify(B)}) }`;
    // Note: E-047/E-048: a binding is saved on the Ops tablet; the terminal save route refuses it with the tablet hint.
    const refused = ev(`const r = H.ops.consoles.save(${JSON.stringify(B)}, ${JSON.stringify(bText)}, ${JSON.stringify(TERM)}); return { r, hint: H.ops.tablet.editHint(${JSON.stringify(B)}), rev: H.ops.prog.get(${JSON.stringify(B)}).active.rev };`);
    assert.equal(refused.r.ok, false, 'terminal save refuses a binding');
    assert.ok(/^Edit on Ops tablet \(Q\) at /.test(refused.hint) && refused.r.note === refused.hint && refused.r.diags[0].msg === refused.hint, 'refusal names the tablet: ' + JSON.stringify(refused.r));
    assert.equal(refused.rev, ev(`return H.ops.prog.get(${JSON.stringify(B)}).active.rev;`), 'refusal installs nothing');
    const bad = ev(`const r = H.ops.tablet.saveVia(${JSON.stringify(B)}, ${JSON.stringify(bText.replace('RUN     replace_service_link', 'RUN     no_such_procedure_x'))}, ${VIA}); return { r, m: H.ops.progui.saveMessage(r, { programId: ${JSON.stringify(B)} }), rev: H.ops.prog.get(${JSON.stringify(B)}).active.rev };`);
    assert.equal(bad.r.ok, false);
    assert.equal(bad.m.text, 'Program is invalid! Changes not applied.');
    assert.equal(bad.rev, revB, 'invalid draft keeps the prior revision');
    const good = ev(`const r = H.ops.tablet.saveVia(${JSON.stringify(B)}, ${JSON.stringify(newB)}, ${VIA}); return { r, m: H.ops.progui.saveMessage(r, { programId: ${JSON.stringify(B)}, controlId: 'comms.receiver_b.repair_button' }) };`);
    assert.equal(good.r.ok, true, JSON.stringify(good.r));
    assert.equal(good.m.text, `Revision r${revB + 1} saved. Start from: Button REPAIR · LINK B / MAIN.`);
    const after = counts();
    assert.equal(after[0], before[0], 'Save starts no run');
    assert.equal(after[1], before[1], 'Save issues no operation');
    assert.equal(after[2], before[2], 'B2 binding revision unchanged');
    assert.equal(after[3], before[3], 'B2 binding text unchanged');
    const pb2 = ev(`return H.ops.progui.paramTable({ procId: ${JSON.stringify(PROC)}, bindingId: ${JSON.stringify(B2)} });`);
    assert.equal(pb2.rows.find((r) => r.name === 'slot').value, 'comms.service_connection_b2');
    assert.equal(pb2.rows.find((r) => r.name === 'spare').value, 'stores.locker_c.link_09');
    assert.equal(ev(`return H.ops.progui.paramTable({ procId: ${JSON.stringify(PROC)}, bindingId: ${JSON.stringify(B)} }).rows.find((r) => r.name === 'spare').value;`), 'stores.service_link_module_b');
    const ch2 = ev(`const c = H.ops.progui.chain(${JSON.stringify(B2)}); return c.nodes.map((n) => [n.id, n.title, n.target]);`);
    assert.equal(ch2[0][2].control, 'comms.receiver_b.repair_backup_button');
    assert.equal(ch2.find((n) => n[0] === 'procedure')[2].program, PROC);
    // Message variants.
    const msg = (r, ctx) => ev(`return H.ops.progui.saveMessage(${JSON.stringify(r)}, ${JSON.stringify(ctx)});`);
    assert.equal(msg({ ok: true, installed: true, rev: 4, diags: [] }, { starts: [] }).text, 'Revision r4 saved. No start configured.');
    assert.equal(msg({ ok: true, installed: false, rev: 4, diags: [] }, { starts: [] }).text, 'No change. Revision r4 remains installed.');
    const fail = msg({ ok: false, installed: false, rev: 2, diags: [{ code: 'V-CAP-0160', msg: 'Robotics terminal cannot edit x' }], note: 'nothing saved' }, {});
    assert.equal(fail.kind, 'failed');
    assert.ok(/^Save failed: Robotics terminal cannot edit x\.$/.test(fail.text), fail.text);
    assert.equal(RED ? 'Revision [n] saved.' : fail.detail, RED ? 'x' : 'Revision r2 remains installed.');
    const auto = ev(`return H.ops.progui.saveMessage({ ok: true, installed: true, rev: 5, diags: [] }, { programId: 'link_recovery' }).text;`);
    assert.ok(/^Revision r5 saved\. Start from: /.test(auto) && !/thermal\.controller_b\.restore_configuration FAILED/.test(auto) || /Automatic/.test(auto), auto);
    // Shared procedure: the selected control is named, other physical and automatic starts go to the expandable list (A35).
    const shared = ev(`const m = H.ops.progui.saveMessage({ ok: true, installed: true, rev: 9, diags: [] }, { programId: ${JSON.stringify(PROC)}, controlId: 'comms.receiver_b.repair_button' }); return { text: m.text, others: m.others.map((o) => o.text) };`);
    assert.equal(shared.text, 'Revision r9 saved. Start from: Button REPAIR \u00b7 LINK B / MAIN.');
    assert.ok(shared.others.some((x) => /LINK B2 \/ BACKUP/.test(x)), 'B2 start listed separately: ' + shared.others.join(' | '));
    assert.ok(shared.others.some((x) => /^Automatic: /.test(x)), 'automatic start listed separately: ' + shared.others.join(' | '));
    const onlyAuto = ev(`return H.ops.progui.saveMessage({ ok: true, installed: true, rev: 5, diags: [] }, { programId: 'link_recovery' }).text;`);
    assert.ok(/^Revision r5 saved\. Start from: /.test(onlyAuto), onlyAuto);
    const other = ev(`return H.ops.progui.chain(${JSON.stringify(PROC)}, { controlId: 'comms.receiver_b2.repair_backup_button' }).nodes.map((n) => n.id);`);
    assert.ok(other.includes('procedure'));
    // Generality: every control with an installed binding resolves a control node and start text, without any id list.
    const gen = ev(`
      const out = { bound: 0, miss: [] };
      for (const c of H.ops.controls.list()) {
        const rec = H.ops.controls.record(c.id);
        for (const b of rec.bindings) {
          if (!b.program) continue;
          out.bound++;
          const ch = H.ops.progui.chain(b.program, { controlId: c.id });
          const n = ch && ch.nodes.find((x) => x.id === 'control');
          if (!n || n.target.control !== c.id || !H.ops.progui.startControlText(c.id, null)) out.miss.push(c.id + '<-' + b.program);
        }
      }
      return out;`);
    assert.ok(gen.bound >= 10, 'registry has many bound controls: ' + gen.bound);
    assert.deepEqual(gen.miss, [], 'controls without a chain/start text');
    // Source facts: layout and removed text.
    const ui = readJs('87-ops-ui.js'), pgui = readJs('87a-ops-progui.js');
    // G20 (supersedes G2's 240 px list): one vertical stack; no side-by-side split CSS survives anywhere.
    const grid = readJs('87c-ops-grid.js');
    assert.ok(!/pgsplit|pgmain/.test(ui + pgui + grid), 'no .pgsplit/.pgmain split-layout CSS or class');
    assert.ok(/\.og-stack \{ display: flex; flex-direction: column;/.test(grid), 'og-stack is a flex column');
    assert.ok(!/(?:pg-pane|pg-pick|pglist|og-stack)[^{}]*\{[^}]*(?:flex-direction:\s*row|width:\s*240px)/.test((ui + pgui + grid).replace(/\n\s*/g, ' ')), 'no row layout or 240 px column on the Programs stack');
    assert.ok(!/white-space: nowrap|overflow-x: auto/.test(pgui.slice(pgui.indexOf('const CSS'), pgui.indexOf('function ensureCss'))), 'no sideways scroll in program UI css');
    assert.ok(!/Save does not run this procedure/.test(ui + pgui), 'illegible Save text removed');
    const css = pgui.slice(pgui.indexOf('const CSS'), pgui.indexOf('function ensureCss'));
    assert.ok(!/pg-(chain|arrow|node)\b/.test(pgui), 'G20: no row of chain boxes or arrows');
    assert.ok(!/letter-spacing:\s*[0-9.]|text-transform:\s*uppercase/.test(css), 'no tracked/uppercase labels in program UI');
    assert.ok(/overflow-wrap: anywhere/.test(css), 'long ids wrap');
    assert.ok(!/'data-list': 'h'/.test(pgui) && /'data-list': ''/.test(pgui) && /'data-slash': ''/.test(pgui) && /'data-autofocus'/.test(pgui), 'keyboard hooks: vertical Starts-from list, slash search, autofocus selected row');
    assert.ok(!/chiprow/.test(pgui), 'no chip row');
    // DOM smoke: run the Programs view of every programming terminal against a tiny fake DOM (no browser) to catch runtime errors.
    {
      const OPS = vm.runInContext('H.ops', w.sandbox);
      const mkEl = (tag) => {
        const e = { tag, children: [], attrs: {}, style: {}, dataset: {}, className: '', listeners: {}, parent: null, isConnected: true, scrollTop: 0,
          appendChild(c) { this.children.push(c); c.parent = this; return c; }, insertBefore(c) { this.children.push(c); return c; },
          setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, hasAttribute(k) { return k in this.attrs; },
          addEventListener(n, f) { (this.listeners[n] = this.listeners[n] || []).push(f); }, click() { for (const f of this.listeners.click || []) f({}); },
          closest(sel) { const m = /^\.([\w-]+)$/.exec(sel); for (let n = this; n; n = n.parent) if (m && (n.className || '').split(/\s+/).includes(m[1])) return n; return null; }, contains(x) { if (x === this) return true; return this.children.some((c) => c.contains && c.contains(x)); }, remove() {}, focus() {},
          get textContent() { return (this._t || '') + this.children.map((c) => c.textContent).join(''); }, set textContent(v) { this._t = String(v); this.children = []; },
          set innerHTML(v) { this.children = []; this._t = ''; }, get innerHTML() { return ''; } };
        const match = (n, part) => { if (!n.attrs) return false; const m = /^\.([\w-]+)$/.exec(part); if (m) return (n.className || '').split(/\s+/).includes(m[1]); const a = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part); return !!a && (a[1] in n.attrs) && (a[2] === undefined || n.attrs[a[1]] === a[2]); };
        const walk = (n, f) => { for (const c of n.children) { if (c.attrs) { f(c); walk(c, f); } } };
        e.querySelectorAll = (sel) => { const parts = sel.split(/\s+/); const out = []; const rec = (n, i) => walk(n, (c) => { if (match(c, parts[i])) { if (i === parts.length - 1) out.push(c); else rec(c, i + 1); } }); rec(e, 0); return out; };
        e.querySelector = (sel) => e.querySelectorAll(sel)[0] || null;
        return e;
      };
      const doc = { activeElement: null, head: mkEl('head'), body: mkEl('body'), createElement: mkEl, getElementById: () => null, createTextNode: (t) => { const n = mkEl('#text'); n._t = t; return n; } };
      const stubCtx = vm.createContext({ H: { ops: OPS, error(e) { throw new Error(String(e)); }, warn() {} }, window: {}, document: doc, __halcyonFileError: (f, e) => { throw e; } });
      // Note: the Programs view builds on the G20 grid kit (87c), loaded before 87a as in index.html.
      for (const f of ['87c-ops-grid.js', '87a-ops-progui.js']) vm.runInContext(readJs(f), stubCtx, { filename: f });
      const sels = {};
      const X = { prog: () => OPS.prog, lang: () => OPS.lang, runs: () => OPS.runs, S: (id) => sels[id] || (sels[id] = {}), ui: { buffers: new Map(), editor: null }, stashEditor() {},
        codeView(text) { const c = mkEl('div'); c.ta = { value: text }; c.renumber = () => {}; c.refresh = () => {}; c.gotoLine = () => {}; return c; }, traceBlock: () => mkEl('div'), busy: () => false, unavailable() {}, fmtDiag: (d) => String(d.code), switchView() {}, roveAll() {}, focusEl() {} };
      let rendered = 0;
      for (const term of OPS.term.list('prog')) {
        const t = { id: term.id };
        for (const r of OPS.progui.rows(term.id)) {
          const main = mkEl('div');
          X.S(t.id).prog = r.id; X.S(t.id).node = null; X.S(t.id).bind = null; X.S(t.id).pgctl = null;
          OPS.progui.ui.editor(main, t, true, X);
          OPS.progui.ui.editor(main, t, false, X);
          assert.ok(main.querySelector('.pglist'), 'list rendered for ' + r.id);
          // G20: root is one column stack, Pick above one editor pane, pane sections in G20 order.
          const root = main.children[0], cls = (n) => (n.className || '').split(/\s+/);
          assert.ok(main.children.length === 1 && root && cls(root).includes('og-stack'), 'Programs root is one og-stack column for ' + r.id);
          assert.ok(root.children.length === 2 && cls(root.children[0]).includes('pg-pick') && cls(root.children[1]).includes('pg-pane') && cls(root.children[1]).includes('og-stack'), 'Pick list above one editor pane for ' + r.id);
          const order = root.children[1].children.map((c) => cls(c).find((x) => /^pg-(starts|opswrap|src|act|runwrap)$/.test(x)) || '?');
          // Note: at a terminal a binding is read only (E-047/E-048): no Actions and no Latest run, a tablet hint instead.
          const ro = OPS.tablet.isBinding(r.id);
          assert.deepEqual(order, ro ? ['pg-starts', 'pg-opswrap', 'pg-src'] : ['pg-starts', 'pg-opswrap', 'pg-src', 'pg-act', 'pg-runwrap'], 'G20 section order Starts from, operands, Source' + (ro ? ' (read only)' : ', Actions, Latest run') + ' for ' + r.id);
          if (ro) assert.equal((main.querySelector('[data-fk="tablet-hint"]') || {}).textContent, 'Edit' + OPS.tablet.editHint(r.id), 'terminal binding names the tablet for ' + r.id);
          assert.ok(main.querySelector('[data-fk="start-control"]'), 'start line for ' + r.id);
          if (r.group === 'binding' && !/call_points|\(\d+ controls\)/.test(r.name)) assert.ok(/^Start control: /.test(main.querySelector('[data-fk="start-control"]').textContent), 'start control text for ' + r.id + ': ' + main.querySelector('[data-fk="start-control"]').textContent);
          rendered++;
        }
      }
      const railMain = mkEl('div');
      const railSel = { pview: B };
      const railRes = OPS.progui.ui.railList(X, { id: TERM }, railSel, 'pview', () => {});
      railMain.appendChild(railRes.rail);
      assert.ok(railMain.querySelectorAll('[data-item]').length >= 15, 'rail lists program rows');
      assert.equal(railMain.querySelectorAll('[aria-selected="true"]').length, 1, 'one selected row');
      // RC16-stillsjudge-10: after a pick the focus outline sits on the selected row, also when another row held focus before (soft key, refresh).
      {
        const pk = { pview: B }, host = mkEl('div');
        const draw = () => { host.children = []; const r = OPS.progui.ui.railList(X, { id: TERM }, pk, 'pview', (id) => { pk.pview = id; draw(); }); host.appendChild(r.rail); };
        X.ui.root = host; X.focusEl = (e) => { doc.activeElement = e; return true; }; X.roveAll = () => {};
        draw();
        const items = () => host.querySelectorAll('[data-item]');
        const first = items().find((e) => e.attrs['aria-selected'] !== 'true'), other = items().filter((e) => e.attrs['aria-selected'] !== 'true')[1];
        doc.activeElement = first; other.click();
        const act = doc.activeElement;
        assert.ok(act && act.attrs['aria-selected'] === 'true' && act.attrs['data-k'] === other.attrs['data-k'], 'focus follows the picked row, not the previously focused row: ' + (act && act.attrs['data-k']));
        assert.equal(pk.pview, other.attrs['data-k'].slice(3), 'selection is the picked row');
        doc.activeElement = null; items().find((e) => e.attrs['aria-selected'] !== 'true').click();
        assert.equal(doc.activeElement, null, 'a pick made with focus outside the list does not steal focus');
        X.ui.root = undefined;
      }
      // Note: the terminal kit refuses to edit a binding: read-only source, the tablet hint, no editor to save from.
      {
        const sel0 = X.S(TERM); sel0.prog = B; sel0.node = null;
        const m0 = mkEl('div');
        OPS.progui.ui.editor(m0, { id: TERM }, true, X);
        assert.equal(X.ui.editor.progId, null, 'terminal kit opens no editor for a binding');
        assert.ok(m0.textContent.includes(OPS.tablet.editHint(B)), 'terminal kit shows the tablet hint for the binding');
        assert.ok(!m0.querySelector('[data-fk="draft"]'), 'terminal kit shows no draft editor for the binding');
      }
      // Save flow through the tablet kit (binding locked, saveVia): invalid draft first, then a valid edit.
      const ctlB = OPS.tablet.controlOf(B), authB = OPS.tablet.authority(ctlB, B);
      assert.ok(authB.ok, 'tablet authority for ' + B + ': ' + authB.reason);
      const XT = Object.assign({}, X, { only: B, save: (p, txt) => OPS.tablet.saveVia(p, txt, { control: OPS.tablet.controlOf(p) }) });
      const sel = XT.S(authB.terminal); sel.prog = B; sel.node = null;
      const main = mkEl('div');
      OPS.progui.ui.editor(main, { id: authB.terminal }, true, XT);
      const cur = OPS.prog.get(B).active.text;
      XT.ui.editor.view.ta.value = cur.replace('RUN     replace_service_link', 'RUN     missing_proc_q');
      XT.ui.editor.act('save');
      assert.equal(sel.save.text, 'Program is invalid! Changes not applied.');
      OPS.progui.ui.editor(main, { id: authB.terminal }, true, XT);
      assert.ok(/Program is invalid! Changes not applied\./.test(main.querySelector('[data-fk="save-msg"]').textContent));
      console.log('DOM smoke: ' + rendered + ' program views rendered');
    }
    console.log('guided-programming-ui-check: ok (' + rows.length + ' rows, ' + gen.bound + ' bound controls)');
  } finally { w.close(); }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
