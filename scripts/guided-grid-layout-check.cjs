'use strict';
// Note: G20 grid layout check (C-013/C-024, RC16-shots-3/4/5, stillsjudge-2/5/6, no browser): rendered rows are laid out by a small model of the OPS.grid CSS (tracks, :has collapse, var overrides).
// Note: fails for (1) an empty lead or trail column that still takes width, (2) a state column narrower than its longest word, (3) a list body narrower than the minimum, (4) a plural slip, (5) an id that breaks at a hyphen.
// Note: usage: node scripts/guided-grid-layout-check.cjs [--mutate=NAME | --list-mutants]; a mutant edits a temp copy of the sources and the run must then exit 1 (manifest expect: 'fail').
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRenderer } = require('./lib/render-smoke.cjs');
const { runMutant, withMutantDir } = require('./lib/mutate.cjs');
const JS = path.resolve(__dirname, '../public/endurance/js');
const arg = process.argv.slice(2).find((a) => a.startsWith('--mutate='));
const MUT = arg ? arg.slice(9) : process.env.GRID_MUTANT || '';

// Note: pixel model: bold 16 px sans averages 11.2 px per character in the widest fallback face (DejaVu); 13 px scales by 13/16.
const CHAR_PX = 11.2;
const GAP = 16;
const TERM_W = 640;   // Note: content width of a console main column at 960x540 (viewport minus nav and paddings).
const TABLET_W = 450; // Note: list row width inside the 520 px tablet (panel padding, borders, scrollbar taken off).
const TABLET_WIDE_W = 880; // Note: row width inside the wide tablet at 960x540 (min(960px, 96vw) = 922 px less padding, panel and scrollbar).
const MIN_BODY = { term: 220, tablet: 220 };

// Note: MUTANTS = [file, from, to]; `from` must occur exactly once so a refactor cannot silently disarm a mutant.
const MUTANTS = {
  'state-narrow': ['87c-ops-grid.js', '--c3: 176px;', '--c3: 128px;'],
  'lead-reserved': ['87c-ops-grid.js', '.og-row:has(> .lead:empty) { grid-template-columns: minmax(0, 1fr) var(--c3); }', '.og-row:has(> .lead:empty) { grid-template-columns: var(--c1) minmax(0, 1fr) var(--c3); }'],
  'lead-shown': ['87c-ops-grid.js', '.og-row > .lead:empty, .og-row > .trail:empty { display: none; }', '.og-row > .trail:empty { display: none; }'],
  'blank-space': ['87c-ops-grid.js', "if (blank) return el('div', { class: cls });", "if (blank) return el('div', { class: cls }, ' ');"],
  'plural': ['87c-ops-grid.js', "(n === 1 ? one : many || one + 's')", "(many || one + 's')"],
  'hyphen-break': ['87c-ops-grid.js', '.og-row .id { word-break: normal; overflow-wrap: break-word; }', '.og-row .id { word-break: break-all; }'],
  'table-anywhere': ['87-ops-ui.js', '#ops-ws .doc-surface .doc-table td { line-height: var(--lh); padding: 4px 12px 4px 0; vertical-align: top; border-bottom: 1px solid var(--line); overflow-wrap: break-word; }', '#ops-ws .doc-surface .doc-table td { line-height: var(--lh); padding: 4px 12px 4px 0; vertical-align: top; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }'],
  'legend-arrow': ['87c-ops-grid.js', "/^\\s*[→←↑↓⇒]/.test(x) ? ' ' : sep", 'sep'],
  'tablet-lead': ['87e-ops-tablet-ui.js', "G.row('', [above(it.g.room), it.g.label]", "G.row(it.g.room || 'Room', [it.g.label]"],
  'tablet-plural': ['87e-ops-tablet-ui.js', "G.plural(it.g.rows.length, 'control')", "it.g.rows.length + ' controls'"],
};
if (process.argv.includes('--list-mutants')) { console.log(Object.keys(MUTANTS).join('\n')); process.exit(0); }
// Note: GRID_SRC runs the check on another source copy (RED proof on the old tree).
const plainDir = () => (process.env.GRID_SRC ? path.resolve(process.env.GRID_SRC) : undefined);

// ---------------------------------------------------------------- CSS model (only what the grid kit uses)
function parseRules(css) {
  const out = [];
  let order = 0;
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = {};
    for (const d of m[2].split(';')) { const k = /^\s*([\w-]+)\s*:([\s\S]*)$/.exec(d); if (k) decls[k[1]] = k[2].trim(); }
    for (const sel of m[1].split(',')) out.push({ sel: sel.trim(), decls, order: order++ });
  }
  return out;
}
// Note: selectors handled: .og-row[.cls...], optional :has(> .lead:empty) / :has(> .trail:empty) (any number), and the child form `.og-row > .lead:empty`.
function parseSel(sel) {
  const has = [...sel.matchAll(/:has\(\s*>\s*\.(lead|trail):empty\s*\)/g)].map((x) => x[1]);
  const base = sel.replace(/:has\([^)]*\)/g, '');
  const child = /^(.*?)\s*>\s*\.(lead|trail|body|id):empty$/.exec(base) || /^(.*?)\s*>\s*\.(lead|trail|body|id)$/.exec(base);
  const head = child ? child[1] : base;
  const cls = [...head.matchAll(/\.([\w-]+)/g)].map((x) => x[1]);
  return { cls, has, child: child ? child[2] : null, emptyChild: !!child && /:empty$/.test(base), spec: cls.length + 2 * has.length + (child ? 1 : 0) + (head.includes('#') ? 100 : 0) };
}
const cls = (e) => String(e.className || '').split(/\s+/).filter(Boolean);
const emptyEl = (e) => !e.children.length && !String(e.textContent || '').length;
const blankEl = (e) => !e.children.length && !String(e.textContent || '').trim();
const isInside = (e, id) => { for (let n = e; n; n = n.parentNode) if (n.id === id) return true; return false; };
const upTo = (e, id) => { for (let n = e; n; n = n.parentNode) if (n.id === id) return n; return null; };
// Note: a class on the tablet root (#ops-tablet.wide, the Program tab) applies only while the root carries it.
const rootClassOk = (sel, row) => { const q = /#ops-tablet((?:\.[\w-]+)+)/.exec(sel); if (!q) return true; const t = upTo(row, 'ops-tablet'); return !!t && q[1].split('.').filter(Boolean).every((c) => cls(t).includes(c)); };
function tokensOf(rules, row) {
  const v = {};
  for (const r of rules) {
    if (!r.decls['--c1'] && !r.decls['--c3']) continue;
    const s = parseSel(r.sel);
    if (r.sel.includes('#ops-tablet') && !isInside(row, 'ops-tablet')) continue;
    if (!rootClassOk(r.sel, row)) continue;
    for (const k of ['--c1', '--c3']) if (r.decls[k]) v[k] = { px: parseFloat(r.decls[k]), spec: r.sel.includes('#') ? 100 : s.spec };
  }
  return { c1: v['--c1'] ? v['--c1'].px : NaN, c3: v['--c3'] ? v['--c3'].px : NaN };
}
// Note: returns { tracks: [...px or 'fr'], hidden: {lead, trail} } for a row element by applying matching rules in specificity then source order.
function layout(rules, row) {
  const ks = cls(row);
  const lead = row.children.find((c) => cls(c).includes('lead')), trail = row.children.find((c) => cls(c).includes('trail'));
  const emptyLead = !!lead && emptyEl(lead), emptyTrail = !!trail && emptyEl(trail);
  let tpl = null, tplKey = [-1, -1];
  const hidden = { lead: false, trail: false };
  for (const r of rules) {
    const s = parseSel(r.sel);
    if (s.child) {
      if (!r.decls.display || r.decls.display !== 'none') continue;
      if (!s.cls.includes('og-row')) continue;
      const cell = s.child === 'lead' ? lead : s.child === 'trail' ? trail : null;
      if (cell && (!s.emptyChild || emptyEl(cell))) hidden[s.child] = true;
      if (s.child === 'trail' && s.cls.includes('wide') && ks.includes('wide')) hidden.trail = true;
      continue;
    }
    if (!r.decls['grid-template-columns'] || !s.cls.length || !s.cls.every((c) => ks.includes(c))) continue;
    if (!s.has.every((h) => (h === 'lead' ? emptyLead : emptyTrail))) continue;
    const key = [s.spec, r.order];
    if (key[0] > tplKey[0] || (key[0] === tplKey[0] && key[1] > tplKey[1])) { tpl = r.decls['grid-template-columns']; tplKey = key; }
  }
  return { tpl, hidden, emptyLead, emptyTrail };
}
function bodyWidth(rules, row, W) {
  const L = layout(rules, row), t = tokensOf(rules, row);
  const parts = (L.tpl || '').match(/minmax\([^)]*\)|var\(--c[13]\)|[\d.]+px/g) || [];
  let fixed = 0, fr = 0;
  for (const p of parts) { if (p.startsWith('minmax')) fr++; else fixed += p.includes('--c1') ? t.c1 : p.includes('--c3') ? t.c3 : parseFloat(p); }
  return { body: fr ? W - fixed - GAP * (parts.length - 1) : NaN, tracks: parts.length, L, t };
}

// ---------------------------------------------------------------- run
const pass = [];
const ok = (cond, label, detail) => { assert.ok(cond, label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 500))); pass.push(label); };
const rowsOf = (root) => root.querySelectorAll('.og-row').filter((r) => !cls(r).includes('full'));
// Note: runs every assertion on source dir `dir` (undefined = the product tree); an assertion failure throws ERR_ASSERTION.
async function run(dir) {
  const R = await createRenderer({ directory: dir });
  try {
    const G = R.ev('return { css: H.ops.grid.css, plural: typeof H.ops.grid.plural === "function", legend: typeof H.ops.grid.legend === "function" };');
    const rules = parseRules(G.css);
    // ---- 1. helpers: one plural helper, arrow lines continue the legend.
    ok(G.plural && G.legend, 'OPS.grid.plural and OPS.grid.legend exist');
    const P = R.ev("const g = H.ops.grid; return [g.plural(0, 'control'), g.plural(1, 'control'), g.plural(2, 'control'), g.plural(1, 'entry', 'entries'), g.plural(3, 'entry', 'entries')];");
    ok(P.join('|') === '0 controls|1 control|2 controls|1 entry|3 entries', 'plural(n) is correct for 0, 1, 2 and for an irregular plural', P);
    const LG = R.ev("const g = H.ops.grid; return [g.legend(['SPOKE A', '→ GARDEN'], ' / '), g.legend(['LINK B', 'MAIN'], ' / '), g.legend(['SURVEY', 'RADIATOR B'], ' · ')];");
    ok(LG.join('|') === 'SPOKE A → GARDEN|LINK B / MAIN|SURVEY · RADIATOR B', 'a legend line that starts with an arrow continues the previous one', LG);
    const ID = R.ev("const e = H.ops.grid.row('BOUNDARY-SERVICE', 'x', 'y'); const f = H.ops.grid.row('Running', 'x', 'y'); return [e.children[0].className, f.children[0].className];");
    ok(/\bid\b/.test(ID[0]) && !/\bid\b/.test(ID[1]), 'an identifier token gets the id class, a plain word does not', ID);
    // Note: RC17-shots-5/6: ids and table words wrap at separators and spaces; a mid-word break is only the last resort (overflow-wrap: break-word), never break-all or overflow-wrap: anywhere in a table cell.
    const idRule = rules.filter((r) => r.sel === '.og-row .id').map((r) => r.decls);
    ok(idRule.length === 1 && (idRule[0]['word-break'] || 'normal') === 'normal' && idRule[0]['overflow-wrap'] === 'break-word', 'the id class wraps at separators; mid-word only as the last resort (CSS)', idRule);
    const UI_SRC = fs.readFileSync(path.join(dir || JS, '87-ops-ui.js'), 'utf8');
    const cellRules = [...rules, ...parseRules(UI_SRC.slice(UI_SRC.indexOf('#ops-ws th {'), UI_SRC.indexOf('#ops-ws th {') + 9000))].filter((r) => /(^|\s)(th|td)$/.test(r.sel) && /#ops-ws|doc-table/.test(r.sel));
    ok(cellRules.length >= 3, 'table cell rules found in 87-ops-ui.js', cellRules.map((r) => r.sel));
    const anywhereCells = cellRules.filter((r) => /doc-table/.test(r.sel) && /anywhere/.test(r.decls['overflow-wrap'] || '')).map((r) => r.sel);
    ok(!anywhereCells.length, 'manual table cells never use overflow-wrap: anywhere (it shrinks the first column below its longest word)', anywhereCells);
    const docTd = cellRules.filter((r) => r.sel === '#ops-ws .doc-surface .doc-table td');
    const docTh = cellRules.filter((r) => r.sel === '#ops-ws .doc-surface .doc-table th');
    ok(docTd.length === 1 && docTd[0].decls['overflow-wrap'] === 'break-word' && docTh.length === 1 && docTh[0].decls['overflow-wrap'] === 'break-word', 'manual table td and th set overflow-wrap: break-word themselves (th would inherit anywhere from #ops-ws th)', { td: docTd.map((r) => r.decls['overflow-wrap']), th: docTh.map((r) => r.decls['overflow-wrap']) });
    // Note: class guard: no ops UI stylesheet may break words anywhere with break-all.
    const breakAll = fs.readdirSync(dir || JS).filter((f) => /^8[0-9a-z-]*\.js$/.test(f) && /word-break:\s*break-all/.test(fs.readFileSync(path.join(dir || JS, f), 'utf8')));
    ok(!breakAll.length, 'no ops UI source uses word-break: break-all', breakAll);

    // ---- 2. rows of real views: empty lead and trail columns collapse; state words fit; list bodies keep a minimum width.
    const seen = { rows: 0, emptyLead: 0, emptyTrail: 0, trails: new Map() };
    const VIEW_SETS = [['term.ops.main', null], ['term.comms.prog', null], ['term.thermal.prog', null], ['doc.ops', null], ['term.stores', null]];
    const bad = { lead: [], leadBlank: [], trail: [], body: [] };
    const scan = (root, where, W, minBody) => {
      for (const r of rowsOf(root)) {
        seen.rows++;
        const b = bodyWidth(rules, r, W), L = b.L;
        const lead = r.children.find((c) => cls(c).includes('lead')), trail = r.children.find((c) => cls(c).includes('trail'));
        if (lead && blankEl(lead) && !emptyEl(lead)) bad.leadBlank.push(where + ': ' + JSON.stringify(lead.textContent));
        if (lead && blankEl(lead)) { seen.emptyLead++; if (!L.hidden.lead || /--c1/.test(L.tpl || '')) bad.lead.push(where + ': empty lead keeps its column [' + L.tpl + '] ' + String(r.textContent).slice(0, 40)); }
        if (trail && blankEl(trail)) seen.emptyTrail++;
        if (trail && String(trail.textContent).trim()) {
          const t = String(trail.textContent).trim();
          if (!cls(r).includes('wide')) { seen.trails.set(t, (seen.trails.get(t) || 0) + 1); if (!Number.isFinite(b.t.c3)) bad.trail.push(where + ': no --c3'); }
        }
        if (r.getAttribute('data-item') !== null && Number.isFinite(b.body) && b.body < minBody) bad.body.push(where + ': list body ' + Math.round(b.body) + ' px < ' + minBody + ' [' + L.tpl + '] ' + String(r.textContent).slice(0, 40));
      }
    };
    let rendered = 0;
    for (const [id] of VIEW_SETS) {
      let views = [];
      try { views = R.views(id).map((v) => (typeof v === 'string' ? v : v.id || v[0])); } catch (e) { views = []; }
      for (const v of views) { let el = null; try { el = R.render(id, v); } catch (e) { continue; } if (!el) continue; rendered++; scan(el, id + '/' + v, TERM_W, MIN_BODY.term); }
    }
    ok(rendered >= 15, 'rendered at least 15 terminal views', rendered);
    ok(seen.rows > 100, 'scanned rows of real views', seen.rows);
    ok(!bad.leadBlank.length, 'a blank lead cell has no child (so :empty matches)', bad.leadBlank.slice(0, 4));
    ok(!bad.lead.length, 'an empty lead cell takes no column', bad.lead.slice(0, 4));
    ok(!bad.trail.length, 'every state column has a width token', bad.trail.slice(0, 4));
    ok(!bad.body.length, 'list row bodies keep >= ' + MIN_BODY.term + ' px in a console', bad.body.slice(0, 4));

    // ---- 3. state column: the longest state word must fit the --c3 track (no mid-word break like "acknowledge / d").
    const SRC = fs.readFileSync(path.join(dir || JS, '87-ops-ui.js'), 'utf8');
    const STATE_WORDS = ['Not acknowledged', 'acknowledged', 'Acknowledged', 'condition cleared', 'condition present'];
    for (const w of STATE_WORDS) ok(SRC.includes(w), 'fixture state word still occurs in 87-ops-ui.js: ' + w);
    const words = new Set(STATE_WORDS.flatMap((s) => s.split(/\s+/)));
    for (const t of seen.trails.keys()) for (const w of t.split(/\s+/)) if (w.length > 3) words.add(w);
    const c3 = tokensOf(rules, { id: '', parentNode: null }).c3;
    const longest = [...words].reduce((a, b) => (b.length > a.length ? b : a), '');
    ok(Number.isFinite(c3) && c3 >= longest.length * CHAR_PX, `--c3 (${c3} px) holds the longest state word "${longest}" (${Math.round(longest.length * CHAR_PX)} px at ${CHAR_PX} px/char)`, { c3, longest });
    // Note: a console row with a 'Not acknowledged' trail must keep its body wide enough too.
    R.ev("globalThis.__fx = H.ops.grid.row('Caution', 'Pump A fault', 'Not acknowledged', { item: 'cw:1' }); return 1;");
    const fix = R.w.sandbox.__fx;
    const fb = bodyWidth(rules, fix, TERM_W);
    ok(fb.body >= MIN_BODY.term && fb.t.c3 >= 'acknowledged'.length * CHAR_PX, 'an Active-faults row (lead, body, "Not acknowledged") keeps body and state widths at 960x540', { body: fb.body, c3: fb.t.c3 });

    // ---- 4. tablet: Here rows (group and control rows), plural count text and body minimum; every station counts as within reach (layout fixture, not a reach test).
    const TB = R.ev(`
      H.app = { started: true, paused: false, opening: false, newAttemptBusy: false, console: null }; H.camera = { mode: 'walk', pos: [0, 0, 0] };
      H.time = H.time || { real: 0 }; H.input = H.input || { captured: false, touchActive: false, clear() {}, exitLock() {}, capture() {} };
      return typeof H.ops.tabletUi;`);
    if (TB === 'undefined') {
      const file = path.join(dir || JS, '87e-ops-tablet-ui.js');
      R.w.sandbox.__halcyonFileError = (f, e) => { throw e; };
      vm.runInContext(fs.readFileSync(file, 'utf8'), R.w.sandbox, { filename: file });
    }
    const T = R.ev('return !!H.ops.tabletUi;');
    ok(T, 'OPS.tabletUi loads in the render sandbox');
    R.ev('H.ops.tabletUi.open(); return 1;');
    ok(R.ev('return H.ops.tabletUi.isOpen();'), 'the tablet opens in the render sandbox');
    const root = R.doc.getElementById('ops-tablet');
    const css2 = rules.concat(parseRules((R.doc.getElementById('tb-css') || { textContent: '' }).textContent));
    R.ev("H.ops.tablet.reachLocal = () => ({ ok: true, check: null, reason: null }); H.ops.tabletUi.setTab('here'); return 1;");
    const tbBad = { lead: [], body: [], plural: [], blank: [] };
    const scanTb = (tab, W = TABLET_W) => {
      for (const r of rowsOf(root)) {
        if (r.getAttribute('data-item') === null) continue;
        const b = bodyWidth(css2, r, W);
        const lead = r.children.find((c) => cls(c).includes('lead')), trail = r.children.find((c) => cls(c).includes('trail'));
        if (lead && blankEl(lead) && !emptyEl(lead)) tbBad.blank.push(tab + ': ' + JSON.stringify(lead.textContent));
        if (lead && blankEl(lead) && (!b.L.hidden.lead || /--c1/.test(b.L.tpl || ''))) tbBad.lead.push(tab + ': empty lead keeps its column [' + b.L.tpl + '] ' + String(r.textContent).slice(0, 40));
        if (Number.isFinite(b.body) && b.body < MIN_BODY.tablet) tbBad.body.push(tab + ': body ' + Math.round(b.body) + ' px [' + b.L.tpl + '] c1 ' + b.t.c1 + ' c3 ' + b.t.c3 + ' ' + String(r.textContent).slice(0, 50));
        if (trail && /\b1 controls\b/.test(trail.textContent)) tbBad.plural.push(tab + ': "' + trail.textContent + '"');
        if (trail && /\b0 control\b/.test(trail.textContent)) tbBad.plural.push(tab + ': "' + trail.textContent + '"');
      }
    };
    scanTb('here');
    const n = rowsOf(root).filter((r) => r.getAttribute('data-item') !== null).length;
    ok(n >= 3, 'tablet Here tab lists rows', n);
    // Note: the Program tab (wide mode, the one G2 editor locked to a binding) keeps the same row rules at its wide width.
    const bp = R.ev("for (const c of H.ops.controls.list()) { const b = H.ops.tablet.bindingsOf(c.id).find((p) => H.ops.tablet.authority(c.id, p).ok); if (b) { H.ops.tabletUi.pick(c.id); H.ops.tabletUi.edit(b); return b; } } return null;");
    ok(!!bp && cls(root).includes('wide'), 'tablet Program tab opens wide on a binding', bp);
    const nProg = rowsOf(root).filter((r) => r.getAttribute('data-item') !== null).length;
    scanTb('program', TABLET_WIDE_W);
    ok(nProg >= 2 && !!root.querySelector('section.pg-src'), 'tablet Program tab renders the editor rows', nProg);
    ok(!tbBad.blank.length, 'tablet blank lead cells are empty', tbBad.blank.slice(0, 4));
    ok(!tbBad.lead.length, 'tablet rows without lead text keep no lead column', tbBad.lead.slice(0, 4));
    ok(!tbBad.body.length, 'tablet list bodies keep >= ' + MIN_BODY.tablet + ' px', tbBad.body.slice(0, 4));
    ok(!tbBad.plural.length, 'tablet count text has the right plural', tbBad.plural.slice(0, 4));
    const tbSrc = fs.readFileSync(path.join(dir || JS, '87e-ops-tablet-ui.js'), 'utf8');
    ok(!/' controls'/.test(tbSrc), 'source: 87e has no hard-coded " controls" count suffix (use OPS.grid.plural)');
    const counts = root.querySelectorAll('.trail').map((t) => t.textContent).filter((t) => /\d+ control/.test(t));
    ok(counts.every((t) => /^1 control$/.test(t) || !/^1 controls$/.test(t)), 'rendered count texts', counts.slice(0, 5));
    console.log(`guided-grid-layout-check OK${MUT ? ' (mutant ' + MUT + ' SURVIVED)' : ''}: ${pass.length} assertions; ${rendered} views, ${seen.rows} rows, ${seen.emptyLead} empty leads, ${seen.emptyTrail} empty trails; c3 ${c3}`);
  } finally { R.close(); }
}

if (MUT) {
  // Note: only an assertion failure counts as a kill; a crash or a stale anchor is exit 2 via the lib.
  runMutant(MUT, Object.keys(MUTANTS), () => {
    const [file, from, to] = MUTANTS[MUT];
    return withMutantDir({ edits: [[file, from, to]], prefix: 'grid-mut' }, async (dir) => { await run(dir); return { failed: 0, detail: pass.length + ' assertions passed' }; });
  });
} else {
  run(plainDir()).catch((e) => { console.error('guided-grid-layout-check FAILED: ' + (e && e.message)); process.exitCode = 1; });
}
