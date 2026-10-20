'use strict';
// Note: C-011 AC-nav-1..5 and C-024 without a browser: dead ids, trail push/back/up, breadcrumb, Traces naming, Continue and resolver coverage (DOM stub, headless simulation).
const assert = require('node:assert/strict');
const { createRenderer } = require('./lib/render-smoke.cjs');
const { withMutantDir, runMutant } = require('./lib/mutate.cjs');
const MUT = process.env.NAV_MUTANT || '';
const ONLY = process.env.NAV_ONLY || '';
const pass = [];
const ok = (cond, label, detail) => { assert.ok(cond, label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 600))); pass.push(label); };
// Note: each mutant is a real source edit in a temporary copy of the product files; the check must fail on it.
const MUTANTS = {
  // Note: one view prints its ids as dead text (the post-render pass skips Traces).
  'dead-id': ['87-ops-ui.js', "else { f(main, t, full); G.linkify(main); }", "else { f(main, t, full); if (k !== 'runs') G.linkify(main); }"],
  // Note: the old phantom push: the trail grows before the target view is known to exist.
  'phantom-push': ['87-ops-ui.js', "    const t = OPS.term.get(ui.open);\n    if (!canView(t, k)) return false;\n    const from = place();", "    const t = OPS.term.get(ui.open);\n    const from = place();\n    trailOf(ui.open).push(from);\n    if (!canView(t, k)) return false;"],
  // Note: Back restores the view but not the selection the player left.
  'no-restore': ['87-ops-ui.js', "    Object.assign(sel, clone(p.sel));\n", "\n"],
  // Note: a resolver with an id whitelist: only scenario controls resolve, a newly registered one does not.
  'whitelist': ['87-ops-ui.js', "    const ctl = OPS.controls && OPS.controls.get ? safe(() => OPS.controls.get(id), null) : null;", "    const ctl = /^(comms|power)\\./.test(id) && OPS.controls && OPS.controls.get ? safe(() => OPS.controls.get(id), null) : null;"],
  // Note: the Continue row is never offered.
  'no-continue': ['87-ops-ui.js', "    if (s && s.id && s.from !== t.id) {", "    if (false) {"],
  // Note: the ops role keeps the old Execution label.
  'execution-label': ['87-ops-ui.js', "ops: [['k', 'cw', 'C&W'], ['t', 'runs', 'TRACES']", "ops: [['k', 'cw', 'C&W'], ['t', 'runs', 'EXECUTION']"],
  // Note: the terminal save route takes a binding again (E-047).
  'save-open': ['87-ops-ui.js', "    if (hint) { const g = P && P.get", "    if (false) { const g = P && P.get"],
  // Note: G22.3 filter gone: unplaced controls stay listed.
  'no-unplaced': ['87-ops-ui.js', "      if (placedRun && PC.unplaced(c.id)) continue;\n", "\n"],
  // Note: a controller rule no terminal lists gets no place at all.
  'host-place': ['87-ops-ui.js', "      if (!r.place && g.host) r.place = 'runs on ' + g.host;\n", "\n"],
  // Note: the typo-report fault: a token links by its shape alone (CL-2 becomes a dead link).
  'shape-only': ['87c-ops-grid.js', "G.isIdToken = (s) => G.isIdShape(s) && !!G.resolves && !!G.resolves(s);", "G.isIdToken = (s) => G.isIdShape(s);"],
  // Note: the typo-report wrap: Work list rows keep the status in the narrow state column.
  'status-squeeze': ['87-ops-ui.js', "opens: true, cls: 'under', onclick:", "opens: true, onclick:"],
};
const SKIP_TAGS = new Set(['BUTTON', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'SCRIPT', 'STYLE']);
// Note: an id is dead when it is printed as text outside a data-ref element; text split by <wbr> is joined first, so a broken-up id is still found.
function deadIds(root, G) {
  const out = [];
  const walk = (e) => {
    if (e.nodeType !== 1) return;
    if (SKIP_TAGS.has(e.tagName) || e.hasAttribute('data-ref') || e.hasAttribute('data-noref') || e.classList.contains('kc')) return;
    let run = '';
    const flush = () => { for (const x of G.idTokens(run)) out.push(x.id); run = ''; };
    for (const c of e.childNodes) {
      if (c.nodeType === 3) run += c.data;
      else if (c.nodeType === 1 && c.tagName === 'WBR') continue;
      else { flush(); walk(c); }
    }
    flush();
  };
  walk(root);
  return out;
}
const VIEWS_AC1 = ['work', 'runs', 'diag', 'readings', 'inspect', 'controls', 'records', 'notices', 'programs', 'editor', 'overview', 'cw', 'stock', 'panel', 'contacts'];
async function settle(R) {
  const auto = () => R.ev(`const O = H.ops; const o = O.op.list((x) => x.device === 'robots.service_unit_a' && x.member === 'replace_module')[0]; return o ? O.op.finished(o) : false;`);
  for (let t = 0; !auto() && t < 4000; t += 30) await R.w.jump(30);
  for (let i = 0; i < 60; i++) { if (R.ev(`const r = H.ops.robots.list().find((x) => x.id === 'robots.service_unit_a'); return !r.move && !r.task && !r.job;`)) break; await R.w.jump(30); }
}
function scanAll(R, G, state) {
  const terms = R.terminals();
  let views = 0, refs = 0;
  const dead = [], badLinks = [];
  for (const t of terms) {
    for (const v of R.views(t.id)) {
      if (!VIEWS_AC1.includes(v)) continue;
      const root = R.render(t.id, v);
      if (!root) continue;
      views++;
      const rs = root.querySelectorAll('[data-ref]');
      refs += rs.length;
      for (const id of deadIds(root, G)) dead.push(`${t.id}/${v}: ${id}`);
      // Note: a link must open something: its id resolves to a known kind at this terminal.
      for (const id of new Set(rs.map((e) => e.getAttribute('data-ref')))) if (R.ev(`return H.ops.ref.resolve(${JSON.stringify(id)}, ${JSON.stringify(t.id)}).kind;`) === 'unknown') badLinks.push(`${t.id}/${v}: ${id}`);
    }
  }
  ok(views >= 40, `AC-nav-1 (${state}): every view of every terminal rendered`, views);
  ok(refs >= 50, `AC-nav-1 (${state}): views print their ids as refs`, refs);
  ok(!dead.length, `AC-nav-1 (${state}): no id-shaped token outside a data-ref element`, dead.slice(0, 12));
  ok(!badLinks.length, `AC-nav-1 (${state}): every link resolves (no dead links; shape alone never links)`, badLinks.slice(0, 12));
  console.log(`AC-nav-1 ${state}: ${views} views, ${refs} refs, ${dead.length} dead, ${badLinks.length} unresolved links`);
}
const tick = () => new Promise((r) => setTimeout(r, 5));
// Note: AC-nav-2..5 on opened consoles (headless shell, DOM stub): trail push, Back, Up, crumbs, failed drill, tab root, Traces naming, Continue.
async function navSuite(R) {
  const E = (src) => R.ev(src);
  const terms = R.terminals();
  const opsT = terms.find((t) => t.role === 'ops' && E(`return H.ops.term.alive(${JSON.stringify(t.id)});`));
  const progT = terms.find((t) => t.id === 'term.robotics.prog') || terms.find((t) => t.role === 'prog');
  ok(!!opsT && !!progT, 'fixture: an ops and a programming console are alive', terms.map((t) => t.id));
  const N = R.w.sandbox.H.ops.ui;
  // Attention: the shared DOM stub has no insertAdjacentElement (soft-key decoration uses it); a local shim keeps opened-console renders fault free.
  const EP = Object.getPrototypeOf(R.doc.createElement('div'));
  if (!EP.insertAdjacentElement) EP.insertAdjacentElement = function (where, n) { const p = this.parentNode; if (!p) return null; const sib = p.childNodes; const i = sib.indexOf(this); if (where === 'beforebegin') p.insertBefore(n, this); else if (where === 'afterend') p.insertBefore(n, sib[i + 1] || null); else if (where === 'afterbegin') this.insertBefore(n, this.childNodes[0] || null); else this.appendChild(n); return n; };
  const faults = [];
  const H0 = R.w.sandbox.H, err0 = H0.error;
  H0.error = (...a) => { faults.push(a.map(String).join(' ').slice(0, 200)); return err0.apply(H0, a); };
  ok(N.open(opsT.id), 'AC-nav-2: ops console opens', opsT.id);
  N.setView('work');
  ok(N.view() === 'work' && N.nav.trail().length === 0, 'AC-nav-2: tab switch starts with an empty trail', N.nav.trail());
  // ---- a ref click pushes one entry; Back restores view, selection and scroll.
  const sel0 = N.sel(opsT.id);
  sel0.navProbe = { a: 1, b: ['x'] };
  N.nav.main().scrollTop = 37;
  const ref = N.nav.main().querySelector('[data-ref]');
  ok(!!ref, 'AC-nav-2: the Work view prints a ref');
  const refId = ref.getAttribute('data-ref');
  ref.click();
  await tick();
  ok(N.nav.trail().length === 1, 'AC-nav-2: a ref click pushes one trail entry', { refId, trail: N.nav.trail(), view: N.view() });
  ok(E('return H.ops.ctx.subject && H.ops.ctx.subject.id;') === refId, 'AC-nav-5: the followed id becomes the subject', refId);
  ok(N.softKeys().some((k) => k.k === 'u' && k.label === 'UP'), 'AC-nav-2: soft key U UP while the trail is non-empty', N.softKeys().map((k) => k.k + ':' + k.label));
  const cr1 = N.nav.crumbs();
  ok(/‹ Back/.test(cr1) && cr1.includes(N.nav.trail()[0]), 'AC-nav-3: crumb row shows ‹ Back and the Work entry', cr1);
  sel0.navProbe = 'changed';
  ok(N.nav.back() && N.view() === 'work' && N.nav.trail().length === 0, 'AC-nav-2: Back returns to Work and pops the trail', { view: N.view(), trail: N.nav.trail() });
  await tick();
  const sel1 = N.sel(opsT.id);
  ok(sel1.navProbe && sel1.navProbe.a === 1 && sel1.navProbe.b[0] === 'x', 'AC-nav-2: Back restores the selection the player left', sel1.navProbe);
  ok(N.nav.main().scrollTop === 37, 'AC-nav-2: Back restores the scroll position', N.nav.main().scrollTop);
  ok(!N.softKeys().some((k) => k.k === 'u'), 'AC-nav-2: no UP soft key on an empty trail');
  // ---- a failed drill pushes nothing.
  ok(N.nav.drill('no_such_view') === false && N.nav.trail().length === 0 && N.view() === 'work', 'AC-nav-2: a drill to a missing view pushes nothing', N.nav.trail());
  ok(N.nav.drill('editor') === false && N.nav.trail().length === 0, 'AC-nav-2: a drill to a view this role lacks pushes nothing', N.nav.trail());
  // ---- four drills: crumbs collapse, a crumb jumps back, Up returns to the root.
  const ids = ['comms.receiver_b.repair_button', 'bind.receiver_b_repair_button', 'replace_service_link', 'robots.service_unit_a'];
  for (const id of ids) ok(N.nav.go(id), 'AC-nav-2: ' + id + ' opens a place', N.view());
  ok(N.nav.trail().length === 4, 'AC-nav-2: four drills, four trail entries', N.nav.trail());
  const cr4 = N.nav.crumbs();
  ok(cr4.includes('…') && cr4.includes(N.nav.trail()[0]) && cr4.includes(N.nav.trail()[3]) && !cr4.includes(N.nav.trail()[1] + '›'), 'AC-nav-3: a long trail collapses to first, …, last', cr4);
  ok(N.nav.to(1) && N.nav.trail().length === 1, 'AC-nav-3: a crumb returns to its entry and drops the rest', N.nav.trail());
  N.nav.go(ids[2]); N.nav.go(ids[3]);
  ok(N.nav.up() && N.view() === 'work' && N.nav.trail().length === 0, 'AC-nav-2: Up returns to the trail root', { view: N.view(), trail: N.nav.trail() });
  N.nav.go(ids[0]);
  N.setView('diag');
  ok(N.view() === 'diag' && N.nav.trail().length === 0, 'AC-nav-2: a tab switch is a new root and clears the trail', N.nav.trail());
  // ---- an unknown id still opens a place (the reference card).
  ok(N.nav.go('zz.no_such.thing_q') && N.view() === 'ref' && /Reference/.test(N.nav.main().textContent), 'C-024: an unknown id opens the reference card, not a dead end', N.view());
  N.nav.back();
  // ---- AC-nav-4: Traces naming on every role that has the runs view.
  for (const t of terms) {
    if (!R.views(t.id).includes('runs') || !E(`return H.ops.term.alive(${JSON.stringify(t.id)});`)) continue;
    N.open(t.id);
    N.setView(t.role === 'prog' ? 'editor' : 'work');
    const nt = N.nav.navText();
    ok(/Traces/.test(nt) && !/Execution/.test(nt), 'AC-nav-4: ' + t.id + ' names the runs view Traces', nt.slice(0, 200));
    if (t.role === 'ops' || t.role === 'altops') ok(N.softKeys().some((k) => k.label === 'TRACES') && !N.softKeys().some((k) => /EXECUTION/.test(k.label)), 'AC-nav-4: ' + t.id + ' soft key TRACES', N.softKeys().map((k) => k.label));
  }
  // ---- AC-nav-5: a subject followed at the ops console is offered as Continue at the programming terminal.
  N.open(opsT.id);
  N.setView('work');
  N.nav.go('comms.receiver_b.repair_button');
  N.close();
  N.open(progT.id);
  N.setView('work');
  const crc = N.nav.crumbs();
  ok(/^Continue: .+ ›$/.test(crc.trim()), 'AC-nav-5: Continue row offered at another console', crc);
  const cont = N.nav.crumbRow().querySelector('[data-fk="nav-continue"]');
  cont.click();
  ok(N.view() === 'controls' && N.nav.trail().length === 1 && N.sel(progT.id).ctl === 'comms.receiver_b.repair_button', 'AC-nav-5: Continue drills to the subject here', { view: N.view(), trail: N.nav.trail() });
  N.nav.back();
  ok(!/Continue/.test(N.nav.crumbs()) || E('return H.ops.ctx.subject.from;') !== progT.id, 'AC-nav-5: Continue is only offered away from the console that set the subject');
  N.close();
  H0.error = err0;
  ok(!faults.length, 'AC-nav: opened-console renders raise no view fault', faults.slice(0, 4));
}
// Note: C-011 class fix (typo report): an id-shaped product name no registry knows (CL-2, a link module) stays text, also inside Store records.
function shapeSuite(R) {
  const G = R.ev('return H.ops.grid;');
  ok(G.isIdShape('CL-2') && !G.isIdToken('CL-2'), 'shape: CL-2 has an id shape but is not a link (no registry knows it)', R.ev(`return H.ops.ref.resolve('CL-2', 'term.stores').kind;`));
  ok(!G.isIdToken('zz.no_such.thing_q') && !G.isIdToken('NOPE-77'), 'shape: unknown dotted and run-shaped tokens are text');
  const run = R.ev('const r = H.ops.runs.list({ limit: 5 })[0]; return r ? r.id : null;');
  ok(!run || G.isIdToken(run), 'shape: a stored run id is a link', run);
  ok(G.isIdToken('comms.receiver_b.repair_button') && G.isIdToken('replace_service_link'), 'shape: a control id and a program name are links');
  ok(R.ev(`const b = H.ops.grid.ref('CL-2'); return !b.hasAttribute('data-ref');`), 'shape: G.ref of an unknown id prints text, not a dead link');
  let seen = 0;
  for (const t of R.terminals()) for (const v of R.views(t.id)) {
    if (!['records', 'stock', 'notices'].includes(v)) continue;
    const root = R.render(t.id, v);
    if (!root || !/\bCL-2\b/.test(root.textContent)) continue;
    seen++;
    ok(!root.querySelectorAll('[data-ref]').some((e) => e.getAttribute('data-ref') === 'CL-2'), `shape: ${t.id}/${v} prints CL-2 as text`);
  }
  console.log(`shape: CL-2 printed in ${seen} record/stock view(s), never linked`);
}
// Note: C-024: every registered control, equipment and program id resolves to a place, also a control registered after start-up.
function resolverSuite(R) {
  const bad = R.ev(`const O = H.ops, out = [], noPlace = [], ids = new Set();
    for (const d of O.equip.list()) ids.add(d.id);
    for (const p of O.prog.list()) ids.add(p.id);
    for (const t of O.term.list()) ids.add(t.id);
    let n = 0;
    for (const id of ids) { n++; const r = O.ref.resolve(id, 'term.ops.main'), q = O.ref.resolve(id, 'term.robotics.prog'); if (!r || r.kind === 'unknown' || q.kind !== r.kind || !(r.here.length || (r.heldAt || []).length || r.place)) out.push(id + ':' + (r && r.kind) + '/' + (q && q.kind)); else if (!r.here.length && !q.here.length) noPlace.push(id + ':' + r.kind); }
    return { n, out, noPlace };`);
  ok(bad.n > 100, 'C-024: resolver sweep covers the registries', bad.n);
  ok(!bad.out.length, 'C-024: every registered id resolves to a known kind with a place or held-at row', bad.out.slice(0, 12));
  console.log(`C-024: ${bad.n} ids; ${bad.noPlace.length} open only on the reference card at ops main and robotics prog` + (bad.noPlace.length ? ': ' + bad.noPlace.slice(0, 8).join(', ') : ''));
  const late = R.ev(`const O = H.ops; O.controls.add({ id: 'test.nav_probe.late_button', kind: 'button', label: 'Late probe', subsystem: 'comms', room: 'Comms' });
    const r = O.ref.resolve('test.nav_probe.late_button', 'term.ops.main'); return { kind: r.kind, here: r.here.map((h) => h.view) };`);
  ok(late.kind === 'control', 'C-024: a control registered at runtime resolves as a control', late);
  // ---- consoles.save refuses a binding with the tablet hint (E-047/E-048).
  const sv = R.ev(`const O = H.ops, B = 'bind.receiver_b_repair_button', g = O.prog.get(B); const rev = g.active.rev; const r = O.consoles.save(B, g.active.text, 'term.robotics.prog'); return { r, rev, after: O.prog.get(B).active.rev, hint: O.tablet.editHint(B) };`);
  ok(sv.r.ok === false && sv.after === sv.rev && sv.r.note === sv.hint && /^Edit on Ops tablet \(Q\) at /.test(sv.hint), 'E-047: terminal save refuses a binding with the tablet hint', sv.r);
  const sp = R.ev(`const O = H.ops, P = 'replace_service_link', g = O.prog.get(P); const r = O.consoles.save(P, g.active.text, 'term.robotics.prog'); return { ok: r.ok, check: r.check };`);
  ok(sp.check !== 'tablet', 'E-047: terminal save still serves procedures', sp);
}
// Note: G22.3: once placement ran, a control whose panel was not placed leaves no Controls entry.
function unplacedSuite(R, G) {
  const t = R.terminals().find((x) => x.id === 'term.robotics.prog');
  const id = 'comms.receiver_b.repair_button';
  const has = () => { R.ev(`const s = H.ops.ui.sel(${JSON.stringify(t.id)}); s.cf = ${JSON.stringify(id)}; s.cfold = true; delete s.ctl; return 1;`); const root = R.render(t.id, 'controls'); return [...root.querySelectorAll('[data-ref]')].some((e) => e.getAttribute('data-ref') === id) || root.textContent.includes(id); };
  ok(has(), 'G22.3 fixture: the control is listed before placement (headless registry)');
  R.ev(`const PC = H.ops.panelControls; globalThis.__pcSave = { st: PC.stations, un: PC.unplaced }; PC.stations = () => [{ id: 'st.fake', placed: true, controls: [] }]; PC.unplaced = (x) => x === ${JSON.stringify(id)}; return 1;`);
  try { ok(!has(), 'G22.3: an unplaced control leaves no Controls entry once placement ran'); }
  finally { R.ev('const PC = H.ops.panelControls; PC.stations = __pcSave.st; PC.unplaced = __pcSave.un; return 1;'); }
  ok(has(), 'G22.3: restoring placement brings the entry back');
}
// Note: E-045 scripted walk on the dead-end fixture: from the robotics Work card follow only rendered links to the CLOSE control record, then Back.
async function walkSuite(R) {
  const N = R.w.sandbox.H.ops.ui, T = 'term.robotics.prog';
  N.open(T); N.setView('work');
  const before = JSON.stringify(N.sel(T));
  const next = N.nav.main().querySelector('[data-next]');
  ok(!!next && /CLOSE/.test(next.textContent), 'walk: the blocked Work card has a Next line naming CLOSE', next && next.textContent);
  let acts = 0, at = null;
  const isClose = (id) => R.ev(`const r = H.ops.ref.resolve(${JSON.stringify(id)}, ${JSON.stringify(T)}); return r.kind === 'control' && /close/i.test(r.id + ' ' + r.label) && /cb\.s4\.hull/.test(r.id);`);
  for (let hop = 0; hop < 5 && !at; hop++) {
    const refs = [...N.nav.main().querySelectorAll('[data-ref]')];
    const hit = refs.find((e) => isClose(e.getAttribute('data-ref'))) || refs.find((e) => /cb\.s4\.hull/.test(e.getAttribute('data-ref')));
    if (!hit) break;
    hit.click(); acts++;
    await tick();
    if (N.view() === 'controls' && /cb\.s4\.hull/.test(String(N.sel(T).ctl || '')) && /close/i.test(String(N.sel(T).ctl))) at = N.sel(T).ctl;
  }
  ok(!!at && acts <= 5, 'walk: the CLOSE control record is reached in <= 5 link activations', { at, acts, view: N.view() });
  console.log(`walk: ${acts} link activation(s) from the Work card to ${at}`);
  ok(N.nav.main().textContent.includes('SWITCHGEAR') || /Place/.test(N.nav.main().textContent), 'walk: the control record names its place', N.nav.main().textContent.slice(0, 200));
  while (N.nav.back()) await tick();
  ok(N.view() === 'work' && JSON.stringify(N.sel(T)) === before, 'walk: Back returns to the same Work selection', { view: N.view(), sel: JSON.stringify(N.sel(T)).slice(0, 200) });
  N.close();
}
// Note: typo report: a long Work status must not wrap in the 176 px state column; every Work list row puts its status under the label (row class under, two tracks).
function statusSuite(R) {
  const css = R.ev('return H.ops.grid.css || null;') || require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../public/endurance/js/87c-ops-grid.js'), 'utf8');
  const rule = /\.og-row\.under\s*\{\s*grid-template-columns:\s*var\(--c1\)\s+minmax\(0,\s*1fr\);\s*\}\s*\.og-row\.under\s*>\s*\.trail\s*\{[^}]*grid-column:\s*2/.test(css);
  ok(rule, 'status: .og-row.under has two tracks and puts the state cell under the body');
  const root = R.render('term.robotics.prog', 'work');
  const rows = root.querySelectorAll('.og-row[data-item]').filter((r) => String(r.getAttribute('data-k') || '').startsWith('work:'));
  ok(rows.length > 0 && rows.every((r) => r.classList.contains('under')), 'status: every Work list row carries the under class', rows.length);
  const long = rows.map((r) => (r.querySelector('.trail') || { textContent: '' }).textContent).filter((x) => x.length > 22);
  console.log(`status: ${rows.length} Work list rows, ${long.length} with a status longer than the state column`);
}
async function run(directory) {
  const R = await createRenderer({ directory });
  const G = R.ev('return H.ops.grid;');
  try {
    // ---- AC-nav-1, fresh state (after the opening, a REPAIR press and work in progress).
    await R.w.jump(301);
    if (!ONLY || ONLY === 'dead') scanAll(R, G, 'fresh');
    if (!ONLY || ONLY === 'nav') await navSuite(R);
    if (!ONLY || ONLY === 'nav') shapeSuite(R);
    if (!ONLY || ONLY === 'nav') resolverSuite(R);
    if (!ONLY || ONLY === 'nav') unplacedSuite(R, G);
    // ---- the dead-end fixture state (design-ui 7.C-003.4): spare fixed, REPAIR pressed, breaker tripped, +700 s.
    await settle(R);
    const saved = R.ev(`const O = H.ops, B = 'bind.receiver_b_repair_button'; const g = O.prog.get(B); return O.prog.save(B, g.active.text.split('stores.locker_a.link_03').join('stores.service_link_module_b'), 'term.robotics.prog').ok;`);
    ok(saved, 'fixture: binding saved through the core (model-side fixture step)');
    R.ev(`H.ops.controls.press('comms.receiver_b.repair_button', { by: 'fixture' }, { hold: false }); return 1;`);
    await R.w.jump(700);
    if (!ONLY || ONLY === 'dead') scanAll(R, G, 'dead-end');
    if (!ONLY || ONLY === 'nav') await walkSuite(R);
    if (!ONLY || ONLY === 'nav') statusSuite(R);
    console.log(`guided-nav-check OK: ${pass.length} assertions`);
  } finally { R.close(); }
}
(async () => {
  if (MUT) {
    await runMutant(MUT, Object.keys(MUTANTS), async () => {
      try { await withMutantDir({ edits: [MUTANTS[MUT]], prefix: 'nav-mut' }, run); } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: e.message }; throw e; }
      return { failed: 0 };
    });
    return;
  }
  await run();
})().then(() => process.exit(0), (e) => { console.error('guided-nav-check FAILED\n - ' + (e && e.stack || e)); process.exit(1); });
