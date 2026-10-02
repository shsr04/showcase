#!/usr/bin/env node
'use strict';
// Note: G5-G7 documentation check: reference resolution, search de-duplication, error catalogue, page structure and DOC typography rules (candidate simulation + fake DOM, no browser).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./lib/simulation.cjs');
const JS = path.join(__dirname, '../public/endurance/js');
let failed = 0, info = 0;
const ok = (name, cond, detail) => { if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || detail === undefined ? '' : ' ' + JSON.stringify(detail))); };
const note = (name, detail) => { info++; console.log('INFO ' + name + ' ' + JSON.stringify(detail)); };

(async () => {
  const w = createSimulation({ seed: 731 });
  const ev = (c) => vm.runInContext(c, w.sandbox);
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
    const real = docs;
    const walk = (n, f) => { f(n); for (const k of n.kids || []) walk(k, f); };
    const textOf = (n) => { let s = ''; walk(n, (x) => { if (x.text !== undefined) s += x.text + ' '; }); return s; };
    const heads = (n) => { const out = []; walk(n, (x) => { if (/^h[1-4]$/.test(x.tag || '')) out.push({ tag: x.tag, text: textOf(x).trim() }); }); return out; };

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
      const PINNED_HELD = { 'doc.thermal': 15, 'doc.robotics': 27, 'doc.ops': 119, 'doc.power': 14, 'doc.lifesupport': 57, 'doc.water': 6, 'doc.garden': 5, 'doc.science': 5, 'doc.docking': 9 };
      const coverage = (held, reg) => ({ missing: reg.filter((c) => !held.has(c)), extra: [...held].filter((c) => !reg.includes(c)) });
      const shortfall = (by) => Object.entries(PINNED_HELD).filter(([t, n]) => (by[t] || []).length < n).map(([t, n]) => [t, (by[t] || []).length, n]);
      const cv = coverage(heldAll, registered);
      ok('catalogue: distinct held codes equal all ' + registered.length + ' registered codes (none missing, none unregistered)', registered.length > 0 && cv.missing.length === 0 && cv.extra.length === 0, cv);
      ok('catalogue: every terminal holds at least its pinned count', shortfall(heldBy).length === 0, shortfall(heldBy));
      note('catalogue per-terminal counts (pin update list)', Object.fromEntries(Object.entries(heldBy).map(([t, c]) => [t, c.length])));
      // Note: Mutants: one entry deleted from one terminal, and one registered code held nowhere.
      const delOne = Object.assign({}, heldBy, { 'doc.ops': heldBy['doc.ops'].slice(1) });
      ok('mutant: one deleted catalogue entry fails the per-terminal pin', shortfall(delOne).length === 1, shortfall(delOne));
      const lost = registered[0], heldLost = new Set([...heldAll].filter((c) => c !== lost));
      ok('mutant: a registered code held nowhere fails the coverage equality', coverage(heldLost, registered).missing.length === 1);
      ok('mutant: a held code that is not registered fails the coverage equality', coverage(new Set([...heldAll, 'E-ZZZ-9999']), registered).extra.length === 1);
    }
    const unreg = dv.renderDiagDef('E-ZZZ-9999', 'h3');
    ok('unregistered code renders code + Definition unavailable', /E-ZZZ-9999 · Definition unavailable/.test(textOf(unreg)) && !/Possible causes/.test(textOf(unreg).replace(/Definition unavailable/g, '')) || /Definition unavailable/.test(textOf(unreg)));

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
    ok('Back restores filter, query, selection and scroll', /sel\.hist\.push\(\{[^}]*ef: sel\.ef[^}]*scroll: docScroll\(\)/.test(uisrc) && /Object\.assign\(sel, \{ q: h\.q, open: h\.open, man: h\.man, ef: h\.ef \}\)/.test(uisrc) && /restoreDocScroll\(h\.scroll\)/.test(uisrc));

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
      const clone = (d) => JSON.parse(JSON.stringify(d));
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
      ok('every generated IF- page belongs to the frozen legacy list', genIf.length === 22 && genIf.every((d) => legacy.includes(d.code)), genIf.map((d) => d.id));
      const before = ev('H.ops.docs.list().length'), idsBefore = ev('H.ops.docs.list().map((d) => d.id)');
      ev(`H.ops.catalog.define({ code: 'ZZ_FIXTURE', version: 1, title: 'Fixture equipment', doc: 'Fixture for the IF- generator test.', members: { level: { kind: 'obs', type: 'NUM', doc: 'A level.' } } });
          H.ops.catalog.define({ code: 'ZZ_FIXTURE_M', version: 1, title: 'Fixture with manual field', manual: 'IF-ZZ-FIXTURE-M-001', doc: 'Fixture with a stale manual field.', members: { level: { kind: 'obs', type: 'NUM', doc: 'A level.' } } });
          H.ops.content.registerAutoManuals();`);
      const idsAfter = ev('H.ops.docs.list().map((d) => d.id)');
      ok('fixture codes (no home, with and without manual field) create no IF- page', idsAfter.length === before && !idsAfter.some((i) => /ZZ-FIXTURE/.test(i)) && !ev("H.ops.docs.get('IF-ZZ-FIXTURE-001') || H.ops.docs.get('IF-ZZ-FIXTURE-M-001') ? true : false"), idsAfter.filter((i) => !idsBefore.includes(i)));
      ok('literal fixture IF- id resolves to Reference unavailable', R('IF-ZZ-FIXTURE-001') === null && D.search('doc.ops', 'IF-ZZ-FIXTURE-001').every((x) => x.kind === 'unavailable'));
    }

    // ---- G16 / C-032: the gate emergency release is documented under Controls of the canonical boundary page, generated from the gate table; GATE_REL has no IF- page
    {
      const bs = O.docs.get('BOUNDARY-SERVICE'), tags = ev('H.C.GATE_TAGS.slice()');
      const ctlSec = bs && (bs.sections || []).find((s) => s.n === 'controls');
      const bt = bs ? textOf(dv.renderManual(bs, null)) : '';
      const ids = tags.flatMap((t) => ['a', 'b'].map((f) => 'bnd.gate_' + t + '.release_' + f + '_button'));
      ok('G16: BOUNDARY-SERVICE has a Controls section', !!ctlSec, bs && bs.sections.map((s) => s.n));
      ok('G16: all ' + ids.length + ' gate release controls are listed on the page', ids.length === 24 && ids.every((i) => bt.includes(i)), ids.filter((i) => !bt.includes(i)));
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
      const PHRASES = [
        'The battery holds ' + REL.cycles + ' open/close cycles',
        'only when the battery actually moves the leaf',
        'One full open and close on battery uses 1 of the ' + REL.cycles + ' cycles',
        'A press that causes no movement costs nothing',
        'the leaf is already open',
        'the gate is powered and healthy so the circuit drives the leaf',
        'E-BND-0410 applies only when battery movement is needed',
        'A press during a hold restarts the ' + REL.holdS + ' s hold at no cost',
        'A running hold cannot be aborted',
        'No command, program, mode, fire-close policy or interlock closes the leaf during the hold',
        'only the physical drive-force limit and a jam can stop it',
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
      ok('RD-3: the pin list holds 65 distinct ids', IF_PINNED.size === 65);
      ok('RD-3: every registered IF- page id is in the pinned list (' + ifIds.length + ' present)', strays(ifIds).length === 0, strays(ifIds));
      note('RD-3 pinned IF- ids already folded (list may shrink)', [...IF_PINNED].filter((i) => !ifIds.includes(i)));
      const legacyIds = ev('H.ops.content.legacyIfCodes.map((c) => H.ops.docs.list().filter((d) => d.code === c).map((d) => d.id)[0] || null)');
      ok('RD-3: every frozen legacy generated code maps to a pinned id', legacyIds.every((i) => i && IF_PINNED.has(i)), legacyIds);
      ok('RD-3 mutant: an authored IF-BELT-CTL-001 page would fail the ratchet', strays(ifIds.concat('IF-BELT-CTL-001')).length === 1);
      // Note: Mutant on the live registry: a really registered authored page.
      ev(`H.ops.docs.add({ id: 'IF-BELT-CTL-001', title: 'Fixture belt interface', kind: 'interface', code: 'BELT_CTL', rev: 1, sections: [] });`);
      const ifIds2 = ev(`H.ops.docs.list().filter((d) => /^IF-/.test(d.id)).map((d) => d.id)`);
      ok('RD-3 mutant: a document registered with docs.add under a new IF- id is caught', strays(ifIds2).join() === 'IF-BELT-CTL-001', strays(ifIds2));
    }

    // ---- RD-8: PWR-DIST and LIFT-OPS supply statements equal the code (89-ops-bind.js machine table and power attach)
    {
      const bind = fs.readFileSync(path.join(JS, '89-ops-bind.js'), 'utf8');
      const mach = {};
      for (const m of bind.matchAll(/^\s{4}(spoke|central|pod|level): \{([^}]*)\}/gm)) mach[m[1]] = Object.fromEntries([...m[2].matchAll(/(\w+): ([\d.]+)/g)].map((x) => [x[1], Number(x[2])]));
      ok('RD-8: machine table parsed for spoke/central/pod/level', ['spoke', 'central', 'pod', 'level'].every((k) => mach[k] && mach[k].kW > 0 && mach[k].rescue > 0 && mach[k].friction > 0), Object.keys(mach));
      const lifts = ev('H.ops.equip.list().filter((e) => e.kind === "lift").map((e) => [e.id, H.ops.power.circuitOf(e.id)])');
      const dist = O.docs.get('PWR-DIST'), lo = O.docs.get('LIFT-OPS');
      const txt2 = (d) => (d.sections || []).map((x) => (x.h || '') + '\n' + D.blocks(x).map((b) => JSON.stringify(b)).join('\n')).join('\n');
      const dt = txt2(dist), lt = txt2(lo);
      ok('RD-8: every lift machine (' + lifts.length + ') is on a transport circuit; none on power.bus.spokes', lifts.length >= 13 && lifts.every(([, c]) => /^power\.circuit\.(s[1-6]|garden)\.transport$/.test(c)), lifts.filter(([, c]) => !/\.transport$/.test(c)));
      const wantBus = (id) => { const m = /^transport\.spoke_([a-f])$/.exec(id); return m ? 's' + ('abcdef'.indexOf(m[1]) + 1) : /^transport\.(central|pod)$/.test(id) ? 'garden' : null; };
      ok('RD-8: spoke lifts are on s1..s6 by spoke letter, central lift and pod on the garden bus (as PWR-DIST states)', lifts.filter(([id]) => wantBus(id)).every(([id, c]) => c === 'power.circuit.' + wantBus(id) + '.transport') && /spoke A on power\.bus\.s1 to spoke F on power\.bus\.s6/.test(dt) && /central lift and the transfer pod on power\.bus\.garden/.test(dt) && /No lift is on power\.bus\.spokes/.test(dt), lifts.filter(([id]) => wantBus(id)).map(([id, c]) => [id, c]));
      ok('RD-8: PWR-DIST does not list spoke lifts under the spokes bus or give the old 40 kW', !/Spoke feeders · spoke lifts/.test(dt) && !/about 40 kW/.test(dt));
      ok('RD-8: PWR-DIST per-machine peak draws equal the machine table (180 / 60 / 30 / 8 kW)', mach.spoke && new RegExp(mach.spoke.kW + ' kW more \\(spoke lift\\), ' + mach.central.kW + ' kW \\(central lift\\), ' + mach.pod.kW + ' kW \\(transfer pod\\) or ' + mach.level.kW + ' kW \\(level lift\\)').test(dt), [mach.spoke && mach.spoke.kW, mach.central && mach.central.kW, mach.pod && mach.pod.kW, mach.level && mach.level.kW]);
      ok('RD-8: PWR-DIST no longer has the grammar slip "and keep a battery rescue drive"', !/and keep a battery rescue drive/.test(dt) && /Each machine keeps a battery rescue drive/.test(dt));
      ok('RD-8: LIFT-OPS §5 states the transport circuit for every lift kind, not a "sector bus lift circuit"', !/sector bus lift circuit/.test(lt) && /Every lift machine is on the transport circuit of one bus/.test(lt));
      // Note: Rescue cruise = rescue power per kg / friction (steady state); the manual quotes 6 m/s spoke, 2.4 m/s central, level lift capped at 1.6.
      const resc = (k) => Math.round(1000 * mach[k].rescue / mach[k].friction) / 1000;
      ok('RD-8: LIFT-OPS §5 rescue speeds equal rescue/friction of the machine table (spoke ' + resc('spoke') + ', central ' + resc('central') + ' m/s)', new RegExp('about ' + resc('spoke') + ' m/s cruise on a spoke, ' + resc('central') + ' m/s on the central lift').test(lt), [resc('spoke'), resc('central')]);
      ok('RD-8: LIFT-OPS §5 overspeed governor figures equal the machine table trips (spoke / central / level)', new RegExp(mach.spoke.trip + ' m/s spoke, ' + mach.central.trip + ' m/s central, ' + mach.level.trip + ' m/s level lift').test(lt), [mach.spoke.trip, mach.central.trip, mach.level.trip]);
      // Note: Mutant: a stale PWR-DIST text would fail the same regexes.
      ok('RD-8 mutant: the old PWR-DIST sentence is rejected by the assertions', /Spoke feeders · spoke lifts/.test('Spoke feeders · spoke lifts, spoke lighting') && /about 40 kW/.test('on power.bus.spokes (about 40 kW each while travelling)'));
    }

    // ---- RD-9: any change of a page's facts bumps its rev; scripts/guided-docs-revs.json pins {rev, fingerprint} per authored page
    {
      const crypto = require('node:crypto');
      const LEDGER = path.join(__dirname, 'guided-docs-revs.json');
      const fpOf = (d) => crypto.createHash('sha1').update(JSON.stringify([d.title, d.terminal, (d.sections || []).map((x) => [x.n, x.h, D.blocks(x)])])).digest('hex').slice(0, 16);
      const authored = docs.filter((d) => !d.generated);
      const now = Object.fromEntries(authored.map((d) => [d.id, { rev: d.rev, fp: fpOf(d) }]));
      if (process.argv.includes('--update-revs')) { fs.writeFileSync(LEDGER, JSON.stringify(now, null, 1) + '\n'); note('rev ledger written', Object.keys(now).length); }
      const pinned = fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8')) : null;
      ok('RD-9: rev ledger scripts/guided-docs-revs.json exists (create with --update-revs)', !!pinned);
      // Attention: judge(a, b) is the policy: same fingerprint is fine; changed facts need a strictly higher rev.
      const judge = (cur, pin) => (!pin ? 'unpinned page' : cur.rev < pin.rev ? 'rev went down' : cur.fp !== pin.fp && cur.rev <= pin.rev ? 'facts changed, rev not bumped' : null);
      if (pinned) {
        const bad = authored.map((d) => [d.id, judge(now[d.id], pinned[d.id])]).filter((x) => x[1]);
        ok('RD-9: no authored page changed facts without a rev bump (' + authored.length + ' pages; if the rev is already bumped this Thread run --update-revs)', bad.length === 0, bad.slice(0, 8));
        const stale = authored.filter((d) => pinned[d.id] && (now[d.id].fp !== pinned[d.id].fp || now[d.id].rev !== pinned[d.id].rev)).map((d) => d.id);
        if (stale.length) note('rev ledger is behind these pages (legal; refresh with --update-revs)', stale);
        const k = 'LIFT-OPS', cur = now[k], pin = pinned[k] || cur;
        ok('RD-9 mutant: changed text with the same rev is rejected', judge({ rev: pin.rev, fp: 'x' + pin.fp }, pin) === 'facts changed, rev not bumped');
        ok('RD-9 mutant: changed text with a bumped rev is accepted, a lowered rev is rejected', judge({ rev: pin.rev + 1, fp: 'x' + pin.fp }, pin) === null && judge({ rev: pin.rev - 1, fp: pin.fp }, pin) === 'rev went down');
        ok('RD-9: a page absent from the ledger is rejected as unpinned', judge(cur, undefined) === 'unpinned page');
        const live = JSON.parse(JSON.stringify(O.docs.get(k))); live.sections[0].body = 'Changed fact.'; delete live.sections[0].blocks;
        ok('RD-9 mutant: the fingerprint of a really edited LIFT-OPS differs', fpOf(live) !== cur.fp);
      }
      const floors = { 'THERM-SERVICE': 11, 'POWER-SERVICE': 8, 'ROBOT-SERVICE': 8, 'BOUNDARY-SERVICE': 6, 'LIFT-OPS': 5, 'PWR-DIST': 4 };
      ok('RD-9: the six pages whose facts changed in Threads 013/014 carry the bumped revs', Object.entries(floors).every(([id, r]) => O.docs.get(id).rev >= r), Object.entries(floors).filter(([id, r]) => O.docs.get(id).rev < r));
    }

    // ---- RD-10: scripts/README-endurance.md has one row per scripts/guided-*.cjs file and no row for a missing file
    {
      const readme = fs.readFileSync(path.join(__dirname, 'README-endurance.md'), 'utf8');
      const rows = new Set([...readme.matchAll(/^\| `(guided-[^`]+)`/gm)].map((m) => m[1]));
      const files = new Set(fs.readdirSync(__dirname).filter((f) => /^guided-.*\.cjs$/.test(f)));
      const missing = [...files].filter((f) => !rows.has(f)), phantom = [...rows].filter((f) => !files.has(f));
      ok('RD-10: every scripts/guided-*.cjs file has a README row', missing.length === 0, missing);
      ok('RD-10: no README row names a file that does not exist', phantom.length === 0, phantom);
      ok('RD-10 mutant: a phantom row and a missing row are both detected', ['guided-nonexistent.tmp.cjs'].filter((f) => !files.has(f)).length === 1 && ['guided-new-check.cjs'].filter((f) => !rows.has(f)).length === 1);
    }

    // ---- G6 source rules in the CSS template
    const ui = fs.readFileSync(path.join(JS, '87-ops-ui.js'), 'utf8');
    const a = ui.indexOf('const CSS = `'), b = ui.indexOf('\n  `;', a);
    const css = ui.slice(a, b);
    const docRules = [...css.matchAll(/([^{}@]*\.doc-surface[^{}]*)\{([^{}]*)\}/g)];
    ok('doc-surface rules exist', docRules.length > 20, docRules.length);
    ok('doc-surface forces the proportional family on every descendant', /\.doc-surface \*\s*\{[^}]*font-family: var\(--font[^}]*!important/.test(css));
    ok('no monospace family inside doc-surface rules', !docRules.some((m) => /monospace|var\(--mono/.test(m[2])), docRules.filter((m) => /monospace|var\(--mono/.test(m[2])).map((m) => m[1]));
    ok('doc-surface body 16px/1.5, headings 24/20/17, metadata 13', /\.doc-surface \{[^}]*font-size: 16px; line-height: 1\.5/.test(css) && /\.doc-surface h1 \{[^}]*font-size: 24px/.test(css) && /\.doc-surface h2 \{[^}]*font-size: 20px/.test(css) && /\.doc-surface h3 \{[^}]*font-size: 17px/.test(css) && /\.doc-surface \.meta[^{]*\{[^}]*font-size: 13px/.test(css));
    ok('tables stack in narrow containers; prose width capped at 80ch', /@container docpage \(max-width: 560px\)/.test(css) && /\.doc-surface \.body \{[^}]*max-width: 80ch/.test(css));
    ok('old monospace .man rules are gone', !/\.man pre\.draw|\.man h1 \{/.test(css));
  } finally { w.close(); }
  console.log(failed ? failed + ' FAILED' : 'ALL PASS', info + ' info');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e.stack); process.exit(1); });
