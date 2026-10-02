#!/usr/bin/env node
'use strict';
// Note: G20 grid check for DOC terminals, the Ops console tabs, Stores, Info, local panels and the thermal mount blocks (render smoke, no browser).
// Note: usage: node scripts/guided-docs-grid-check.cjs ; DOCGRID_MUTANT=inline|empty|expanded injects a defect that must make the run fail.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRenderer } = require('./lib/render-smoke.cjs');
const JS = path.resolve(__dirname, '../public/endurance/js');

const MUTANT = process.env.DOCGRID_MUTANT || '';
// Note: 'expanded' is a real source edit in a temporary copy of the JS files (a catalogue whose groups and entries start open); inline and empty patch the shared kit.
const SOURCE_MUTANTS = {
  expanded: ['87-ops-ui.js', [['const gOpen = sel.eg[g.key] === undefined ? filtered : sel.eg[g.key];', 'const gOpen = true;'], ['const eOpen = sel.eo[code] === undefined ? shown.length === 1 : sel.eo[code];', 'const eOpen = true;']]],
};
function sourceDir() {
  const m = SOURCE_MUTANTS[MUTANT];
  if (!m) return undefined;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docgrid-mut-'));
  for (const f of fs.readdirSync(JS)) fs.copyFileSync(path.join(JS, f), path.join(dir, f));
  let txt = fs.readFileSync(path.join(dir, m[0]), 'utf8');
  for (const [a, b] of m[1]) { if (!txt.includes(a)) throw new Error('mutant anchor missing: ' + a); txt = txt.replace(a, b); }
  fs.writeFileSync(path.join(dir, m[0]), txt);
  return dir;
}
let failed = 0;
const ok = (name, cond, detail) => { if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || detail === undefined ? '' : ' ' + JSON.stringify(detail).slice(0, 600))); };
const info = (name, detail) => console.log('INFO ' + name + ' ' + JSON.stringify(detail));

// Note: owned views per role; Work/Traces/Diagnostics/Readings/Controls/Programs belong to other packages and are only scanned through the thermal mount subtree.
const OWNED = { doc: null, stores: null, panel: null, ops: ['overview', 'contacts', 'docindex', 'records', 'cw'], altops: ['overview', 'contacts', 'docindex', 'records', 'cw'], info: ['records', 'notices'] };
const STYLE_BAD = /(^|;|\s)(font(-size|-weight|-family|-style)?|color|letter-spacing|text-transform)\s*:/i;
const PILL = ['card', 'tag', 'chip'];

const walk = (n, f) => { if (!n || n.nodeType !== 1) return; f(n); for (const c of n.childNodes) walk(c, f); };
const cls = (n) => (n.getAttribute('class') || '').split(/\s+/).filter(Boolean);
const where = (n) => { const p = []; for (let x = n; x && x.nodeType === 1 && p.length < 4; x = x.parentNode) p.push(x.tagName.toLowerCase() + (x.getAttribute('class') ? '.' + cls(x).join('.') : '')); return p.reverse().join(' > '); };
const isTitleRow = (n) => n && n.nodeType === 1 && cls(n).includes('og-row') && cls(n).includes('full') && cls(n).includes('bold');

// Note: returns a list of issue strings for one rendered subtree.
function audit(root, ctx) {
  const issues = [];
  walk(root, (n) => {
    const st = n.getAttribute('style');
    if (st && STYLE_BAD.test(st)) issues.push('inline typography style ' + JSON.stringify(st) + ' at ' + where(n));
    const c = cls(n);
    for (const p of PILL) if (c.includes(p)) issues.push('.' + p + ' at ' + where(n));
    if (c.includes('og-pn')) {
      const kids = n.children;
      const content = kids.filter((k, i) => !(i === 0 && isTitleRow(k)));
      const rows = content.reduce((a, k) => a + (cls(k).includes('og-row') ? 1 : 0) + k.querySelectorAll('.og-row').length, 0);
      if (!rows) issues.push('panel without a row below its title: ' + (kids[0] ? kids[0].textContent.slice(0, 60) : '(empty)'));
    }
    if (n.tagName === 'SECTION' && n.children.filter((k, i) => !(i === 0 && isTitleRow(k))).length === 0) issues.push('empty section: ' + n.textContent.slice(0, 60));
    if (/^H[1-4]$/.test(n.tagName) && n.parentNode && !cls(n.parentNode).includes('lead')) {
      const sib = n.parentNode.children; const i = sib.indexOf(n);
      if (i === sib.length - 1) issues.push('heading with nothing below it: ' + n.textContent.slice(0, 60) + ' at ' + where(n));
    }
    if (n.tagName === 'TABLE') {
      const th = n.querySelectorAll('th').length;
      const docTable = c.includes('doc-table') && ctx.doc;
      if (th > 3 && !docTable) issues.push('horizontal table with ' + th + ' columns at ' + where(n));
    }
  });
  return issues;
}

(async () => {
  const dir = sourceDir();
  const r = await createRenderer({ directory: dir });
  try {
    const terms = r.terminals();
    const first = (role) => (terms.find((t) => t.role === role) || {}).id;
    // Note: the docs terminal with the largest error catalogue is the hardest case; the others render the same code paths.
    const docId = r.ev(`return H.ops.term.list().filter((t) => t.role === 'doc').map((t) => [t.id, H.ops.content.docs.heldErrors(t.id).length]).sort((a, b) => b[1] - a[1])[0][0];`);
    const pick = [docId, first('ops'), first('stores'), first('info'), ...terms.filter((t) => t.role === 'panel').map((t) => t.id)].filter(Boolean);
    if (MUTANT && !SOURCE_MUTANTS[MUTANT]) r.ev(`
      const G = H.ops.grid, M = ${JSON.stringify(MUTANT)};
      // Note: kit mutants patch the shared grid so every view inherits the defect (inline size, empty panel kept).
      if (M === 'inline') { const row = G.row; G.row = (...a) => { const e = row(...a); e.setAttribute('style', 'font-size:10.5px'); return e; }; }
      if (M === 'empty') { const panel = G.panel; G.panel = (t, rows, o) => panel(t, rows, Object.assign({}, o, { keep: true })) || null; G.stack = ((st) => (...k) => st(...k, panel('No entries recorded.', [], { keep: true })))(G.stack); }
      return true;`);
    let rendered = 0;
    for (const id of pick) {
      const t = terms.find((x) => x.id === id);
      const views = OWNED[t.role] ? r.views(id).filter((v) => OWNED[t.role].includes(v)) : r.views(id);
      for (const v of views) {
        let root;
        try { root = r.render(id, v); } catch (e) { ok(id + ' ' + v + ' renders', false, e.message); continue; }
        rendered++;
        const iss = audit(root, { doc: t.role === 'doc' || v === 'docindex' });
        ok(`${id} ${v}: grid rules (no inline type styles, no card/tag/chip, no empty panel/section/heading, no wide table)`, iss.length === 0, iss.slice(0, 5));
      }
    }
    // Note: DOC search with a query: input plus result rows, the opened result below.
    {
      let qtext;
      const root = r.render(docId, 'search');
      const q = root.querySelector('input');
      // Note: the query is the first manual held at this terminal, so a result exists by construction.
      qtext = r.ev(`return H.ops.docs.atTerminal(${JSON.stringify(docId)}).map((d) => d.id).sort()[0];`);
      q.value = qtext;
      q.dispatch('keydown', { key: 'Enter' });
      const results = root.querySelectorAll('[data-list] .og-row[data-item]');
      ok(docId + ' search ' + qtext + ': result rows are grid rows', results.length >= 1, root.querySelector('[data-list]') ? root.querySelector('[data-list]').outerHTML.slice(0, 300) : 'no list');
      const iss = audit(root, { doc: true });
      ok(docId + ' search ' + qtext + ': grid rules on results and opened page', iss.length === 0, iss.slice(0, 5));
    }
    // Note: error catalogue: grouped, collapsed by default, Enter (the root key handler clicks the focused row) expands one group, then one entry.
    {
      const codes = r.ev(`return H.ops.content.docs.heldErrors(${JSON.stringify(docId)}).length;`);
      const root = r.render(docId, 'errors');
      const groups = root.querySelectorAll('[data-group]');
      const entries = () => root.querySelectorAll('.error-entry').length;
      info('error catalogue ' + docId, { codes, groups: groups.length, entries: entries() });
      ok('error catalogue is grouped (>= 2 groups, fewer groups than codes)', groups.length >= 2 && groups.length < codes, groups.length);
      ok('error catalogue collapsed by default: rendered entries <= groups (0 expanded)', entries() <= groups.length && root.querySelectorAll('[data-k^="err:"]').length === 0, { entries: entries(), codeRows: root.querySelectorAll('[data-k^="err:"]').length });
      const g0 = groups[0];
      if (g0) {
        g0.click();
        const codeRows = root.querySelectorAll('[data-k^="err:"]');
        ok('Enter on a group expands its code rows only', codeRows.length >= 1 && codeRows.length < codes && entries() === 0, { codeRows: codeRows.length, entries: entries() });
        if (codeRows[0]) {
          codeRows[0].click();
          ok('Enter on a code row expands exactly that entry (entries <= groups + 1)', entries() === 1 && entries() <= root.querySelectorAll('[data-group]').length + 1, entries());
          const iss = audit(root, { doc: true });
          ok('expanded catalogue keeps the grid rules', iss.length === 0, iss.slice(0, 5));
        }
      }
    }
    // Note: Inspect at a programming terminal: input row, output and hint in one panel, then the OPS.deps panels of the looked-up id.
    {
      const pid = (terms.find((t) => t.role === 'prog') || {}).id;
      const dev = r.ev(`const D = H.ops.deps; return D ? (H.ops.equip.list((e) => !e.control).find((e) => D.of(e.id).length && D.dependents(e.id).length) || {}).id || null : null;`);
      const root = r.render(pid, 'inspect');
      const inp = root.querySelector('input');
      ok(pid + ' inspect: one input row on top', !!inp && !!inp.closest('.og-row'), null);
      if (inp && dev) { inp.value = dev; inp.dispatch('keydown', { key: 'Enter' }); }
      const titles = root.querySelectorAll('.og-pn > .og-row.full.bold').map((e) => e.textContent);
      ok(pid + ' inspect ' + dev + ': Relies on and Relied on by panels', !!dev && titles.some((x) => /^Relies on/.test(x)) && titles.some((x) => /^Relied on by/.test(x)), titles);
      const iss = audit(root, { doc: false });
      ok(pid + ' inspect: grid rules', iss.length === 0, iss.slice(0, 5));
    }
    // Note: thermal mount blocks inside Work at the thermal and robotics programming terminals.
    for (const id of terms.filter((t) => t.role === 'prog' && (t.caps || []).some((c) => c === 'thermal' || c === 'robotics')).map((t) => t.id)) {
      const root = r.render(id, 'work');
      const views = root.querySelectorAll('[data-thermal-view]');
      ok(id + ' work: thermal view mounted', views.length >= 1, views.length);
      for (const tv of views) {
        const iss = audit(tv, { doc: false });
        ok(`${id} work [data-thermal-view=${tv.getAttribute('data-thermal-view')}]: grid rules`, iss.length === 0, iss.slice(0, 5));
        ok(`${id} work [data-thermal-view=${tv.getAttribute('data-thermal-view')}]: rows are grid rows`, tv.querySelectorAll('.og-pn .og-row').length >= 3 && tv.querySelectorAll('h4').length === 0, { rows: tv.querySelectorAll('.og-row').length, h4: tv.querySelectorAll('h4').length });
      }
    }
    info('views rendered', rendered);
    ok('rendered at least 15 views', rendered >= 15, rendered);
  } finally { r.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(failed ? failed + ' FAILED' : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e.stack); process.exit(1); });
