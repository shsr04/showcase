'use strict';
/* ==== 87c-ops-grid.js ==== */
window.__halcyonFile = "87c-ops-grid.js";
{ try {
// Note: G20 terminal grid kit: the only layout vocabulary of terminal views (static three-column grid, top to bottom).
// Note: DOM only; consumers (terminal views, the Ops tablet) call OPS.grid.* and inject OPS.grid.css once.
(() => {
  const OPS = H.ops;
  if (!OPS) { H.error('87c-ops-grid: H.ops core missing'); return; }
  // Note: a selectable row grows 6 px into the panel padding and pads itself back: text keeps its column and clears the outline and the accent bar.
  // Note: list rows pad 8 px inside the 1 px border; a list in a panel grows 9 px into the panel padding, so its rows keep the column of rows outside it (RC17-shots-2).
  // Note: console buttons never fade their colours (index.html fades every button), so a measured tab never shows a transitional colour (RC17-shots-4).
  // Note: tokens: two families (--font, --mono), two sizes (--fs 16, --fs-sm 13), weights 400/700, ink/muted/paper/line plus one accent bar.
  const CSS = `
  .og-root, #ops-ws { --fs: 16px; --fs-sm: 13px; --lh: 24px; --lh-sm: 20px; --ink: #1b2127; --muted: #5d666e; --paper: #fff; --line: rgba(27,33,39,0.14); --accent: #ff7a1a; --c1: 144px; --c3: 176px; }
  .og-stack { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
  .og-pn { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 8px 12px; background: var(--paper); border: 1px solid var(--line); }
  .og-pn.acc { border-left: 3px solid var(--accent); }
  .og-row { display: grid; grid-template-columns: var(--c1) minmax(0, 1fr) var(--c3); column-gap: 16px; min-width: 0; font-size: var(--fs); line-height: var(--lh); overflow-wrap: break-word; }
  .og-row.full { grid-template-columns: minmax(0, 1fr); }
  .og-row > * { min-width: 0; }
  .og-row .lead, .og-row .trail, .og-row.muted, .og-row .muted { color: var(--muted); }
  .og-row .trail { text-align: right; overflow-wrap: break-word; }
  .og-row .id { word-break: normal; overflow-wrap: break-word; }
  .og-row.wide { grid-template-columns: var(--c1) minmax(0, 1fr); } .og-row.wide > .trail { display: none; }
  .og-row > .lead:empty, .og-row > .trail:empty { display: none; }
  .og-row:has(> .lead:empty) { grid-template-columns: minmax(0, 1fr) var(--c3); }
  .og-row:has(> .trail:empty) { grid-template-columns: var(--c1) minmax(0, 1fr); }
  .og-row:has(> .lead:empty):has(> .trail:empty) { grid-template-columns: minmax(0, 1fr); }
  .og-row.wide:has(> .lead:empty) { grid-template-columns: minmax(0, 1fr); }
  /* Note: under = the state sentence sits on its own line below the body (a long status never wraps in the narrow state column). */
  .og-row.under { grid-template-columns: var(--c1) minmax(0, 1fr); } .og-row.under > .trail { grid-column: 2; text-align: left; }
  /* Note: G21.6 the only bold in the grid: the strong option writes data-strong. */
  [data-strong] { font-weight: 700; }
  .og-row[data-item] { cursor: pointer; }
  .og-row[data-item]:hover { background: var(--line); }
  .og-row.on { box-shadow: inset 3px 0 0 var(--accent); background: var(--line); }
  .og-row[data-item]:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .og-row[data-item] { margin: 0 -6px; padding-left: 6px; padding-right: 6px; }
  .og-row[data-item].sub { padding-left: 22px; } .og-row[data-item].sub2 { padding-left: 38px; } .og-row[data-item].sub3 { padding-left: 54px; }
  .og-row input[type=text] { width: 100%; text-overflow: ellipsis; }
  .og-row.sub { padding-left: 16px; }
  .og-row.sub-head { margin-top: 8px; padding-top: 4px; border-top: 1px solid var(--line); color: var(--ink); }
  .og-row.sub2 { padding-left: 32px; }
  .og-row.sub3 { padding-left: 48px; }
  .og-pn > summary { list-style: none; cursor: pointer; }
  .og-pn > summary::-webkit-details-marker { display: none; }
  .og-row .lead h4 { margin: 0; }
  .og-code { margin: 0; padding: 4px 8px; border: 1px solid var(--line); background: var(--paper); color: var(--ink); font-family: var(--mono, monospace); font-size: var(--fs-sm); line-height: var(--lh-sm); white-space: pre-wrap; overflow-wrap: anywhere; }
  .og-list { display: flex; flex-direction: column; min-width: 0; max-height: 144px; overflow-y: auto; overflow-x: hidden; border: 1px solid var(--line); }
  .og-list.tall { max-height: 288px; }
  .og-list > .og-row { margin: 0; padding-left: 8px; padding-right: 8px; }
  .og-list > .og-row.sub { padding-left: 24px; } .og-list > .og-row.sub2 { padding-left: 40px; } .og-list > .og-row.sub3 { padding-left: 56px; }
  .og-pn > .og-list { margin-left: -9px; margin-right: -9px; }
  .og-btns { display: flex; flex-wrap: wrap; gap: 8px; }
  #ops-ws button, #ops-tablet button { transition: none; }
  #ops-ws button.ref, #ops-tablet button.ref { all: unset; cursor: pointer; font: inherit; font-weight: 400; border-bottom: 1px dotted currentColor; overflow-wrap: anywhere; }
  `;
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    return e;
  };
  // Note: a single token with a hyphen, dot or underscore is an identifier: it breaks anywhere, never at a lone hyphen.
  const ID_RE = /^[A-Za-z0-9][\w.:\/-]{3,}$/;
  const idClass = (v) => (typeof v === 'string' && /[-._]/.test(v) && ID_RE.test(v) ? ' id' : '');
  // Note: an empty or blank text cell has no child at all, so :empty collapses its grid column.
  // Note: RC19-rc-1: Chrome has no line break opportunity after '.' or '_', so an identifier gets a <wbr> after each of them (text content is unchanged); a hyphen already breaks.
  const idKids = (v, mk = el) => { const out = []; String(v).split(/(?<=[._\/])/).forEach((part, i) => { if (i) out.push(mk('wbr')); out.push(part); }); return out; };
  // Note: a cell that is one id prints it through G.ref (its <wbr> parts sit inside the ref, so linkify never sees a split token).
  const cell = (cls, v) => { const blank = v === undefined || v === null || v === false || (typeof v === 'string' && !v.trim()); if (blank) return el('div', { class: cls }); const ic = idClass(v); return el('div', { class: cls + ic }, ic ? (G.refsOn && G.isIdToken(v.trim()) ? G.ref(v.trim()) : idKids(v)) : v); };
  const G = (OPS.grid = {});
  G.css = CSS;
  G.el = el;
  G.idClass = idClass;
  G.idKids = idKids;
  // Note: the one plural helper: plural(1, 'control') is '1 control', plural(2, 'control') is '2 controls', plural(2, 'entry', 'entries') is '2 entries'.
  // Note: legend lines join with sep; a line that starts with an arrow continues the previous one ('SPOKE A → GARDEN', not 'SPOKE A / → GARDEN').
  G.legend = (lines, sep = ' / ') => (lines || []).filter((x) => x && String(x).trim()).reduce((acc, x, i) => acc + (i ? (/^\s*[→←↑↓⇒]/.test(x) ? ' ' : sep) : '') + String(x).trim(), '');
  G.plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  // Note: injects the token and grid rules once per document.
  G.install = () => { if (document.getElementById('og-css')) return; const s = document.createElement('style'); s.id = 'og-css'; s.textContent = CSS; document.head.appendChild(s); };
  // Note: G21.6: the only way to bold text. strong = title|here|attention|next|match (data-strong names the reason); weight is never set any other way.
  const STRONG = ['title', 'here', 'attention', 'next', 'match'];
  G.STRONG = STRONG;
  // Note: strong(reason, text) is an inline marked fragment (a state word or a search match inside a longer cell).
  G.strong = (reason, text) => { if (!STRONG.includes(reason)) throw new Error('87c G.strong: unknown reason ' + reason); return el('span', { 'data-strong': reason }, text); };
  // Note: row(lead, body, trail, o): lead and trail are muted; o.strong = reason bolds one cell (o.cell 'lead'|'body'|'trail'|'row'; default trail for attention, body for the rest); o.wide lets the body span the trail column; o.item = focus key makes it a roving list item; o.indent 1-3.
  G.row = (lead, body, trail, o = {}) => {
    if (o.bold !== undefined) throw new Error('87c G.row: the bold option is gone, use strong (title|here|attention|next|match) with cell');
    if (o.strong && !STRONG.includes(o.strong)) throw new Error('87c G.row: unknown strong reason ' + o.strong);
    const cellOf = o.strong ? o.cell || (o.strong === 'attention' ? 'trail' : 'body') : null, mut = o.muted;
    const r = el('div', { class: 'og-row' + (o.on ? ' on' : '') + (o.indent ? ' sub' + (o.indent > 1 ? o.indent : '') : '') + (o.wide ? ' wide' : '') + (mut ? ' muted' : '') + (o.cls ? ' ' + o.cls : ''),
      'data-item': o.item !== undefined ? '' : null, 'data-k': o.item !== undefined ? o.item : null, tabindex: o.item !== undefined ? '-1' : null, role: o.item !== undefined ? 'option' : null, 'data-opens': o.opens ? '' : null, onclick: o.onclick || null, title: o.tip || null,
      'aria-selected': o.item !== undefined ? (o.on ? 'true' : 'false') : null });
    const cells = [cell('lead', lead), cell('body' + (mut === 'body' ? ' muted' : ''), body), cell('trail', trail)];
    for (const c of cells) r.appendChild(c);
    if (o.strong) cells.concat([r])[cellOf === 'lead' ? 0 : cellOf === 'trail' ? 2 : cellOf === 'row' ? 3 : 1].setAttribute('data-strong', o.strong);
    return r;
  };
  // Note: C-011 AC-nav-1: a token is an id only when its shape is an id class (dotted lowercase, run/order/event, error code, diagnostic log, C&W alarm, snake_case) AND the registered resolver knows it; shape alone never links (product names such as CL-2 stay text).
  const ID_TOKENS = [/^[a-z][a-z0-9_]+(?:\.[a-z0-9_]+)+$/, /^[A-Z][A-Z0-9]+-\d+$/, /^[EVRW]-[A-Z]{2,6}-\d{4}$/, /^D\d{6}$/, /^[A-Z][A-Z_]+:[A-Za-z0-9_.:-]+$/];
  const SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
  const CAND = /[A-Za-z0-9][A-Za-z0-9_.:-]*[A-Za-z0-9]/g;
  // Note: G.resolves(id) is registered by the host (87-ops-ui: the registries behind OPS.ref.resolve); without it nothing links.
  G.resolves = null;
  G.refsOn = true;
  // Note: runs fn with single-id cells printed as plain text (documentation pages keep their own manual references).
  G.noRefs = (fn) => { const was = G.refsOn; G.refsOn = false; try { return fn(); } finally { G.refsOn = was; } };
  G.isIdShape = (s) => typeof s === 'string' && (ID_TOKENS.some((re) => re.test(s)) || SNAKE.test(s));
  G.isIdToken = (s) => G.isIdShape(s) && !!G.resolves && !!G.resolves(s);
  // Note: id tokens of a text in order, as [{id, index}] (the nav check uses the same rule).
  G.idTokens = (text) => { const out = []; const s = String(text || ''); let m; CAND.lastIndex = 0; while ((m = CAND.exec(s))) if (G.isIdToken(m[0])) out.push({ id: m[0], index: m.index }); return out; };
  // Note: ref hosts: a console or the tablet registers how a followed id opens; a ref finds its host through the nearest [data-ref-host] ancestor.
  const HOSTS = new Map();
  G.refHost = (name, fn) => { HOSTS.set(name, fn); };
  const follow = (btn, id, e) => {
    if (e) { if (e.stopPropagation) e.stopPropagation(); if (e.preventDefault) e.preventDefault(); }
    const host = btn.closest ? btn.closest('[data-ref-host]') : null;
    const fn = host ? HOSTS.get(host.getAttribute('data-ref-host')) : null;
    if (fn) fn(id, btn); else if (G.refDefault) G.refDefault(id, btn);
  };
  // Note: the only way a view prints a followable id: button.ref (regular weight, dotted underline, data-ref); o.onRef overrides the host.
  G.ref = (id, text, o = {}) => {
    // Note: an id no registry knows prints as plain text, never as a dead link (o.onRef callers handle their own ids).
    if (!o.onRef && G.resolves && !G.resolves(id)) { const sp = el('span', { class: 'idt' }); for (const k of idKids(text === undefined || text === null ? id : text)) sp.appendChild(typeof k === 'string' ? document.createTextNode(k) : k); return sp; }
    const b = el('button', { class: 'ref', type: 'button', 'data-ref': id, tabindex: '-1', title: o.tip || null });
    for (const k of idKids(text === undefined || text === null ? id : text)) b.appendChild(typeof k === 'string' ? document.createTextNode(k) : k);
    b.addEventListener('click', (e) => (o.onRef ? (e && e.stopPropagation && e.stopPropagation(), o.onRef(id, b)) : follow(b, id, e)));
    return b;
  };
  // Note: text nodes never linked: form controls, buttons (an action already), key caps, refs and program source ([data-noref]).
  const SKIP = new Set(['BUTTON', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'SCRIPT', 'STYLE']);
  const skipEl = (e) => SKIP.has(e.tagName) || e.hasAttribute('data-noref') || e.hasAttribute('data-ref') || (e.classList && e.classList.contains('kc'));
  function linkText(node, o) {
    const s = node.data;
    if (!s || !/[._:-]/.test(s)) return 0;
    const toks = G.idTokens(s);
    if (!toks.length) return 0;
    const par = node.parentNode;
    let pos = 0;
    for (const t of toks) {
      if (t.index > pos) par.insertBefore(document.createTextNode(s.slice(pos, t.index)), node);
      par.insertBefore(G.ref(t.id, t.id, o), node);
      pos = t.index + t.id.length;
    }
    if (pos < s.length) par.insertBefore(document.createTextNode(s.slice(pos)), node);
    par.removeChild(node);
    return toks.length;
  }
  // Note: wraps every id-shaped token under root in G.ref (idempotent: existing refs are skipped); returns the number of new refs.
  G.linkify = (root, o = {}) => {
    if (!root || root.nodeType !== 1 || skipEl(root)) return 0;
    let n = 0;
    const walk = (e) => {
      for (const c of [...e.childNodes]) {
        if (c.nodeType === 3) n += linkText(c, o);
        else if (c.nodeType === 1 && !skipEl(c)) walk(c);
      }
    };
    walk(root);
    return n;
  };
  // Note: RC20-rc-4: a number and its unit never wrap apart; the unit set is the quantity registry plus % and 'units' (qtyFormat already joins with U+00A0).
  let UNIT_RE = null;
  const unitRe = () => {
    if (UNIT_RE) return UNIT_RE;
    const us = new Set(['%', 'units']);
    for (const d of Object.values(OPS.DIMS || {})) for (const u of Object.keys(d.units || {})) us.add(u);
    const alt = [...us].sort((a, b) => b.length - a.length).map((u) => u.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&')).join('|');
    return (UNIT_RE = new RegExp('(\\d) (?=(?:' + alt + ')(?![A-Za-z0-9_]))', 'g'));
  };
  G.nb = (text) => (typeof text === 'string' ? text.replace(unitRe(), '$1\u00a0') : text);
  // Note: RC20-rc-3: an id-shaped word gets a <wbr> after each '.' and '_' (no break opportunity in Chrome otherwise); text content is unchanged.
  const WORD = /[A-Za-z][A-Za-z0-9]*(?:[._][A-Za-z0-9]+)+/g;
  const POLISH_SKIP = new Set(['TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'SCRIPT', 'STYLE', 'PRE', 'CODE']);
  const polishSkip = (e) => POLISH_SKIP.has(e.tagName) || e.hasAttribute('data-noref');
  function wbrText(node) {
    const s = node.data;
    if (!s || !/[._]/.test(s)) return;
    const par = node.parentNode;
    let pos = 0, hit = false, m;
    WORD.lastIndex = 0;
    while ((m = WORD.exec(s))) {
      const cuts = [];
      for (let i = 0; i < m[0].length - 1; i++) if (m[0][i] === '.' || m[0][i] === '_') cuts.push(m.index + i + 1);
      for (const c of cuts) {
        par.insertBefore(document.createTextNode(s.slice(pos, c)), node);
        par.insertBefore(document.createElement('wbr'), node);
        pos = c; hit = true;
      }
    }
    if (!hit) return;
    par.insertBefore(document.createTextNode(s.slice(pos)), node);
    par.removeChild(node);
  }
  // Note: the post-render text pass of every view: units keep their number, ids keep a break opportunity; idempotent.
  G.polish = (root) => {
    if (!root || root.nodeType !== 1) return root;
    const re = unitRe();
    const walk = (e) => {
      for (const c of [...e.childNodes]) {
        if (c.nodeType === 3) { if (c.data && / /.test(c.data)) { re.lastIndex = 0; c.data = c.data.replace(re, '$1\u00a0'); } wbrText(c); }
        else if (c.nodeType === 1 && !polishSkip(c)) walk(c);
      }
    };
    if (!polishSkip(root)) walk(root);
    return root;
  };
  // Note: a sub-group heading inside a panel: regular weight, a 1 px line above, 8 px space; never bold (G21.6).
  G.sub = (text, o = {}) => el('div', { class: 'og-row full sub-head' + (o.cls ? ' ' + o.cls : '') }, text);
  // Note: a row spanning all three columns; muted text for hints, a strong=title row for panel titles.
  G.note = (text, o = {}) => el('div', { class: 'og-row full muted' + (o.cls ? ' ' + o.cls : '') }, text);
  G.title = (text, o = {}) => el('div', { class: 'og-row full' + (o.cls ? ' ' + o.cls : ''), 'data-strong': 'title' }, text);
  G.code = (text, o = {}) => el('pre', { class: 'og-code' + (o.cls ? ' ' + o.cls : ''), 'data-fk': o.fk || null }, text);
  G.button = (label, onclick, o = {}) => el('button', { class: 'b' + (o.pri ? ' pri' : ''), type: 'button', 'data-fk': o.fk || null, 'data-act': o.act || null, disabled: o.disabled ? '' : null, onclick }, label);
  G.buttons = (...btns) => el('div', { class: 'og-btns' }, btns.filter(Boolean));
  // Note: a panel with no rows is omitted (returns null); a title without content is a defect, not a design.
  G.panel = (title, rows, o = {}) => {
    const kids = (Array.isArray(rows) ? rows : [rows]).flat().filter((x) => x !== null && x !== undefined && x !== false);
    if (!kids.length && !o.keep) return null;
    return el('section', { class: 'og-pn' + (o.accent ? ' acc' : '') + (o.cls ? ' ' + o.cls : ''), 'data-sec': o.sec || null, 'data-region': o.region ? '' : null, 'data-keep': o.keepKey || null }, title ? G.title(title) : null, kids);
  };
  // Note: a scrolling roving list (arrows move between its data-item rows); o.keep names the preserved scroll.
  G.list = (rows, o = {}) => el('div', { class: 'og-list' + (o.tall ? ' tall' : ''), 'data-list': '', 'data-region': o.region === false ? null : '', 'data-keep': o.keep || null, role: 'listbox', 'aria-label': o.label || null }, rows);
  // Note: scrolls a list so that row is fully visible with a margin (default one text line, 24 px) above and below; true when the list moved (RC17-shots-7).
  G.reveal = (list, row, margin = 24) => {
    if (!list || !row || !list.getBoundingClientRect || !row.getBoundingClientRect) return false;
    const ch = list.clientHeight, rh = row.offsetHeight || row.getBoundingClientRect().height;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop - (list.clientTop || 0);
    const m = Math.min(margin, Math.max(0, (ch - rh) / 2));
    const from = list.scrollTop;
    if (top - m < from) list.scrollTop = Math.max(0, top - m);
    else if (top + rh + m > from + ch) list.scrollTop = top + rh + m - ch;
    return list.scrollTop !== from;
  };
  // Note: a tab body: panels stacked top to bottom; null panels are skipped so callers may pass optional ones.
  G.stack = (...kids) => el('div', { class: 'og-stack' }, kids.flat(Infinity).filter((x) => x));
})();
} catch (e) { H.error('87c-ops-grid.js', e); } }
