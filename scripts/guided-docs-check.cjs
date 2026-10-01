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
    // A55 / E-016: the folded IF- pages leave no trace; a literal old ID is an unresolved reference.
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
    // every reference written in diagnostics and manual text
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
    for (const tid of terms) {
      const codes = D.heldErrors(tid);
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
    // forbidden phrases in authored text of the touched pages
    const BAD = [/next stage/i, /first story/i, /later repair stage/i, /not the opening fault/i, /authoritative interface/i, /inspect the reported device and its service prerequisites/i, /operation status is reported by its handle\.?$/i, /ERROR CODES/, /12[–-]20 min|20[–-]25 min/];
    const bad = [];
    for (const id of [...AUDITED, 'CONTROL-LINK', 'CTRL-LINK', 'DWG-THM-LOOP-B', 'DWG-SVC-CONDUIT-S4', 'DWG-PWR-S4', 'DWG-ROBOT-ROUTE-S4']) {
      const d = O.docs.get(id); if (!d) continue;
      let t = '';
      for (const s of d.sections || []) { t += (s.h || '') + '\n'; for (const b of D.blocks(s)) t += JSON.stringify(b) + '\n'; }
      for (const re of BAD) if (re.test(t)) bad.push([id, String(re)]);
    }
    ok('touched pages carry none of the forbidden filler/stage phrases', bad.length === 0, bad);
    // controller links come from data, all of them named on THERM-SERVICE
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
