'use strict';
/* ==== 87e-ops-tablet-ui.js ==== */
window.__halcyonFile = "87e-ops-tablet-ui.js";
{ try {
// Note: handheld Ops tablet UI (C-034, G19, E-044, E-047/E-048): main thread only; the model is 95a-ops-tablet.js, the layout is OPS.grid (G20 tokens, static grid, top to bottom).
// Note: tabs: Control (the aimed or selected control), Here (controls of the stations within physical reach), Program (the one G2 editor, locked to the selected binding).
(() => {
  const OPS = H.ops;
  if (!OPS || !OPS.tablet || !OPS.grid || typeof document === 'undefined' || !document.createElement || typeof window === 'undefined' || !window.getComputedStyle) return;
  const safe = (fn, d) => { try { return fn(); } catch (e) { return d; } };
  const G = OPS.grid, el = G.el, T = OPS.tablet, PC = OPS.panelControls;
  const TABS = [['control', 'Control'], ['here', 'Here'], ['program', 'Program']];
  const KEYS = [['Up / Down', 'Here: select a control'], ['Enter', 'Here: open the control · Control: operate it'], ['L', 'lift the cover'], ['/', 'search the controls here'], ['1 2 3', 'tabs'], ['?', 'this key list'], ['Esc', 'leave a text field, then lower the tablet'], ['Q', 'lower the tablet (outside a text field)']];
  const TB_CSS = `
  #ops-tablet { --c3: 112px; position: fixed; right: 2vw; top: 8vh; bottom: 6vh; width: min(520px, 56vw); display: flex; flex-direction: column; gap: 8px; padding: 8px; box-sizing: border-box; background: var(--paper); color: var(--ink); border: 1px solid var(--ink);
    font: 400 var(--fs)/var(--lh) var(--font, system-ui, sans-serif); z-index: 40; user-select: text; -webkit-user-select: text; }
  #ops-tablet.wide { --c3: 176px; top: 2vh; bottom: 2vh; width: min(960px, 96vw); }
  #ops-tablet[hidden], #tb-chip[hidden], #ops-tablet input[hidden] { display: none; }
  #ops-tablet .tb-hd { display: flex; flex-direction: column; min-width: 0; }
  #ops-tablet .tb-tabs { display: flex; gap: 8px; }
  #ops-tablet .tb-tabs button { font: 400 var(--fs-sm)/var(--lh-sm) var(--font, system-ui, sans-serif); padding: 2px 8px; background: var(--paper); color: var(--muted); border: 1px solid var(--line); border-radius: 0; cursor: pointer; }
  #ops-tablet .tb-tabs button.on { font-weight: 700; color: var(--ink); border-color: var(--ink); }
  #ops-tablet b, #ops-tablet strong, #ops-tablet th, #ops-tablet h3, #ops-tablet h4, #ops-tablet summary { font-weight: 400; }
  #ops-tablet [data-strong] { font-weight: 700; }
  #ops-tablet .tb-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; }
  #ops-tablet input[type=text] { font: 400 var(--fs-sm)/var(--lh-sm) var(--font, system-ui, sans-serif); padding: 2px 6px; border: 1px solid var(--ink); border-radius: 0; background: var(--paper); color: var(--ink); min-width: 0; }
  #ops-tablet button.b { font: 400 var(--fs-sm)/var(--lh-sm) var(--font, sans-serif); padding: 4px 8px; background: var(--paper); color: var(--ink); border: 1px solid var(--ink); border-radius: 0; cursor: pointer; }
  #ops-tablet button.b:disabled { color: var(--muted); border-color: var(--line); cursor: default; }
  #ops-tablet .og-list.tall { max-height: none; overflow-y: visible; }
  #ops-tablet .og-code { max-height: 240px; overflow-y: auto; }
  #ops-tablet .code { height: max(170px, calc(96vh - 520px)); }
  #tb-chip { position: fixed; right: 14px; bottom: 14px; padding: 2px 8px; background: var(--paper); color: var(--ink); border: 1px solid var(--line); font: 400 var(--fs-sm)/var(--lh-sm) var(--font, system-ui, sans-serif); z-index: 11; pointer-events: none; }
  #tb-chip .key { display: inline-block; margin-right: 8px; padding: 0 6px; font-weight: 400; border: 1px solid var(--ink); }
  `;
  const S = { open: false, tab: 'control', sel: null, prog: null, inspect: null, filter: '', result: null, note: null, keys: false, cursor: 0, items: [], eye: null, last: -1e9, migrated: false,
    buffers: new Map(), ed: {}, root: null, body: null, hd: null, ft: null, input: null, tabs: null, chip: null, stationOk: new Map() };
  // Note: the editor's host state (87a reads X.ui.buffers and X.ui.editor); the tablet's own, never a console's.
  const KU = { buffers: S.buffers, editor: null, root: null };

  // ------------------------------------------------------------ rules for raising the tablet
  const canOpen = () => !!(H.app && H.app.started && !H.app.paused && !H.app.opening && !H.app.newAttemptBusy && !H.app.console && !(H.input && H.input.captured) && H.camera && H.camera.mode === 'walk');
  const eyeNow = () => { const p = (H.camera && H.camera.pos) || (H.player && H.player.pos); return p ? [p[0], p[1], p[2]] : null; };
  const fmtT = (t) => OPS.clock.fmt(t);
  const word = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
  const tlabel = (id) => ((id && OPS.term.get(id)) || {}).label || id || '';
  const editable = (e) => !!(e && (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT' || e.isContentEditable));
  const inRoot = (e) => !!(e && S.root && e !== S.root && S.root.contains && S.root.contains(e));
  const busy = () => { const a = document.activeElement; return inRoot(a) && editable(a); };

  // ------------------------------------------------------------ build
  function build() {
    if (S.root) return;
    G.install();
    const st = document.createElement('style'); st.id = 'tb-css'; st.textContent = TB_CSS; document.head.appendChild(st);
    S.root = el('div', { id: 'ops-tablet', class: 'og-root', hidden: true, role: 'dialog', 'aria-label': 'Ops tablet' });
    KU.root = S.root;
    S.hd = el('div', { class: 'tb-hd' });
    S.tabs = el('div', { class: 'tb-tabs' }, TABS.map(([k, label], i) => el('button', { type: 'button', 'data-tab': k, onclick: () => setTab(k) }, (i + 1) + ' ' + label)));
    S.input = el('input', { type: 'text', placeholder: 'Search: name, legend, room, binding', 'aria-label': 'Search the controls here', oninput: () => { S.filter = S.input.value.trim().toLowerCase(); S.cursor = 0; render(); } });
    S.body = el('div', { class: 'tb-body' });
    S.ft = el('div', { class: 'og-row full muted' });
    for (const k of [S.hd, S.tabs, S.input, S.body, S.ft]) S.root.appendChild(k);
    document.body.appendChild(S.root);
    S.chip = el('div', { id: 'tb-chip', class: 'og-root', hidden: true }, el('span', { class: 'key' }, 'Q'), 'TABLET');
    document.body.appendChild(S.chip);
  }

  // ------------------------------------------------------------ model reads (visible rows only; nothing while closed)
  // Note: search covers label, legend, room, station, subsystem, control id and the installed binding and procedure names.
  const names = (id) => { const rec = safe(() => OPS.consoles.controlRecord(id), null); return rec ? rec.bindings.flatMap((b) => [b.program, b.entry]) : []; };
  const hit = (e, f) => !f || [e.label, e.legend, e.room, e.stationLabel, e.area, e.subsystem, e.id, ...names(e.id)].some((x) => x && String(x).toLowerCase().includes(f));
  function nearStation(sid) {
    if (S.stationOk.has(sid)) return S.stationOk.get(sid);
    const ok = !!sid && T.reachLocal(S.eye, sid).ok;
    S.stationOk.set(sid, ok);
    return ok;
  }
  function buildItems(entries) {
    const groups = T.groups(entries, (e) => nearStation(e.station) && hit(e, S.filter));
    const items = [];
    for (const g of groups) {
      items.push({ type: 'g', key: g.station || g.label, g });
      for (const r of g.rows) items.push({ type: 'c', id: r.id, e: r });
    }
    return items;
  }
  // Note: the resulting G4 status word comes from the control's own status; read only for rows that are drawn.
  const statusWord = (id) => { const s = safe(() => PC.status(id), null); return s ? word(s.state) : '—'; };

  // ------------------------------------------------------------ render
  function render() {
    if (!S.open) return;
    S.eye = eyeNow(); S.stationOk.clear();
    const entries = T.entries();
    const keep = S.body.scrollTop;
    S.root.className = 'og-root' + (S.tab === 'program' ? ' wide' : '');
    for (const b of S.tabs.children) b.className = b.getAttribute('data-tab') === S.tab ? 'on' : '';
    S.input.hidden = S.tab !== 'here';
    S.hd.innerHTML = '';
    S.body.innerHTML = '';
    const sel = S.sel ? entries.find((e) => e.id === S.sel) || null : null;
    if (S.tab === 'here') {
      S.items = buildItems(entries);
      if (S.cursor >= S.items.length) S.cursor = Math.max(0, S.items.length - 1);
      S.hd.appendChild(G.row('Ops tablet', 'Controls within reach', fmtT(OPS.clock.t), { strong: 'title', cell: 'lead', wide: true }));
      S.body.appendChild(G.stack(S.keys ? keyPanel() : null, listPanel()));
    } else if (S.tab === 'control') {
      S.hd.appendChild(G.row('Ops tablet', sel ? sel.label : 'No control selected', fmtT(OPS.clock.t), { strong: 'title', cell: 'lead', wide: true }));
      S.body.appendChild(G.stack(S.keys ? keyPanel() : null, sel ? controlPanels(sel) : G.panel('Control', [G.note('Aim at a control and press Q, or open one under Here.')])));
    } else programTab(sel);
    S.ft.textContent = S.tab === 'here' ? 'Up/Down select · Enter open · / search · 1 2 3 tabs · ? keys · Esc or Q close'
      : S.tab === 'control' ? 'Enter operate · L lift cover · 1 2 3 tabs · ? keys · Esc or Q close'
      : 'Inside the source every key is text · Esc leaves it · 1 2 3 tabs · Esc or Q close';
    G.polish(S.hd); G.polish(S.body);
    S.body.scrollTop = keep;
    // Note: the Here list is not capped on the tablet (the body scrolls), so arrow keys keep the cursor row in view of the body.
    if (S.reveal && S.tab === 'here') safe(() => G.reveal(S.body, S.body.querySelector('[data-item][data-k="' + S.cursor + '"]')));
    S.reveal = false;
    S.last = H.time.real;
  }
  function listPanel() {
    const rows = S.items.map((it, i) => {
      // Note: the tablet is one narrow column: no lead column, the room or plate legend rides as a muted line above the name.
      const above = (t) => (t ? el('div', { class: 'muted' }, t) : null);
      if (it.type === 'g') return G.row('', [above(it.g.room), it.g.label], G.plural(it.g.rows.length, 'control'), { item: i, on: i === S.cursor, onclick: () => { S.cursor = i; render(); } });
      return G.row('', [above(G.legend(it.e.legendLines, ' · ')), it.e.label], statusWord(it.id), { item: i, on: i === S.cursor, indent: 1, onclick: () => { S.cursor = i; pick(it.id); } });
    });
    const none = S.filter ? 'No control here matches.' : S.eye ? 'No registered control within reach of this spot. Walk up to a panel.' : 'Your position is unknown.';
    return G.panel('Controls within reach', rows.length ? [G.list(rows, { tall: true, keep: 'tb-list' })] : [G.note(none)], { accent: true, keep: true });
  }
  const reachText = (st) => (st.local.ok ? 'Here: you are at the plate' : 'Not in reach: ' + st.local.reason);
  // Note: the Control tab: status and operate, then the bindings with effective operands and their actions, then a read-only procedure, then the record.
  function controlPanels(e) {
    const st = safe(() => T.state(e.id, { eye: S.eye }), null);
    const rows = [];
    if (st) {
      rows.push(G.row('Status', st.text, st.since !== null ? fmtT(st.since) + ' · ' + st.quality : st.quality));
      rows.push(G.row('Reach', reachText(st), ''));
      rows.push(G.row('Place', [e.stationLabel, e.room].filter(Boolean).join(' · ') || '—', ''));
      rows.push(G.row('Source', e.id, st.quality === 'live' ? fmtT(st.t) : '', { muted: 'body' }));
    }
    const verb = safe(() => T.verb(e.id), null);
    const btns = [];
    if (verb) {
      btns.push(G.button(verb.label + ' (Enter)', () => operate(e.id, verb.action), { pri: true, disabled: !!st && !st.operable, fk: 'op' }));
      if (verb.options && verb.options.length > 2) for (const o of verb.options) btns.push(G.button(o, () => operate(e.id, o)));
    }
    if (e.kind === 'button' && e.guard) btns.push(G.button('Lift cover (L)', () => operate(e.id, 'lift')));
    const res = S.result && S.result.id === e.id ? G.row('Result', S.result.text, S.result.at) : null;
    return [G.panel(e.label, [rows, btns.length ? G.buttons(...btns) : null, res].flat(), { accent: true }), bindingsPanel(e), inspectPanel(), recordPanel(e)];
  }
  function bindingState(g) {
    if (!g) return 'Unknown program';
    if (g.active) return 'Installed r' + g.active.rev;
    if (g.retired) return 'Removed (r' + g.retired.rev + ' kept in history)';
    return 'Not installed (draft)';
  }
  function bindingsPanel(e) {
    const rec = safe(() => OPS.consoles.controlRecord(e.id), null);
    const ids = safe(() => T.bindingsOf(e.id), []) || [];
    const auth = safe(() => T.authority(e.id, null, { create: true }), null);
    const rows = [];
    if (!ids.length) rows.push(G.note('No binding installed · operating it starts nothing.'));
    for (const pid of ids) {
      const g = safe(() => OPS.prog.get(pid), null);
      const b = rec ? rec.bindings.find((x) => x.program === pid) : null;
      rows.push(G.row('Binding', pid, bindingState(g)));
      if (b) rows.push(G.row('', (b.event || '?') + ' runs ' + (b.entry || '?') + (b.repeat ? ' · repeat ' + b.repeat : ''), '', { indent: 1 }));
      const pt = b && b.entry ? safe(() => OPS.progui.paramTable({ procId: b.entry, bindingId: pid, source: e.id }), null) : null;
      if (pt) for (const r of pt.rows) rows.push(G.row(r.name, r.value === null ? '—' : String(r.value), r.source, { indent: 1 }));
      if (S.buffers.has(pid)) rows.push(G.row('', [G.strong('attention', 'Unsaved draft'), ' on this tablet'], '', { indent: 1 }));
      rows.push(G.buttons(
        G.button('Edit binding', () => editBinding(pid), { act: 'edit:' + pid }),
        b && b.entry ? G.button('Inspect procedure', () => { S.inspect = b.entry; render(); }, { act: 'inspect:' + b.entry }) : null,
        g && g.active ? G.button('Remove binding', () => removeBinding(e.id, pid), { act: 'remove:' + pid }) : null));
    }
    rows.push(G.buttons(G.button('Add binding', () => addBinding(e.id), { act: 'add', disabled: !(auth && auth.ok) })));
    rows.push(G.row('Authority', auth && auth.ok ? 'Editing as ' + auth.label : 'Not editable here: ' + (auth ? auth.reason : 'no authority'), ''));
    if (S.note && S.note.id === e.id) rows.push(G.row('Result', S.note.text, S.note.at));
    return G.panel('Bindings', rows, { cls: 'tb-bind' });
  }
  // Note: procedures and automatic programs are read only on the tablet (E-048); the hint names where they are edited.
  function inspectPanel() {
    if (!S.inspect) return null;
    const g = safe(() => OPS.prog.get(S.inspect), null);
    if (!g) return G.panel('Procedure', [G.note('Procedure ' + S.inspect + ' is not in the store.')]);
    const at = OPS.term.list('prog').filter((t) => (safe(() => OPS.prog.list(t.id), []) || []).some((p) => p.id === g.id)).map((t) => t.label || t.id);
    return G.panel('Procedure (read only)', [
      G.row('Procedure', g.id, g.active ? 'r' + g.active.rev : 'not installed'),
      G.row('Kind', g.kind || '—', ''), G.row('Host', g.host || '—', ''),
      G.note('Procedures are edited at ' + (at.join(' · ') || 'their programming terminal') + '.'),
      G.code(g.active ? g.active.text || '' : (g.draft && g.draft.text) || ''),
      G.buttons(G.button('Close procedure', () => { S.inspect = null; render(); })),
    ], { cls: 'tb-proc' });
  }
  function recordPanel(e) {
    const rec = safe(() => OPS.consoles.controlRecord(e.id), null);
    if (!rec) return null;
    const open = !!S.recOpen;
    return G.panel('Record', [G.buttons(G.button(open ? 'Hide record' : 'Show record', () => { S.recOpen = !open; render(); })), open ? G.code(safe(() => OPS.consoles.controlLines(rec, null), []).join('\n')) : null]);
  }
  function keyPanel() { return G.panel('Keys', KEYS.map(([k, v]) => G.row(k, v, '', { wide: true }))); }

  // ------------------------------------------------------------ Program tab: the one G2 editor (87a), locked to the selected binding, with the tablet kit
  // Note: the editor takes Save from the kit, so every tablet Save goes through OPS.tablet.save (reach, then the checked worker command); the console Save is never reachable from here.
  function kitSave(pid, text) {
    const r = T.save(pid, text, { control: S.sel, eye: eyeNow() });
    // Note: a refused reach or authority row carries no diagnostics; its reason becomes the Save failure cause.
    return r && !r.ok && !(r.diags && r.diags.length) ? Object.assign({}, r, { note: 'Refused (' + r.check + '): ' + r.reason }) : r;
  }
  function kitOpen(id, node) {
    if (T.isBinding(id) && S.sel && T.bindingsOf(S.sel).includes(id)) { editBinding(id); return; }
    if (T.isBinding(id)) { S.edNote = 'Another control\'s binding: ' + T.editHint(id) + '.'; render(); return; }
    S.inspect = id; S.tab = 'control'; render();
  }
  function kitSwitch(k) {
    S.edNote = k === 'runs' ? 'The run trace is shown under Latest run.' : 'Work is shown on the Work tab of ' + (S.auth ? S.auth.label : 'the programming terminal') + '.';
    render();
  }
  function roveAll() {
    for (const list of S.root.querySelectorAll('[data-list]')) {
      const its = [...list.querySelectorAll('[data-item]')].filter((x) => x.closest('[data-list]') === list);
      if (!its.length) continue;
      const pick = its.find((x) => x === document.activeElement) || its.find((x) => x.classList.contains('on')) || its[0];
      for (const x of its) x.setAttribute('tabindex', x === pick ? '0' : '-1');
    }
  }
  function stashEditor() {
    const ed = KU.editor;
    if (ed && ed.progId && ed.view && ed.view.ta) { if (ed.view.ta.value !== ed.base) S.buffers.set(ed.progId, ed.view.ta.value); else S.buffers.delete(ed.progId); }
  }
  function kit(A) {
    const K = OPS.ui && OPS.ui.editorKit ? OPS.ui.editorKit() : null;
    if (!K) return null;
    return { prog: () => (OPS.prog && OPS.prog.list ? OPS.prog : null), lang: () => (OPS.lang && OPS.lang.validate ? OPS.lang : null), runs: () => (OPS.runs && OPS.runs.list ? OPS.runs : null),
      S: () => S.ed, ui: KU, stashEditor, busy, roveAll, focusEl: (e) => { safe(() => e.focus({ preventScroll: true })); return document.activeElement === e; },
      codeView: K.codeView, traceBlock: K.traceBlock, fmtDiag: K.fmtDiag, unavailable: K.unavailable,
      switchView: kitSwitch, only: S.prog, open: kitOpen, save: kitSave };
  }
  function programTab(sel) {
    const pid = S.prog;
    const a = pid && sel ? safe(() => T.authority(sel.id, pid), null) : null;
    const reach = sel ? safe(() => T.reach(sel.id, { eye: S.eye }), null) : null;
    S.auth = a && a.ok ? a : null;
    const head = !pid || !sel ? 'No binding selected' : a && a.ok ? 'Editing as ' + a.label : 'Not editable: ' + (a ? a.reason : 'no authority');
    S.hd.appendChild(G.row('Ops tablet', head, fmtT(OPS.clock.t), { strong: 'title', cell: 'lead', wide: true }));
    if (pid && sel) S.hd.appendChild(G.row('Binding', pid + ' · ' + sel.label, reach && reach.ok ? 'in reach' : 'Save needs reach' + (reach ? ': ' + reach.reason : ''), { wide: false }));
    if (S.edNote) S.hd.appendChild(G.note(S.edNote));
    KU.editor = null;
    if (!pid || !sel) { S.body.appendChild(G.stack(G.panel('Program', [G.note('Pick a binding on the Control tab: Edit binding or Add binding.')]))); return; }
    const A = a && a.ok ? OPS.term.get(a.terminal) : null;
    const X = A ? kit(A) : null;
    const U = OPS.progui && OPS.progui.ui;
    if (!A || !X || !U) {
      // Note: without an authorising terminal (or without the editor) the binding is shown read only, with the reason.
      const g = safe(() => OPS.prog.get(pid), null);
      const txt = S.buffers.has(pid) ? S.buffers.get(pid) : g ? (g.draft ? g.draft.text : g.active ? g.active.text : '') : '';
      S.body.appendChild(G.stack(G.panel('Source (read only)', [G.note(A ? 'The editor is not loaded.' : (a ? a.reason : 'No authority') + '.'), G.code(txt || '')], { accent: true })));
      return;
    }
    const main = el('div', { class: 'tb-prog' });
    S.body.appendChild(main);
    U.editor(main, A, true, X);
  }

  // ------------------------------------------------------------ actions
  function resultText(r) {
    if (!r.ok && !r.event) return 'Refused' + (r.check ? ' (' + r.check + ')' : '') + ': ' + r.reason;
    if (r.lifted) return 'Cover lifted; press within 8 s';
    const ev = r.event;
    if (ev.status === 'no-receiver') return 'No binding installed · operating it started nothing';
    if (ev.status === 'undelivered') return 'Not delivered: ' + ev.reason;
    if (ev.status === 'rejected') return 'Rejected: ' + ev.reason;
    const runs = (ev.delivered || []).map((d) => d.error || d.result).filter(Boolean);
    return 'Delivered ' + ev.event + (runs.length ? ' · ' + runs.join(', ') : '') + ' (at the plate)';
  }
  function operate(id, action) {
    const r = safe(() => T.operate(id, action, { eye: eyeNow() }), null);
    S.result = { id, text: r ? resultText(r) : 'No contact', at: fmtT(OPS.clock.t) };
    if (r && r.event && H.audio && H.audio.click) safe(() => H.audio.click(null));
    render();
  }
  const noteFor = (id, text) => { S.note = { id, text, at: fmtT(OPS.clock.t) }; };
  function editBinding(pid) {
    stashEditor();
    if (S.prog !== pid) { S.prog = pid; S.ed = {}; }
    // Note: a removed binding opens on its last revision as an unsaved draft, so Save restores it (G19.6).
    const g = safe(() => OPS.prog.get(pid), null);
    if (g && !g.active && !g.draft && g.revisions.length && !S.buffers.has(pid)) S.buffers.set(pid, g.revisions[g.revisions.length - 1].text);
    S.edNote = null;
    S.tab = 'program';
    render();
  }
  // Note: E-047: Remove acts at once (no confirm); it ends the active revision, keeps the history and fires nothing.
  function removeBinding(id, pid) {
    const r = safe(() => T.retire(pid, { control: id, eye: eyeNow() }), null);
    noteFor(id, r && r.ok ? 'Removed ' + pid + (r.retiredRev !== undefined && r.retiredRev !== null ? ' r' + r.retiredRev : '') + ' · history kept · Save restores it' : 'Remove refused' + (r && r.check ? ' (' + r.check + ')' : '') + ': ' + (r ? r.reason : 'no contact'));
    render();
  }
  function addBinding(id) {
    const r = safe(() => T.create({ control: id, eye: eyeNow() }), null);
    if (r && r.ok && r.id) { noteFor(id, 'Created ' + r.id + ' · nothing installed until Save'); editBinding(r.id); return; }
    noteFor(id, 'Add refused' + (r && r.check ? ' (' + r.check + ')' : '') + ': ' + (r ? r.reason || (r.diags && r.diags[0] && r.diags[0].msg) : 'no contact'));
    render();
  }
  function pick(id) { if (S.sel !== id) { S.inspect = null; S.result = null; } S.sel = id; setTab('control'); }
  function setTab(k) { if (!TABS.some((t) => t[0] === k)) return; if (S.tab === 'program' && k !== 'program') stashEditor(); S.tab = k; S.cursor = k === 'here' ? S.cursor : 0; render(); }
  function actOnCursor(action) {
    if (S.tab === 'here') { const it = S.items[S.cursor]; if (it && it.type === 'c') pick(it.id); return; }
    if (S.tab !== 'control' || !S.sel) return;
    const verb = T.verb(S.sel);
    operate(S.sel, action === undefined ? verb && verb.action : action);
  }
  // Note: console drafts of binding programs move to the tablet once (the console keeps procedures); reload never repeats it.
  function migrate() {
    if (S.migrated) return;
    const old = safe(() => (OPS.ui && OPS.ui.buffers ? OPS.ui.buffers() : {}), {}) || {};
    for (const [k, v] of Object.entries(old)) if (!S.buffers.has(k) && typeof v === 'string' && safe(() => T.isBinding(k), false)) S.buffers.set(k, v);
    S.migrated = true;
  }

  // ------------------------------------------------------------ open, close, keys
  function open() {
    build();
    if (S.open || !canOpen()) return false;
    const aimed = safe(() => T.aimed(), null);
    S.open = true;
    if (H.input) { if (H.input.capture) safe(() => H.input.capture(true)); H.input.clear(); if (H.input.exitLock) H.input.exitLock(); }
    S.root.hidden = false; S.chip.hidden = true;
    S.result = null; S.note = null;
    migrate();
    // Note: Q at an aimed control opens its Control tab; Q with nothing aimed opens Here (G19.1).
    if (aimed) { if (S.sel !== aimed) S.inspect = null; S.sel = aimed; S.tab = 'control'; } else if (S.tab !== 'program') S.tab = 'here';
    render();
    H.events.emit('ops-tablet', { open: true });
    return true;
  }
  function close() {
    if (!S.open) return false;
    stashEditor();
    S.open = false;
    const a = document.activeElement;
    if (inRoot(a) && a.blur) a.blur();
    if (H.input) { if (H.input.capture) safe(() => H.input.capture(false)); H.input.clear(); }
    S.root.hidden = true;
    H.events.emit('ops-tablet', { open: false });
    return true;
  }
  function onKeyCapture(e) {
    if (!S.open) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    // Note: inside the search field or the source editor every key is text; Esc leaves the field first (the draft stays).
    const typing = inRoot(e.target) && editable(e.target);
    if (e.code === 'Escape') { stop(); if (typing) { if (e.target.blur) e.target.blur(); render(); } else close(); return; }
    if (typing) { if (e.target === S.input && (e.code === 'ArrowDown' || e.code === 'Enter')) { stop(); S.input.blur(); } return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Note: a focused code pane enters its source on Enter; a focused button takes Enter itself.
    if (e.code === 'Enter' && inRoot(e.target) && e.target.hasAttribute && e.target.hasAttribute('data-pane')) { stop(); const ta = e.target.querySelector('textarea'); if (ta) ta.focus(); return; }
    if (e.code === 'Enter' && inRoot(e.target) && e.target.tagName === 'BUTTON') return;
    if (e.code === 'KeyQ') { stop(); close(); }
    else if (e.code === 'ArrowDown' && S.tab === 'here') { stop(); S.cursor = Math.min(S.items.length - 1, S.cursor + 1); S.reveal = true; render(); }
    else if (e.code === 'ArrowUp' && S.tab === 'here') { stop(); S.cursor = Math.max(0, S.cursor - 1); S.reveal = true; render(); }
    else if (e.code === 'Enter') { stop(); actOnCursor(); }
    else if (e.code === 'KeyL') { stop(); if (S.tab === 'control') actOnCursor('lift'); }
    else if (e.code === 'Slash' && !e.shiftKey) { stop(); if (S.tab !== 'here') setTab('here'); S.input.focus(); }
    else if (e.key === '?') { stop(); S.keys = !S.keys; render(); }
    else if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') { stop(); setTab(TABS[+e.code.slice(5) - 1][0]); }
  }
  const toggle = () => (S.open ? close() : open());

  // ------------------------------------------------------------ module
  H.addModule({
    name: 'ops-tablet-ui',
    order: 99.9,
    init() {
      build();
      window.addEventListener('keydown', onKeyCapture, true);
      H.events.on('tablet', toggle);
      // Note: tab, selection, the edited binding and the unsaved binding drafts ride in the save as their own tolerant part; reload never fires a control.
      if (OPS.persist) OPS.persist.register('tablet', {
        save: () => { stashEditor(); return { tab: S.tab, sel: S.sel, prog: S.prog, buffers: Object.fromEntries(S.buffers), migrated: S.migrated }; },
        load(d) {
          if (d && TABS.some((t) => t[0] === d.tab)) S.tab = d.tab;
          S.sel = d && typeof d.sel === 'string' ? d.sel : null;
          S.prog = d && typeof d.prog === 'string' ? d.prog : null;
          S.buffers.clear();
          for (const [k, v] of Object.entries((d && d.buffers && typeof d.buffers === 'object' && d.buffers) || {})) if (typeof v === 'string') S.buffers.set(k, v);
          S.migrated = !!(d && d.migrated);
          S.ed = {}; S.inspect = null; KU.editor = null;
        },
      });
    },
    update() {
      if (!S.root) return;
      // Note: a console, the pause menu or leaving walk mode lowers the tablet; the simulation keeps running while it is raised.
      if (S.open && (H.app.paused || H.app.console || !H.app.started || (H.camera && H.camera.mode !== 'walk'))) close();
      const chip = !S.open && canOpen() && !(H.input && H.input.touchActive);
      if (!!S.chip.hidden === chip) S.chip.hidden = !chip;
      // Note: the Program tab refreshes only its live rows (latest run, chain), so typing is never interrupted.
      if (S.open && H.time.real - S.last >= 1 && !busy()) { if (S.tab === 'program' && KU.editor && KU.editor.side) { S.last = H.time.real; safe(() => KU.editor.side()); } else render(); }
    },
  });
  OPS.tabletUi = { open, close, toggle, isOpen: () => S.open, state: () => ({ tab: S.tab, sel: S.sel, prog: S.prog, filter: S.filter, cursor: S.cursor, cur: (S.items[S.cursor] || {}).id || null, inspect: S.inspect, buffers: Object.fromEntries(S.buffers) }), key: onKeyCapture, setTab, render, operate, pick, edit: editBinding, root: () => S.root };
})();
} catch (e) { __halcyonFileError("87e-ops-tablet-ui.js", e); } }
