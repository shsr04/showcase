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
  .og-row.bold, .og-row .bold, .og-row b { font-weight: 700; }
  .og-row[data-item] { cursor: pointer; }
  .og-row[data-item]:hover { background: var(--line); }
  .og-row.on { box-shadow: inset 3px 0 0 var(--accent); background: var(--line); }
  .og-row[data-item]:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .og-row[data-item] { margin: 0 -6px; padding-left: 6px; padding-right: 6px; }
  .og-row[data-item].sub { padding-left: 22px; } .og-row[data-item].sub2 { padding-left: 38px; } .og-row[data-item].sub3 { padding-left: 54px; }
  .og-row input[type=text] { width: 100%; text-overflow: ellipsis; }
  .og-row.sub { padding-left: 16px; }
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
  const cell = (cls, v) => { const blank = v === undefined || v === null || v === false || (typeof v === 'string' && !v.trim()); if (blank) return el('div', { class: cls }); const ic = idClass(v); return el('div', { class: cls + ic }, ic ? idKids(v) : v); };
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
  // Note: row(lead, body, trail, o): lead and trail are muted; o.bold = 'lead'|'body'|'trail'|true toggles bold; o.wide lets the body span the trail column; o.item = focus key makes it a roving list item; o.indent 1-3.
  G.row = (lead, body, trail, o = {}) => {
    const b = o.bold, mut = o.muted;
    const r = el('div', { class: 'og-row' + (o.on ? ' on' : '') + (o.indent ? ' sub' + (o.indent > 1 ? o.indent : '') : '') + (o.wide ? ' wide' : '') + (b === true ? ' bold' : '') + (mut ? ' muted' : '') + (o.cls ? ' ' + o.cls : ''),
      'data-item': o.item !== undefined ? '' : null, 'data-k': o.item !== undefined ? o.item : null, tabindex: o.item !== undefined ? '-1' : null, role: o.item !== undefined ? 'option' : null, 'data-opens': o.opens ? '' : null, onclick: o.onclick || null, title: o.tip || null,
      'aria-selected': o.item !== undefined ? (o.on ? 'true' : 'false') : null });
    r.appendChild(cell('lead' + (b === 'lead' ? ' bold' : ''), lead));
    r.appendChild(cell('body' + (b === 'body' ? ' bold' : '') + (mut === 'body' ? ' muted' : ''), body));
    r.appendChild(cell('trail' + (b === 'trail' ? ' bold' : ''), trail));
    return r;
  };
  // Note: a row spanning all three columns; muted text for hints, bold for titles.
  G.note = (text, o = {}) => el('div', { class: 'og-row full muted' + (o.cls ? ' ' + o.cls : '') }, text);
  G.title = (text, o = {}) => el('div', { class: 'og-row full bold' + (o.cls ? ' ' + o.cls : '') }, text);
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
