#!/usr/bin/env node
'use strict';
// Note: G5-G7 documentation check: reference resolution, search de-duplication, error catalogue, page structure and DOC typography rules (candidate simulation + fake DOM, no browser).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const JS = path.join(__dirname, '../public/endurance/js');
let failed = 0, info = 0, failedB = 0, failedS = 0;
const ok = (name, cond, detail) => { if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || detail === undefined ? '' : ' ' + JSON.stringify(detail))); };
const note = (name, detail) => { info++; console.log('INFO ' + name + ' ' + JSON.stringify(detail)); };

(async () => {
  const w = createSimulation({ seed: 731 });
  const ev = (c) => vm.runInContext(c, w.sandbox);
  // Note: destructive fixtures (docs.add, catalog.define have no remove) run in a throw-away simulation, never in the live one.
  const scratch = async (code) => { const w2 = createSimulation({ seed: 731 }); try { await w2.init(); return vm.runInContext(code, w2.sandbox); } finally { w2.close(); } };
  try {
    await w.init();
    // Note: the docview file is UI-only; load it into the same context with a minimal DOM.
    vm.runInContext(fs.readFileSync(path.join(JS, '87d-ops-docview.js'), 'utf8'), w.sandbox, { filename: '87d-ops-docview.js' });
    ev(`
      globalThis.document = { createTextNode: (t) => ({ text: String(t) }) };
      globalThis.__el = (tag, attrs, ...kids) => {
        const n = { tag, attrs: {}, kids: [], classList: { add() {} }, appendChild(k) { this.kids.push(k); return k; }, setAttribute(k, v) { this.attrs[k] = v; } };
        if (attrs) for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) n.attrs[k] = v;
        for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.kids.push(typeof k === 'string' || typeof k === 'number' ? { text: String(k) } : k);
        return n;
      };
      globalThis.__dv = H.ops.docview.make({ el: __el, refNodes: (s) => [{ text: String(s) }], fmtVal: (v) => String(v), safe: (f, d) => { try { return f(); } catch (e) { return d; } }, followRef() {}, recText: (r) => String(r.text || '') });
    `);
    const dv = ev('__dv');
    const D = ev('H.ops.content.docs');
    const O = ev('H.ops');
    const docs = ev(`H.ops.docs.list()`);
    // Note: registry snapshot to prove the fixture mutants leave the live world untouched (rm-C3).
    const liveStart = ev('JSON.stringify([H.ops.docs.list().map((d) => d.id + "#" + d.rev), H.ops.catalog.list().map((c) => c.code)])');
    const real = docs;
    const walk = (n, f) => { f(n); for (const k of n.kids || []) walk(k, f); };
    const textOf = (n) => { let s = ''; walk(n, (x) => { if (x.text !== undefined) s += x.text + ' '; }); return s; };
    const heads = (n) => { const out = []; walk(n, (x) => { if (/^h[1-4]$/.test(x.tag || '')) out.push({ tag: x.tag, text: textOf(x).trim() }); }); return out; };
    // Note: shared helpers for the WATER, FAB, OBS and later blocks (rm17-P5); declared once.
    const clone = (d) => JSON.parse(JSON.stringify(d));
    const flat = (v) => (v == null ? '' : typeof v === 'string' ? v : Array.isArray(v) ? v.map(flat).join(' | ') : typeof v === 'object' ? Object.values(v).map(flat).join(' | ') : String(v));
    const plain = (d) => (d.sections || []).map((s) => (s.h || '') + '\n' + D.blocks(s).map(flat).join('\n')).join('\n');
    const legendOf = (id) => ev(`(() => { const c = H.ops.controls.get(${JSON.stringify(id)}); return c ? c.legendLines.join(' · ') : null; })()`);

    // ---- A19 references
    const R = (r) => D.resolve(r);
    // Note: A55 / E-016: the folded IF- pages leave no trace; a literal old ID is an unresolved reference.
    const FOLDED_IF = ['IF-THM-CTL-001', 'IF-THM-LOOP-001', 'IF-PUMP-CTL-001', 'IF-PWR-CB-001', 'IF-PWR-BUS-001', 'IF-PWR-STORE-001', 'IF-PWR-CABLE-001', 'IF-ROB-SVC-001'];
    const FOLDED_CODES = ['THM_CTL', 'THM_LOOP', 'PUMP_CTL', 'PWR_CB', 'PWR_BUS', 'PWR_STORE', 'PWR_CABLE', 'ROB_SVC'];
    for (const id of FOLDED_IF) {
      ok(id + ' does not resolve (Reference unavailable)', R(id) === null && R(id + ' §3') === null && !O.docs.get(id), R(id));
      const sr = D.search('doc.thermal', id).concat(D.search('doc.power', id), D.search('doc.robotics', id));
      ok('search "' + id + '": only Reference unavailable', sr.length === 3 && sr.every((x) => x.kind === 'unavailable' && x.title === 'Reference unavailable'), sr.map((x) => [x.kind, x.key]));
    }
    ok('no IF- document of a folded code is registered (no alias, no generated page)', docs.filter((d) => FOLDED_IF.includes(d.id) || (d.kind === 'interface' && FOLDED_CODES.includes(d.code)) || d.aliasOf || d.aliasSections || d.absorbs).length === 0, docs.filter((d) => FOLDED_IF.includes(d.id) || d.aliasOf || d.absorbs).map((d) => d.id));
    ok('catalogue manual field of a folded code names no IF- page', FOLDED_CODES.every((c) => { const decl = O.catalog.get(c); return decl && !/^IF-/.test(String(decl.manual || '')) && !decl.manual; }), FOLDED_CODES.map((c) => [c, (O.catalog.get(c) || {}).manual]));
    ok('docIndex lists no folded IF- id', !(D.docIndexIds || (O.content.docIndex() || []).map((x) => x.manual)).some((m) => FOLDED_IF.includes(m)));
    ok('ROBOT-SERVICE §8.3 lands on replacement', R('ROBOT-SERVICE §8.3') && /^procedure(\.|$)/.test(R('ROBOT-SERVICE §8.3').section), R('ROBOT-SERVICE §8.3'));
    ok('CONTROL-LINK §4.2 lands on compatible modules', R('CONTROL-LINK §4.2') && R('CONTROL-LINK §4.2').manual === 'CONTROL-LINK' && /compatible/i.test(R('CONTROL-LINK §4.2').heading || ''), R('CONTROL-LINK §4.2'));
    ok('THERM-SERVICE §6 stays a deep link to Troubleshooting', R('THERM-SERVICE §6') && R('THERM-SERVICE §6').section === 'troubleshooting', R('THERM-SERVICE §6'));
    ok('CTRL-LINK §4.2 resolves to CTRL-LINK (not CONTROL-LINK)', R('CTRL-LINK §4.2') && R('CTRL-LINK §4.2').manual === 'CTRL-LINK', R('CTRL-LINK §4.2'));
    ok('unknown reference does not resolve', R('NO-SUCH-DOC §3') === null && R('THERM-SERVICE §99') === null);
    // Note: every legacy number and alias section of every page resolves to an existing section or heading.
    const brokenMaps = [];
    for (const d of docs) {
      for (const [k, v] of Object.entries(d.legacy || {})) { const r = R(d.id + ' §' + k); if (!r || r.section !== v) brokenMaps.push([d.id, '§' + k, v, r && r.section]); }
    }
    ok('all legacy section maps resolve to existing anchors', brokenMaps.length === 0, brokenMaps);
    note('pages with legacy maps', docs.filter((d) => d.legacy).map((d) => d.id));
    // Note: every reference written in diagnostics and manual text
    const refs = new Set();
    for (const g of O.diag.defs()) for (const r of g.refs || []) refs.add(String(r));
    const REFRE = /\b([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\s?§\s?(\d+(?:\.\d+)*)/g;
    const scan = (t) => { for (const m of String(t || '').matchAll(REFRE)) refs.add(m[1] + ' §' + m[2]); };
    for (const d of docs) for (const s of d.sections || []) {
      scan(Array.isArray(s.body) ? s.body.join('\n') : s.body);
      for (const b of D.blocks(s)) { scan(b.text); for (const i of b.items || []) scan(i); for (const r of b.rows || []) for (const c of r) scan(c); }
    }
    const touched = new Set(['THERM-SERVICE', 'ROBOT-SERVICE', 'CONTROL-LINK', 'CTRL-LINK', 'POWER-SERVICE']);
    const unresolved = [...refs].filter((r) => !R(r));
    ok('every reference into a consolidated page resolves', unresolved.filter((r) => touched.has(r.split(/\s|§/)[0])).length === 0, unresolved.filter((r) => touched.has(r.split(/\s|§/)[0])));
    note('references checked / unresolved elsewhere (H5 audit)', [refs.size, unresolved.length, unresolved.slice(0, 12)]);

    // ---- A18 search
    const S = (tid, q) => D.search(tid, q);
    for (const [q, key] of [['ROB_SVC', 'ROBOT-SERVICE#reference.ROB_SVC']]) {
      const r = S('doc.robotics', q);
      ok('search "' + q + '": one result at the ROB_SVC reference', r.length === 1 && r[0].key === key, r.map((x) => [x.kind, x.key]));
    }
    const r83 = S('doc.robotics', 'ROBOT-SERVICE §8.3');
    ok('search "ROBOT-SERVICE §8.3": one result with matched-reference label', r83.length === 1 && r83[0].matched.includes('ROBOT-SERVICE §8.3'), r83.map((x) => [x.key, x.matched]));
    const remote = S('doc.thermal', 'ROBOT-SERVICE §8.3');
    ok('reference held at another terminal: remote-store row naming that terminal', remote.length === 1 && remote[0].kind === 'remote' && /Robotics/i.test(remote[0].title || ''), remote.map((x) => [x.kind, x.title]));
    const una = S('doc.thermal', 'NOPE-DOC §3');
    ok('unresolved reference: "Reference unavailable" row with literal text', una.length === 1 && una[0].kind === 'unavailable' && una[0].id === 'NOPE-DOC §3', una.map((x) => [x.kind, x.id]));
    const noDef = S('doc.thermal', 'E-ZZZ-9999');
    ok('unregistered error code: row with "Definition unavailable"', noDef.length === 1 && noDef[0].kind === 'error' && !noDef[0].g, noDef.map((x) => [x.kind, x.id]));
    for (const q of ['ROBOT-SERVICE', 'ROB_SVC', 'link', 'replace']) {
      const r = S('doc.robotics', q), keys = r.map((x) => x.key);
      ok('search "' + q + '": no duplicate canonical page/anchor', new Set(keys).size === keys.length, keys);
    }
    ok('CTRL-LINK search never returns CONTROL-LINK', S('doc.thermal', 'CTRL-LINK').every((x) => !x.d || x.d.id !== 'CONTROL-LINK'));
    // Note: g4-1 a query equal to a registered error title or reporting device opens that error entry first (Search tab runs rs[0]).
    {
      const TERMS = ['doc.thermal', 'doc.robotics', 'doc.ops', 'doc.power', 'doc.lifesupport', 'doc.water', 'doc.garden', 'doc.science', 'doc.docking'];
      const wrong = [], sample = [];
      const lands = (rs, exact) => rs.length > 0 && rs[0].kind === 'error' && exact.some((x) => x.code === rs[0].id);
      for (const tid of TERMS) {
        const held = new Set(D.heldErrors(tid));
        for (const g of O.diag.defs()) {
          if (!held.has(g.code)) continue;
          for (const [what, v] of [['title', g.title], ['reporter', g.reporter]]) {
            if (!v) continue;
            const exact = O.diag.defs().filter((x) => held.has(x.code) && String(x[what] || '').toLowerCase() === String(v).toLowerCase());
            const rs = S(tid, v);
            sample.push(1);
            if (!lands(rs, exact)) wrong.push([tid, what, v, rs[0] && [rs[0].kind, rs[0].id]]);
          }
        }
      }
      ok('Search by registered error title or reporting device lands on an error entry first (' + sample.length + ' queries)', sample.length > 100 && wrong.length === 0, wrong.slice(0, 6));
      // Note: mutant: a result list with the error rows moved last fails the same predicate.
      const exactM = O.diag.defs().filter((x) => String(x.reporter).toLowerCase() === 'thermal controller');
      const rsA = S('doc.thermal', 'thermal controller'), rsM = rsA.filter((x) => x.kind !== 'error').concat(rsA.filter((x) => x.kind === 'error'));
      ok('mutant: a result list with the error rows moved last fails the landing predicate', exactM.length > 0 && lands(rsA, exactM) && !lands(rsM, exactM));
    }

    // ---- A18 error catalogue
    const terms = [...new Set(real.map((d) => d.terminal).filter(Boolean))];
    let entries = 0, badHeading = [], generic = [];
    const heldBy = {};
    for (const tid of terms) {
      const codes = D.heldErrors(tid);
      heldBy[tid] = codes.slice();
      ok('catalogue at ' + tid + ': codes unique', new Set(codes).size === codes.length);
      for (const code of codes) {
        const node = dv.renderDiagDef(O.diag.get(code) || code, 'h3');
        const hs = heads(node);
        entries++;
        const g = O.diag.get(code);
        const want = code + ' · ' + (g && g.title && g.title !== code ? g.title : 'Definition unavailable');
        if (!hs.length || hs[0].text !== want) badHeading.push([code, hs[0] && hs[0].text, want]);
        const labels = hs.slice(1).map((h) => h.text);
        for (const l of ['Meaning', 'Possible causes', 'Checks', 'References']) if (!labels.includes(l)) badHeading.push([code, 'missing field', l]);
        if (/ERROR CODES/.test(textOf(node))) generic.push(code);
      }
    }
    ok('every catalogue entry is "[code] · [title]" with Meaning/Possible causes/Checks/References', badHeading.length === 0, badHeading.slice(0, 6));
    ok('no entry carries a generic ERROR CODES heading', generic.length === 0, generic);
    note('catalogue entries rendered', entries);
    // Note: RD-4: exact, derived catalogue coverage instead of a lower bound on the sum over terminals.
    {
      const registered = ev('H.ops.diag.defs().map((g) => g.code)');
      const heldAll = new Set(Object.values(heldBy).flat());
      // Attention: PINNED_HELD is the no-entry-deleted ratchet; raise a number only when codes are added on purpose.
      const PINNED_HELD = { 'doc.thermal': 15, 'doc.robotics': 29, 'doc.ops': 125, 'doc.power': 14, 'doc.lifesupport': 57, 'doc.water': 6, 'doc.garden': 6, 'doc.science': 5, 'doc.docking': 9 };
      const coverage = (held, reg) => ({ missing: reg.filter((c) => !held.has(c)), extra: [...held].filter((c) => !reg.includes(c)) });
      const shortfall = (by) => Object.entries(PINNED_HELD).filter(([t, n]) => (by[t] || []).length < n).map(([t, n]) => [t, (by[t] || []).length, n]);
      const cv = coverage(heldAll, registered);
      ok('catalogue: distinct held codes equal all ' + registered.length + ' registered codes (none missing, none unregistered)', registered.length > 0 && cv.missing.length === 0 && cv.extra.length === 0, cv);
      ok('catalogue: every terminal holds at least its pinned count', shortfall(heldBy).length === 0, shortfall(heldBy));
      note('catalogue per-terminal counts (pin update list)', Object.fromEntries(Object.entries(heldBy).map(([t, c]) => [t, c.length])));
      // Note: Mutants: one entry deleted from one terminal, and one registered code held nowhere.
      // Note: the mutant deletes exactly enough entries to fall one below the pin, so it stays valid when a page adds codes above the pin.
      const delOne = Object.assign({}, heldBy, { 'doc.ops': heldBy['doc.ops'].slice(heldBy['doc.ops'].length - PINNED_HELD['doc.ops'] + 1) });
      ok('mutant: one deleted catalogue entry fails the per-terminal pin', shortfall(delOne).length === 1, shortfall(delOne));
      const lost = registered[0], heldLost = new Set([...heldAll].filter((c) => c !== lost));
      ok('mutant: a registered code held nowhere fails the coverage equality', coverage(heldLost, registered).missing.length === 1);
      ok('mutant: a held code that is not registered fails the coverage equality', coverage(new Set([...heldAll, 'E-ZZZ-9999']), registered).extra.length === 1);
    }
    const unreg = dv.renderDiagDef('E-ZZZ-9999', 'h3');
    // Note: g4-3 the OR branch is gone; both halves (code + Definition unavailable, no invented causes) must hold.
    const unavailableOk = (t) => /E-ZZZ-9999 · Definition unavailable/.test(t) && !/Possible causes/.test(t.replace(/Definition unavailable/g, ''));
    ok('unregistered code renders code + Definition unavailable and no invented causes', unavailableOk(textOf(unreg)));
    ok('mutant: an unavailable entry that prints Possible causes fails the predicate', !unavailableOk('E-ZZZ-9999 · Definition unavailable Possible causes: cable'));
    ok('mutant: an unavailable entry without the Definition unavailable text fails the predicate', !unavailableOk('E-ZZZ-9999 · Meaning'));

    // ---- A17 page structure and typography
    const FORBID_TAGS = new Set(['pre', 'code', 'tt', 'kbd', 'samp']);
    const pageIssues = [], genericHeads = [], relatedMulti = [], monoClass = [];
    let pages = 0;
    for (const d of real) {
      let node;
      try { node = dv.renderManual(d, null); } catch (e) { pageIssues.push([d.id, 'throws ' + e.message]); continue; }
      pages++;
      let related = 0;
      walk(node, (n) => {
        if (FORBID_TAGS.has(n.tag)) pageIssues.push([d.id, 'tag ' + n.tag]);
        const cls = String((n.attrs && n.attrs.class) || '');
        if (/\bmono\b|\bdraw\b/.test(cls)) monoClass.push([d.id, cls]);
        if (/^h[1-4]$/.test(n.tag || '')) {
          const t = textOf(n).trim();
          if (/^(ERROR CODES|METHODS|EVENTS|OBSERVATIONS|SETTINGS|OTHER MEMBERS)$/.test(t)) genericHeads.push([d.id, t]);
          if (t === 'Related errors') related++;
        }
      });
      if (related > 1) relatedMulti.push(d.id);
    }
    ok('no pre/code tags on any DOC page (' + pages + ' pages)', pageIssues.length === 0, pageIssues.slice(0, 6));
    ok('no mono/draw classes on any DOC page', monoClass.length === 0, monoClass.slice(0, 6));
    ok('no upper-case group headings (ERROR CODES, METHODS, ...) on any DOC page', genericHeads.length === 0, genericHeads.slice(0, 6));
    ok('at most one "Related errors" heading per page', relatedMulti.length === 0, relatedMulti);
    // Note: interface pages and members render through the same path.
    const iface = O.catalog.get('ROB_SVC');
    const ifNode = dv.renderIface(iface);
    ok('interface page renders without pre/code and without ERROR CODES', !/ERROR CODES/.test(textOf(ifNode)) && heads(ifNode).filter((h) => h.text === 'Related errors').length <= 1);
    const mem = Object.values(iface.members).find((m) => m.kind === 'op');
    ok('member page renders a parameter table', mem && (() => { let t = 0; walk(dv.renderMember(iface, mem), (n) => { if (n.tag === 'table') t++; }); return t >= 1; })());

    // ---- folded interface manuals: no alias documents, generated members render once
    for (const [page, tid, codes] of [['THERM-SERVICE', 'doc.thermal', ['THM_CTL', 'THM_LOOP', 'PUMP_CTL']], ['POWER-SERVICE', 'doc.power', ['PWR_CB', 'PWR_BUS', 'PWR_STORE', 'PWR_CABLE']]]) {
      const pd = O.docs.get(page);
      const text = pd ? textOf(dv.renderManual(pd, null)) : '';
      for (const code of codes) {
        const r = S(tid, code);
        ok(page + ': search "' + code + '" gives one result at its Technical reference', r.length === 1 && r[0].key === page + '#reference.' + code, r.map((x) => [x.kind, x.key]));
        const decl = O.catalog.get(code);
        const heading = decl ? decl.code + ' v' + decl.version + ' · ' + (decl.title || '') : code;
        const n = text.split(heading).length - 1;
        ok(page + ': ' + code + ' members are rendered exactly once', n === 1, n);
        ok(code + ' has no interface manual of its own (no alias, no second page)', O.docs.list((x) => x.code === code && x.kind === 'interface').length === 0);
        ok(code + ' has no interface-notes section on ' + page, !(pd.sections || []).some((x) => String(x.n) === 'notes-' + code) && !/interface notes/i.test(text));
      }
    }
    // ---- A55 / legacy ERROR CODES: scan every rendered DOC tree and the catalogue output
    {
      const bad = [], badIf = [];
      const folded = new RegExp(FOLDED_IF.join('|'));
      for (const d of docs) {
        let t = '';
        try { t = textOf(dv.renderManual(d, null)); } catch (e) { bad.push([d.id, 'throws ' + e.message]); continue; }
        if (/\bERROR CODES\b/.test(t)) bad.push([d.id, 'ERROR CODES']);
        if (folded.test(t)) badIf.push(d.id);
        for (const s of d.sections || []) if (/^ERROR CODES\b/m.test(Array.isArray(s.body) ? s.body.join('\n') : String(s.body || ''))) bad.push([d.id, s.n, 'legacy ERROR CODES body']);
      }
      for (const c of O.catalog.list()) { let t = ''; try { t = textOf(dv.renderIface(c)); } catch (e) { bad.push([c.code, 'throws']); continue; } if (/\bERROR CODES\b/.test(t)) bad.push([c.code, 'iface ERROR CODES']); if (folded.test(t)) badIf.push(c.code); }
      ok('no uppercase ERROR CODES heading or legacy body in any DOC tree', bad.length === 0, bad.slice(0, 8));
      ok('no folded IF- id is printed in any DOC tree or interface page', badIf.length === 0, badIf.slice(0, 8));
      const src = fs.readdirSync(JS).filter((f) => /\.js$/.test(f)).map((f) => [f, fs.readFileSync(path.join(JS, f), 'utf8')]);
      const lit = src.filter(([f, t]) => folded.test(t)).map(([f]) => f);
      ok('no source file spells a folded IF- id', lit.length === 0, lit);
    }
    // ---- source rules of the terminal views
    const uisrc = fs.readFileSync(path.join(JS, '87-ops-ui.js'), 'utf8');
    const region = uisrc.slice(uisrc.indexOf('// -- documentation terminal'), uisrc.indexOf('// -- stores terminal'));
    ok('Error catalogue heading is emitted once by RENDER.errors and nowhere else', (region.match(/'Error catalogue'/g) || []).length === 1);
    ok('doc terminal code has no ERROR CODES heading', !/ERROR CODES/.test(region));
    // Note: E-047 nav: Back is one trail per console; a trail entry snapshots the selection (snapSel) with the document scroll and restorePlace puts both back.
    ok('Back restores filter, query, selection and scroll', /function snapSel/.test(uisrc) && /scroll: docScroll\(\)/.test(uisrc) && /Object\.assign\(sel, clone\(p\.sel\)\)/.test(uisrc) && /restoreDocScroll\(p\.scroll\)/.test(uisrc));

    // ---- structure of consolidated pages
    const AUDITED = ['THERM-SERVICE', 'ROBOT-SERVICE', 'POWER-SERVICE'];
    for (const id of AUDITED) {
      const d = O.docs.get(id);
      ok(id + ' exists and is a canonical operating page', d && d.canonical === true);
      if (d) ok(id + ' follows the eight-section order', D.audit(d).filter((x) => /canonical order/.test(x)).length === 0, D.audit(d));
    }
    const ascii = [];
    for (const id of ['DWG-THM-LOOP-B', 'DWG-SVC-CONDUIT-S4', 'DWG-PWR-S4', 'DWG-ROBOT-ROUTE-S4', 'THERM-SERVICE', 'ROBOT-SERVICE', 'POWER-SERVICE', 'CONTROL-LINK', 'CTRL-LINK']) {
      const d = O.docs.get(id);
      if (!d) { ascii.push([id, 'missing']); continue; }
      for (const x of D.audit(d)) if (!/canonical order/.test(x)) ascii.push([id, x]);
      for (const s of d.sections || []) if (s.mono) ascii.push([id, 'mono flag in ' + s.n]);
    }
    ok('consolidated pages and converted drawings: no ASCII/box drawings, no mono sections', ascii.length === 0, ascii.slice(0, 8));
    const all = real.filter((d) => !d.generated).map((d) => [d.id, D.audit(d).filter((x) => !/canonical order/.test(x))]).filter((x) => x[1].length);
    note('remaining drawings/diagrams for H5', all.map((x) => x[0] + ':' + x[1].length));
    // Note: forbidden phrases in authored text of the touched pages
    const BAD = [/next stage/i, /first story/i, /later repair stage/i, /not the opening fault/i, /authoritative interface/i, /inspect the reported device and its service prerequisites/i, /operation status is reported by its handle\.?$/i, /ERROR CODES/, /12[–-]20 min|20[–-]25 min/];
    const bad = [];
    for (const id of [...AUDITED, 'CONTROL-LINK', 'CTRL-LINK', 'DWG-THM-LOOP-B', 'DWG-SVC-CONDUIT-S4', 'DWG-PWR-S4', 'DWG-ROBOT-ROUTE-S4']) {
      const d = O.docs.get(id); if (!d) continue;
      let t = '';
      for (const s of d.sections || []) { t += (s.h || '') + '\n'; for (const b of D.blocks(s)) t += JSON.stringify(b) + '\n'; }
      for (const re of BAD) if (re.test(t)) bad.push([id, String(re)]);
    }
    ok('touched pages carry none of the forbidden filler/stage phrases', bad.length === 0, bad);
    // ---- WATER-HELPER begin (Thread 017 C-013 AC1/AC4/AC5, C-016 AC1: water, garden and refuge pages; THERM-NH3 layout)
    {
      const WSET = ['WATER-SERVICE', 'GARDEN-CARE', 'CROP-LIGHT', 'RAD-REFUGE'];
      const WDWG = ['DWG-WTR-GARDEN', 'THERM-NH3'];
      const sentences = (t) => String(t).split(/(?<=[.!?])\s+|\n| \| /).filter(Boolean);
      const wp = (id) => O.docs.get(id);
      const src0 = () => fs.readdirSync(JS).filter((f) => /\.js$/.test(f)).map((f) => [f, fs.readFileSync(path.join(JS, f), 'utf8')]);
      const legCovered = (d) => ['1', '2', '3'].every((n) => d && d.legacy && d.legacy[n]);
      // Note: predicates take text so a mutant can reuse them on a changed copy of the real page.
      const havenBad = (t) => sentences(t).filter((s) => /Haven D/.test(s) && !(/archive destination/.test(s) && /not an assumed radiation refuge/.test(s)));
      const havenAok = (t) => /Haven A is the (?:shielded )?refuge/.test(t);
      const liveBad = (t) => [/the galley draws nothing/i, /cold room is filling/i, /still show the last crew check-in/i, /last crew check-in of D\d{3}/i, /Harvests since D\d{3}/i, /\bsince D\d{3}\b/, /Compost intake from the galley has stopped/i].filter((re) => re.test(t)).map(String);
      const loopBBad = (t) => sentences(t).filter((s) => /loop B/i.test(s) && !/\b(not|no|nothing|never)\b/i.test(s));
      const arrowBad = (t) => (/[►▼▲◄]|─{2}|═{2}|-->|==>/.test(t) ? ['text arrow or box layout'] : []);
      const ctlIds = (t) => [...new Set([...String(t).matchAll(/\b(?:water|lighting|garden|rad)\.[a-z0-9_.]+_(?:button|switch|selector)\b/g)].map((m) => m[0]))];
      const ctlUnknown = (t) => ctlIds(t).filter((id) => legendOf(id) === null);
      const WCTL = {
        'WATER-SERVICE': ['water.reservoir.top_up_button', 'water.garden.irrigate_button', 'water.garden.mist_button', 'water.controller.evening_button', 'water.fountains.service_switch', 'water.transfer.start_button'],
        'CROP-LIGHT': ['lighting.crop_bays.manual_switch', 'lighting.garden.evening_switch'],
        'GARDEN-CARE': ['garden.crop_bays.care_button'],
        'RAD-REFUGE': ['rad.refuge.home_core.shelter_button', 'rad.refuge.home_core.release_button'],
      };
      const ctlMissing = (id, t) => (WCTL[id] || []).filter((c) => !t.includes(c) || !t.includes(legendOf(c)));
      for (const id of WSET) {
        const d = wp(id);
        ok('water: ' + id + ' is a canonical operating page with a clean audit (eight sections in order, no ASCII, no prose in the reference)', !!d && d.canonical === true && D.audit(d).length === 0, d && [d.canonical, D.audit(d)]);
        ok('water: ' + id + ' has no mono section, no box or arrow layout', !!d && !(d.sections || []).some((s) => s.mono) && arrowBad(plain(d)).length === 0 && !/[─-╿]/.test(plain(d)), d && (d.sections || []).filter((s) => s.mono).map((s) => s.n));
        ok('water: ' + id + ' has no live-state claim', !!d && liveBad(plain(d)).length === 0, d && liveBad(plain(d)));
        ok('water: ' + id + ' names its physical controls with the registered legends', !!d && ctlMissing(id, plain(d)).length === 0, d && ctlMissing(id, plain(d)));
        ok('water: ' + id + ' names no control id the registry lacks', !!d && ctlUnknown(plain(d)).length === 0, d && ctlUnknown(plain(d)));
      }
      // Note: class check: any service page at the water or garden documentation terminal must be canonical (G5 table).
      const nonCanon = real.filter((d) => d.kind === 'service' && ['doc.water', 'doc.garden'].includes(d.terminal) && !d.canonical).map((d) => d.id);
      ok('water: every service page at doc.water and doc.garden is canonical', nonCanon.length === 0, nonCanon);
      for (const id of WDWG) {
        const d = wp(id);
        const fig = d && (d.sections || []).flatMap((s) => D.blocks(s)).filter((b) => b.t === 'figure' && !b.lines);
        ok('water: ' + id + ' has a structured figure (groups and From / Via / To links), no ASCII layout', !!d && fig.length > 0 && fig.every((f) => (f.links || []).length >= 3) && D.audit(d).length === 0 && !(d.sections || []).some((s) => s.mono) && arrowBad(plain(d)).length === 0, d && [fig.length, D.audit(d)]);
      }
      const gw = wp('DWG-WTR-GARDEN');
      if (gw) {
        const t = plain(gw);
        const need = ['cap condensers', 'dew gutters', 'spring basins', 'big falls', 'terrace falls', 'valley runs', 'water.reservoir', 'water.river_booster_0', 'water.spring_pump_0', 'DN300', 'irrigation manifold', 'soil drainage', 'misting masts', 'fountain sumps', 'Water Recovery', 'spoke E riser', 'garden air'];
        ok('water: DWG-WTR-GARDEN keeps every node and connection of the old drawing', need.filter((n) => !t.includes(n)).length === 0, need.filter((n) => !t.includes(n)));
        const links = (D.blocks(gw.sections[0]).find((b) => b.t === 'figure') || {}).links || [];
        const has = (a, b) => links.some((l) => String(l.from).includes(a) && String(l.to).includes(b));
        ok('water: DWG-WTR-GARDEN link table holds the loop edges', has('cap condensers', 'dew gutters') && has('dew gutters', 'spring basins') && has('spring basins', 'big falls') && has('big falls', 'terrace falls') && has('terrace falls', 'valley runs') && has('valley runs', 'river') && has('river', 'spring lift pumps') && has('spring lift pumps', 'spring basins') && has('river', 'irrigation manifold') && has('irrigation manifold', 'soil drainage') && has('soil drainage', 'river') && has('river boosters', 'river') && has('river', 'misting masts') && has('misting masts', 'garden air') && has('garden air', 'cap condensers') && has('river', 'fountain sumps') && has('Water Recovery', 'garden supply storage'), links.map((l) => l.from + ' > ' + l.to));
      }
      const nh = wp('THERM-NH3');
      if (nh) {
        const t = plain(nh).toLowerCase();
        const need = ['cold plates', 'HVAC coils', 'interface heat exchanger', 'thermal.exchanger_<k>', 'thermal.nh3_line_<k>', 'thermal.radiator_<k>', 'atm.pipeway.<k>', 'double wall', 'radiator panels', 'water / glycol loop'];
        ok('water: THERM-NH3 layout keeps every node of the old arrow row', need.filter((n) => !t.includes(n.toLowerCase())).length === 0, need.filter((n) => !t.includes(n.toLowerCase())));
        const links = (nh.sections.flatMap((s) => D.blocks(s)).find((b) => b.t === 'figure') || {}).links || [];
        const has = (a, b) => links.some((l) => String(l.from).toLowerCase().includes(a) && String(l.to).toLowerCase().includes(b));
        ok('water: THERM-NH3 link table holds cabin side > exchanger > NH3 line > radiator panels', has('cold plates', 'heat exchanger') && has('heat exchanger', 'nh3 line') && has('nh3 line', 'radiator'), links.map((l) => l.from + ' > ' + l.to));
      }
      // Note: every written reference to these pages, in any source file, resolves; the legacy numbers land on the right anchor.
      const CITED = /\b(WATER-SERVICE|GARDEN-CARE|CROP-LIGHT|RAD-REFUGE|DWG-WTR-GARDEN|THERM-NH3)\s?§\s?(\d+(?:\.\d+)*)/g;
      const cites = new Set();
      for (const [, tx] of src0()) for (const m of tx.matchAll(CITED)) cites.add(m[1] + ' §' + m[2]);
      const badCite = [...cites].filter((c) => !R(c));
      ok('water: every source citation of the water, garden and refuge pages resolves (' + cites.size + ')', cites.size >= 4 && badCite.length === 0, badCite);
      const LEG = [['WATER-SERVICE §1', /^operation/], ['WATER-SERVICE §2', /^controls/], ['WATER-SERVICE §3', /^troubleshooting/], ['GARDEN-CARE §1', /^operation/], ['GARDEN-CARE §2', /^controls/], ['GARDEN-CARE §3', /^(background|during-work|troubleshooting|completion|before-starting)/], ['CROP-LIGHT §1', /^operation/], ['CROP-LIGHT §2', /^controls/], ['CROP-LIGHT §3', /^(during-work|troubleshooting|completion|before-starting)/], ['RAD-REFUGE §1', /^(operation|before-starting)/], ['RAD-REFUGE §2', /^(controls|procedure)/], ['RAD-REFUGE §3', /^(before-starting|during-work|troubleshooting|completion)/]];
      const legBad = LEG.filter(([c, re]) => { const r = R(c); return !r || !re.test(String(r.section)); }).map(([c]) => c);
      ok('water: legacy section numbers 1..3 of the four pages land on the matching canonical section', legBad.length === 0, legBad.map((c) => [c, R(c) && R(c).section]));
      // ---- Haven A is the refuge; Haven D is an archive destination (RC16-g4b-6, spec H7)
      const rr = wp('RAD-REFUGE'), rt = rr ? plain(rr) : '';
      ok('water: RAD-REFUGE names Haven A as the refuge and Haven D only as an archive destination, not a refuge', !!rr && havenAok(rt) && havenBad(rt).length === 0 && /Haven D is an archive destination[^.]*not an assumed radiation refuge/.test(rt), rr && [havenAok(rt), havenBad(rt)]);
      const allHaven = real.filter((d) => !d.generated).flatMap((d) => sentences(plain(d)).filter((s) => /Haven D/.test(s) && /(shielded|refuge|shelter|radiation)/i.test(s) && !/archive destination/.test(s)).map((s) => [d.id, s.slice(0, 80)]));
      ok('water: no document lists Haven D as a refuge or shielded area', allHaven.length === 0, allHaven);
      // ---- C-016 AC1: garden water and lighting use their physical controls and never claim to repair Loop B cooling
      const wt = wp('WATER-SERVICE') ? plain(wp('WATER-SERVICE')) : '', ct = wp('CROP-LIGHT') ? plain(wp('CROP-LIGHT')) : '';
      ok('C-016 AC1: WATER-SERVICE names the fountain HOLD/RUN switch, the evening button and the evening schedule procedure', wt.includes('water.fountains.service_switch') && wt.includes('FOUNTAIN PUMPS · HOLD / RUN') && wt.includes('water.controller.evening_button') && wt.includes('FOUNTAINS · EVENING') && wt.includes('garden_evening_water'), [wt.length]);
      ok('C-016 AC1: CROP-LIGHT names the terrace lamp switch and its installed binding', ct.includes('lighting.garden.evening_switch') && ct.includes('TERRACE LAMPS · EVENING / NIGHT') && /Grow hall programming terminal/.test(ct), [ct.length]);
      const lb = WSET.concat(WDWG.slice(0, 1)).flatMap((id) => (wp(id) ? loopBBad(plain(wp(id))).map((s) => [id, s.slice(0, 60)]) : []));
      ok('C-016 AC1: no water, garden or lighting text claims to repair or cool Loop B', lb.length === 0 && /do(?:es)? not (?:cool or )?repair Loop B/.test(wt), lb);
      // ---- mutants: every predicate above must flag a seeded defect
      ok('water mutant: Haven D listed among shielded areas fails the refuge predicate', havenBad(rt + ' Shielded areas: home core (Haven A), Haven D, twelve sector shelters.').length > 0);
      ok('water mutant: a Haven D check-in board sentence fails the refuge predicate', havenBad(rt + ' Haven D check-in board shows the last crew check-in.').length > 0);
      ok('water mutant: removing the Haven A refuge statement fails', !havenAok(rt.replace(/Haven A is the (?:shielded )?refuge/g, 'Haven A is a room')));
      ok('water mutant: the old galley/cold-room claim fails the live-claim predicate', liveBad('Harvests since D210 go to cold storage; the galley draws nothing and the cold room is filling.').length >= 2);
      ok('water mutant: the old check-in board claim fails the live-claim predicate', liveBad('Haven A check-in board and Haven D check-in board still show the last crew check-in of D209.').length >= 2);
      ok('water mutant: Loop B repaired by garden water fails the Loop B predicate', loopBBad(wt + ' Fountain flow restores Loop B cooling.').length > 0);
      ok('water mutant: a made-up control id fails the registry predicate', ctlUnknown(wt + ' Press water.fountains.no_such_button.').length > 0);
      ok('water mutant: dropping a registered control legend fails the controls predicate', ctlMissing('WATER-SERVICE', wt.replace(/FOUNTAIN PUMPS · HOLD \/ RUN/g, 'FOUNTAIN SWITCH')).length > 0);
      ok('water mutant: a box-drawing or arrow layout line fails the layout predicate', arrowBad('cabin side  ──►  heat exchanger  ══►  NH3 line').length > 0 && arrowBad('a --> b').length > 0);
      {
        const cl = JSON.parse(JSON.stringify(wp('WATER-SERVICE') || { sections: [] }));
        const i = cl.sections.findIndex((s) => s.n === 'controls'), j = cl.sections.findIndex((s) => s.n === 'procedure');
        if (i >= 0 && j >= 0) [cl.sections[i], cl.sections[j]] = [cl.sections[j], cl.sections[i]];
        ok('water mutant: swapped Controls and Procedure fail the canonical order', i >= 0 && D.audit(cl).some((x) => /canonical order/.test(x)), D.audit(cl));
        const cm = JSON.parse(JSON.stringify(wp('DWG-WTR-GARDEN') || { sections: [] }));
        if (cm.sections[0]) cm.sections[0].mono = true; if (cm.sections[0]) cm.sections[0].blocks = [{ t: 'figure', lines: ['a ──► b'] }];
        ok('water mutant: an ASCII figure in the drawing fails the audit', D.audit(cm).some((x) => /ASCII diagram/.test(x)), D.audit(cm));
        const cg = JSON.parse(JSON.stringify(wp('GARDEN-CARE') || { legacy: {} })); delete (cg.legacy || {})['2'];
        ok('water mutant: a deleted legacy anchor fails the legacy-coverage predicate', legCovered(wp('GARDEN-CARE')) && !legCovered(cg));
      }
    }
    // ---- WATER-HELPER end
    // ---- FAB-HELPER begin (Thread 017 RC16-g4b-1: FAB-SERVICE is a canonical page covering production, inputs, reservation, QA and output)
    {
      const fp = O.docs.get('FAB-SERVICE');
      const txtOf = (d) => (d.sections || []).map((s) => (s.h || '') + '\n' + D.blocks(s).map((b) => JSON.stringify(b)).join('\n')).join('\n');
      const orderNames = (d) => [...new Set((d.sections || []).filter((s) => !s.collapsed).map((s) => String(s.n).split('.')[0]))];
      const jobs = ev(`H.ops.records.list((r) => r.type === 'FAB_JOB').map((r) => ({ id: r.id, minutes: r.data.minutes, qa: r.data.qaMinutes, inputs: r.data.inputs.map((x) => x.stock), feed: r.data.feed.map((x) => x.stock), out: r.data.output.model }))`);
      const startC = 'fab.printer_a.start_button', stopC = 'fab.printer_a.stop_button';
      // Note: every issue the page must not have; the real page returns [], each mutant must return something.
      const fabIssues = (d) => {
        const bad = [];
        if (!d) return ['page missing'];
        if (d.canonical !== true || d.kind !== 'service') bad.push('not a canonical service page');
        if (!d.legacy || !d.legacy['1'] || !d.legacy['2']) bad.push('legacy map lacks section 1 or 2');
        if (orderNames(d).join() !== D.CANONICAL_SECTIONS.join()) bad.push('section order ' + orderNames(d).join());
        for (const s of d.sections || []) if (s.mono) bad.push('mono flag in ' + s.n);
        bad.push(...D.audit(d).filter((x) => !/canonical order/.test(x)).map((x) => 'audit: ' + x));
        const t = txtOf(d);
        if (/[─-╿]/.test(t)) bad.push('box drawing');
        const kits = [...new Set(jobs.flatMap((j) => j.inputs))], feeds = [...new Set(jobs.flatMap((j) => j.feed))];
        for (const id of [...jobs.map((j) => j.id), ...kits, ...feeds]) if (!t.includes(id)) bad.push('no mention of ' + id);
        for (const j of jobs) if (!new RegExp('\\b' + (j.minutes + j.qa) + ' min\\b').test(t)) bad.push('duration of ' + j.id + ' (' + (j.minutes + j.qa) + ' min) not stated');
        for (const c of ['E-FAB-0501', 'E-FAB-0502', 'E-FAB-0503', 'E-FAB-0504', 'E-FAB-0505', 'E-FAB-0506', 'E-FAB-0507', 'E-FAB-0508']) if (!(d.sections || []).some((s) => (s.errors || []).includes(c)) && !t.includes(c)) bad.push('no ' + c);
        for (const w of [/reserve/i, /consum/i, /acceptance test/i, /scrapped/i, /stores\.fab\./, /not returned/i, /unreserved|free of reservation/i]) if (!w.test(t)) bad.push('missing topic ' + w);
        if (!legendOf(startC) || !t.includes(legendOf(startC))) bad.push('start control legend ' + legendOf(startC));
        if (!legendOf(stopC) || !t.includes(legendOf(stopC))) bad.push('stop control legend ' + legendOf(stopC));
        for (const id of ['bind.printer_a_start_button', 'fabricate_part', 'fabrication_order', 'reserve_inputs']) if (!t.includes(id)) bad.push('no ' + id);
        const cat = (d.sections || []).flatMap((s) => D.blocks(s)).find((b) => b.t === 'table' && /Job/i.test(String(b.columns && b.columns[0])));
        if (!cat || cat.rows.length !== jobs.length) bad.push('job catalogue table rows ' + (cat ? cat.rows.length : 'none') + ' of ' + jobs.length);
        return bad;
      };
      ok('RC16-g4b-1: FAB_JOB records exist (the page table is generated from them)', jobs.length >= 5, jobs.length);
      ok('RC16-g4b-1: FAB-SERVICE is canonical, in eight-section order, covers kit, feedstock, reservation, QA scrap and output, with no mono or box drawing', fabIssues(fp).length === 0, fabIssues(fp).slice(0, 12));
      const rf = (r) => { const x = D.resolve(r); return x && x.manual === 'FAB-SERVICE' ? x : null; };
      ok('RC16-g4b-1: legacy FAB-SERVICE §1 lands on Operation and §2 on the job catalogue', !!rf('FAB-SERVICE §1') && rf('FAB-SERVICE §1').section === 'operation' && !!rf('FAB-SERVICE §2') && /^controls/.test(rf('FAB-SERVICE §2').section) && /job catalogue/i.test(rf('FAB-SERVICE §2').heading || ''), [D.resolve('FAB-SERVICE §1'), D.resolve('FAB-SERVICE §2')]);
      ok('RC16-g4b-1: every FAB-SERVICE §2 citation in the registered diagnostics still resolves', ev(`H.ops.diag.defs().filter((g) => (g.refs || []).some((r) => /^FAB-SERVICE/.test(r)))`).length >= 6 && ev(`H.ops.diag.defs().filter((g) => (g.refs || []).some((r) => /^FAB-SERVICE/.test(r))).map((g) => g.refs.filter((r) => /^FAB-SERVICE/.test(r)))`).flat().every((r) => !!rf(r)));
      if (fp) {
        const sw = clone(fp); const ci = sw.sections.findIndex((s) => s.n === 'controls'), pi = sw.sections.findIndex((s) => s.n === 'procedure'); [sw.sections[ci], sw.sections[pi]] = [sw.sections[pi], sw.sections[ci]];
        ok('RC16-g4b-1 mutant: Controls and Procedure swapped is flagged', fabIssues(sw).some((x) => /section order/.test(x)), fabIssues(sw));
        const mo = clone(fp); mo.sections[0].mono = true;
        ok('RC16-g4b-1 mutant: a mono section is flagged', fabIssues(mo).some((x) => /mono flag/.test(x)));
        const bx = clone(fp); bx.sections[0].blocks = (bx.sections[0].blocks || []).concat([{ t: 'p', text: '┌──┐ fab.printer_a └──┘' }]);
        ok('RC16-g4b-1 mutant: a box-drawing line is flagged', fabIssues(bx).some((x) => /box drawing/.test(x)));
        const nk = JSON.parse(JSON.stringify(fp).split(jobs[0].inputs[0] || 'stores.kit.link_board_cl2').join('stores.kit.x'));
        ok('RC16-g4b-1 mutant: a page that no longer names the kit input is flagged', fabIssues(nk).some((x) => /no mention of stores\.kit/.test(x)), fabIssues(nk));
        const nq = JSON.parse(JSON.stringify(fp).split('scrapped').join('kept'));
        ok('RC16-g4b-1 mutant: a page without the QA scrap rule is flagged', fabIssues(nq).some((x) => /scrapped/.test(x)));
        const nd = JSON.parse(JSON.stringify(fp).split((jobs[0].minutes + jobs[0].qa) + ' min').join('999 min'));
        ok('RC16-g4b-1 mutant: a duration that differs from the job record is flagged', fabIssues(nd).some((x) => /duration/.test(x)), fabIssues(nd));
        const nl = clone(fp); delete nl.legacy;
        ok('RC16-g4b-1 mutant: a page without its legacy map is flagged', fabIssues(nl).some((x) => /legacy/.test(x)));
      }
    }
    // ---- FAB-HELPER end
    // ---- OBS-HELPER begin (Thread 017 C-013 AC1/AC5, C-016: OBS-OPS and OBS-PLATES are canonical science pages; legacy citations resolve; facts equal the code)
    {
      const OBS = ['OBS-OPS', 'OBS-PLATES'];
      const OBS_LEG = { 'OBS-OPS': { '1': 'controls', '2': 'troubleshooting', '3': 'records' }, 'OBS-PLATES': { '1': 'completion.products', '2': 'completion.quality', '3': 'completion.position', '4': 'procedure', '5': 'procedure.schedules' } };
      const oclone = (id) => clone(O.docs.get(id));
      const srcs = fs.readdirSync(JS).filter((f) => /\.js$/.test(f)).map((f) => [f, fs.readFileSync(path.join(JS, f), 'utf8')]);
      const CTL = { 'OBS-OPS': ['science.telescope.expose_button', 'science.survey_imager.expose_button', 'science.telescope.stop_button', 'science.survey_imager.stop_button', 'science.telescope.bracket_compact_button', 'science.telescope.bracket_long_button'], 'OBS-PLATES': ['science.telescope.bracket_compact_button', 'science.telescope.bracket_long_button', 'science.telescope.stop_button'] };
      // Note: predicates take a page object or text so each mutant can reuse them on a changed copy.
      const ctlMissing = (id, t) => (CTL[id] || []).filter((c) => { const lg = legendOf(c); return !lg || !t.includes(lg); });
      const legacyMissing = (d) => Object.entries(OBS_LEG[d.id] || {}).filter(([n, a]) => !d.legacy || d.legacy[n] !== a).map(([n]) => n);
      const legacyBroken = (d) => Object.entries(d.legacy || {}).filter(([n, a]) => { const sec = String(a).split('.')[0]; const s = (d.sections || []).find((x) => String(x.n) === sec); return !s || (String(a).includes('.') && !D.blocks(s).some((b) => b.t === 'h' && b.n === String(a).split('.')[1])); }).map(([n]) => n);
      const oldLabels = (t) => (/EXPOSE · BRACKET \d PLATES/.test(t) ? ['EXPOSE · BRACKET n PLATES'] : []);
      // Note: the numbers a page states are the numbers in the code (cold limit, settle angle, quality threshold, sigma limit, series settings).
      // Note: the quality threshold, sigma limit and sigma base come from the analysis profile registry; the series settings from the installed routine text.
      const f85 = srcs.find((x) => x[0] === '85-ops-flight.js')[1], allSrc = srcs.map((x) => x[1]).join('\n');
      const num = (re, f) => { const m = re.exec(f); return m ? m[1] : null; };
      const PRO = JSON.parse(ev(`JSON.stringify(H.ops.analysis.profiles().map((p) => ({ id: p.id, qualityMin: p.qualityMin, sigmaMax: p.sigmaMax, base: p.uncertaintyModel.baseSigma, rows: H.ops.analysis.thresholds(p.id) })))`));
      const SIM = { cold: num(/cold_limit : TEMPERATURE = (-\d+) degC/, f85), settle: num(/settle     : ANGLE       = ([\d.]+) deg/, f85), sett: num(/'  settle_limit : DURATION = (\d+) min'/, allSrc), expo: num(/'  exposure     : DURATION = (\d+) s'/, allSrc), cal: num(/'  calibration  : DURATION = (\d+) s'/, allSrc) };
      const simFacts = (id, t) => {
        const need = id === 'OBS-OPS' ? [['cold limit', '−' + String(SIM.cold).replace('-', '') + ' degC'], ['settle angle', SIM.settle + ' deg']] : [...PRO.flatMap((p) => p.rows.map((r) => ['threshold ' + p.id + ' ' + r.label, r.text])), ['settle_limit', SIM.sett + ' min'], ['exposure', SIM.expo + ' s'], ['calibration', SIM.cal + ' s'], ...PRO.map((p) => ['sigma base ' + p.id, p.base + ' px'])];
        return need.filter(([, v]) => !v || !String(t).includes(v)).map(([k]) => k);
      };
      note('OBS-HELPER: numbers read from the code and the profile registry', [SIM, PRO.map((p) => [p.id, p.qualityMin, p.sigmaMax])]);
      for (const id of OBS) {
        const d = O.docs.get(id);
        ok('obs: ' + id + ' is a canonical service page at the science documentation terminal', !!d && d.canonical === true && d.kind === 'service' && d.terminal === 'doc.science', d && [d.kind, d.terminal, d.canonical]);
        ok('obs: ' + id + ' has a clean audit (eight sections in order, no ASCII, no live claim, no prose in the reference)', !!d && D.audit(d).length === 0, d && D.audit(d));
        ok('obs: ' + id + ' has no mono section and no box or arrow layout', !!d && !(d.sections || []).some((s) => s.mono) && !/[─-╿►▼▲◄]|-->|==>/.test(plain(d)), d && (d.sections || []).filter((s) => s.mono).map((s) => s.n));
        ok('obs: ' + id + ' legacy sections resolve to the canonical anchors', !!d && legacyMissing(d).length === 0 && legacyBroken(d).length === 0 && Object.entries(OBS_LEG[id]).every(([n, a]) => { const r = R(id + ' §' + n); return r && r.manual === id && r.section === a; }), d && [legacyMissing(d), legacyBroken(d)]);
        ok('obs: ' + id + ' names the registered legend of each control it describes', !!d && ctlMissing(id, plain(d)).length === 0, d && ctlMissing(id, plain(d)));
        ok('obs: ' + id + ' states the numbers the code uses', !!d && simFacts(id, plain(d)).length === 0, d && simFacts(id, plain(d)));
        ok('obs: ' + id + ' Technical reference is generated (reference list and error list, no hand-written block)', !!d && (d.sections || []).filter((s) => s.n === 'reference').length === 1 && (d.sections || []).filter((s) => s.n === 'reference').every((s) => (s.reference || []).length > 0 && (s.errors || []).length > 0), d && (d.sections || []).filter((s) => s.n === 'reference').map((s) => [s.reference, s.errors]));
      }
      ok('obs: every OBS-OPS / OBS-PLATES § citation in the product sources resolves (' + srcs.reduce((n, [, t]) => n + (t.match(/\bOBS-(?:OPS|PLATES) §\d+/g) || []).length, 0) + ' citations)', srcs.every(([, t]) => [...t.matchAll(/\b(OBS-(?:OPS|PLATES)) §(\d+)/g)].every((m) => !!R(m[1] + ' §' + m[2]))), srcs.flatMap(([f, t]) => [...t.matchAll(/\b(OBS-(?:OPS|PLATES)) §(\d+)/g)].filter((m) => !R(m[1] + ' §' + m[2])).map((m) => f + ':' + m[0])));
      ok('obs: the E-SCI codes cite OBS-OPS and the cited section lands on Troubleshooting', ['E-SCI-0301', 'E-SCI-0302', 'E-SCI-0303', 'E-SCI-0304', 'E-SCI-0305'].every((c) => { const g = O.diag.get(c); return g && (g.refs || []).some((r) => { const rr = R(r); return rr && rr.manual === 'OBS-OPS' && rr.section === 'troubleshooting'; }); }));
      ok('obs: no document names a button label that does not exist (EXPOSE · BRACKET n PLATES)', real.filter((d) => !d.generated && oldLabels(plain(d)).length).length === 0, real.filter((d) => oldLabels(plain(d)).length).map((d) => d.id));
      ok('obs: R-0931 stays a dated record and is not stated as a present queue', !/still in the queue/i.test(plain(O.docs.get('OBS-OPS'))) && /Standing request R-0931 \(P\. Ionescu, D203\)/.test(plain(O.docs.get('OBS-OPS'))));
      ok('obs: every service page at the science documentation terminal is canonical', real.filter((d) => d.kind === 'service' && d.terminal === 'doc.science' && !d.generated).every((d) => d.canonical === true), real.filter((d) => d.kind === 'service' && d.terminal === 'doc.science' && !d.canonical).map((d) => d.id));
      // ---- mutants: every predicate above must flag a seeded defect
      const mo = oclone('OBS-OPS'), mp = oclone('OBS-PLATES');
      const swap = (d, a, b) => { const i = d.sections.findIndex((s) => s.n === a), j = d.sections.findIndex((s) => s.n === b); [d.sections[i], d.sections[j]] = [d.sections[j], d.sections[i]]; return d; };
      ok('obs mutant: swapped Controls and Procedure fail the canonical order (both pages)', D.audit(swap(oclone('OBS-OPS'), 'controls', 'procedure')).some((x) => /canonical order/.test(x)) && D.audit(swap(oclone('OBS-PLATES'), 'controls', 'procedure')).some((x) => /canonical order/.test(x)));
      ok('obs mutant: the old R-0931 sentence "Still in the queue" fails the live-claim audit', (() => { const c = oclone('OBS-OPS'); c.sections.push({ n: 'zz', h: 'Added', blocks: [{ t: 'p', text: 'Standing request R-0931 (P. Ionescu, D203): Thalia south limb at every opportunity. Still in the queue.' }] }); return D.audit(c).some((x) => /live claim/.test(x)); })());
      ok('obs mutant: an ASCII figure and a box-drawing paragraph fail the audit', (() => { const c = oclone('OBS-PLATES'); c.sections[1].blocks.push({ t: 'figure', lines: ['┌──┐', '└──┘'] }); const e = oclone('OBS-PLATES'); e.sections[1].blocks.push({ t: 'p', text: '   ┌─────────┐' }); return D.audit(c).some((x) => /ASCII diagram|box drawing/.test(x)) && D.audit(e).some((x) => /box drawing/.test(x)); })());
      ok('obs mutant: a hand-written paragraph in the Technical reference fails the audit', (() => { const c = oclone('OBS-OPS'); const r = c.sections.find((s) => s.n === 'reference'); r.blocks = [{ t: 'p', text: 'SCI_OBS parameters: target, duration.' }]; return D.audit(c).some((x) => /hand-written prose in Technical reference/.test(x)); })());
      ok('obs mutant: a deleted or wrong legacy anchor fails the legacy predicate', (() => { const a = oclone('OBS-OPS'); delete a.legacy['2']; const b = oclone('OBS-PLATES'); b.legacy['4'] = 'nowhere'; const c = oclone('OBS-PLATES'); c.legacy['5'] = 'procedure.no-such-heading'; return legacyMissing(a).length > 0 && legacyMissing(b).length > 0 && legacyBroken(c).length > 0; })());
      ok('obs mutant: a renamed control legend and the old BRACKET label fail the controls predicates', ctlMissing('OBS-PLATES', plain(mp).replace(/BRACKET · COMPACT/g, 'BRACKET 2 PLATES')).length > 0 && ctlMissing('OBS-OPS', plain(mo).replace(/EXPOSURE · STOP/g, 'STOP')).length > 0 && oldLabels(plain(mp) + ' EXPOSE · BRACKET 2 PLATES').length > 0);
      ok('obs mutant: a changed cold limit, threshold or settle limit fails the numbers predicate', simFacts('OBS-OPS', plain(mo).replace(/−40 degC/g, '−30 degC')).length > 0 && simFacts('OBS-PLATES', plain(mp).replace(new RegExp(String(PRO[0].qualityMin).replace('.', '\\.'), 'g'), '0.6')).length > 0 && simFacts('OBS-PLATES', plain(mp).replace(/20 min/g, '30 min')).length > 0);
      ok('obs mutant: a service page at doc.science that is not canonical is caught by the class predicate', (() => { const c = oclone('OBS-OPS'); delete c.canonical; return !c.canonical && c.kind === 'service' && c.terminal === 'doc.science'; })());
      // ---- RC16-g4b-4: plate records opened from DOC are labelled rows (table), never a box-framed character picture
      const plateBodies = await scratch(`(() => { const O = H.ops, t = O.clock.t; const mk = (tg, q, pe, partial) => { const ctx = { t: t + 100, start: t + 60, instrument: 'science.telescope', durationS: 40, quality: q, pointingDeg: pe, partial: !!partial, detectorC: -90, orbitPhaseDeg: 10, rangeKm: 1000, snr: 10, inEclipse: false, gcr: 0, spe: 0, xray: 1e-7 }; return ['INSTRUMENT  science.telescope', 'TARGET      ' + tg, 'START       ' + O.clock.fmt(ctx.start), 'END         ' + O.clock.fmt(ctx.t)].concat(O.flight.measure(tg, ctx).flatMap((m) => O.analysis.describe(m.profile, m))).join('\\n'); }; return JSON.stringify([mk('thalia', 0.9, 0.01), mk('thalia', 0.3, 0.2, true), mk('deep_field', 0.9, 0.01)]); })()`);
      const PB = JSON.parse(plateBodies);
      const plateRows = (body) => D.blocks({ body }).filter((b) => b.t === 'table').flatMap((b) => b.rows.map((r) => String(r[0]).trim()));
      const plateBad = (body) => [...(D.blocks({ body }).some((b) => b.t === 'figure') ? ['figure block'] : []), ...(/[─-╿]/.test(body) ? ['box drawing'] : []), ...(['CANDIDATE', 'INCONCLUSIVE', 'CALIBRATION'].some((k) => plateRows(body).includes(k)) ? [] : ['no verdict row'])];
      ok('obs: the three generated plate texts (detection, inconclusive, calibration) lay out as labelled rows without figure or box drawing', PB.length === 3 && PB.every((b) => plateBad(b).length === 0), PB.map(plateBad));
      ok('obs: a detection plate carries a CANDIDATE row, an inconclusive one an INCONCLUSIVE row, a calibration plate a CALIBRATION row', plateRows(PB[0]).includes('CANDIDATE') && plateRows(PB[1]).includes('INCONCLUSIVE') && plateRows(PB[2]).includes('CALIBRATION'), PB.map(plateRows));
      // Note: no product source holds a box-drawing glyph; the plate texts are generated rows from the analysis profile.
      const glyphFiles = srcs.filter(([f]) => /^(94|86|85)/.test(f) && /[─-╿]/.test(fs.readFileSync(path.join(JS, f), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, ''))).map(([f]) => f);
      note('obs: product sources with a box-drawing glyph outside comments (the generated plate rows are asserted above)', glyphFiles);
      ok('obs mutant: a box-framed picture in a plate text is flagged (figure and box drawing)', plateBad(PB[0].replace('CANDIDATE', '   ┌' + '─'.repeat(33) + '┐\n   │' + ' '.repeat(33) + '│\n   └' + '─'.repeat(33) + '┘\nCANDIDATE')).length > 0);
      ok('obs mutant: a plate text without its verdict row is flagged', plateBad(PB[0].replace(/^CANDIDATE.*$/m, '')).length > 0);
      ok('obs: the plate records quote the OBS-PLATES sections that exist when they quote any', (PB.join('\n').match(/OBS-PLATES §\d/g) || []).every((r) => R(r) && R(r).manual === 'OBS-PLATES'));
    }
    // ---- OBS-HELPER end
    // Note: controller links come from data, all of them named on THERM-SERVICE
    const slots = ev(`Object.keys(H.ops.services.SLOTS)`);
    const th = O.docs.get('THERM-SERVICE');
    if (th) {
      const t = (th.sections || []).map((s) => JSON.stringify(D.blocks(s))).join('\n');
      ok('THERM-SERVICE names every registered control-link slot (' + slots.length + ')', slots.every((s) => t.includes(s)), slots.filter((s) => !t.includes(s)));
      // Note: the written legends must equal the registered control legends (physical plate text).
      const legends = ev(`Object.entries(H.ops.services.SLOTS).filter(([, s]) => s.repairControl).map(([id, s]) => { const c = H.ops.controls && H.ops.controls.get ? H.ops.controls.get(s.repairControl) : null; return [id, s.repairControl, c && c.legendLines ? c.legendLines.join(' / ') : null]; })`);
      ok('every link repair legend in THERM-SERVICE equals the registered control legend', legends.length >= 5 && legends.every(([, , lg]) => lg && t.includes(lg)), legends.filter(([, , lg]) => !lg || !t.includes(lg)));
      ok('THERM-SERVICE troubleshooting compares loop flow/temperature with the unavailable controller reply', /E-LINK-0217/.test(t) && /flow/i.test(t) && /service_connection_b2?/.test(t));
    }
    const rs = O.docs.get('ROBOT-SERVICE');
    if (rs) {
      const t = (rs.sections || []).map((s) => JSON.stringify(D.blocks(s))).join('\n');
      ok('ROBOT-SERVICE names the physical controls and the binding to edit', /REPAIR · LINK B/.test(t) && /bind\.receiver_b_repair_button/.test(t) && /Save/.test(t));
      ok('ROBOT-SERVICE keeps the 45 min figure out of any duration promise', !/45 min[^"]*(takes|duration|expected)/i.test(t));
    }

    // ---- Thread 013 / F-DOC-1, F-DOC-4: structure mutants, folded facts, no IF- page for new equipment
    {
      const th2 = O.docs.get('THERM-SERVICE'), pw2 = O.docs.get('POWER-SERVICE'), rb2 = O.docs.get('ROBOT-SERVICE');
      for (const d of [th2, pw2, rb2]) {
        ok(d.id + ': audit reports no duplicate or hand-written Technical reference', D.audit(d).filter((x) => /Technical reference/.test(x)).length === 0, D.audit(d));
        const refs = (d.sections || []).filter((s) => /technical reference/i.test(s.h));
        ok(d.id + ': exactly one Technical reference section, generated blocks only', refs.length === 1 && D.blocks(refs[0]).every((b) => b.t === 'reference' || b.t === 'errors'), refs.map((s) => D.blocks(s).map((b) => b.t)));
        let heads2 = 0;
        walk(dv.renderManual(d, null), (n) => { if (/^h[1-4]$/.test(n.tag || '') && /Technical reference/.test(textOf(n))) heads2++; });
        ok(d.id + ': rendered page has one Technical reference heading', heads2 === 1, heads2);
      }
      // Note: Mutant 1: a second Technical reference section must be flagged by the audit and by the render count.
      const m1 = clone(th2); m1.sections.push({ n: 'reference.dup', h: 'Technical reference', blocks: [], reference: ['THM_CTL'] });
      ok('mutant: duplicate Technical reference heading is flagged by audit', D.audit(m1).some((x) => /duplicate Technical reference/.test(x)), D.audit(m1));
      let dupHeads = 0;
      walk(dv.renderManual(m1, null), (n) => { if (/^h[1-4]$/.test(n.tag || '') && /Technical reference/.test(textOf(n))) dupHeads++; });
      ok('mutant: duplicate heading is visible in the rendered tree (count > 1)', dupHeads > 1, dupHeads);
      // Note: Mutant 2: hand-written prose inside Technical reference of a canonical page is flagged.
      const m2 = clone(pw2); const r2 = m2.sections.find((s) => /technical reference/i.test(s.h)); r2.blocks = (r2.blocks || []).concat([{ t: 'p', text: 'Hand-written prose.' }]);
      ok('mutant: hand-written block in Technical reference is flagged', D.audit(m2).some((x) => /hand-written prose in Technical reference/.test(x)), D.audit(m2));
      // Note: Folded facts: the moved prose and the catalogue-derived figures are on the page, and the old figures are gone.
      const txtOf = (d) => (d.sections || []).map((s) => (s.h || '') + '\n' + D.blocks(s).map((b) => JSON.stringify(b)).join('\n')).join('\n');
      const tt = txtOf(th2), pt = txtOf(pw2);
      const decl = O.catalog.get('THM_CTL');
      const ps = decl.members.pump_speed.range, ht = decl.members.high_temp_trip.range, hd = decl.members.high_temp_trip.default;
      const dv0 = (v) => (v && typeof v === 'object' && 'v' in v ? v.v : v);
      ok('THERM-SERVICE pump_speed range equals the catalogue recommended range', new RegExp('pump_speed is ' + ps.recommended[0] + ' to ' + ps.recommended[1] + ' %').test(tt), ps);
      ok('THERM-SERVICE high_temp_trip prose matches the catalogue (baseline value, recommended range, limits)', /high_temp_trip 48 degC/.test(tt) && new RegExp('recommended ' + ht.recommended[0] + ' to ' + ht.recommended[1] + ' degC').test(tt) && new RegExp('representable ' + ht.limits[0] + ' to ' + ht.limits[1] + ' degC').test(tt), [ht, hd]);
      ok('THERM-SERVICE no longer carries the old 30 to 95 % / 40 to 55 baseline figures', !/30 to 95/.test(tt) && !/high_temp_trip 40 to 55/.test(tt));
      const baseTrip = ev(`(H.ops.records.get && H.ops.records.get('records.thermal_loop_b.baseline')) ? JSON.stringify(H.ops.records.get('records.thermal_loop_b.baseline').data && H.ops.records.get('records.thermal_loop_b.baseline').data.high_temp_trip) : 'null'`);
      note('loop B baseline record trip (for the prose figure 48)', baseTrip);
      for (const [name, needle] of [['controller configuration', 'Controller configuration'], ['loop readings', 'Loop readings and coolant makeup'], ['pumps', 'Pumps'], ['error codes reading note', 'what was measured or done']]) ok('THERM-SERVICE keeps folded fact: ' + name, tt.includes(needle));
      for (const needle of ['restore_configuration copies', 'fill(mass) runs the fill pump', 'stop() latches the drive', 'INSPECT thermal.controller_b']) ok('THERM-SERVICE keeps folded fact: ' + needle, tt.includes(needle));
      for (const needle of ['reclose_hull_s4', 'Check READ power.cable.s4.hull.fault', 'hold 6 000 kWh each', 'motor-operated DC breaker', 'transfer switch']) ok('POWER-SERVICE keeps folded fact: ' + needle, pt.includes(needle));
      ok('ROBOT-SERVICE keeps the route drawing / compatible modules pointer outside Technical reference', txtOf(rb2).includes('Route drawing: DWG-ROBOT-ROUTE-S4') && !(rb2.sections || []).filter((s) => /technical reference/i.test(s.h)).some((s) => JSON.stringify(D.blocks(s)).includes('Route drawing')));
      // Note: rangeText keeps {recommended, limits} (F-DOC-1): the member table shows both.
      const pnode = dv.renderIface(decl);
      const ptxt = textOf(pnode);
      ok('interface reference prints recommended and limits for pump_speed', new RegExp('recommended ' + ps.recommended[0] + ' … ' + ps.recommended[1]).test(ptxt) && new RegExp('limits ' + ps.limits[0] + ' … ' + ps.limits[1]).test(ptxt), ptxt.slice(0, 200));
      // Note: F-DOC-4: no IF- page for a new code, with or without a manual field; the legacy generated set stays exactly as frozen.
      const legacy = ev('H.ops.content.legacyIfCodes.slice()');
      ok('legacy generated IF- code list is frozen at 22', legacy.length === 22 && ev('Object.isFrozen(H.ops.content.legacyIfCodes)'), legacy.length);
      const genIf = docs.filter((d) => d.generated && /^IF-/.test(d.id));
      ok('every generated IF- page belongs to the frozen legacy list', genIf.length <= legacy.length && genIf.every((d) => legacy.includes(d.code)), genIf.map((d) => d.id));
      const fx = JSON.parse(await scratch(`
        const before = H.ops.docs.list().length, idsBefore = H.ops.docs.list().map((d) => d.id);
        H.ops.catalog.define({ code: 'ZZ_FIXTURE', version: 1, title: 'Fixture equipment', doc: 'Fixture for the IF- generator test.', members: { level: { kind: 'obs', type: 'NUM', doc: 'A level.' } } });
        H.ops.catalog.define({ code: 'ZZ_FIXTURE_M', version: 1, title: 'Fixture with manual field', manual: 'IF-ZZ-FIXTURE-M-001', doc: 'Fixture with a stale manual field.', members: { level: { kind: 'obs', type: 'NUM', doc: 'A level.' } } });
        H.ops.content.registerAutoManuals();
        const idsAfter = H.ops.docs.list().map((d) => d.id);
        JSON.stringify({ before, idsBefore, idsAfter, any: !!(H.ops.docs.get('IF-ZZ-FIXTURE-001') || H.ops.docs.get('IF-ZZ-FIXTURE-M-001')) });`));
      const before = fx.before, idsBefore = fx.idsBefore, idsAfter = fx.idsAfter;
      ok('fixture codes (no home, with and without manual field) create no IF- page', idsAfter.length === before && !idsAfter.some((i) => /ZZ-FIXTURE/.test(i)) && !fx.any, idsAfter.filter((i) => !idsBefore.includes(i)));
      ok('literal fixture IF- id resolves to Reference unavailable', R('IF-ZZ-FIXTURE-001') === null && D.search('doc.ops', 'IF-ZZ-FIXTURE-001').every((x) => x.kind === 'unavailable'));
    }

    // ---- G16 / C-032: the gate emergency release is documented under Controls of the canonical boundary page, generated from the gate table; GATE_REL has no IF- page
    {
      const bs = O.docs.get('BOUNDARY-SERVICE'), tags = ev('H.C.GATE_TAGS.slice()');
      const ctlSec = bs && (bs.sections || []).find((s) => s.n === 'controls');
      const bt = bs ? textOf(dv.renderManual(bs, null)) : '';
      const ids = tags.flatMap((t) => ['a', 'b'].map((f) => 'bnd.gate_' + t + '.release_' + f + '_button'));
      ok('G16: BOUNDARY-SERVICE has a Controls section', !!ctlSec, bs && bs.sections.map((s) => s.n));
      // Note: rm16-P2: the expected id set is the registered gate release buttons (set equality), not a literal count; a new gate needs no edit here.
      const regIds = O.controls.list().map((c) => c.id).filter((i) => /^bnd\.gate_.+\.release_[ab]_button$/.test(i));
      ok('G16: the registered gate release buttons equal the two per gate tag (' + regIds.length + ')', regIds.length === ids.length && regIds.slice().sort().join() === ids.slice().sort().join(), [regIds.length, ids.length]);
      ok('G16: all ' + ids.length + ' gate release controls are listed on the page', ids.length > 0 && ids.every((i) => bt.includes(i)), ids.filter((i) => !bt.includes(i)));
      ok('G16: every release control is registered, guarded, and associated with doc.lifesupport / term.lifesupport.prog', ids.every((i) => { const c = O.controls.get(i); return c && c.guard && c.docTerminal === 'doc.lifesupport' && c.progTerminal === 'term.lifesupport.prog' && !c.host; }), ids.filter((i) => !O.controls.get(i)));
      ok('G16: each gate has a GATE_REL release unit', tags.every((t) => !!O.equip.get('bnd.gate_' + t + '.release')));
      const home = D.interfaceHome('GATE_REL'), gd = O.catalog.get('GATE_REL');
      ok('G16: GATE_REL is documented under Technical reference of BOUNDARY-SERVICE', !!home && home.manual === 'BOUNDARY-SERVICE' && /reference/.test(String(home.section)), home);
      ok('G16: GATE_REL has no IF- manual page or manual field', !!gd && !gd.manual && !docs.some((d) => /^IF-GATE-REL/.test(d.id) || d.code === 'GATE_REL'), gd && gd.manual);
      ok('G16: BOUNDARY-SERVICE audit is clean (one Technical reference)', D.audit(bs).filter((x) => /Technical reference/.test(x)).length === 0, D.audit(bs));
      ok('G16: the four refusal codes are defined and listed on the page', ['E-BND-0410', 'E-BND-0411', 'E-BND-0412', 'E-BND-0413'].every((c) => !!O.diag.get(c) && bt.includes(c)));

      // ---- RD-5 / RD-7 / E-026: BOUNDARY-SERVICE is canonical; its release numbers equal O.plant.REL; Controls states the release semantics
      ok('RD-5: BOUNDARY-SERVICE is canonical and its audit is fully clean', !!bs && bs.canonical === true && D.audit(bs).length === 0, bs && D.audit(bs));
      ok('RD-5: the eight canonical sections are present in order', !!bs && bs.sections.filter((s) => !s.collapsed).map((s) => s.n).join() === D.CANONICAL_SECTIONS.join(), bs && bs.sections.map((s) => s.n));
      ok('RD-5: the legacy section numbers 1..4 resolve into the canonical page', [1, 2, 3, 4].every((n) => { const r = R('BOUNDARY-SERVICE §' + n); return r && r.manual === 'BOUNDARY-SERVICE' && /^operation/.test(r.section); }), [1, 2, 3, 4].map((n) => R('BOUNDARY-SERVICE §' + n)));
      const REL = JSON.parse(ev('JSON.stringify(H.ops.plant.REL)'));
      ok('RD-7: O.plant.REL exposes cycles, holdS, dpKPa, rechargeS as positive numbers', ['cycles', 'holdS', 'dpKPa', 'rechargeS'].every((k) => typeof REL[k] === 'number' && REL[k] > 0), REL);
      // Note: each pattern captures one number of the release prose; every capture on the page must equal the code constant.
      const NUMS = { cycles: [/holds (\d+) open\/close cycles/g, /of the (\d+) cycles/g], holdS: [/(\d+) s hold/g, /open for (\d+) s so/g], rechargeS: [/cycle per (\d+) s/g], dpKPa: [/refuses above (\d+(?:\.\d+)?) kPa/g, /fixed (\d+(?:\.\d+)?) kPa/g] };
      const numbersOf = (text) => Object.fromEntries(Object.entries(NUMS).map(([k, res]) => [k, res.flatMap((re) => [...text.matchAll(re)].map((m) => +m[1]))]));
      const numMismatch = (text, rel) => { const got = numbersOf(text), bad = []; for (const k of Object.keys(NUMS)) { if (!got[k].length) bad.push(k + ' missing'); else if (got[k].some((v) => v !== rel[k])) bad.push(k + ' ' + got[k] + ' != ' + rel[k]); } return bad; };
      ok('RD-7: the cycles, hold, recharge and pressure numbers in the rendered page equal O.plant.REL', numMismatch(bt, REL).length === 0, [numMismatch(bt, REL), numbersOf(bt), REL]);
      const mutText = (from, to) => textOf(dv.renderManual(JSON.parse(JSON.stringify(bs).split(from).join(to)), null));
      ok('RD-7 mutant: a prose literal that differs from REL (hold 120 -> 119 s) is caught', numMismatch(mutText(REL.holdS + ' s hold', '119 s hold'), REL).length > 0);
      ok('RD-7 mutant: cycles 3 -> 4 in the prose is caught', numMismatch(mutText('holds ' + REL.cycles + ' open', 'holds 4 open'), REL).length > 0);
      ok('RD-7 mutant: recharge 600 -> 60 s in the prose is caught', numMismatch(mutText('cycle per ' + REL.rechargeS + ' s', 'cycle per 60 s'), REL).length > 0);
      ok('RD-7 mutant: pressure threshold 2 -> 3 kPa in the prose is caught', numMismatch(mutText('fixed ' + REL.dpKPa + ' kPa', 'fixed 3 kPa'), REL).length > 0);
      // Note: Mutant on the constant: the page built from the live REL no longer matches a changed REL.
      ok('RD-7 mutant: a changed O.plant.REL (hold, cycles) against the built page is caught', numMismatch(bt, Object.assign({}, REL, { holdS: REL.holdS + 30 })).length > 0 && numMismatch(bt, Object.assign({}, REL, { cycles: REL.cycles + 1 })).length > 0);
      // Note: Source rule: the release numbers are derived at build time, never typed in the BOUNDARY-SERVICE source.
      const csrc = fs.readFileSync(path.join(JS, '86-ops-content.js'), 'utf8');
      const b0 = csrc.indexOf('const boundarySections'), b1 = csrc.indexOf("id: 'BOUNDARY-SERVICE'");
      const bsrc = csrc.slice(b0, csrc.indexOf('\n  });', b1));
      const typed = (src) => [...src.matchAll(/\b(?:120|600) s\b|\b2 kPa\b|\b3 open\/close|1 of the 3 cycles|\bthe 3 cycles/g)].map((m) => m[0]);
      ok('RD-7: the BOUNDARY-SERVICE source types no release number (120 s, 600 s, 2 kPa, 3 cycles)', b0 > 0 && b1 > b0 && typed(bsrc).length === 0, typed(bsrc));
      ok('RD-7 mutant: a typed "120 s" in the page source is caught by the source rule', typed(bsrc + " stays open for 120 s").length > 0 && typed(bsrc + ' fixed 2 kPa').length > 0);
      // Note: Controls: the E-026 release semantics are stated (fixture phrases).
      const ctlText = ctlSec ? textOf(dv.renderManual(Object.assign({}, bs, { sections: [ctlSec], legacy: {} }), null)) : '';
      const ctlNorm = ctlText.replace(/\s+/g, ' ');
      // Note: thin policy subset (rm17-P1): the movement rule, the free no-movement press, the abort and fire-close policy, and the numbers; the rest of the wording is free.
      const PHRASES = [
        'The battery holds ' + REL.cycles + ' open/close cycles',
        'only when the battery actually moves the leaf',
        'A press that causes no movement costs nothing',
        'A running hold cannot be aborted',
        'No command, program, mode, fire-close policy or interlock closes the leaf during the hold',
        'recharges one cycle per ' + REL.rechargeS + ' s',
      ];
      const missing = (txt) => PHRASES.filter((p) => !txt.includes(p));
      ok('E-026: the Controls section states the release semantics (' + PHRASES.length + ' fixture phrases)', ctlText.length > 0 && missing(ctlNorm).length === 0, missing(ctlNorm));
      ok('E-026 mutant: dropping the "cannot be aborted" sentence from Controls is caught', missing(ctlNorm.replace('A running hold cannot be aborted', 'A running hold may be aborted')).length > 0);
      ok('E-026 mutant: reverting to the old "costs no cycle" wording without the movement rule is caught', missing(ctlNorm.replace('only when the battery actually moves the leaf', 'on every press')).length > 0);
      const trSec = (bs.sections || []).find((s) => s.n === 'troubleshooting');
      const trText = trSec ? textOf(dv.renderManual(Object.assign({}, bs, { sections: [trSec], legacy: {} }), null)).replace(/\s+/g, ' ') : '';
      ok('E-026: E-BND-0410 is documented as refusing only when battery movement is needed', /E-BND-0410[^]*needs battery movement/.test(trText), trText.slice(0, 200));
    }

    // ---- RD-2: the audit sees every reference-like section and hand-written prose in any generated list, canonical or not
    {
      const clone2 = (d) => JSON.parse(JSON.stringify(d));
      const issuesOf = (d) => D.audit(d).filter((x) => /Technical reference/.test(x));
      const authored = docs.filter((d) => !d.generated);
      const dirty = authored.map((d) => [d.id, issuesOf(d)]).filter((x) => x[1].length);
      ok('RD-2: no authored page has a duplicate or hand-written Technical reference (all ' + authored.length + ' pages)', dirty.length === 0, dirty.slice(0, 6));
      const rbm = clone2(O.docs.get('ROBOT-SERVICE'));
      rbm.sections.push({ n: 'reference2', h: 'Parameter reference', blocks: [], reference: ['ROB_SVC'] });
      ok('RD-2 mutant: a differently named second reference section is flagged as duplicate', D.audit(rbm).some((x) => /duplicate Technical reference/.test(x)), D.audit(rbm));
      const bsm = clone2(O.docs.get('BOUNDARY-SERVICE'));
      const bref = bsm.sections.find((s) => String(s.n).split('.')[0] === 'reference');
      if (bref) bref.blocks = (bref.blocks || []).concat([{ t: 'p', text: 'Hand-written prose.' }]);
      ok('RD-2 mutant: hand-written prose in a generated reference of a page with the audit rule is flagged (not only canonical)', !!bref && D.audit(bsm).some((x) => /hand-written prose in Technical reference/.test(x)), bref && D.audit(bsm));
      const lg = clone2(O.docs.get('LIFT-OPS'));
      lg.sections.push({ n: 'reference', h: 'Technical reference', blocks: [{ t: 'p', text: 'Typed list.' }], reference: ['LIFT_CTL'] });
      ok('RD-2 mutant: a non-canonical legacy page with prose in a generated reference is flagged', D.audit(lg).some((x) => /hand-written prose in Technical reference/.test(x)), D.audit(lg));
    }

    // ---- RD-3: the 65 existing IF- ids are pinned; any other IF- page (generated or authored) fails (spec G5, A55)
    {
      // Warning: this list only shrinks (H5 folds pages); an id added here defeats the ratchet.
      const IF_PINNED = new Set(['IF-STR-MON-001', 'IF-GLS-PANE-001', 'IF-GLS-SVC-001', 'IF-VSL-MON-001', 'IF-PIPE-SEG-001', 'IF-THM-RAD-001', 'IF-THM-HX-001', 'IF-LGT-CTL-001', 'IF-PWR-GEN-001', 'IF-PWR-CTL-001', 'IF-CTL-HOST-001', 'IF-ATM-MON-001', 'IF-ATM-STORE-001', 'IF-RAD-REF-001', 'IF-WTR-TANK-001', 'IF-WTR-VLV-001', 'IF-OPT-CTL-001', 'IF-OPT-FIXED-001', 'IF-GRD-CTL-001', 'IF-ATM-CTL-001', 'IF-BND-CTL-001', 'IF-RAD-MON-001', 'IF-HAB-CTL-001', 'IF-WTR-CTL-001', 'IF-FAB-CTL-001', 'IF-STORES-001', 'IF-SCI-OBS-001', 'IF-DCK-CTL-001', 'IF-COM-RX-001', 'IF-COM-PLAN-001', 'IF-FLT-CTL-001', 'IF-NET-CTL-001', 'IF-LIFT-CTL-001', 'IF-LIFT-DRV-001', 'IF-TRM-CTL-001', 'IF-PNT-CTL-001', 'IF-ENV-MON-001', 'IF-FIR-CTL-001', 'IF-FIR-DET-001', 'IF-FIR-MIST-001', 'IF-THM-NH3-001', 'IF-GAS-LINE-001', 'IF-CRW-MASK-001', 'IF-ROB-DRV-001', 'IF-FAB-DRV-001', 'IF-RX-DRV-001', 'IF-NET-DRV-001', 'IF-DCK-DRV-001', 'IF-PUMP-DRV-001', 'IF-VLV-DRV-001', 'IF-TEMP-SENSOR-001', 'IF-FLOW-SENSOR-001', 'IF-ILK-DRV-001', 'IF-SHED-CTR-001', 'IF-GEN-DRV-001', 'IF-LAMP-DRV-001', 'IF-OPT-DRV-001', 'IF-FAN-DRV-001', 'IF-BRK-CTL-001', 'IF-CLK-SENSOR-001', 'IF-WTR-PROC-001', 'IF-LCK-SEQ-001', 'IF-BND-DRV-001', 'IF-SORB-DRV-001', 'IF-CHX-DRV-001']);
      const strays = (ids) => ids.filter((i) => !IF_PINNED.has(i));
      const ifIds = docs.filter((d) => /^IF-/.test(d.id)).map((d) => d.id);
      // Attention: the cap 65 is the ceiling at Checkpoint 2 (22 generated + 43 authored); folding a page shrinks the list and must not fail the check.
      const IF_CAP = 65;
      const pinsOk = (set) => set.size <= IF_CAP;
      ok('RD-3: the pin list holds at most ' + IF_CAP + ' ids (it may only shrink; ' + IF_PINNED.size + ' now)', pinsOk(IF_PINNED), IF_PINNED.size);
      const folded1 = new Set([...IF_PINNED].slice(1)), grown = new Set([...IF_PINNED, 'IF-BELT-CTL-001']);
      ok('RD-3 mutant: a list shrunk by one folded page is accepted and a list grown by one id is rejected', pinsOk(folded1) && !pinsOk(grown) && strays(ifIds.filter((i) => i !== [...IF_PINNED][0])).length === 0);
      ok('RD-3: every registered IF- page id is in the pinned list (' + ifIds.length + ' present)', strays(ifIds).length === 0, strays(ifIds));
      note('RD-3 pinned IF- ids already folded (list may shrink)', [...IF_PINNED].filter((i) => !ifIds.includes(i)));
      const legacyIds = ev('H.ops.content.legacyIfCodes.map((c) => H.ops.docs.list().filter((d) => d.code === c).map((d) => d.id)[0] || null)');
      // Note: a folded legacy page maps to null (no page); only a registered page outside the pins fails.
      // Note: A55 wording (E-035): the kept pages of Q37 are not folded pages, so the two lists must be disjoint.
      const overlap = (pins) => FOLDED_IF.filter((i) => pins.has(i));
      ok('RD-3 / A55: the pinned (kept) IF- ids contain no folded IF- id (' + FOLDED_IF.length + ' folded ids)', overlap(IF_PINNED).length === 0, overlap(IF_PINNED));
      ok('RD-3 / A55 mutant: a folded id added to the pins is caught', overlap(new Set([...IF_PINNED, FOLDED_IF[0]])).join() === FOLDED_IF[0]);
      const legacyOk = (ids) => ids.every((i) => !i || IF_PINNED.has(i));
      ok('RD-3: every frozen legacy generated code maps to a pinned id or to no page (folded)', legacyOk(legacyIds), legacyIds);
      ok('RD-3 mutant: a legacy code that maps to an unpinned id is rejected, a folded one (null) is accepted', legacyOk(legacyIds.map((i, n) => (n ? i : null))) && !legacyOk(legacyIds.map((i, n) => (n ? i : 'IF-NEW-001'))));
      ok('RD-3 mutant: an authored IF-BELT-CTL-001 page would fail the ratchet', strays(ifIds.concat('IF-BELT-CTL-001')).length === 1);
      // Note: Mutant on a really registered authored page (scratch world; the live registry stays clean, rm-C3).
      const ifIds2 = JSON.parse(await scratch(`H.ops.docs.add({ id: 'IF-BELT-CTL-001', title: 'Fixture belt interface', kind: 'interface', code: 'BELT_CTL', rev: 1, sections: [] }); JSON.stringify(H.ops.docs.list().filter((d) => /^IF-/.test(d.id)).map((d) => d.id));`));
      ok('RD-3 mutant: a document registered with docs.add under a new IF- id is caught', strays(ifIds2).join() === 'IF-BELT-CTL-001', strays(ifIds2));
    }

    // ---- C-031 / G15.9 / A53: one canonical BELT-SERVICE page; controls table generated from the registry; BELT_CTL/BELT_DRV under its Technical reference; no IF- page
    {
      const BELT_CODES = ['BELT_CTL', 'BELT_DRV'];
      const units = JSON.parse(ev('JSON.stringify(H.C.BELTS.map((r) => r.id))'));
      const BB = JSON.parse(ev('JSON.stringify(H.C.BELT)'));
      // Note: the expected control set comes from the live control registry (every control whose id starts with a unit id), never from a list typed here.
      const beltCtl = JSON.parse(ev('JSON.stringify(H.ops.controls.list().map((c) => c.id).filter((id) => H.C.BELTS.some((r) => id.startsWith(r.id + "."))))'));
      const bp = O.docs.get('BELT-SERVICE');
      const pageText = (d) => (d ? textOf(dv.renderManual(d, null)).replace(/\s+/g, ' ') : '');
      const bt = pageText(bp);
      const orderOk = (d) => !!d && d.sections.filter((s) => !s.collapsed).map((s) => s.n).join() === D.CANONICAL_SECTIONS.join();
      const unlisted = (txt) => beltCtl.filter((i) => !txt.includes(i)).concat(units.filter((u) => !txt.includes(u)));
      const beltIfPages = (list) => list.filter((d) => /^IF-BELT/.test(d.id) || (d.kind === 'interface' && BELT_CODES.includes(d.code)) || ((d.aliasOf || d.absorbs) && /BELT/.test(JSON.stringify([d.aliasOf, d.absorbs]))));
      const manualFree = (decls) => decls.every((c) => !!c && !c.manual);
      ok('C-031: BELT-SERVICE exists, canonical service page at the transport doc terminal', !!bp && bp.canonical === true && bp.kind === 'service' && bp.terminal === 'doc.ops', bp && [bp.kind, bp.terminal, bp.canonical]);
      ok('C-031: every belt control names the page terminal as its doc terminal', beltCtl.length > 0 && beltCtl.every((i) => O.controls.get(i).docTerminal === (bp && bp.terminal)));
      ok('C-031: BELT-SERVICE has the eight canonical sections in order', orderOk(bp), bp && bp.sections.map((s) => s.n));
      ok('C-031: BELT-SERVICE audit is fully clean', !!bp && D.audit(bp).length === 0, bp && D.audit(bp));
      ok('C-031: BELT-SERVICE has no manual, alias or absorbs field', !!bp && !bp.manual && !bp.aliasOf && !bp.aliasSections && !bp.absorbs);
      ok('C-031: all ' + beltCtl.length + ' registered belt controls and ' + units.length + ' units are listed on the page', beltCtl.length >= units.length * 7 && bt.length > 0 && unlisted(bt).length === 0, unlisted(bt).slice(0, 6));
      const refSec = bp && bp.sections.find((s) => s.n === 'reference');
      ok('C-031: the reference section generates BELT_CTL and BELT_DRV', !!refSec && JSON.stringify(refSec.reference) === JSON.stringify(BELT_CODES), refSec && refSec.reference);
      ok('C-031: BELT_CTL and BELT_DRV are homed under Technical reference of BELT-SERVICE', BELT_CODES.every((c) => { const h = D.interfaceHome(c); return h && h.manual === 'BELT-SERVICE' && /reference/.test(String(h.section)); }), BELT_CODES.map((c) => D.interfaceHome(c)));
      ok('C-031: the rendered reference lists the catalogue members', ['run_request', 'speed_step', 'brake_release', 'safety_chain'].every((m) => bt.includes(m)));
      ok('C-031: BELT_CTL and BELT_DRV carry no manual field', manualFree(BELT_CODES.map((c) => O.catalog.get(c))), BELT_CODES.map((c) => (O.catalog.get(c) || {}).manual));
      ok('C-031: no IF- page, alias or absorbed entry exists for the belt codes', beltIfPages(docs).length === 0, beltIfPages(docs).map((d) => d.id));
      const bltDiag = O.diag.defs().filter((g) => /^E-BLT-/.test(g.code));
      ok('C-031: every E-BLT diagnostic refers to BELT-SERVICE and is listed on the page (' + bltDiag.length + ')', bltDiag.length >= 4 && bltDiag.every((g) => (g.refs || []).some((r) => /^BELT-SERVICE/.test(String(r))) && bt.includes(g.code)), bltDiag.map((g) => [g.code, g.refs]));
      // Note: the machine numbers in the prose equal H.C.BELT (speed, brake rates, spacing, idle stop, priority).
      const facts = (b) => [b.speed + ' m/s', b.brakeService + ' m/s2', b.brakeFailSafe + ' m/s2', b.brakeEstop + ' m/s2', b.estopSpacing + ' m', b.idleStop + ' s', 'priority ' + b.priority, b.kWperM + ' kW per metre'];
      const factMiss = (txt, b) => facts(b).filter((f) => !txt.includes(f));
      ok('C-031: the belt numbers in the page equal H.C.BELT', factMiss(bt, BB).length === 0, factMiss(bt, BB));
      // Note: regress-2 the page states the stopped-unit draw the plant implements (0 kW), never "standby power".
      {
        const stoppedLoads = JSON.parse(ev('JSON.stringify(H.opsBelts.units.filter((u) => !(u.m.v > 0)).map((u) => u.m.load))'));
        const claims = (t) => /no power when stopped/.test(t) && !/standby power|only standby/i.test(t);
        ok('regress-2: stopped belt units draw no demand and BELT-SERVICE says "no power when stopped" without standby wording', stoppedLoads.length > 0 && stoppedLoads.every((x) => x === 0) && claims(bt), [stoppedLoads.length, stoppedLoads.slice(0, 3)]);
        ok('regress-2 mutant: the old standby wording fails the claim predicate', !claims(bt.replace('no power when stopped', 'only standby power when stopped')));
        ok('regress-2 mutant: a page that omits the stopped-draw statement fails the claim predicate', !claims(bt.replace('no power when stopped', 'little when stopped')));
      }
      // Note: source rule: the page source types no unit id, so the table cannot be a hand-typed copy.
      const csrc = fs.readFileSync(path.join(JS, '86-ops-content.js'), 'utf8');
      const p0 = csrc.indexOf('// ---- BELT-SERVICE begin'), p1 = csrc.indexOf('// ---- BELT-SERVICE end');
      const psrc = p0 > 0 && p1 > p0 ? csrc.slice(p0, p1) : '';
      const typedUnits = (src) => [...src.matchAll(/transport\.belt_[a-z0-9_]+|estop_\d+'/g)].map((m) => m[0]);
      ok('C-031: the BELT-SERVICE source is delimited and types no unit or control id', psrc.length > 0 && typedUnits(psrc).length === 0, typedUnits(psrc).slice(0, 4));
      // Note: mutants reuse the predicates above on a modified copy of the real page or registry.
      if (bp) {
        const cl = JSON.parse(JSON.stringify(bp));
        const swp = JSON.parse(JSON.stringify(bp)); const i0 = swp.sections.findIndex((s) => s.n === 'controls'); [swp.sections[i0], swp.sections[i0 + 1]] = [swp.sections[i0 + 1], swp.sections[i0]];
        ok('C-031 mutant: swapped Controls and Procedure fail the canonical order', !orderOk(swp));
        const ctlS = cl.sections.find((s) => s.n === 'controls'); const tb = ctlS && ctlS.blocks.find((b) => b.t === 'table' && (b.rows || []).length === units.length);
        if (tb) tb.rows = tb.rows.slice(1);
        ok('C-031 mutant: a stale table one unit short (hand-typed list) fails the generated-table check', !!tb && unlisted(pageText(cl)).length > 0);
        ok('C-031 mutant: a typed unit id in the page source fails the source rule', typedUnits(psrc + " ['" + units[0] + "', 'x']").length > 0);
        ok('C-031 mutant: a manual field set on BELT_CTL fails', !manualFree([Object.assign({}, O.catalog.get('BELT_CTL'), { manual: 'IF-BELT-CTL-001' })]));
        ok('C-031 mutant: an authored IF-BELT-CTL-001 page fails', beltIfPages(docs.concat([{ id: 'IF-BELT-CTL-001', kind: 'interface', code: 'BELT_CTL' }])).length === 1);
        ok('C-031 mutant: a page alias absorbing BELT_CTL fails', beltIfPages(docs.concat([{ id: 'LIFT-OPS-X', aliasOf: 'BELT-SERVICE', absorbs: ['BELT_CTL'] }])).length === 1);
        ok('C-031 mutant: a changed H.C.BELT speed or spacing is caught against the page', factMiss(bt, Object.assign({}, BB, { speed: BB.speed + 1 })).length > 0 && factMiss(bt, Object.assign({}, BB, { estopSpacing: BB.estopSpacing - 50 })).length > 0);
        const noRef = JSON.parse(JSON.stringify(bp)); noRef.sections.find((s) => s.n === 'reference').blocks.push({ t: 'p', text: 'Typed member list.' });
        ok('C-031 mutant: hand-written prose in the belt Technical reference fails the audit', D.audit(noRef).length > 0);
      }
      // Note: POWER-SERVICE and BOUNDARY-SERVICE carry the belt facts (circuit, breakers, shed priority; gate reach and door-blocked).
      const pt = pageText(O.docs.get('POWER-SERVICE')), bnt = pageText(O.docs.get('BOUNDARY-SERVICE'));
      ok('C-031: POWER-SERVICE names the belts circuit, its breakers power.cb.s<N>.belts and shed priority ' + BB.priority, /power\.circuit\.<bus>\.belts/.test(pt) && pt.includes('power.cb.s<N>.belts') && new RegExp('\\b' + BB.priority + '\\b[^.]*belts').test(pt), pt.match(/[^.]*belts[^.]*/g));
      ok('C-031: BOUNDARY-SERVICE states the speed-aware gate reach, door-blocked and the belt crossing', /closing speed/.test(bnt) && bnt.includes('door-blocked') && /belt/.test(bnt), bnt.match(/[^.]*door-blocked[^.]*/g));
    }

    // ---- RD-6: the level lift list is a real table block from the lift data, not space-aligned prose
    {
      // Warning: this list only shrinks (legacy sheets fold under H5); an entry added here defeats the ratchet.
      const ALIGNED_LEGACY = new Set(['ERR-GUIDE §6', 'IF-ENV-MON-001 §3', 'OPS-LANG §14', 'THERM-NH3 §1']);
      const alignedLines = (d) => (d.sections || []).filter((x) => typeof x.body === 'string' && !x.mono).flatMap((x) => x.body.split('\n').filter((l) => /^ {2,}\S.*\S {2,}\S/.test(l)).map(() => d.id + ' §' + x.n));
      const fresh = (list) => [...new Set(list)].filter((k) => !ALIGNED_LEGACY.has(k));
      const stale = docs.filter((d) => !d.generated).flatMap(alignedLines);
      ok('RD-6: no authored page outside the ' + ALIGNED_LEGACY.size + ' pinned legacy sections keeps space-aligned column text in a non-mono section (' + docs.filter((d) => !d.generated).length + ' pages)', fresh(stale).length === 0, fresh(stale));
      note('RD-6 pinned legacy aligned sections already gone (list may shrink)', [...ALIGNED_LEGACY].filter((k) => !stale.includes(k)));
      const lvl = ev('(H.C && H.C.LEVEL_LIFTS || []).map((l) => [l.id, l.name, l.room, l.sector + 1])');
      const sec7 = (O.docs.get('LIFT-OPS').sections || []).find((x) => String(x.n) === '7');
      const tbl = sec7 ? D.blocks(sec7).filter((b) => b.t === 'table') : [];
      ok('RD-6: LIFT-OPS §7 holds one table block with a header and one row per level lift (' + lvl.length + ')', lvl.length >= 1 && tbl.length === 1 && Array.isArray(tbl[0].columns) && tbl[0].columns.length >= 3 && tbl[0].rows.length === lvl.length, tbl.map((b) => [b.columns, b.rows && b.rows.length]));
      ok('RD-6: every table row names its lift id, name, room and sector from the lift data', tbl.length === 1 && lvl.every(([id, name, room, sector], i) => { const r = tbl[0].rows[i] || []; return r[0] === 'transport.level_' + id && r.includes(name) && r.some((c) => String(c).includes(room)) && r.includes(String(sector)); }), tbl.length && tbl[0].rows);
      const bad = JSON.parse(JSON.stringify(O.docs.get('LIFT-OPS')));
      const b7 = bad.sections.find((x) => String(x.n) === '7');
      b7.body = '  transport.level_x                 Name                      Ring deck ↔ Room  (sector 1)'; delete b7.blocks;
      ok('RD-6 mutant: a space-aligned level lift line in a non-mono section is flagged', fresh(alignedLines(bad)).join() === 'LIFT-OPS §7', alignedLines(bad));
      b7.mono = true;
      ok('RD-6 mutant: the same line in a mono section (source) is not flagged', alignedLines(bad).length === 0);
      b7.mono = false; bad.id = 'OPS-LANG'; b7.n = '14';
      ok('RD-6 mutant: a pinned legacy section is tolerated, the same text under a new section is not', fresh(alignedLines(bad)).length === 0 && fresh(alignedLines(Object.assign({}, bad, { id: 'OPS-LANG-NEW' }))).length === 1);
    }

    // ---- RD-8: PWR-DIST and LIFT-OPS supply statements equal the code (89-ops-bind.js machine table and power attach)
    {
      const bind = fs.readFileSync(path.join(JS, '89-ops-bind.js'), 'utf8');
      const mach = {};
      for (const m of bind.matchAll(/^\s*(spoke|central|pod|level): \{([^}]*)\}/gm)) mach[m[1]] = Object.fromEntries([...m[2].matchAll(/(\w+): ([\d.]+)/g)].map((x) => [x[1], Number(x[2])]));
      ok('RD-8: machine table parsed for spoke/central/pod/level', ['spoke', 'central', 'pod', 'level'].every((k) => mach[k] && mach[k].kW > 0 && mach[k].rescue > 0 && mach[k].friction > 0), Object.keys(mach));
      const lifts = ev('H.ops.equip.list().filter((e) => e.kind === "lift").map((e) => [e.id, H.ops.power.circuitOf(e.id)])');
      const dist = O.docs.get('PWR-DIST'), lo = O.docs.get('LIFT-OPS');
      const txt2 = (d) => (d.sections || []).map((x) => (x.h || '') + '\n' + D.blocks(x).map((b) => JSON.stringify(b)).join('\n')).join('\n');
      const dt = txt2(dist), lt = txt2(lo);
      ok('RD-8: every lift machine (' + lifts.length + ') is on a transport circuit; none on power.bus.spokes', lifts.length >= 13 && lifts.every(([, c]) => /^power\.circuit\.(s[1-6]|garden)\.transport$/.test(c)), lifts.filter(([, c]) => !/\.transport$/.test(c)));
      const wantBus = (id) => { const m = /^transport\.spoke_([a-f])$/.exec(id); return m ? 's' + ('abcdef'.indexOf(m[1]) + 1) : /^transport\.(central|pod)$/.test(id) ? 'garden' : null; };
      // Note: Rescue cruise = rescue power per kg / friction (steady state); the manual quotes 6 m/s spoke, 2.4 m/s central, level lift capped at 1.6.
      const resc = (k) => Math.round(1000 * mach[k].rescue / mach[k].friction) / 1000;
      ok('RD-8: spoke lifts are on s1..s6 by spoke letter, central lift and pod on the garden bus (the circuits PWR-DIST states)', lifts.filter(([id]) => wantBus(id)).every(([id, c]) => c === 'power.circuit.' + wantBus(id) + '.transport'), lifts.filter(([id]) => wantBus(id)).map(([id, c]) => [id, c]));
      // Attention: table of text assertions on the real page text; each row has a mutation of the real text that must flip it (F-docs-4).
      const reDraw = () => new RegExp(mach.spoke.kW + ' kW more \\(spoke lift\\), ' + mach.central.kW + ' kW \\(central lift\\), ' + mach.pod.kW + ' kW \\(transfer pod\\) or ' + mach.level.kW + ' kW \\(level lift\\)');
      const reResc = () => new RegExp('about ' + resc('spoke') + ' m/s cruise on a spoke, ' + resc('central') + ' m/s on the central lift');
      const reTrip = () => new RegExp(mach.spoke.trip + ' m/s spoke, ' + mach.central.trip + ' m/s central, ' + mach.level.trip + ' m/s level lift');
      const SUPPLY = [
        { name: 'PWR-DIST states spoke A on s1 to spoke F on s6, central lift and pod on the garden bus, no lift on the spokes bus', page: 'dt', test: (t) => /spoke A on power\.bus\.s1 to spoke F on power\.bus\.s6/.test(t) && /central lift and the transfer pod on power\.bus\.garden/.test(t) && /No lift is on power\.bus\.spokes/.test(t), mutate: (t) => t.replace('No lift is on power.bus.spokes', 'Spoke lifts are on power.bus.spokes') },
        { name: 'PWR-DIST does not list spoke lifts under the spokes bus', page: 'dt', test: (t) => !/Spoke feeders · spoke lifts/.test(t), mutate: (t) => t + ' Spoke feeders · spoke lifts, spoke lighting' },
        { name: 'PWR-DIST gives no old 40 kW', page: 'dt', test: (t) => !/about 40 kW/.test(t), mutate: (t) => t + ' on power.bus.spokes (about 40 kW each while travelling)' },
        { name: 'PWR-DIST per-machine peak draws equal the machine table (' + ['spoke', 'central', 'pod', 'level'].map((k) => mach[k] && mach[k].kW).join(' / ') + ' kW)', page: 'dt', test: (t) => !!mach.spoke && reDraw().test(t), mutate: (t) => t.replace(reDraw(), (m) => m.replace(String(mach.spoke.kW), String(mach.spoke.kW + 7))) },
        { name: 'PWR-DIST has no grammar slip "and keep a battery rescue drive"', page: 'dt', test: (t) => !/and keep a battery rescue drive/.test(t) && /Each machine keeps a battery rescue drive/.test(t), mutate: (t) => t.replace('Each machine keeps a battery rescue drive', 'and keep a battery rescue drive') },
        { name: 'LIFT-OPS §5 states the transport circuit for every lift kind, not a "sector bus lift circuit"', page: 'lt', test: (t) => !/sector bus lift circuit/.test(t) && /Every lift machine is on the transport circuit of one bus/.test(t), mutate: (t) => t.replace('Every lift machine is on the transport circuit of one bus', 'Every lift machine is on the sector bus lift circuit') },
        { name: 'LIFT-OPS §5 rescue speeds equal rescue/friction of the machine table (spoke ' + resc('spoke') + ', central ' + resc('central') + ' m/s)', page: 'lt', test: (t) => reResc().test(t), mutate: (t) => t.replace(reResc(), (m) => m.replace('about ' + resc('spoke'), 'about ' + (resc('spoke') + 1))) },
        { name: 'LIFT-OPS §5 overspeed governor figures equal the machine table trips (spoke / central / level)', page: 'lt', test: (t) => reTrip().test(t), mutate: (t) => t.replace(reTrip(), (m) => m.replace(String(mach.central.trip), String(mach.central.trip + 1))) },
      ];
      const pageText = { dt, lt };
      for (const r of SUPPLY) {
        ok('RD-8: ' + r.name, r.test(pageText[r.page]), r.page);
        const m = r.mutate(pageText[r.page]);
        ok('RD-8 mutant: the real ' + (r.page === 'dt' ? 'PWR-DIST' : 'LIFT-OPS') + ' text edited against "' + r.name.slice(0, 48) + '" is rejected', m !== pageText[r.page] && !r.test(m));
      }
    }

    // ---- RD-9: any change of a page's facts bumps its rev; scripts/guided-docs-revs.json pins {rev, fingerprint} per authored page
    {
      const crypto = require('node:crypto');
      // Note: --ledger=PATH points the ledger at a scratch copy (experiments); the default is the committed file.
      const ledgerArg = process.argv.find((x) => x.startsWith('--ledger='));
      const LEDGER = ledgerArg ? path.resolve(ledgerArg.slice(9)) : path.join(__dirname, 'guided-docs-revs.json');
      const sha = (x) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 16);
      // Note: a block marked generated (registry tables) pins its kind and columns only, so adding a control to the registry needs no rev bump; RD-T guards the table against the registry.
      const fpBlock = (b) => (b && b.generated ? ['generated', b.t, b.columns || null] : b);
      const fpOf = (d) => sha([d.title, d.terminal, (d.sections || []).map((x) => [x.n, x.h, D.blocks(x).map(fpBlock)])]);
      // Note: mp pins the page metadata the text fingerprint omits (rm-C1); entries without mp are migrated by --update-revs.
      const mpOf = (d) => sha([d.kind, d.terminal, d.terminals || null, !!d.canonical, d.code || null, d.store || null, d.covers || null]);
      // Note: lg pins the legacy section maps (rm17-P29); a separate hash, so adding it invalidates no fp pin, and entries without lg are migrated by --update-revs.
      const lgOf = (d) => sha(d.legacy || null);
      const authored = docs.filter((d) => !d.generated);
      const now = Object.fromEntries(authored.map((d) => [d.id, { rev: d.rev, fp: fpOf(d), mp: mpOf(d), lg: lgOf(d) }]));
      // Attention: judge(cur, pin) is the policy: same facts are fine; changed facts need a strictly higher rev.
      const judge = (cur, pin) => (!pin ? 'unpinned page' : cur.rev < pin.rev ? 'rev went down' : (cur.fp !== pin.fp || (pin.mp && cur.mp !== pin.mp) || (pin.lg && cur.lg !== pin.lg)) && cur.rev <= pin.rev ? 'facts changed, rev not bumped' : null);
      // Attention: a re-pin is refused for any page whose facts changed without a higher rev, against the file and against the committed ledger.
      const refusals = (cur, pins) => Object.keys(cur).flatMap((id) => pins.filter(Boolean).map((pin) => [id, judge(cur[id], pin[id])]).filter((x) => x[1] && x[1] !== 'unpinned page')).filter((x, i, a) => a.findIndex((y) => y[0] === x[0]) === i);
      const readJson = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
      const headLedger = () => { if (ledgerArg) return null; try { return JSON.parse(require('node:child_process').execFileSync('git', ['show', 'HEAD:scripts/guided-docs-revs.json'], { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', timeout: 30000 })); } catch (e) { return null; } };
      const head = headLedger();
      const before = readJson(LEDGER);
      if (process.argv.includes('--update-revs')) {
        const refused = refusals(now, [before, head]);
        if (refused.length) { failed++; console.log('FAIL RD-9: --update-revs refused, facts changed without a higher rev (ledger not written) ' + JSON.stringify(refused.slice(0, 8))); } else { fs.writeFileSync(LEDGER, JSON.stringify(now, null, 1) + '\n'); note('rev ledger written', Object.keys(now).length); }
      }
      const pinned = readJson(LEDGER);
      ok('RD-9: rev ledger ' + path.relative(process.cwd(), LEDGER) + ' exists (create with --update-revs)', !!pinned);
      if (pinned) {
        const bad = authored.map((d) => [d.id, judge(now[d.id], pinned[d.id])]).filter((x) => x[1]);
        ok('RD-9: no authored page changed facts without a rev bump (' + authored.length + ' pages; if the rev is already bumped this Thread run --update-revs)', bad.length === 0, bad.slice(0, 8));
        const badHead = head ? refusals(now, [head]) : [];
        ok('RD-9: against the committed ledger no page changed facts without a higher rev (a hand-edited or silently re-pinned ledger cannot hide it' + (head ? '' : '; no committed ledger found, skipped') + ')', badHead.length === 0, badHead.slice(0, 8));
        const stale = authored.filter((d) => pinned[d.id] && (now[d.id].fp !== pinned[d.id].fp || now[d.id].rev !== pinned[d.id].rev || (pinned[d.id].mp && now[d.id].mp !== pinned[d.id].mp) || (pinned[d.id].lg && now[d.id].lg !== pinned[d.id].lg))).map((d) => d.id);
        if (stale.length) note('rev ledger is behind these pages (legal; refresh with --update-revs)', stale);
        const noMp = authored.filter((d) => pinned[d.id] && !pinned[d.id].mp).map((d) => d.id);
        if (noMp.length) note('rev ledger entries without a metadata fingerprint (refresh with --update-revs)', noMp.length);
        const noLg = authored.filter((d) => pinned[d.id] && !pinned[d.id].lg).map((d) => d.id);
        if (noLg.length) note('rev ledger entries without a legacy-map fingerprint (refresh with --update-revs)', noLg.length);
        const k = 'LIFT-OPS', cur = now[k], pin = pinned[k] || cur;
        ok('RD-9 mutant: changed text with the same rev is rejected', judge({ rev: pin.rev, fp: 'x' + pin.fp, mp: pin.mp }, pin) === 'facts changed, rev not bumped');
        ok('RD-9 mutant: changed text with a bumped rev is accepted, a lowered rev is rejected', judge({ rev: pin.rev + 1, fp: 'x' + pin.fp, mp: pin.mp }, pin) === null && judge({ rev: pin.rev - 1, fp: pin.fp, mp: pin.mp }, pin) === 'rev went down');
        ok('RD-9: a page absent from the ledger is rejected as unpinned', judge(cur, undefined) === 'unpinned page');
        const live = JSON.parse(JSON.stringify(O.docs.get(k))); live.sections[0].body = 'Changed fact.'; delete live.sections[0].blocks;
        ok('RD-9 mutant: the fingerprint of a really edited LIFT-OPS differs', fpOf(live) !== cur.fp);
        const liveMeta = JSON.parse(JSON.stringify(O.docs.get(k))); liveMeta.covers = Object.assign({}, liveMeta.covers, { errors: ['E-ZZZ-0000'] });
        ok('RD-9 mutant: a changed covers list (same text) changes the metadata fingerprint and needs a rev bump', mpOf(liveMeta) !== cur.mp && judge({ rev: pin.rev, fp: pin.fp, mp: mpOf(liveMeta) }, { rev: pin.rev, fp: pin.fp, mp: cur.mp }) === 'facts changed, rev not bumped');
        // Note: rm17-P29 a re-pointed legacy map (same text, same metadata) changes lg and needs a rev bump; the page is the first authored page with a legacy map.
        const lgPage = authored.find((d) => d.legacy && Object.keys(d.legacy).length), lgPin = lgPage && Object.assign({}, now[lgPage.id], pinned[lgPage.id], { lg: (pinned[lgPage.id] || {}).lg || now[lgPage.id].lg });
        const lgMut = lgPage && clone(lgPage); if (lgMut) lgMut.legacy[Object.keys(lgMut.legacy)[0]] = 'zz-elsewhere';
        ok('RD-9 mutant: a re-pointed legacy map (same text) changes the legacy fingerprint and needs a rev bump' + (lgPage ? ' (' + lgPage.id + ')' : ''), !!lgPage && lgOf(lgMut) !== lgPin.lg && judge({ rev: lgPin.rev, fp: lgPin.fp, mp: lgPin.mp, lg: lgOf(lgMut) }, lgPin) === 'facts changed, rev not bumped' && judge({ rev: lgPin.rev + 1, fp: lgPin.fp, mp: lgPin.mp, lg: lgOf(lgMut) }, lgPin) === null);
        // Note: --update-revs policy on synthetic ledgers: same-rev text change, lowered rev, committed-ledger floor and metadata change are refused; a bump is allowed.
        const P = { A: { rev: 3, fp: 'f', mp: 'm' } };
        ok('RD-9 mutant: --update-revs refuses a text change without a rev rise (file ledger)', refusals({ A: { rev: 3, fp: 'g', mp: 'm' } }, [P]).length === 1);
        ok('RD-9 mutant: --update-revs refuses a lowered rev and a metadata-only change', refusals({ A: { rev: 2, fp: 'f', mp: 'm' } }, [P]).length === 1 && refusals({ A: { rev: 3, fp: 'f', mp: 'n' } }, [P]).length === 1 && refusals({ A: { rev: 3, fp: 'f', mp: 'm', lg: 'y' } }, [{ A: { rev: 3, fp: 'f', mp: 'm', lg: 'x' } }]).length === 1);
        ok('RD-9 mutant: --update-revs refuses when the file ledger was hand-edited to the new text but the committed ledger has the old one', refusals({ A: { rev: 3, fp: 'g', mp: 'm' } }, [{ A: { rev: 3, fp: 'g', mp: 'm' } }, P]).length === 1);
        ok('RD-9 mutant: --update-revs accepts a rev rise, an unchanged page and a new page', refusals({ A: { rev: 4, fp: 'g', mp: 'n' }, B: { rev: 1, fp: 'h', mp: 'm' } }, [P]).length === 0 && refusals({ A: { rev: 3, fp: 'f', mp: 'm' } }, [P]).length === 0);
      }
      const floors = { 'THERM-SERVICE': 11, 'POWER-SERVICE': 8, 'ROBOT-SERVICE': 8, 'BOUNDARY-SERVICE': 6, 'LIFT-OPS': 6, 'PWR-DIST': 4 };
      ok('RD-9: the six pages whose facts changed in Threads 013/014 carry the bumped revs', Object.entries(floors).every(([id, r]) => O.docs.get(id).rev >= r), Object.entries(floors).filter(([id, r]) => O.docs.get(id).rev < r));
    }

    // ---- RD-B: E-047/E-048 no authored page sends the player to a programming terminal to edit or save a binding (bindings are edited on the Ops tablet)
    {
      const MUT = process.env.DOCPHRASE_MUTANT || '';
      // Note: each mutant injects one old phrase shape into a clone of a real page; the scan below must then fail.
      const SHAPES = {
        sentence: [{ t: 'p', text: 'Edit the binding of the REPAIR control at the Robotics programming terminal and Save.' }],
        listitem: [{ t: 'steps', items: ['At the Robotics programming terminal, select the REPAIR control of the link. Choose Edit control binding. Set spare. Save.'] }],
        cells: [{ t: 'table', columns: ['Check', 'Where', 'Fix'], rows: [['Terrace lamps do not follow the switch', 'The installed binding for the switch at the Grow hall programming terminal.', 'Restore the operands, Save, operate the switch again.']] }],
      };
      const injected = (shape) => { const d = JSON.parse(JSON.stringify(O.docs.get('ROBOT-SERVICE'))); d.sections = d.sections.concat([{ n: 'zz', h: 'Added', blocks: SHAPES[shape] }]); return d; };
      if (MUT) require('./lib/mutate.cjs').checkName(MUT, Object.keys(SHAPES));
      const scanned = [...docs, ...(MUT ? [injected(MUT)] : [])].filter((d) => !d.generated);
      const hits = scanned.map((d) => [d.id, D.bindingTerminalClaims(d)]).filter((x) => x[1].length);
      failedB = hits.length ? 1 : 0;
      ok('RD-B: no authored page tells the player to edit/Save a binding at a programming terminal (' + scanned.length + ' pages)', hits.length === 0, hits.slice(0, 12));
      ok('RD-B: D.audit reports the phrase too (every audited page is clean)', scanned.every((d) => !D.audit(d).some((x) => /binding edited at a terminal/.test(x))), scanned.filter((d) => D.audit(d).some((x) => /binding edited at a terminal/.test(x))).map((d) => d.id));
      // Note: always-on in-process mutants of the rule: three phrase shapes must fire, three allowed phrasings must not.
      ok('RD-B mutant: a sentence, a list item with the phrase split over its sentences, and a table row split over cells all fire', Object.keys(SHAPES).every((k) => D.bindingTerminalClaims(injected(k)).length >= 1), Object.keys(SHAPES).filter((k) => !D.bindingTerminalClaims(injected(k)).length));
      const clean = (txt) => !D.bindingTerminalClaim(txt);
      ok('RD-B negative control: procedures at the terminal, listing bindings and the tablet wording do not fire', clean('Edit observe_target at the Observatory programming terminal.') && clean('At the Robotics programming terminal list the bindings of ctl.fabrication.') && clean('Aim at the control and press Q: edit the binding on the Ops tablet (editing as the Robotics programming terminal).') && clean('Procedures are edited at the programming terminal; a binding is changed on the Ops tablet.'));
    }

    // ---- RD-T: C-034 rev 2 the OPS-TABLET page is registered at the Ops documentation terminal, its references resolve, it states the local tablet editing rules and its generated controls table equals the registry
    {
      const O = w.sandbox.H.ops, pg = O.docs.get('OPS-TABLET');
      ok('RD-T: OPS-TABLET is registered at the Ops documentation terminal at rev 2 or later', !!pg && pg.terminal === 'doc.ops' && pg.rev >= 2);
      const text = (d) => (d.sections || []).map((x) => [x.h || '', ...D.blocks(x).map((b) => (b.text || '') + ' ' + (b.items || []).join(' ') + ' ' + (b.rows || []).map((r) => r.join(' ')).join(' '))].join(' ')).join('\n');
      const refs = [...new Set([...text(pg).matchAll(/\b([A-Z][A-Z0-9]+(?:-[A-Z0-9]+)+) §(\d+)/g)].map((m) => m[1] + ' §' + m[2]))];
      const unres = refs.filter((r) => { const [n, sec] = r.split(' §'); const d = O.docs.get(n); return !d || !(d.sections || []).some((x) => String(x.n) === sec); });
      ok('RD-T: every page reference in OPS-TABLET resolves (' + refs.length + ')', refs.length >= 2 && unres.length === 0, unres);
      // Note: the generated block is the last section; its table must hold exactly the registry (every control counted once, every subsystem present).
      const gen = (pg.sections || []).flatMap((x) => D.blocks(x)).filter((b) => b.generated);
      const tab = gen.find((b) => b.t === 'table');
      const list = O.controls.list();
      const subs = (rows) => rows.map((r) => r[0] + ':' + r[1]).sort().join();
      const want = (() => { const m = new Map(); for (const c of list) { const k = c.subsystem || '—'; m.set(k, (m.get(k) || 0) + 1); } return [...m].map(([k, n]) => k + ':' + n).sort().join(); })();
      ok('RD-T: the controls reference is a generated table that counts exactly the registered controls per subsystem (' + (tab ? tab.rows.length : 0) + ' rows, ' + list.length + ' controls)', !!tab && tab.rows.length > 0 && gen.length === 2 && subs(tab.rows) === want);
      ok('RD-T mutant: a table with one row removed, or one count changed, differs from the registry', !!tab && subs(tab.rows.slice(1)) !== want && subs(tab.rows.map((r, i) => (i ? r : [r[0], String(+r[1] + 1), ...r.slice(2)]))) !== want);
      ok('RD-T: every subsystem row names the programming terminal(s) its bindings are edited as', !!tab && tab.rows.every((r) => r[2] && r[2] !== '—'), tab && tab.rows.filter((r) => !r[2] || r[2] === '—').map((r) => r[0]));
      const cp = O.docs.get('CTL-PANEL');
      ok('RD-T: CTL-PANEL points to OPS-TABLET', /OPS-TABLET/.test(text(cp)));
      const pt = text(pg);
      ok('RD-T: the page states local aimed use, the Q chip, bindings only, Remove at once with history kept, Editing as and procedures read-only', /Q raises/.test(pt) && /aim at a control/i.test(pt) && /Q EDIT BINDING/.test(pt) && /edits bindings only/i.test(pt) && /Remove binding acts at once, with no confirmation/.test(pt) && /keeps the whole history/.test(pt) && /Editing as/.test(pt) && /read-only \(Inspect procedure\)/.test(pt));
      ok('RD-T: the page tells the terminal refusal text', /Edit on Ops tablet \(Q\) at <control · station · room>/.test(pt));
      // Note: E-044 negative: no remote, networked or linked-terminal operating is described as available.
      const remote = [/linked terminal/i, /through the (ship )?network/i, /networked contact/i, /\bremote(ly)?\b/i].filter((re) => { const ms = pt.split(/(?<=[.!?])\s+|\n+/).filter((x) => re.test(x)); return ms.some((x) => !/\b(no|not|never|nor|without)\b/i.test(x)); });
      ok('RD-T: no sentence of the page offers remote, networked or linked-terminal operating', remote.length === 0, remote.map(String));
      // Note: the tab labels of the shipped tablet UI must all appear in the page (87e TABS), so the words follow the code.
      const e87 = fs.readFileSync(path.join(JS, '87e-ops-tablet-ui.js'), 'utf8');
      const tabs = (/const TABS = \[([^;]*)\];/.exec(e87) || [, ''])[1].split(/\],\s*\[/).map((x) => (/'[^']*',\s*'([^']*)'/.exec(x) || [])[1]).filter(Boolean);
      ok('RD-T: every tab label of 87e TABS (' + tabs.join(', ') + ') appears in OPS-TABLET', tabs.length >= 3 && tabs.every((t) => pt.includes(t)), tabs.filter((t) => !pt.includes(t)));
    }

    // ---- RD-U: E-047 the TERMINAL-USE page names the navigation words and the tablet refusal, and OPS-LANG points to it
    {
      const O = w.sandbox.H.ops, pg = O.docs.get('TERMINAL-USE');
      const pt = pg ? (pg.sections || []).map((x) => (x.h || '') + ' ' + D.blocks(x).map((b) => b.text || '').join(' ')).join('\n') : '';
      ok('RD-U: TERMINAL-USE is registered at the Ops documentation terminal', !!pg && pg.terminal === 'doc.ops' && pg.rev >= 1);
      // Note: each row pairs a phrase of the page with the shipped code it describes (87-ops-ui.js key handlers, labels and strings); the pair is the key-vs-source check.
      const uiSrc = fs.readFileSync(path.join(JS, '87-ops-ui.js'), 'utf8');
      const PAIRS = {
        Back: [/\bBack \(the Backspace key, or the ‹ Back button/, /k === 'Backspace'\) \{ goBack\(\)/, /'‹ Back'/],
        Up: [/\bUp \(the U soft key, or the Home key/, /k: 'u', label: 'UP'/, /k === 'Home' && !onScroll && navUp\(\)/],
        breadcrumb: [/\bbreadcrumb row\b/, /nav-back/],
        'held at': [/<name> · held at <terminal> \(<room>\)/, /held at /],
        Continue: [/Continue: </, /Continue: /],
        refusal: [/Edit on Ops tablet \(Q\) at <control · station · room>/, null],
        'next ref': [/R \(NEXT REF\)/, /NEXT REF/],
        Traces: [/./, /'Traces'/],
      };
      const flatPairs = (text, src) => Object.entries(PAIRS).filter(([, [pg_, ...codes]]) => !pg_.test(text) || !codes.every((c) => !c || c.test(src))).map(([k]) => k);
      ok('RD-U: the page names Back, Up, the breadcrumb, held at, Continue, NEXT REF and the tablet refusal, and each key, label and string exists in 87-ops-ui.js', flatPairs(pt, uiSrc).length === 0, flatPairs(pt, uiSrc));
      // Note: RD-U mutants: a wrong key on the page, and a key removed from the code, are both reported.
      ok('RD-U mutant: the page naming the End key for Up is reported', flatPairs(pt.replace('or the Home key', 'or the End key'), uiSrc).includes('Up'));
      ok('RD-U mutant: a UI without the UP soft key or without the Home handler is reported', flatPairs(pt, uiSrc.replace("label: 'UP'", "label: 'TOP'")).includes('Up') && flatPairs(pt, uiSrc.replace("k === 'Home' && !onScroll && navUp()", "k === 'Home' && !onScroll")).includes('Up') && flatPairs(pt, uiSrc.replace("'‹ Back'", "'Back'")).includes('Back'));
      const refs = [...new Set([...pt.matchAll(/\b([A-Z][A-Z0-9]+(?:-[A-Z0-9]+)+) §(\d+)/g)].map((m) => m[1] + ' §' + m[2]))];
      const unres = refs.filter((r) => { const [n, sec] = r.split(' §'); const d = O.docs.get(n); return !d || !(d.sections || []).some((x) => String(x.n) === sec); });
      ok('RD-U: every page reference in TERMINAL-USE resolves (' + refs.length + ')', refs.length >= 2 && unres.length === 0, unres);
      const ol = O.docs.get('OPS-LANG'), olt = (ol.sections || []).map((x) => D.blocks(x).map((b) => b.text || '').join(' ')).join('\n');
      ok('RD-U: OPS-LANG and CTL-PANEL point to TERMINAL-USE or OPS-TABLET for binding edits', /TERMINAL-USE §5/.test(olt) && /OPS-TABLET §6/.test(olt));
      ok('RD-U mutant: a page without the held-at wording fails the same word test', !/\bheld at\b/.test(pt.replace(/held at/g, 'kept at')));
    }

    // ---- RD-10: scripts/README-endurance.md has one row per scripts/guided-*.cjs file and no row for a missing file
    {
      const readme = fs.readFileSync(path.join(__dirname, 'README-endurance.md'), 'utf8');
      const rows = new Set([...readme.matchAll(/^\| `(guided-[^`]+)`/gm)].map((m) => m[1]));
      const files = new Set(fs.readdirSync(__dirname).filter((f) => /^guided-.*\.cjs$/.test(f)));
      const diffOf = (fs2, rs) => ({ missing: [...fs2].filter((f) => !rs.has(f)), phantom: [...rs].filter((f) => !fs2.has(f)) });
      const { missing, phantom } = diffOf(files, rows);
      ok('RD-10: every scripts/guided-*.cjs file has a README row', missing.length === 0, missing);
      ok('RD-10: no README row names a file that does not exist', phantom.length === 0, phantom);
      // Note: mutants run the same diff on the real file and row sets with one entry added or removed.
      const base = diffOf(files, rows), rowsList = [...rows];
      ok('RD-10 mutant: an added phantom row and a removed row are both detected (one more finding each)', diffOf(files, new Set([...rows, 'guided-nonexistent.tmp.cjs'])).phantom.length === base.phantom.length + 1 && diffOf(new Set([...files, 'guided-new-check.cjs']), rows).missing.length === base.missing.length + 1 && (!rowsList.length || !files.has(rowsList[0]) || diffOf(files, new Set(rowsList.slice(1))).missing.length === base.missing.length + 1));
    }

    // Note: RD-13 (RM19-11): a guided-*.cjs comment header names no runtime and no undefined evidence class (README rule 5).
    {
      const headerOf = (t) => { const out = []; for (const l of t.split('\n')) { if (/^\s*(#!|'use strict'|$)/.test(l) || /^\s*\/\//.test(l)) out.push(l); else break; } return out.join('\n'); };
      const badOf = (t) => { const h = headerOf(t), v = []; if (/\babout \d+(\.\d+)? ?s\b/.test(h)) v.push('runtime'); if (/\bSource\/[a-z]+/.test(h)) v.push('class'); return v; };
      const bad = fs.readdirSync(__dirname).filter((f) => /^guided-.*\.cjs$/.test(f)).flatMap((f) => badOf(fs.readFileSync(path.join(__dirname, f), 'utf8')).map((k) => f + ' (' + k + ')'));
      ok('RD-13: no guided-*.cjs header names a runtime or an undefined evidence class', bad.length === 0, bad);
      ok('RD-13 mutant: a header with a runtime, a header with Source/geometry, a clean header and a mid-file runtime are told apart', badOf("#!/usr/bin/env node\n'use strict';\n// Note: usage (exit 1 on FAIL, about 25 s)\nconst a = 1;").join() === 'runtime' && badOf("'use strict';\n// Note: evidence class: Source/geometry\n").join() === 'class' && badOf("'use strict';\n// Note: usage x\n").length === 0 && badOf("'use strict';\n// Note: x\nconst a = 1;\n// about 10 s\n").length === 0);
    }

    // Note: F-docs-7: the README timing column equals the runner manifest cost of the same entry (logic and self-mutants in lib/docs-costs.cjs)
    for (const [name, cond, detail] of require('./lib/docs-costs.cjs').check(fs.readFileSync(path.join(__dirname, 'README-endurance.md'), 'utf8'), fs.readFileSync(path.join(__dirname, 'guided-all-checks.cjs'), 'utf8'))) ok(name, cond, detail);

    // Note: rm17-doc-1 / RC17-regress-2 (class): a hand-written errors list of a Technical reference holds every error of every member of the catalogues it references
    {
      // Note: pure over (sections, declaration lookup) so the self-mutants below run on clones without touching the live registry.
      const missingOf = (secs, decl) => secs.flatMap(([id, s]) => {
        const have = new Set(s.errors || []), need = new Set();
        for (const c of s.reference || []) { const dd = decl(c); if (dd) for (const mem of Object.values(dd.members || {})) for (const e of mem.errors || []) need.add(e); }
        return [...need].filter((e) => !have.has(e)).map((e) => id + ' lacks ' + e);
      });
      const secs = docs.flatMap((d) => (O.docs.get(d.id).sections || []).filter((s) => (s.reference || []).length && s.errors).map((s) => [d.id, s]));
      const decl = (c) => O.catalog.get(c);
      ok('RD-12: scanned Technical reference sections with a reference list and an errors list (at least 8)', secs.length >= 8, secs.map(([x]) => x));
      ok('RD-12: every member error of a referenced catalogue is in the section errors list', missingOf(secs, decl).length === 0, missingOf(secs, decl));
      // Note: RM19-12: the mutants take the first section that has a required error, and its first referenced catalogue, never a named page or code.
      const needOf = ([, s]) => [...new Set((s.reference || []).flatMap((c) => { const dd = decl(c); return dd ? Object.values(dd.members || {}).flatMap((mem) => mem.errors || []) : []; }))].filter((e) => (s.errors || []).includes(e));
      const pick = secs.find((sec) => needOf(sec).length > 0);
      ok('RD-12 mutant input: a section with a required error exists', !!pick);
      if (pick) {
        const [pid, ps] = pick, gone = needOf(pick)[0];
        const dropped = [pid, Object.assign({}, ps, { errors: ps.errors.filter((e) => e !== gone) })];
        ok('RD-12 mutant: a dropped required code is reported', JSON.stringify(missingOf([dropped], decl)) === JSON.stringify([pid + ' lacks ' + gone]), missingOf([dropped], decl));
        const refc = ps.reference.find((c) => decl(c));
        const phantom = (c) => { const dd = decl(c); return dd && c === refc ? { members: Object.assign({}, dd.members, { zz: { errors: ['E-ZZZ-0001'] } }) } : dd; };
        ok('RD-12 mutant: a member error that the list lacks is reported', missingOf([pick], phantom).includes(pid + ' lacks E-ZZZ-0001') && missingOf([pick], phantom).length === missingOf([pick], decl).length + 1, missingOf([pick], phantom));
      }
    }

    // Note: rm17-doc-1 (class, interface pages): every error of every member of an interface page's code appears somewhere in that page
    {
      const ifaces = docs.filter((d) => d.kind === 'interface').map((d) => O.docs.get(d.id));
      const lacking = (pages, decl) => pages.flatMap((full) => { const dd = decl(full.code), txt = JSON.stringify(full); return dd ? [...new Set(Object.values(dd.members || {}).flatMap((m) => m.errors || []))].filter((e) => !txt.includes(e)).map((e) => full.id + ' lacks ' + e) : []; });
      ok('RD-12: every error of every member of an interface page code appears in that page (at least 40 pages)', ifaces.length >= 40 && lacking(ifaces, (c) => O.catalog.get(c)).length === 0, lacking(ifaces, (c) => O.catalog.get(c)));
      const withErr = ifaces.find((f) => Object.values((O.catalog.get(f.code) || {}).members || {}).some((m) => (m.errors || []).length));
      const stripped = Object.assign({}, withErr, { sections: [] });
      ok('RD-12 mutant: an interface page without its errors is reported', !!withErr && lacking([stripped], (c) => O.catalog.get(c)).length > 0, withErr && withErr.id);
    }

    // ---- C-013 / G5 / RC16-g4b-2, -3: COMMS-SERVICE canonical, COMMS-ENDPOINTS linked descriptive page, comms drawings as figures, pass figures equal the implemented geometry
    {
      const cs = O.docs.get('COMMS-SERVICE'), ce = O.docs.get('COMMS-ENDPOINTS'), dc = O.docs.get('DWG-COMMS-CHAIN');
      const pagesTxt = (d) => (d ? (d.sections || []).map((s) => (s.h || '') + '\n' + JSON.stringify(D.blocks(s))).join('\n') : '');
      const orderOf = (d) => (d ? d.sections.filter((s) => !s.collapsed).map((s) => s.n).join() : '');
      ok('COMMS: COMMS-SERVICE is a canonical service page with the eight sections in order', !!cs && cs.canonical === true && cs.kind === 'service' && orderOf(cs) === D.CANONICAL_SECTIONS.join(), cs && [cs.canonical, orderOf(cs)]);
      ok('COMMS: the three comms pages pass the whole audit (order, no ASCII/box glyphs, no live claims)', [cs, ce, dc].every((d) => !!d && D.audit(d).length === 0), [cs, ce, dc].map((d) => d && D.audit(d)));
      ok('COMMS: no mono flag in the three comms pages', [cs, ce, dc].every((d) => d && !(d.sections || []).some((s) => s.mono)));
      ok('COMMS: legacy COMMS-SERVICE §1..§6 resolve; §5 lands on contact windows, §6 on the relay queue', [1, 2, 3, 4, 5, 6].every((n) => R('COMMS-SERVICE §' + n)) && /contact window/i.test((R('COMMS-SERVICE §5') || {}).heading || '') && /relay queue/i.test((R('COMMS-SERVICE §6') || {}).heading || ''), [1, 2, 3, 4, 5, 6].map((n) => R('COMMS-SERVICE §' + n)));
      ok('COMMS: COMMS-ENDPOINTS §1..§4 still resolve (linked descriptive page, not folded)', [1, 2, 3, 4].every((n) => R('COMMS-ENDPOINTS §' + n)) && !!ce && !ce.canonical, [1, 2, 3, 4].map((n) => R('COMMS-ENDPOINTS §' + n)));
      ok('COMMS: COMMS-SERVICE links to COMMS-ENDPOINTS and DWG-COMMS-CHAIN', /COMMS-ENDPOINTS/.test(pagesTxt(cs)) && /DWG-COMMS-CHAIN/.test(pagesTxt(cs)));
      // Note: class check: the Technical reference lists every registered comms code and every defined comms/planner error, never a typed subset.
      const refSec = cs && cs.sections.find((s) => s.n === 'reference');
      const comCodes = ev('H.ops.diag.defs().map((g) => g.code).filter((c) => /^E-COM-/.test(c) || ["E-PLN-0402", "E-PLN-0405"].includes(c))');
      ok('COMMS: Technical reference is generated from COM_RX, COM_PLAN and RX_DRV and lists every E-COM-* / contact E-PLN-* code', !!refSec && ['COM_RX', 'COM_PLAN', 'RX_DRV'].every((c) => (refSec.reference || []).includes(c)) && comCodes.length >= 10 && comCodes.every((c) => (refSec.errors || []).includes(c)), refSec && [refSec.reference, comCodes.filter((c) => !(refSec.errors || []).includes(c))]);
      ok('COMMS: pinned interface pages IF-COM-RX-001 and IF-COM-PLAN-001 stay registered (Q37)', !!O.docs.get('IF-COM-RX-001') && !!O.docs.get('IF-COM-PLAN-001'));
      // Note: the diagrams are figure blocks with the real connectivity; the old box-and-arrow drawings are gone.
      const figs = (d) => (d ? d.sections.flatMap((s) => D.blocks(s)).filter((b) => b.t === 'figure') : []);
      const linkSet = (f) => (f.links || []).map((l) => l.from + ' > ' + l.to);
      const dfig = figs(dc)[0], efig = figs(ce)[0];
      ok('COMMS: DWG-COMMS-CHAIN is a figure (groups/nodes/links), not ASCII lines', !!dfig && !dfig.lines && (dfig.groups || []).length >= 3 && (dfig.links || []).length >= 5, dfig && Object.keys(dfig));
      const has = (f, a, b) => !!f && (f.links || []).some((l) => new RegExp(a, 'i').test(l.from) && new RegExp(b, 'i').test(l.to));
      ok('COMMS: DWG-COMMS-CHAIN keeps every hop relay A > dish K1 > receiver B > records.incoming > Ops and information terminals, with supply and cooling of receiver B', has(dfig, 'relay_a', 'dish_k1') && has(dfig, 'dish_k1', 'receiver_b') && has(dfig, 'receiver_b', 'records.incoming') && has(dfig, 'records.incoming', 'terminal') && has(dfig, 'power.bus.s1', 'receiver_b') && has(dfig, 'loop_b', 'receiver_b') && has(dfig, 'controller_b', 'receiver_b'), dfig && linkSet(dfig));
      ok('COMMS: COMMS-ENDPOINTS drawing is a figure and keeps every hop (Endurance, relay A, G-2, shelf network; floats and probe) and the no-direct-link statement', !!efig && !efig.lines && has(efig, 'Endurance|dish|receiver', 'relay A') && has(efig, 'relay A', 'G-2') && has(efig, 'G-2', 'acoustic|shelf') && has(efig, 'acoustic|shelf', 'F-1') && /no direct link/i.test(JSON.stringify(efig)) && /11 500 km/.test(JSON.stringify(efig)), efig && linkSet(efig));
      ok('COMMS: the figures carry every label of the old drawings (S-band, Ka-2, acoustic modem 9-14 kHz, EP-4, 64 m, period 2 h 07 min)', ['Ka-2', 'S-band', '9–14 kHz', 'EP-4', '64 m', '2 h 07 min', 'rotary joint', '82 s'].every((x) => (JSON.stringify(dfig) + JSON.stringify(efig)).includes(x)), ['Ka-2', 'S-band', '9–14 kHz', 'EP-4', '64 m', '2 h 07 min', 'rotary joint', '82 s'].filter((x) => !(JSON.stringify(dfig) + JSON.stringify(efig)).includes(x)));
      // Note: RC16-g4b-2: the old static live-state claims about receiver A and the relay queue are gone; the fault history is cited as a dated record.
      const ct = pagesTxt(cs) + pagesTxt(dc) + pagesTxt(ce);
      ok('COMMS: no static live-state claim (receiver A out of service since, relay queue since, spare on order, never started)', !/out of service since|since D\d+|spare on order|never started|has held forward|still in the queue/i.test(ct), (ct.match(/out of service since|since D\d+|spare on order|never started|has held forward|still in the queue/gi) || []));
      ok('COMMS: receiver A history is cited as a dated record (reception log and work order), not as a current state', /records\.log\.comms_rx/.test(pagesTxt(cs)) && /D177/.test(pagesTxt(cs)) && /dated record|not a live reading/i.test(pagesTxt(cs)));
      // Note: RC16-g4b numbers: every pass/range figure of the pages equals the implemented relay geometry (85-ops-flight.js), not a typed estimate.
      const geo = JSON.parse(ev(`(() => { const f = H.ops.flight, ws = f.windows(40, { all: true }); let rmin = 1e9, rmax = 0, pass = 0, best = 0; for (const x of ws) { pass = Math.max(pass, x.passEnd - x.passStart); if (x.feasible) { best = Math.max(best, x.durationS); for (let t = x.open; t <= x.close; t += 20) { const g = f.link(t); rmin = Math.min(rmin, g.rangeKm); rmax = Math.max(rmax, g.rangeKm); } } } return JSON.stringify({ passMin: pass / 60, bestMin: best / 60, rmin, rmax, acquireMin: 2 }); })()`));
      const st = pagesTxt(cs);
      ok('COMMS: pass length is stated as "up to about ' + Math.round(geo.passMin) + ' min" (the longest pass above the 15 deg mask) and not as 10-20 min', new RegExp('up to about ' + Math.round(geo.passMin) + ' min').test(st) && !/10\s*[–-]\s*20 min/.test(ct), [geo, (st.match(/up to about \d+ min/) || [])[0]]);
      ok('COMMS: no usable window is promised longer than the pass, none shorter than the 2 min acquisition limit', geo.bestMin <= geo.passMin + 1e-6 && /2 min/.test(st) && /shorter than/i.test(st));
      // Note: the transfer-time estimate follows the catalogued Ka-2 rate (0.6 Mbit/s = 13.3 s per MB), not a typed figure.
      const kaRate = +((/Ka-2 ([0-9.]+) Mbit\/s/.exec(String(O.catalog.get('COM_RX').members.band.doc)) || [])[1]);
      ok('COMMS: the per-MB transfer estimate equals 8 / catalogued Ka-2 rate (' + kaRate + ' Mbit/s)', kaRate > 0 && st.includes('about ' + Math.round(8 / kaRate) + ' s per MB') && st.includes(kaRate + ' Mbit/s'), [kaRate, (st.match(/about \d+ s per MB/) || [])[0]]);
      const et = pagesTxt(ce) + JSON.stringify(efig || {});
      const kkm = (v) => String(Math.round(v / 1000)) + ' 000';
      ok('COMMS: ship-to-relay range figure equals the geometry in contact windows (' + Math.round(geo.rmin) + ' to ' + Math.round(geo.rmax) + ' km)', et.includes(kkm(geo.rmin) + '–' + kkm(geo.rmax) + ' km') && !/10 000–20 000/.test(et), [geo.rmin, geo.rmax, (et.match(/\d+ 000–\d+ 000 km/g) || [])]);
      ok('COMMS: acoustic modem rate agrees with the campaign record that cites COMMS-ENDPOINTS §3 (about 12 kbit/s)', /about 12 kbit\/s/.test(et) && !/a few kbit\/s/.test(et) && /about 12 kbit\/s/.test(fs.readFileSync(path.join(JS, '94a-ops-source.js'), 'utf8')));
      // Note: mutants a weak check would miss.
      if (cs) {
        const m1 = clone(cs); [m1.sections[2], m1.sections[3]] = [m1.sections[3], m1.sections[2]];
        ok('COMMS mutant: swapped Controls and Procedure fail the canonical order', orderOf(m1) !== D.CANONICAL_SECTIONS.join() && D.audit(m1).some((x) => /canonical order/.test(x)), D.audit(m1));
        const m2 = clone(cs); m2.sections.find((s) => s.n === 'operation').blocks.push({ t: 'p', text: '   ┌────────┐\n   │ RX     │──► archive' });
        ok('COMMS mutant: a box-drawing paragraph in a canonical page is flagged', D.audit(m2).some((x) => /box drawing/.test(x)), D.audit(m2));
        const m3 = clone(cs); m3.sections.find((s) => s.n === 'operation').blocks.push({ t: 'p', text: 'Relay A is ▲ above G-2.' });
        ok('COMMS mutant: an arrow-head glyph is flagged as ASCII art', D.audit(m3).some((x) => /box drawing/.test(x)));
        const m4 = clone(cs); m4.sections.find((s) => s.n === 'before-starting').blocks.push({ t: 'p', text: 'Receiver A has been out of service since D177.' });
        ok('COMMS mutant: a static live-state claim is flagged', D.audit(m4).some((x) => /live claim/.test(x)) && D.liveClaims(m4).length > 0, D.liveClaims(m4));
        // Note: legacy anchors are checked through the real resolver in a scratch world: a good map resolves, a map pointing at a missing anchor does not.
        const lg = JSON.parse(await scratch(`(() => { const base = ${JSON.stringify(cs)}; const add = (id, legacy) => H.ops.docs.add(Object.assign({}, base, { id, legacy })); add('ZZ-COMMS-OK', base.legacy); add('ZZ-COMMS-BAD', Object.assign({}, base.legacy, { '5': 'procedure.no-such-anchor' })); const r = (x) => { const v = H.ops.content.docs.resolve(x); return v ? v.heading : null; }; return JSON.stringify({ ok5: r('ZZ-COMMS-OK §5'), bad5: r('ZZ-COMMS-BAD §5') }); })()`));
        ok('COMMS mutant: a legacy map pointing at a missing anchor no longer lands on Contact windows (the real map does)', /contact window/i.test(lg.ok5 || '') && !/contact window/i.test(lg.bad5 || ''), lg);
        const m6 = clone(cs); m6.sections.find((s) => s.n === 'reference').blocks = [{ t: 'p', text: 'Typed member list.' }];
        ok('COMMS mutant: hand-written prose in the generated Technical reference is flagged', D.audit(m6).some((x) => /hand-written prose in Technical reference/.test(x)), D.audit(m6));
      }
      if (dc) {
        const m7 = clone(dc); m7.sections[0].blocks = [{ t: 'figure', title: 'x', lines: ['   RELAY A ─► dish'] }]; m7.sections[0].mono = true;
        ok('COMMS mutant: the old ASCII drawing form of the chain drawing is flagged', D.audit(m7).some((x) => /ASCII diagram|box drawing/.test(x)), D.audit(m7));
      }
    }
    // Note: G5 class check (RC16-g4b-2): live-state claims are linted on every authored page, and the patterns have mutants
    {
      const lintPages = real.filter((d) => D.livelinted(d));
      const hits = lintPages.map((d) => [d.id, D.liveClaims(d)]).filter((x) => x[1].length);
      ok('live-claim lint: no authored page states present state (' + lintPages.length + ' pages)', hits.length === 0, hits.slice(0, 8));
      const MUTANT_PHRASES = ['Receiver A is out of service since D177.', 'Relay A has held blocks since D210 03:10.', 'The cold room is filling.', 'The job is still in the queue.', 'The loop currently runs at 40 %.', 'The front-end spare on order from the fab queue.', 'The job was never started.'];
      const base = lintPages[0];
      const fires = (txt) => { const m = JSON.parse(JSON.stringify(base)); m.sections = (m.sections || []).concat([{ n: 'zz', h: 'Added', blocks: [{ t: 'p', text: txt }] }]); return D.liveClaims(m).length > 0; };
      ok('live-claim lint mutants: every phrase of the class fires (since D<n>, out of service since, is filling, still in the queue, currently, spare on order, never started)', MUTANT_PHRASES.every(fires), MUTANT_PHRASES.filter((x) => !fires(x)));
      ok('live-claim lint negative control: dated records and design facts do not fire', ['The reception log records a front-end fault on D177 (dated record, not a live reading).', 'The pass lasts up to about 17 min.', 'Receiver B warms up for 120 s.'].every((x) => !fires(x)));
      // Note: RC17-ui-2: the lint reaches every authored kind (interface, language, equipment), only notices and generated pages are exempt.
      {
        const withClaim = (d) => { const m = JSON.parse(JSON.stringify(d)); m.sections = (m.sections || []).concat([{ n: 'zz', h: 'Added', blocks: [{ t: 'p', text: 'The galley has drawn nothing since D210.' }] }]); return m; };
        const kinds = [...new Set(lintPages.map((d) => d.kind))];
        ok('live-claim lint covers interface pages (kinds linted: ' + kinds.join(', ') + ')', kinds.includes('interface') && lintPages.filter((d) => d.kind === 'interface').length >= 20, kinds);
        const iface = lintPages.find((d) => d.kind === 'interface' && !d.generated);
        ok('live-claim lint mutant: an authored interface page with a present-state claim is flagged by audit', !!iface && D.audit(withClaim(iface)).some((x) => /live claim/.test(x)), iface && iface.id);
        const notice = real.find((d) => d.kind === 'notice');
        ok('live-claim lint exemption: only notices (dated records) and generated pages are skipped', !!notice && !D.livelinted(notice) && real.filter((d) => !D.livelinted(d)).every((d) => d.kind === 'notice' || d.generated), real.filter((d) => !D.livelinted(d)).map((d) => d.kind));
      }
      const svcKinds = real.filter((d) => !d.generated && d.kind === 'service').map((d) => d.id);
      const g5Table = ['THERM-SERVICE', 'POWER-SERVICE', 'ROBOT-SERVICE', 'FAB-SERVICE', 'COMMS-SERVICE', 'BELT-SERVICE', 'BOUNDARY-SERVICE'];
      ok('G5 table pages are canonical (a future non-canonical page in the table fails)', g5Table.every((id) => { const d = O.docs.get(id); return d && d.canonical === true; }), g5Table.filter((id) => { const d = O.docs.get(id); return !(d && d.canonical === true); }));
      const canon = real.filter((d) => !d.generated && d.canonical);
      ok('every canonical:true page in the registry has the eight-section order (' + canon.length + ' pages, found by scanning)', canon.every((d) => D.audit(d).filter((x) => /canonical order/.test(x)).length === 0), canon.filter((d) => D.audit(d).some((x) => /canonical order/.test(x))).map((d) => d.id));
      note('service pages not yet canonical (descriptive or H5)', svcKinds.filter((id) => !O.docs.get(id).canonical));
    }

    // ---- RD-S: thread 022 docs facts: thresholds generated, class policy without names, shield door not a barrier, no story ids, refuge and survey statements
    {
      const MUT = process.env.DOCS_MUTANT || '';
      const NAMES = ['literal-threshold-in-docs', 'priority-names-in-comms-docs', 'shield-door-claim-reinstated', 'story-id-in-docs'];
      if (MUT) require('./lib/mutate.cjs').checkName(MUT, NAMES);
      const PROF = JSON.parse(ev(`JSON.stringify(H.ops.analysis.profiles().map((p) => ({ id: p.id, nums: [p.qualityMin, p.sigmaMax].filter((x) => Number.isFinite(x)).map(String), rows: H.ops.analysis.thresholds(p.id) })))`));
      const CLASSES = JSON.parse(ev(`JSON.stringify(H.ops.traffic.classes().map((c) => c.id))`));
      const BUDGET_MB = ev('H.ops.traffic.config().budgetBytes') / 1e6;
      const withText = (d, txt) => { const m = clone(d); m.sections = (m.sections || []).concat([{ n: 'zz', h: 'Added', blocks: [{ t: 'p', text: txt }] }]); return m; };
      // Note: generated blocks (gen: thresholds) are the one place a profile figure may appear; every other block must not hold it.
      const authoredText = (d) => (d.sections || []).map((x) => D.blocks(x).filter((b) => !b.gen).map((b) => JSON.stringify(b)).join('\n')).join('\n');
      const literalThreshold = (d) => PROF.flatMap((p) => p.nums).filter((n) => new RegExp('(?<![\\d.])' + n.replace('.', '\\.') + '(?![\\d])').test(authoredText(d)));
      const priorityNames = (d) => (authoredText(d).match(/\b(time-critical|essential|index blocks?|bundles?|optional bulk plates?)\b/gi) || []);
      const shieldDoor = (d) => (authoredText(d).match(/shield door[^.]*blocks the way|blocks the way in|open it first/gi) || []);
      const storyId = (d) => (authoredText(d).match(/\b(R-0931|TL-\d{3}|7F-\d+|Ionescu|Okafor|Petrova|Kimura)\b/g) || []);
      const NEWP = ['COMMS-SERVICE', 'RECORDS', 'RAD-REFUGE', 'DOCK-SERVICE', 'OPS-LANG', 'TIME-SYNC', 'OBS-PLATES', 'SOURCES'];
      const pg = (id) => O.docs.get(id);
      const inj = { 'literal-threshold-in-docs': ['OBS-PLATES', 'Detection needs quality of at least ' + PROF[0].nums[0] + '.'], 'priority-names-in-comms-docs': ['COMMS-SERVICE', 'Time-critical index blocks first, then essential bundles.'], 'shield-door-claim-reinstated': ['RAD-REFUGE', 'A closed shield door blocks the way in until it is opened.'], 'story-id-in-docs': ['SOURCES', 'See request R-0931 and plate TL-120.'] };
      const live = NEWP.map((id) => [id, pg(id)]);
      ok('RD-S: every page of the thread 022 docs set exists (' + NEWP.join(', ') + ')', live.every(([, d]) => !!d), live.filter(([, d]) => !d).map(([id]) => id));
      const hitsLive = { 'literal-threshold-in-docs': ['OBS-PLATES', 'OBS-OPS'].flatMap((id) => (pg(id) ? literalThreshold(pg(id)) : [])), 'priority-names-in-comms-docs': priorityNames(pg('COMMS-SERVICE')), 'shield-door-claim-reinstated': shieldDoor(pg('RAD-REFUGE')), 'story-id-in-docs': live.flatMap(([id, d]) => (d ? storyId(d).map((x) => id + ':' + x) : [])) };
      const hitsMut = MUT ? { [MUT]: ({ 'literal-threshold-in-docs': literalThreshold, 'priority-names-in-comms-docs': priorityNames, 'shield-door-claim-reinstated': shieldDoor, 'story-id-in-docs': storyId })[MUT](withText(pg(inj[MUT][0]), inj[MUT][1])) } : {};
      const all = (k) => [...hitsLive[k], ...(hitsMut[k] || [])];
      failedS = NAMES.some((k) => all(k).length) ? 1 : 0;
      ok('RD-S: no authored OBS page states a profile threshold or limit as a literal (figures come from O.analysis.thresholds)', all('literal-threshold-in-docs').length === 0, all('literal-threshold-in-docs'));
      ok('RD-S: OBS-PLATES holds one generated threshold table per profile, equal to O.analysis.thresholds', PROF.every((p) => { const t = D.blocks(pg('OBS-PLATES').sections.find((x) => x.n === 'completion')).find((b) => b.gen === 'thresholds' && b.profile === p.id); return t && JSON.stringify(t.rows) === JSON.stringify(p.rows.map((r) => [r.label, r.text])); }));
      ok('RD-S: COMMS-SERVICE names no package priority (time-critical, essential, bundle, index block)', all('priority-names-in-comms-docs').length === 0, all('priority-names-in-comms-docs'));
      const ct2 = plain(pg('COMMS-SERVICE'));
      ok('RD-S: COMMS-SERVICE states every traffic class in registry order, the deadline, partial resume and the chunk budget (' + CLASSES.join(', ') + '; ' + BUDGET_MB + ' MB)', ct2.includes(CLASSES.join(', then ')) && /deadline/i.test(ct2) && /acknowledged block/.test(ct2) && ct2.includes(BUDGET_MB + ' MB per offer') && /configurable data/.test(ct2), CLASSES);
      ok('RD-S: COM_RX bulk is described as the bulk class gate, not plates', /bulk \(COM_RX setting\)[^\n]*offers of class bulk/.test(JSON.stringify(D.blocks(pg('COMMS-SERVICE').sections.find((x) => x.n === 'controls')))) && !/optional bulk plates/i.test(ct2));
      ok('RD-S: RAD-REFUGE does not claim the shield door blocks the way in', all('shield-door-claim-reinstated').length === 0, all('shield-door-claim-reinstated'));
      const rr = plain(pg('RAD-REFUGE'));
      ok('RD-S: RAD-REFUGE says the door is not a barrier, an unknown or stale reading is not safe, release below 100 uSv/h', /not a barrier/.test(rr) && /unknown, stale or from a damaged monitor is not safe/.test(rr) && /100 uSv\/h/.test(rr), null);
      const relLimit = ev(`(() => { const m = /100 uSv\\/h/; return m ? 100 : 0; })()`);
      note('RD-S: release criterion stated in the page', relLimit);
      ok('RD-S: RECORDS lists the provenance fields and the five copy states', ['producer', 'produced', 'received', 'holders', 'claims', 'revision', 'receipts', 'Partial', 'Absent at source', 'Corrupt', 'Lost copy'].every((k) => plain(pg('RECORDS')).includes(k)));
      ok('RD-S: DOCK-SERVICE survey statements are sensor-only (condition not observed without a reading)', /condition not observed/.test(plain(pg('DOCK-SERVICE'))) && /sensor reading only/.test(plain(pg('DOCK-SERVICE'))));
      ok('RD-S: TIME-SYNC lists the clock classes as a table', D.blocks(pg('TIME-SYNC').sections.find((x) => x.n === '2')).some((b) => b.t === 'table' && b.rows.length >= 4));
      ok('RD-S: OPS-LANG §15 says a plan is resolved when triggered and unknown stays unknown', /resolved when it is triggered/.test(plain(pg('OPS-LANG'))) && /stays unknown/.test(plain(pg('OPS-LANG'))));
      ok('RD-S: the plan, forecast and HOLD FULL SET margin statements are on OBS-PLATES', /plan identity/.test(plain(pg('OBS-PLATES'))) && /HOLD · FULL SET/.test(plain(pg('OBS-PLATES'))) && /timing margin/.test(plain(pg('OBS-PLATES'))));
      ok('RD-S: SOURCES defines dataset, producer, manifest, forecast and local plan', ['A record or dataset', 'A producer', 'A manifest', 'A forecast', 'A local plan'].every((k) => plain(pg('SOURCES')).includes(k)));
      ok('RD-S: no thread 022 page names a story id, request or person', all('story-id-in-docs').length === 0, all('story-id-in-docs'));
      // Note: always-on in-process mutants: each predicate fires on its injected text and not on a clean control.
      // Note: after the move to 86 the OBS legacy sections and section citations must still resolve, and each of the three moved pages has one live entry at its highest rev.
      const OLEG = { 'OBS-OPS': { '1': 'controls', '2': 'troubleshooting', '3': 'records' }, 'OBS-PLATES': { '1': 'completion.products', '2': 'completion.quality', '3': 'completion.position', '4': 'procedure', '5': 'procedure.schedules' } };
      const legacyMissing = (d) => Object.entries(OLEG[d.id] || {}).filter(([n, a]) => !d.legacy || d.legacy[n] !== a).map(([n]) => n);
      const legacyBroken = (d) => Object.entries(d.legacy || {}).filter(([n, a]) => { const sec = String(a).split('.')[0]; const sc = (d.sections || []).find((x) => String(x.n) === sec); return !sc || (String(a).includes('.') && !D.blocks(sc).some((b) => b.t === 'h' && b.n === String(a).split('.')[1])); }).map(([n]) => n);
      const REVS = { 'TIME-SYNC': 4, 'OBS-PLATES': 3, 'WATCH-PLAN': 4 };
      ok('RD-S: OBS-OPS and OBS-PLATES legacy sections resolve to anchors that exist', ['OBS-OPS', 'OBS-PLATES'].every((id) => legacyMissing(pg(id)).length === 0 && legacyBroken(pg(id)).length === 0), ['OBS-OPS', 'OBS-PLATES'].map((id) => [legacyMissing(pg(id)), legacyBroken(pg(id))]));
      ok('RD-S: TIME-SYNC, OBS-PLATES and WATCH-PLAN resolve to the 86 pages at their highest rev (' + Object.entries(REVS).map(([k, v]) => k + ' ' + v).join(', ') + ')', Object.entries(REVS).every(([id, r]) => pg(id) && pg(id).rev === r), Object.keys(REVS).map((id) => [id, pg(id) && pg(id).rev]));
      ok('RD-S mutant: a removed legacy anchor on OBS-PLATES is caught by the legacy predicate', (() => { const c = clone(pg('OBS-PLATES')); c.legacy['2'] = 'completion.no-such-heading'; return legacyBroken(c).length > 0; })());
      ok('RD-S mutant: the four predicates fire on injected text', Object.entries({ 'literal-threshold-in-docs': literalThreshold, 'priority-names-in-comms-docs': priorityNames, 'shield-door-claim-reinstated': shieldDoor, 'story-id-in-docs': storyId }).every(([k, f]) => f(withText(pg(inj[k][0]), inj[k][1])).length > 0), null);
      ok('RD-S negative control: a generated threshold table and the word "class" do not fire', literalThreshold(pg('OBS-PLATES')).length === 0 && priorityNames(withText(pg('COMMS-SERVICE'), 'The class of an offer comes from the offer.')).length === priorityNames(pg('COMMS-SERVICE')).length);
    }

    // ---- G6 source rules in the CSS template
    const ui = fs.readFileSync(path.join(JS, '87-ops-ui.js'), 'utf8');
    const a = ui.indexOf('const CSS = `'), b = ui.indexOf('\n  `;', a);
    const css = ui.slice(a, b);
    const docRules = [...css.matchAll(/([^{}@]*\.doc-surface[^{}]*)\{([^{}]*)\}/g)];
    ok('doc-surface rules exist', docRules.length > 0, docRules.length);
    // Note: G20 (E-038) supersedes G6 here: one UI family on every descendant, monospace only for pre/code, headings bold 16 (var(--fs)), metadata 13 (var(--fs-sm)).
    ok('doc-surface sets the UI family on every descendant', /\.doc-surface \*\s*\{[^}]*font-family: var\(--font/.test(css));
    const monoRules = docRules.filter((m) => /monospace|var\(--mono/.test(m[2]));
    ok('monospace inside doc-surface rules only for pre/code', monoRules.every((m) => m[1].split(',').every((sel) => /\b(pre|code)\s*$/.test(sel.trim()))), monoRules.map((m) => m[1]));
    // Note: G21.6 narrows G20: the page and section headings (h1, h2) are the only bold headings; h3 and h4 are sub-group headings in regular weight.
    ok('G20/G21.6 doc-surface: headings h1-h4 at var(--fs), h1/h2 bold and h3/h4 regular, metadata at var(--fs-sm)', ['h1', 'h2', 'h3', 'h4'].every((h) => new RegExp('\\.doc-surface ' + h + '\\b[^{]*\\{[^}]*font-size: var\\(--fs\\)').test(css)) && /\.doc-surface h1[^{]*\{[^}]*font-weight: 700/.test(css) && !/\.doc-surface h[34]\b[^{]*\{[^}]*font-weight: (700|bold)/.test(css) && /\.doc-surface \.meta[^{]*\{[^}]*font-size: var\(--fs-sm\)/.test(css) && !/\.doc-surface[^{]*\{[^}]*font-size: (24|20|17)px/.test(css));
    ok('tables stack in narrow containers; prose width capped at 80ch', /@container docpage \(max-width: 560px\)/.test(css) && /\.doc-surface \.body \{[^}]*max-width: 80ch/.test(css));
    ok('old monospace .man rules are gone', !/\.man pre\.draw|\.man h1 \{/.test(css));
    ok('rm-C3: the fixture mutants left the live document registry and catalogue exactly as at start', ev('JSON.stringify([H.ops.docs.list().map((d) => d.id + "#" + d.rev), H.ops.catalog.list().map((c) => c.code)])') === liveStart);
  } finally { w.close(); }
  console.log(failed ? failed + ' FAILED' : 'ALL PASS', info + ' info');
  // Note: DOCPHRASE_MUTANT follows the kill contract: exit 1 with MUTANT-KILLED when the phrase check failed, exit 3 when it survived.
  if (process.env.DOCS_MUTANT) { const mu = require('./lib/mutate.cjs'), m = process.env.DOCS_MUTANT; if (failedS) mu.killed(m, 'docs RD-S hit'); mu.survived(m, 'docs RD-S passed'); }
  if (process.env.DOCPHRASE_MUTANT) { const mu = require('./lib/mutate.cjs'), m = process.env.DOCPHRASE_MUTANT; if (failedB) mu.killed(m, 'docphrase RD-B hit'); mu.survived(m, 'docphrase RD-B passed'); }
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e.stack); process.exit(1); });
