'use strict';
// Note: G20 grid check of the Programs tab (C-011, A63): every programming terminal renders 'editor', and the Ops tablet Program tab renders the same editor per binding (Node render smoke, no browser).
// Note: PGGRID_MUTANT=chain|saveabove|table|roedit rewrites the rendered DOM like a weak implementation would; the check must then fail.
const { createRenderer } = require('./lib/render-smoke.cjs');
const { killed, survived, broken, unknown } = require('./lib/mutate.cjs');
const MUT = process.env.PGGRID_MUTANT || '';
const MUTANTS = ['chain', 'saveabove', 'table', 'roedit'];
if (MUT && !MUTANTS.includes(MUT)) unknown(MUT, MUTANTS);
// Note: panel order of the editor view, top to bottom; 'ops' and 'save' and 'run' are optional.
const ORDER = ['pick', 'starts', 'ops', 'src', 'act', 'save', 'run'];
const REQUIRED = ['pick', 'starts', 'src', 'act'];
// Note: 'binding' when the Ops tablet owns the program (T.isBinding, set once the renderer exists); E-047: a terminal shows it read only.
let kindOf = () => null;
const CAP = +(process.env.PGGRID_CAP || 16);
const fails = [];
let passes = 0, failed = 0;
const ok = (c, msg) => { if (c) passes++; else { failed++; if (fails.length < 40) fails.push(msg); } };
const all = (root) => { const out = []; const walk = (n) => { for (const c of n.childNodes || []) if (c.nodeType === 1) { out.push(c); walk(c); } }; walk(root); return out; };
const cls = (e) => String(e.className || '').split(/\s+/);
const panelOf = (root, k) => root.querySelector('section.pg-' + k);
const rowsOf = (sec) => sec.children.filter((c, i) => !(i === 0 && cls(c).includes('og-row') && cls(c).includes('full') && c.getAttribute('data-strong') === 'title'));
const text = (e) => String(e.textContent || '').replace(/\s+/g, ' ').trim();

// Note: mutants model weak layouts: chain = Starts-from as one wrapped row of boxes with arrows; saveabove = Save result moved above the source; table = a 5-column operand table.
function mutate(root, doc) {
  if (MUT === 'chain') {
    const s = panelOf(root, 'starts');
    if (!s) return;
    const rows = all(s).filter((e) => e.hasAttribute('data-item'));
    const flow = doc.createElement('div'); flow.className = 'pg-flow';
    rows.forEach((r, i) => { if (i) { const a = doc.createElement('span'); a.textContent = '→'; flow.appendChild(a); } const b = doc.createElement('button'); b.className = 'pg-box'; b.setAttribute('data-item', ''); b.setAttribute('data-k', r.getAttribute('data-k')); b.textContent = text(r); flow.appendChild(b); r.remove(); });
    s.appendChild(flow);
  } else if (MUT === 'roedit') {
    // Note: a terminal that lets a read-only binding source be typed into (E-047 broken).
    for (const t of all(root).filter((e) => e.tagName === 'TEXTAREA')) t.readOnly = false;
  } else if (MUT === 'saveabove') {
    const sv = panelOf(root, 'save'), src = panelOf(root, 'src');
    if (sv && src) src.parentNode.insertBefore(sv, src);
  } else if (MUT === 'table') {
    const p = panelOf(root, 'ops') || panelOf(root, 'starts');
    if (!p) return;
    const t = doc.createElement('table'); const tr = doc.createElement('tr');
    for (const h of ['Operand', 'Effective value', 'Source', 'Procedure default', 'Unsaved draft']) { const th = doc.createElement('th'); th.textContent = h; tr.appendChild(th); }
    t.appendChild(tr); p.appendChild(t);
  }
}

// Note: rules shared by every rendered Programs surface (editor and the Ops console inspection view).
function common(root, where) {
  const els = all(root);
  for (const bad of ['.pg-chain', '.pg-arrow', '.pg-node', '.tag', '.edstate', '.pgsplit']) ok(!root.querySelector(bad), `${where}: no ${bad}`);
  for (const t of root.querySelectorAll('table')) ok(t.querySelectorAll('th').length <= 3, `${where}: table with ${t.querySelectorAll('th').length} th (max 3)`);
  // Note: an arrow-only element is a flow arrow between boxes; arrows inside a name are text.
  ok(!els.some((e) => /^[→←↓↑⇒>]$/.test(text(e)) && e.children.length === 0), `${where}: no arrow elements`);
  for (const e of els) {
    const st = String(e.getAttribute('style') || '');
    const so = Object.keys(e.style || {}).filter((k) => /^(font|color|fontSize|fontWeight|fontFamily|fontStyle|letterSpacing|textTransform)/.test(k) && e.style[k]);
    ok(!/font|color|letter-spacing|text-transform/i.test(st) && !so.length, `${where}: inline typography on <${e.tagName.toLowerCase()} class="${e.className}"> style="${st}" ${so.join(',')}`);
  }
  for (const sec of root.querySelectorAll('section.og-pn')) ok(rowsOf(sec).length >= 1, `${where}: empty panel "${text(sec).slice(0, 40)}"`);
}

function editorRules(root, where, o = {}) {
  common(root, where);
  const els = all(root), idx = (e) => els.indexOf(e);
  const pn = Object.fromEntries(ORDER.map((k) => [k, panelOf(root, k)]));
  const onRow = pn.pick ? pn.pick.querySelector('[data-item][aria-selected="true"]') : null;
  const selId = o.prog || (onRow ? String(onRow.getAttribute('data-k') || '').replace(/^pg:/, '') : null);
  const ro = !o.tablet && !!selId && kindOf(selId) === 'binding';
  for (const k of REQUIRED) if (!(o.tablet && k === 'pick') && !(ro && k === 'act')) ok(!!pn[k], `${where}: panel pg-${k} present`);
  // Note: E-047: at a terminal a binding has no Save or Revert, a read-only source and the Ops tablet hand-off row.
  if (ro) ok(!pn.act && !!pn.src && !!pn.src.querySelector('[data-fk="tablet-hint"]') && !!pn.src.querySelector('.code.ro') && ![...pn.src.querySelectorAll('textarea')].some((t) => !t.readOnly), `${where}: binding read only at the terminal (no Actions, hint row, read-only code)`);
  // Note: the Ops tablet locks the editor to one binding (G19.1, E-047): no Pick rail there.
  if (o.tablet) ok(!pn.pick, `${where}: no Pick rail on the tablet`);
  const seq = ORDER.filter((k) => pn[k]).map((k) => [k, idx(pn[k])]);
  for (let i = 1; i < seq.length; i++) ok(seq[i - 1][1] < seq[i][1], `${where}: ${seq[i - 1][0]} above ${seq[i][0]}`);
  if (pn.act && pn.src) { const sib = pn.src.parentNode.children; ok(sib[sib.indexOf(pn.src) + 1] === pn.act, `${where}: Actions directly under Source`); }
  if (o.needSave) ok(!!pn.save, `${where}: Save result shown after Save`);
  if (pn.act && pn.save) { const sib = pn.act.parentNode.children; ok(sib[sib.indexOf(pn.act) + 1] === pn.save, `${where}: Save result directly under Actions`); }
  if (pn.act) ok(!!pn.act.querySelector('[data-act="save"]') && !!pn.act.querySelector('[data-act="copy"]'), `${where}: Save and Revert in Actions`);
  if (pn.pick) {
    const list = pn.pick.querySelector('[data-list]');
    ok(!!list && !!pn.pick.querySelector('input[data-slash]'), `${where}: Pick has search and list`);
    const on = pn.pick.querySelectorAll('[data-item][aria-selected="true"]');
    ok(on.length === 1, `${where}: exactly one selected program row (${on.length})`);
    if (o.prog) ok(on[0] && on[0].getAttribute('data-k') === 'pg:' + o.prog, `${where}: selected row is pg:${o.prog}`);
  }
  if (pn.starts) {
    // Note: every chain node is one three-cell grid row (lead kind, body name, trail revision), selectable by its node key.
    const nodes = pn.starts.querySelectorAll('[data-k^="node:"]');
    ok(nodes.length >= 1, `${where}: Starts-from node rows`);
    for (const n of nodes) ok(cls(n).includes('og-row') && n.children.length === 3, `${where}: node ${n.getAttribute('data-k')} is a 3-column row`);
    ok(pn.starts.querySelectorAll('[data-k^="node:"].on').length === 1, `${where}: one selected node`);
  }
  if (pn.src && !ro) ok(!!pn.src.querySelector('[data-pane]'), `${where}: Source holds the code editor`);
  return pn;
}

(async () => {
  const R = await createRenderer();
  kindOf = (id) => R.ev(`return H.ops.tablet && H.ops.tablet.isBinding(${JSON.stringify(id)}) ? 'binding' : 'other';`);
  const t0 = Date.now();
  try {
    const terms = R.terminals().filter((t) => R.views(t.id).includes('editor'));
    ok(terms.length >= 6, 'programming terminals found: ' + terms.length);
    let views = 0, saves = 0, inspected = 0, runViews = 0;
    // Note: operate the first bound controls of the registry (data-driven) so Latest run panels exist; their programs are always sampled.
    const ran = R.ev(`const out = []; for (const c of H.ops.controls.list()) { if (out.length >= 3) break; const rec = H.ops.controls.record(c.id); if (!rec.bindings.some((b) => b.program) || !H.ops.panelControls.operate) continue; H.ops.panelControls.operate(c.id); out.push(c.id); } return H.ops.runs.list().map((r) => r.program);`);
    ok(ran.length >= 1, 'fixture: operating bound controls started runs (' + ran.length + ')');
    for (const t of terms) {
      // Note: large terminals are sampled evenly (first row of every group always included) so the check stays a fast targeted probe.
      const listed = R.ev(`return H.ops.progui.rows(${JSON.stringify(t.id)}).map((r) => [r.id, r.group]);`);
      const step = Math.max(1, Math.ceil(listed.length / CAP));
      const ids = listed.filter((r, i) => i % step === 0 || !listed[i - 1] || listed[i - 1][1] !== r[1] || ran.includes(r[0])).map((r) => r[0]);
      let main = R.render(t.id, 'editor');
      mutate(main, R.doc); editorRules(main, t.id + ' default'); views++;
      for (const id of ids) {
        const it = main.querySelector(`[data-k="pg:${id}"]`);
        ok(!!it, `${t.id}: row pg:${id} in Pick`);
        if (!it) continue;
        it.click();
        mutate(main, R.doc); editorRules(main, `${t.id} ${id}`, { prog: id }); views++;
        if (panelOf(main, 'run')) runViews++;
        // Note: selection persists across a fresh render of the view (first rows of each terminal).
        if (ids.indexOf(id) < 3) { main = R.render(t.id, 'editor'); mutate(main, R.doc); editorRules(main, `${t.id} ${id} rerender`, { prog: id }); views++; }
      }
      // Note: node selection persists: pick a node that does not open another program, re-render, it stays selected.
      const nodes = main.querySelectorAll('section.pg-starts [data-k^="node:"]');
      const other = nodes.find((n) => !cls(n).includes('on') && /node:(control|trigger|run|order|jobs)$/.test(n.getAttribute('data-k')));
      if (other) {
        const k = other.getAttribute('data-k');
        other.click();
        main = R.render(t.id, 'editor');
        const now = main.querySelector(`section.pg-starts [data-k="${k}"]`);
        ok(!!now && cls(now).includes('on'), `${t.id}: node ${k} stays selected after re-render`);
      }
      // Note: an invalid Save through the view: result directly under Actions, exact wording, draft kept, installed revision unchanged.
      const sel = ids.find((id) => R.ev(`const g = H.ops.prog.get(${JSON.stringify(id)}); return !!(g && g.active && g.kind === 'procedure');`));
      if (sel) {
        main.querySelector(`[data-k="pg:${sel}"]`).click();
        const rev = R.ev(`return H.ops.prog.get(${JSON.stringify(sel)}).active.rev;`);
        const ta = main.querySelector('section.pg-src [data-pane] textarea');
        ok(!!ta, `${t.id}: draft textarea`);
        if (ta) {
          ta.value = ta.value + '\nTHIS IS NOT A STATEMENT ((\n';
          ta.dispatch('input');
          main.querySelector('section.pg-act [data-act="save"]').click();
          mutate(main, R.doc);
          editorRules(main, `${t.id} ${sel} after invalid save`, { prog: sel, needSave: true });
          const sv = panelOf(main, 'save');
          ok(!!sv && /Program is invalid! Changes not applied\./.test(text(sv)), `${t.id}: invalid Save text in Save result (${sv ? text(sv).slice(0, 80) : 'none'})`);
          ok(R.ev(`return H.ops.prog.get(${JSON.stringify(sel)}).active.rev;`) === rev, `${t.id}: installed revision kept`);
          saves++;
        }
      }
    }
    ok(runViews >= 1, 'Latest run panel rendered (and ordered last) in ' + runViews + ' views');
    // Note: the Ops tablet Program tab mounts the same editor (87a) with the tablet kit; the same grid rules hold for every editable binding (sampled, data-driven).
    let tabletViews = 0;
    {
      const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
      R.ev(`H.app = { started: true, paused: false, opening: false, newAttemptBusy: false, console: null }; H.camera = { mode: 'walk', pos: [0, 0, 0] }; H.time = H.time || { real: 0 };
        H.input = { captured: false, touchActive: false, clear() {}, exitLock() {}, capture() {} }; return 1;`);
      if (R.ev('return typeof H.ops.tabletUi;') === 'undefined') { const f = path.join(__dirname, '../public/endurance/js/87e-ops-tablet-ui.js'); R.w.sandbox.__halcyonFileError = (n, e) => { throw e; }; vm.runInContext(fs.readFileSync(f, 'utf8'), R.w.sandbox, { filename: f }); }
      // Note: layout fixture: every plate counts as within reach so the Save path reaches the core validator.
      R.ev('H.ops.tablet.reach = () => ({ ok: true, check: null, reason: null }); H.ops.tabletUi.open(); return 1;');
      const pairs = R.ev(`const out = []; for (const c of H.ops.controls.list()) { for (const b of H.ops.tablet.bindingsOf(c.id)) if (H.ops.tablet.authority(c.id, b).ok && !out.some((x) => x[1] === b)) out.push([c.id, b]); } return out;`);
      ok(pairs.length >= 3, 'tablet: editable bindings found: ' + pairs.length);
      const step = Math.max(1, Math.ceil(pairs.length / CAP));
      const troot = R.doc.getElementById('ops-tablet');
      pairs.filter((x, i) => i % step === 0).forEach(([cid, b], i) => {
        R.ev(`H.ops.tabletUi.pick(${JSON.stringify(cid)}); H.ops.tabletUi.edit(${JSON.stringify(b)}); return 1;`);
        let main = troot.querySelector('.tb-prog');
        ok(!!main, `tablet ${b}: Program tab mounts the editor`);
        if (!main) return;
        mutate(main, R.doc); editorRules(main, 'tablet ' + b, { tablet: true }); tabletViews++;
        if (i) return;
        const rev = R.ev(`return H.ops.prog.get(${JSON.stringify(b)}).active.rev;`);
        const ta = main.querySelector('section.pg-src [data-pane] textarea');
        ta.value = ta.value + '\nTHIS IS NOT A STATEMENT ((\n'; ta.dispatch('input');
        main.querySelector('section.pg-act [data-act="save"]').click();
        main = troot.querySelector('.tb-prog');
        mutate(main, R.doc); editorRules(main, `tablet ${b} after invalid save`, { tablet: true, needSave: true });
        const sv = panelOf(main, 'save');
        ok(!!sv && /Program is invalid! Changes not applied\./.test(text(sv)), `tablet ${b}: invalid Save text in Save result (${sv ? text(sv).slice(0, 80) : 'none'})`);
        ok(R.ev(`return H.ops.prog.get(${JSON.stringify(b)}).active.rev;`) === rev, `tablet ${b}: installed revision kept`);
        saves++;
      });
      ok(tabletViews >= 3, 'tablet Program renders: ' + tabletViews);
    }
    // Note: the Ops console inspection view shares the Pick panel and the grid rules.
    for (const t of R.terminals().filter((x) => R.views(x.id).includes('programs'))) {
      const main = R.render(t.id, 'programs');
      mutate(main, R.doc); common(main, t.id + ' programs');
      const pick = panelOf(main, 'pick'), src = panelOf(main, 'src');
      ok(!!pick && !!src && all(main).indexOf(pick) < all(main).indexOf(src), `${t.id} programs: Pick above Source`);
      inspected++;
    }
    console.log(`guided-programs-grid-check: ${views} editor renders, ${tabletViews} tablet Program renders, ${saves} invalid saves, ${runViews} with Latest run, ${inspected} inspection views, ${passes} PASS, ${failed} FAIL, ${((Date.now() - t0) / 1000).toFixed(1)} s${MUT ? ' (mutant ' + MUT + ')' : ''}`);
  } finally { R.close(); }
  for (const f of fails) console.log('FAIL ' + f);
  // Note: a mutant is killed by the first failed grid rule; a clean run under a mutant means it survived.
  if (MUT) { if (failed) killed('programs-grid ' + MUT, fails[0]); survived('programs-grid ' + MUT, passes + ' rules passed'); }
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  // Warning: a crash is never a kill; under a mutant it is a broken mutant.
  if (MUT) broken('programs-grid ' + MUT, e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e);
  console.error(e.stack || e); process.exit(2);
});
