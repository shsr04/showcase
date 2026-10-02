'use strict';
/* ==== 87e-ops-tablet-ui.js ==== */
window.__halcyonFile = "87e-ops-tablet-ui.js";
{ try {
// Note: handheld Ops tablet UI (C-034, G19): main thread only; the model is 95a-ops-tablet.js, the layout is OPS.grid (G20 tokens, static grid, top to bottom).
(() => {
  const OPS = H.ops;
  if (!OPS || !OPS.tablet || !OPS.grid || typeof document === 'undefined' || !document.createElement || typeof window === 'undefined' || !window.getComputedStyle) return;
  const safe = (fn, d) => { try { return fn(); } catch (e) { return d; } };
  const G = OPS.grid, el = G.el, T = OPS.tablet, PC = OPS.panelControls;
  const TABS = [['near', 'Near me'], ['all', 'All controls'], ['rec', 'Record']];
  const KEYS = [['Up / Down', 'select a control'], ['Enter', 'operate it (a group: open or close)'], ['L', 'lift the cover'], ['/', 'filter by name, legend, room'], ['1 2 3', 'tabs'], ['?', 'this key list'], ['Q or Esc', 'lower the tablet']];
  const TB_CSS = `
  #ops-tablet { --c3: 112px; position: fixed; right: 2vw; top: 8vh; bottom: 6vh; width: min(520px, 56vw); display: flex; flex-direction: column; gap: 8px; padding: 8px; box-sizing: border-box; background: var(--paper); color: var(--ink); border: 1px solid var(--ink);
    font: 400 var(--fs)/var(--lh) var(--font, system-ui, sans-serif); z-index: 40; user-select: text; -webkit-user-select: text; }
  #ops-tablet[hidden], #tb-chip[hidden], #ops-tablet input[hidden] { display: none; }
  #ops-tablet .tb-hd { display: flex; flex-direction: column; min-width: 0; }
  #ops-tablet .tb-tabs { display: flex; gap: 8px; }
  #ops-tablet .tb-tabs button { font: 400 var(--fs-sm)/var(--lh-sm) var(--font, system-ui, sans-serif); padding: 2px 8px; background: var(--paper); color: var(--muted); border: 1px solid var(--line); border-radius: 0; cursor: pointer; }
  #ops-tablet .tb-tabs button.on { font-weight: 700; color: var(--ink); border-color: var(--ink); }
  #ops-tablet .tb-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; }
  #ops-tablet input[type=text] { font: 400 var(--fs-sm)/var(--lh-sm) var(--font, system-ui, sans-serif); padding: 2px 6px; border: 1px solid var(--ink); border-radius: 0; background: var(--paper); color: var(--ink); min-width: 0; }
  #ops-tablet button.b { font: 700 var(--fs-sm)/var(--lh-sm) var(--font, sans-serif); padding: 4px 8px; background: var(--paper); color: var(--ink); border: 1px solid var(--ink); border-radius: 0; cursor: pointer; }
  #ops-tablet button.b:disabled { color: var(--muted); border-color: var(--line); cursor: default; }
  #ops-tablet .og-code { max-height: 240px; overflow-y: auto; }
  #tb-chip { position: fixed; right: 14px; bottom: 14px; padding: 2px 8px; background: var(--paper); color: var(--muted); border: 1px solid var(--line); font: 400 var(--fs-sm)/var(--lh-sm) var(--font, system-ui, sans-serif); z-index: 11; pointer-events: none; }
  `;
  const S = { open: false, tab: 'near', sel: null, group: null, expanded: new Set(), filter: '', result: null, keys: false, cursor: 0, items: [], eye: null, link: null, last: -1e9, root: null, body: null, hd: null, ft: null, input: null, tabs: null, chip: null, stationOk: new Map() };

  // ------------------------------------------------------------ rules for raising the tablet
  const canOpen = () => !!(H.app && H.app.started && !H.app.paused && !H.app.opening && !H.app.newAttemptBusy && !H.app.console && !(H.input && H.input.captured) && H.camera && H.camera.mode === 'walk');
  const eyeNow = () => { const p = (H.camera && H.camera.pos) || (H.player && H.player.pos); return p ? [p[0], p[1], p[2]] : null; };
  const fmtT = (t) => OPS.clock.fmt(t);
  const word = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

  // ------------------------------------------------------------ build
  function build() {
    if (S.root) return;
    G.install();
    const st = document.createElement('style'); st.id = 'tb-css'; st.textContent = TB_CSS; document.head.appendChild(st);
    S.root = el('div', { id: 'ops-tablet', class: 'og-root', hidden: true, role: 'dialog', 'aria-label': 'Ops tablet' });
    S.hd = el('div', { class: 'tb-hd' });
    S.tabs = el('div', { class: 'tb-tabs' }, TABS.map(([k, label], i) => el('button', { type: 'button', 'data-tab': k, onclick: () => setTab(k) }, (i + 1) + ' ' + label)));
    S.input = el('input', { type: 'text', placeholder: 'Filter: name, legend, room', 'aria-label': 'Filter controls', oninput: () => { S.filter = S.input.value.trim().toLowerCase(); S.cursor = 0; render(); } });
    S.body = el('div', { class: 'tb-body' });
    S.ft = el('div', { class: 'og-row full muted' });
    for (const k of [S.hd, S.tabs, S.input, S.body, S.ft]) S.root.appendChild(k);
    document.body.appendChild(S.root);
    S.chip = el('div', { id: 'tb-chip', class: 'og-root', hidden: true }, 'Q · Tablet');
    document.body.appendChild(S.chip);
  }

  // ------------------------------------------------------------ model reads (visible rows only; nothing while closed)
  const hit = (e, f) => !f || [e.label, e.legend, e.room, e.stationLabel, e.area, e.subsystem].some((x) => x && String(x).toLowerCase().includes(f));
  function nearStation(sid) {
    if (S.stationOk.has(sid)) return S.stationOk.get(sid);
    const ok = !!sid && T.reachLocal(S.eye, sid).ok;
    S.stationOk.set(sid, ok);
    return ok;
  }
  function selectedEntry(entries) { return S.sel ? entries.find((e) => e.id === S.sel) || null : null; }
  function buildItems(entries) {
    const groups = T.groups(entries, (e) => hit(e, S.filter) && (S.tab !== 'near' || nearStation(e.station)));
    const items = [];
    for (const g of groups) {
      const key = g.station || g.label;
      const open = S.tab === 'near' || !!S.filter || S.expanded.has(key);
      items.push({ type: 'g', key, g, open });
      if (open) for (const r of g.rows) items.push({ type: 'c', id: r.id, e: r, key });
    }
    return items;
  }
  // Note: the resulting G4 status word comes from the control's own status; read only for rows that are drawn.
  const statusWord = (id) => { const s = safe(() => PC.status(id), null); return s ? word(s.state) : '—'; };

  // ------------------------------------------------------------ render
  function render() {
    if (!S.open) return;
    S.eye = eyeNow(); S.stationOk.clear();
    S.link = T.link(S.eye);
    const entries = T.entries();
    const keep = S.body.scrollTop;
    S.body.innerHTML = '';
    S.hd.innerHTML = '';
    S.hd.appendChild(G.row('Ops tablet', S.link ? (S.link.alive ? 'Linked: ' + S.link.label : 'Linked: ' + S.link.label + ' (no power)') : 'No link: no terminal in reach', fmtT(OPS.clock.t), { bold: 'lead', wide: true }));
    for (const b of S.tabs.children) b.className = b.getAttribute('data-tab') === S.tab ? 'on' : '';
    S.input.hidden = S.tab === 'rec';
    const sel = selectedEntry(entries);
    if (S.tab === 'rec') S.body.appendChild(recordView(sel));
    else {
      S.items = buildItems(entries);
      if (S.cursor >= S.items.length) S.cursor = Math.max(0, S.items.length - 1);
      const cur = S.items[S.cursor];
      if (cur && cur.type === 'c') S.sel = cur.id;
      const cs = selectedEntry(entries);
      S.body.appendChild(G.stack(S.keys ? keyPanel() : null, listPanel(), cs ? detailPanel(cs) : emptyPanel()));
    }
    S.ft.textContent = S.tab === 'rec' ? '1 2 3 tabs · Q close · ? keys' : 'Up/Down select · Enter operate · L lift cover · / filter · 1 2 3 tabs · ? keys · Q close';
    S.body.scrollTop = keep;
    S.last = H.time.real;
  }
  function listPanel() {
    const title = S.tab === 'near' ? 'Controls within reach' : 'All registered controls';
    const rows = S.items.map((it, i) => {
      // Note: the tablet is one narrow column: no lead column, the room or plate legend rides as a muted line above the name.
      const above = (t) => (t ? el('div', { class: 'muted' }, t) : null);
      if (it.type === 'g') return G.row('', [above(it.g.room), el('b', null, it.g.label)], it.open && S.tab === 'all' ? '' : S.tab === 'all' ? G.plural(it.g.rows.length, 'control') : '', { item: i, on: i === S.cursor, onclick: () => { S.cursor = i; if (S.tab === 'all') toggleGroup(it.key); render(); } });
      return G.row('', [above(G.legend(it.e.legendLines, ' · ')), it.e.label], statusWord(it.id), { item: i, on: i === S.cursor, indent: 1, onclick: () => { S.cursor = i; render(); } });
    });
    const none = S.tab === 'near' ? (S.eye ? 'No registered control within reach of this spot. Walk up to a panel, or look under All controls.' : 'Your position is unknown.') : 'No control matches.';
    return G.panel(title, rows.length ? [G.list(rows, { tall: true, keep: 'tb-list' })] : [G.note(none)], { accent: true, keep: true });
  }
  const emptyPanel = () => G.panel('Selected control', [G.note('Select a control in the list.')]);
  function reachText(st) {
    if (st.local.ok) return 'Here: you are at the plate';
    if (st.remote.ok) return 'Remote: through ' + (S.link ? S.link.label : 'the linked terminal');
    return (st.remote.check === 'flag' ? 'Plate only. ' : '') + 'Not operable: ' + (st.remote.check === 'flag' ? st.local.reason : st.remote.reason);
  }
  function detailPanel(e) {
    const st = safe(() => T.state(e.id, { eye: S.eye, link: S.link && S.link.id }), null);
    const rec = safe(() => OPS.consoles.controlRecord(e.id), null);
    const hint = rec ? safe(() => OPS.consoles.controlHint(rec, S.link && S.link.id), null) : null;
    const rows = [];
    if (st) {
      rows.push(G.row('Status', st.text, st.since !== null ? fmtT(st.since) + ' · ' + st.quality : st.quality, { bold: 'body' }));
      rows.push(G.row('Bindings', hint ? (hint.bindings.length ? hint.starts : 'none installed · operating it starts nothing') : '—', ''));
      rows.push(G.row('Reach', reachText(st), ''));
      rows.push(G.row('Edit at', rec && rec.progTerms.length ? rec.progTerms.map((x) => (OPS.term.get(x) || {}).label || x).join(' · ') : '—', ''));
      rows.push(G.row('Source', e.id, st.quality === 'live' ? fmtT(st.t) : '', { muted: 'body' }));
    }
    const verb = safe(() => T.verb(e.id), null);
    const btns = [];
    if (verb) {
      btns.push(G.button(verb.label + ' (Enter)', () => operate(e.id, verb.action), { pri: true, disabled: !!st && !st.operable, fk: 'op' }));
      if (verb.options && verb.options.length > 2) for (const o of verb.options) btns.push(G.button(o, () => operate(e.id, o)));
    }
    if (e.kind === 'button' && e.guard) btns.push(G.button('Lift cover (L)', () => operate(e.id, 'lift')));
    return G.panel(e.label, [rows, btns.length ? G.buttons(...btns) : null, S.result && S.result.id === e.id ? G.row('Result', S.result.text, S.result.at, { bold: 'body' }) : null].flat(), { accent: true });
  }
  function recordView(e) {
    const rec = e ? safe(() => OPS.consoles.controlRecord(e.id), null) : null;
    if (!rec) return G.stack(G.panel('Record', [G.note('Select a control under Near me or All controls first.')]));
    const lines = safe(() => OPS.consoles.controlLines(rec, S.link && S.link.id), []);
    return G.stack(G.panel(e.label, [G.code(lines.join('\n'))], { accent: true }));
  }
  function keyPanel() { return G.panel('Keys', KEYS.map(([k, v]) => G.row(k, v, '', { wide: true }))); }

  // ------------------------------------------------------------ actions
  function resultText(r) {
    if (!r.ok && !r.event) return 'Refused' + (r.check ? ' (' + r.check + ')' : '') + ': ' + r.reason;
    if (r.lifted) return 'Cover lifted; press within 8 s';
    const ev = r.event;
    const how = r.mode === 'remote' ? 'from ' + (S.link ? S.link.label : 'the linked terminal') : 'at the plate';
    if (ev.status === 'no-receiver') return 'No binding installed · operating it started nothing (' + how + ')';
    if (ev.status === 'undelivered') return 'Not delivered: ' + ev.reason + ' (' + how + ')';
    if (ev.status === 'rejected') return 'Rejected: ' + ev.reason;
    const runs = (ev.delivered || []).map((d) => d.error || d.result).filter(Boolean);
    return 'Delivered ' + ev.event + (runs.length ? ' · ' + runs.join(', ') : '') + ' (' + how + ')';
  }
  function operate(id, action) {
    const r = safe(() => T.operate(id, action, { eye: eyeNow(), link: S.link && S.link.id }), null);
    S.result = { id, text: r ? resultText(r) : 'No contact', at: fmtT(OPS.clock.t) };
    if (r && r.event && H.audio && H.audio.click) safe(() => H.audio.click(null));
    render();
  }
  function toggleGroup(key) { if (S.expanded.has(key)) S.expanded.delete(key); else S.expanded.add(key); }
  function setTab(k) { if (!TABS.some((t) => t[0] === k)) return; S.tab = k; S.cursor = 0; render(); }
  function actOnCursor(action) {
    const it = S.items[S.cursor];
    if (!it) return;
    if (it.type === 'g') { if (S.tab === 'all') { toggleGroup(it.key); render(); } return; }
    const verb = T.verb(it.id);
    operate(it.id, action === undefined ? verb && verb.action : action);
  }

  // ------------------------------------------------------------ open, close, keys
  function open() {
    build();
    if (S.open || !canOpen()) return false;
    S.open = true;
    if (H.input) { if (H.input.capture) safe(() => H.input.capture(true)); H.input.clear(); if (H.input.exitLock) H.input.exitLock(); }
    S.root.hidden = false; S.chip.hidden = true;
    S.result = null;
    render();
    H.events.emit('ops-tablet', { open: true });
    return true;
  }
  function close() {
    if (!S.open) return false;
    S.open = false;
    if (S.input === document.activeElement) S.input.blur();
    if (H.input) { if (H.input.capture) safe(() => H.input.capture(false)); H.input.clear(); }
    S.root.hidden = true;
    H.events.emit('ops-tablet', { open: false });
    return true;
  }
  function onKeyCapture(e) {
    if (!S.open) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    const typing = e.target === S.input;
    if (e.code === 'Escape') { stop(); if (typing && (S.input.value || S.filter)) { S.input.value = ''; S.filter = ''; S.input.blur(); render(); } else close(); return; }
    if (typing) { if (e.code === 'ArrowDown' || e.code === 'Enter') { stop(); S.input.blur(); } return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyQ') { stop(); close(); }
    else if (e.code === 'ArrowDown') { stop(); S.cursor = Math.min(S.items.length - 1, S.cursor + 1); render(); }
    else if (e.code === 'ArrowUp') { stop(); S.cursor = Math.max(0, S.cursor - 1); render(); }
    else if (e.code === 'Enter') { stop(); actOnCursor(); }
    else if (e.code === 'KeyL') { stop(); actOnCursor('lift'); }
    else if (e.code === 'Slash' && !e.shiftKey) { stop(); if (S.tab !== 'rec') S.input.focus(); }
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
      // Note: the last tab and selection ride in the save as their own tolerant part; reload never fires a control.
      if (OPS.persist) OPS.persist.register('tablet', {
        save: () => ({ tab: S.tab, sel: S.sel }),
        load(d) { if (d && TABS.some((t) => t[0] === d.tab)) S.tab = d.tab; S.sel = d && typeof d.sel === 'string' ? d.sel : null; },
      });
    },
    update() {
      if (!S.root) return;
      // Note: a console, the pause menu or leaving walk mode lowers the tablet; the simulation keeps running while it is raised.
      if (S.open && (H.app.paused || H.app.console || !H.app.started || (H.camera && H.camera.mode !== 'walk'))) close();
      const chip = !S.open && canOpen() && !(H.input && H.input.touchActive);
      if (!!S.chip.hidden === chip) S.chip.hidden = !chip;
      if (S.open && H.time.real - S.last >= 1 && S.input !== document.activeElement) render();
    },
  });
  OPS.tabletUi = { open, close, toggle, isOpen: () => S.open, state: () => ({ tab: S.tab, sel: S.sel, filter: S.filter, cursor: S.cursor }), key: onKeyCapture, setTab, render, operate };
})();
} catch (e) { __halcyonFileError("87e-ops-tablet-ui.js", e); } }
