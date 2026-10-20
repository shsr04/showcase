#!/usr/bin/env node
'use strict';
// Note: Thread 018 ui repairs (RC17-ui-1/3/4/5, shots-2/3) as a no-browser model: a small cascade over the real grid and ops CSS plus rendered rows.
// Note: usage: node scripts/guided-ui-layout-check.cjs [--mutate=NAME | --list-mutants]; a mutant edits a temp copy of the sources and must exit 1 with MUTANT-KILLED.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRenderer } = require('./lib/render-smoke.cjs');
const { withMutantDir, runMutant, replaceOnce, SRC } = require('./lib/mutate.cjs');

const GRID = '87c-ops-grid.js', UI = '87-ops-ui.js';
const MUTANTS = {
  'list-margin': [[GRID, '.og-pn > .og-list { margin-left: -9px; margin-right: -9px; }', '.og-pn > .og-list { margin-left: -8px; margin-right: -9px; }']],
  'list-right': [[GRID, '.og-pn > .og-list { margin-left: -9px; margin-right: -9px; }', '.og-pn > .og-list { margin-left: -9px; margin-right: 0; }']],
  'list-pad': [[GRID, '.og-list > .og-row { margin: 0; padding-left: 8px; padding-right: 8px; }', '.og-list > .og-row { margin: 0; padding-left: 0; padding-right: 8px; }']],
  'item-pad': [[GRID, '.og-row[data-item] { margin: 0 -6px; padding-left: 6px; padding-right: 6px; }', '.og-row[data-item] { margin: 0 -6px; padding-left: 0; padding-right: 6px; }']],
  'item-margin': [[GRID, '.og-row[data-item] { margin: 0 -6px; padding-left: 6px; padding-right: 6px; }', '.og-row[data-item] { margin: 0; padding-left: 6px; padding-right: 6px; }']],
  'sub-pad': [[GRID, '.og-row[data-item].sub { padding-left: 22px; }', '.og-row[data-item].sub { padding-left: 16px; }']],
  'list-sub-pad': [[GRID, '.og-list > .og-row.sub2 { padding-left: 40px; }', '.og-list > .og-row.sub2 { padding-left: 32px; }']],
  'input-width': [[GRID, '.og-row input[type=text] { width: 100%; text-overflow: ellipsis; }', '']],
  'body-margin': [[UI, '  #ops-ws .doc-surface .og-row > .body { max-width: none; margin: 0; }\n', '']],
  'placeholder-long': [[UI, "placeholder: 'Equipment, manual, error, interface' }", "placeholder: 'Equipment, interface, operation, manual reference or error code' }"]],
  'button-fade': [[GRID, '  #ops-ws button, #ops-tablet button { transition: none; }\n', '']],
  'reveal-nomargin': [[GRID, 'const m = Math.min(margin, Math.max(0, (ch - rh) / 2));', 'const m = 0;']],
  'reveal-above': [[GRID, 'if (top - m < from) list.scrollTop = Math.max(0, top - m);', 'if (false) list.scrollTop = 0;']],
  'reveal-below': [[GRID, 'else if (top + rh + m > from + ch) list.scrollTop = top + rh + m - ch;', '']],
  'focus-nearest': [[UI, 'safe(() => OPS.grid.reveal(l, e));', 'safe(() => e.scrollIntoView({ block: "nearest" }));']],
  'pick-noreveal': [['87a-ops-progui.js', "sel.revealPick = true;\n", '']],
  'head-codes': [[UI, 'label: OPS.diag.owner(g.key) || ((g.ifaces', 'label: ((g.ifaces']],
  'owner-untitled': [['81-ops-core.js', "flight: 'Flight and docking', ", '']],
  // Note: both break-point sources go: the id cell's own idKids and the post-render G.polish pass (either one alone keeps the ids breakable).
  'id-nowbr': [[GRID, 'ic ? (G.refsOn && G.isIdToken(v.trim()) ? G.ref(v.trim()) : idKids(v)) : v', 'v'], [GRID, 'wbrText(c); }', '}']],
  'id-wbr-late': [[GRID, 'if (i) out.push(mk(\'wbr\')); out.push(part);', 'out.push(part);']],
  // Note: edits on index.html are applied to its text in memory (it is outside the JS directory copy).
  'hud-prompt-high': [['index.html', '#hud-prompt { position: absolute; left: 50%; top: 74%;', '#hud-prompt { position: absolute; left: 50%; top: 58%;']],
  'nbsp-dur': [[UI, "(h ? h + NB + 'h ' : '')", "(h ? h + ' h ' : '')"]],
  'nbsp-age': [[UI, "Math.round(a / 60) + NB + 'min'", "Math.round(a / 60) + ' min'"]],
  'row-anywhere': [[GRID, 'line-height: var(--lh); overflow-wrap: break-word; }', 'line-height: var(--lh); overflow-wrap: anywhere; }']],
  'strip-wrap': [[UI, '  #ops-ws .cws > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }\n', '']],
  'strip-hint': [[UI, '@media (max-width: 1000px) { #ops-ws .cws .khint { display: none; } }', '']],
  'hist-unavailable': [[UI, "if (!data) hist = [G.note('Reading C&W history from the simulation.')];", "if (!data) hist = [G.note('C&W history is unavailable from the simulation.')];"]],
  'head-key': [[UI, "const head = G.row('', g.label", 'const head = G.row(g.key, g.label']],
};
const arg = process.argv.slice(2).find((a) => a.startsWith('--mutate='));
if (process.argv.includes('--list-mutants')) { console.log(Object.keys(MUTANTS).join('\n')); process.exit(0); }

// Note: mini cascade (classes, ids, tags, [attr], [attr=v]; > and descendant; no pseudo-classes)
function cssRules(text) {
  const out = [];
  let order = 0;
  for (const m of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = {};
    for (const d of m[2].split(';')) { const k = /^\s*([\w-]+)\s*:([\s\S]*)$/.exec(d); if (k) decls[k[1]] = k[2].trim(); }
    for (const sel of m[1].split(',')) if (!/[:@]/.test(sel)) out.push({ sel: sel.trim(), decls, order: order++ });
  }
  return out;
}
function compound(s) {
  const c = { tag: null, id: null, classes: [], attrs: [], star: false };
  for (const m of s.matchAll(/(\*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:=([^\]]+))?\]|([a-z][\w-]*)/g)) {
    if (m[1]) c.star = true; else if (m[2]) c.id = m[2]; else if (m[3]) c.classes.push(m[3]); else if (m[4]) c.attrs.push([m[4], m[5] === undefined ? null : m[5]]); else c.tag = m[6];
  }
  return c;
}
function steps(sel) {
  const out = [];
  let comb = ' ';
  for (const t of sel.replace(/>/g, ' > ').split(/\s+/).filter(Boolean)) { if (t === '>') comb = '>'; else { out.push({ c: compound(t), comb }); comb = ' '; } }
  return out;
}
const matches = (n, c) => (!c.tag || n.tag === c.tag) && (!c.id || n.id === c.id) && c.classes.every((k) => (n.classes || []).includes(k)) && c.attrs.every(([k, v]) => n.attrs && Object.prototype.hasOwnProperty.call(n.attrs, k) && (v === null || n.attrs[k] === v.replace(/['"]/g, '')));
// Note: chain = ancestors then the element; the last step must match the element, each earlier step an ancestor (direct for '>').
function matchChain(chain, st, i = chain.length - 1, j = st.length - 1) {
  if (j < 0) return true;
  if (i < 0 || !matches(chain[i], st[j].c)) return false;
  if (j === 0) return true;
  if (st[j].comb === '>') return matchChain(chain, st, i - 1, j - 1);
  for (let k = i - 1; k >= 0; k--) if (matchChain(chain, st, k, j - 1)) return true;
  return false;
}
const specOf = (st) => st.reduce((a, s) => a + (s.c.id ? 10000 : 0) + (s.c.classes.length + s.c.attrs.length) * 100 + (s.c.tag ? 1 : 0), 0);
function expand(decls) {
  const o = {};
  for (const [k, v] of Object.entries(decls)) {
    const px = (x) => (/^(-?[\d.]+)px$/.test(x) ? parseFloat(x) : /^0$/.test(x) ? 0 : x);
    if (k === 'margin' || k === 'padding') {
      const p = v.split(/\s+/).map(px);
      const [t, r, b, l] = p.length === 1 ? [p[0], p[0], p[0], p[0]] : p.length === 2 ? [p[0], p[1], p[0], p[1]] : p.length === 3 ? [p[0], p[1], p[2], p[1]] : p;
      Object.assign(o, { [k + '-top']: t, [k + '-right']: r, [k + '-bottom']: b, [k + '-left']: l });
    } else if (k === 'border') { const w = px(v.split(/\s+/)[0]); Object.assign(o, { 'border-left': w, 'border-right': w }); }
    else if (k === 'border-left' || k === 'border-right') o[k] = px(v.split(/\s+/)[0]);
    else o[k] = px(v);
  }
  return o;
}
function cascade(rules, chain) {
  const best = {};
  for (const r of rules) {
    const st = steps(r.sel);
    if (!st.length || !matchChain(chain, st)) continue;
    const key = specOf(st);
    for (const [k, v] of Object.entries(expand(r.decls))) if (!best[k] || key > best[k].key || (key === best[k].key && r.order > best[k].order)) best[k] = { key, order: r.order, v };
  }
  return Object.fromEntries(Object.entries(best).map(([k, b]) => [k, b.v]));
}
const num = (v) => (typeof v === 'number' ? v : 0);

// Note: run
const pass = [];
const ok = (cond, label, detail) => { assert.ok(cond, label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 500))); pass.push(label); };
const CHAR_PX = 7.2;        // Note: regular 13 px sans, widest common fallback (DejaVu Sans).
const INPUT_CHROME = 14;    // Note: input padding 6 + 6 and border 1 + 1.
const TERM_W = 640;         // Note: content width of a console main column at 960x540 (same model as guided-grid-layout-check).
const GAP = 16;
async function run(dir, htmlEdits = []) {
  const root = dir || SRC;
  const uiText = fs.readFileSync(path.join(root, UI), 'utf8');
  const r = await createRenderer({ directory: dir });
  try {
    const gridCss = r.ev('return H.ops.grid.css;');
    const opsCss = uiText.split('\n').filter((l) => /^\s+#ops-ws[^{}]*\{[^{}]*\}\s*$/.test(l)).join('\n');
    const page = fs.readFileSync(path.join(SRC, '../index.html'), 'utf8');
    const pageCss = [...page.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
    const rules = cssRules(pageCss + '\n' + gridCss + '\n' + opsCss);
    ok(rules.length > 40, 'CSS model parsed grid and ops rules', rules.length);
    const N = (tag, classes, attrs, id) => ({ tag, classes: classes || [], attrs: attrs || {}, id: id || null });
    const ROOT = [N('div', [], {}, 'ops-ws')];
    const pn = N('section', ['og-pn']), list = N('div', ['og-list'], { 'data-list': '' });
    const rowOf = (extra, item) => N('div', ['og-row'].concat(extra), item ? { 'data-item': '' } : {});
    // Note: 1: text columns: a row inside a list, a selectable row and a plain row of one panel share the column at every indent level (RC17-shots-2).
    const side = (chain) => {
      let left = 0, right = 0;
      for (let i = 0; i < chain.length; i++) {
        const c = cascade(rules, chain.slice(0, i + 1));
        if (chain[i] === pn) continue;
        left += num(c['margin-left']) + num(c['border-left']) + num(c['padding-left']);
        right += num(c['margin-right']) + num(c['border-right']) + num(c['padding-right']);
      }
      return [left, right];
    };
    for (const [lvl, extra] of [['0', []], ['1', ['sub']], ['2', ['sub2']], ['3', ['sub3']]]) {
      const plain = side([...ROOT, pn, rowOf(extra, false)]);
      const item = side([...ROOT, pn, rowOf(extra, true)]);
      const inList = side([...ROOT, pn, list, rowOf(extra, true)]);
      ok(plain[0] === +lvl * 16 && plain[1] === 0, 'a plain row at indent ' + lvl + ' sits at ' + lvl * 16 + ' px of the panel content', plain);
      ok(item[0] === plain[0] && item[1] === plain[1], 'a selectable row at indent ' + lvl + ' keeps the column of a plain row', { plain, item });
      ok(inList[0] === plain[0] && inList[1] === plain[1], 'a row inside a bordered list at indent ' + lvl + ' keeps the column of a row outside it', { plain, inList });
    }
    // Note: 2: cell padding (RC17-ui-1) and outline clearance (RC17-ui-5): text starts at least 4 px inside the row box, so the 2 px outline and the 3 px bar never touch a glyph.
    for (const [lbl, chain] of [['panel', [...ROOT, pn, rowOf([], true)]], ['list', [...ROOT, pn, list, rowOf([], true)]], ['panel sub', [...ROOT, pn, rowOf(['sub'], true)]], ['list sub', [...ROOT, pn, list, rowOf(['sub'], true)]]]) {
      const c = cascade(rules, chain);
      ok(num(c['padding-left']) >= 4 && num(c['padding-right']) >= 4, 'a selectable ' + lbl + ' row pads >= 4 px on both sides', { left: c['padding-left'], right: c['padding-right'] });
    }
    // Note: 3: same baseline (RC17-shots-3): the doc surface body rule must not move the body cell of a grid row.
    const cell = cascade(rules, [...ROOT, N('div', ['doc-surface']), pn, rowOf([], true), N('div', ['body'])]);
    ok(num(cell['margin-top']) === 0 && num(cell['margin-bottom']) === 0, 'a body cell of a grid row inside the doc surface has no vertical margin', { top: cell['margin-top'], bottom: cell['margin-bottom'] });
    // Note: 4: filter fields fill their cell (RC17-ui-3) and the placeholder fits it.
    const inp = cascade(rules, [...ROOT, pn, rowOf([], false), N('input', [], { type: 'text' })]);
    ok(inp.width === '100%', 'a text input inside a grid row fills its cell', inp.width);
    const c1 = +/--c1:\s*(\d+)px/.exec(gridCss)[1], c3 = +/--c3:\s*(\d+)px/.exec(gridCss)[1];
    const cls = (e) => String(e.className || '').split(/\s+/).filter(Boolean);
    const blank = (e) => !e || (!e.children.length && !String(e.textContent || '').trim());
    const seen = { inputs: 0, groups: 0, rows: 0, ids: 0, breakable: 0 };
    const bad = { fit: [], key: [], head: [], wrap: [] };
    const scan = (el, where) => {
      for (const row of el.querySelectorAll('.og-row')) {
        seen.rows++;
        const g = row.getAttribute('data-group');
        if (g !== null && g !== undefined) {
          seen.groups++;
          const lead = row.children.find((x) => cls(x).includes('lead'));
          if (!blank(lead) || row.children.some((x) => String(x.textContent || '').trim() === g)) bad.key.push(where + ': ' + g);
          // Note: RC19-rc-3: a group head is words, not code prefixes ('codes E-LFT'), interface ids (THM_CTL) or the owner key.
          const head = row.children.filter((x) => cls(x).includes('body')).map((x) => x.textContent).join(' ');
          if (/\bcodes\b|\b[A-Z]-[A-Z]{2,}\b|\b[A-Z]{2,}_[A-Z]{2,}\b|^\s*Interfaces\b/.test(head) || head.trim() === g) bad.head.push(where + ': ' + head.slice(0, 60));
        }
        // Note: RC19-rc-1: Chrome breaks an identifier only at a hyphen unless the DOM offers a <wbr> after each '.', '_' and '/'.
        for (const c0 of row.children.filter((x) => cls(x).includes('id'))) {
          seen.ids++;
          // Note: C-011: an id cell may hold one data-ref button that carries the id text and its break points.
          const c = c0.childNodes.length === 1 && c0.children.length === 1 && c0.children[0].hasAttribute('data-ref') ? c0.children[0] : c0;
          const nodes = c.childNodes, texts = nodes.filter((n) => n.nodeType === 3).map((n) => n.data);
          if (/[._\/]/.test(c.textContent)) seen.breakable++;
          // Note: a text part may hold a separator only as its last character; each such part but the last is followed by a wbr.
          nodes.forEach((n, i) => { if (n.nodeType === 3 && /[._\/]./.test(n.data)) bad.wrap.push(where + ': ' + c.textContent.slice(0, 40)); if (n.nodeType === 3 && /[._\/]$/.test(n.data) && i < nodes.length - 1 && !(nodes[i + 1].tagName === 'WBR')) bad.wrap.push(where + ': no wbr after "' + n.data + '"'); });
          if (c.textContent !== texts.join('')) bad.wrap.push(where + ': text changed by break points');
        }
        for (const q of row.querySelectorAll('input')) {
          const ph = q.getAttribute('placeholder') || q.placeholder;
          if (!ph) continue;
          seen.inputs++;
          const lead = row.children.find((x) => cls(x).includes('lead')), trail = row.children.find((x) => cls(x).includes('trail'));
          const wide = cls(row).includes('wide');
          const hasLead = !blank(lead), hasTrail = !blank(trail) && !wide;
          const tracks = 1 + (hasLead ? 1 : 0) + (hasTrail ? 1 : 0);
          const avail = TERM_W - (hasLead ? c1 : 0) - (hasTrail ? c3 : 0) - GAP * (tracks - 1) - INPUT_CHROME;
          if (ph.length * CHAR_PX > avail) bad.fit.push(where + ': "' + ph + '" needs ' + Math.round(ph.length * CHAR_PX) + ' px of ' + avail);
        }
      }
    };
    let rendered = 0;
    for (const id of ['term.ops.main', 'doc.ops', 'term.stores', 'term.comms.prog', 'term.thermal.prog']) {
      let views = [];
      try { views = r.views(id).map((v) => (typeof v === 'string' ? v : v.id || v[0])); } catch (e) { views = []; }
      for (const v of views) { let el = null; try { el = r.render(id, v); } catch (e) { continue; } if (el) { rendered++; scan(el, id + '/' + v); } }
    }
    ok(rendered >= 15, 'rendered at least 15 terminal views', rendered);
    ok(seen.inputs >= 4, 'scanned the filter and search fields of the views', seen.inputs);
    ok(!bad.fit.length, 'every placeholder fits its cell at 960x540', bad.fit.slice(0, 4));
    // Note: 4b: tab and console buttons never fade (RC17-shots-4): index.html fades every button, so the console rule must switch it off.
    for (const [lbl, chain] of [['ops terminal', [...ROOT, N('div', ['tabs']), N('button', ['chip'])]], ['tablet tab', [N('div', [], {}, 'ops-tablet'), N('div', ['tb-tabs']), N('button', [])]]]) {
      const b = cascade(rules, chain);
      ok(b.transition === 'none', 'a ' + lbl + ' button has no colour transition', b.transition);
    }
    // Note: 6: a picked row is revealed with a margin (RC17-shots-7): the helper keeps the row fully inside the list, and the Programs pick path calls it.
    const fake = r.ev(`
      const out = [];
      const mk = (ch, rh, rel, st0) => {
        const list = { clientHeight: ch, clientTop: 1, scrollHeight: 2000, _st: st0, get scrollTop() { return this._st; }, set scrollTop(v) { this._st = Math.max(0, Math.min(this.scrollHeight - this.clientHeight, v)); }, getBoundingClientRect() { return { top: 100 }; } };
        const row = { offsetHeight: rh, getBoundingClientRect() { return { top: 100 + 1 + rel - list._st, height: rh }; } };
        return { list, row };
      };
      let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 300; i++) {
        const ch = 96 + Math.floor(rnd() * 200), rh = 20 + Math.floor(rnd() * (ch - 20)), rel = 60 + Math.floor(rnd() * 1500), st0 = Math.floor(rnd() * 1500);
        const { list, row } = mk(ch, rh, rel, st0);
        const was = list._st;
        const moved = H.ops.grid.reveal(list, row, 24);
        const m = Math.min(24, Math.max(0, (ch - rh) / 2));
        const top = rel - list._st, bottom = top + rh;
        out.push({ ch, rh, rel, st0, st: list._st, moved, okTop: top >= m - 0.001, okBottom: bottom <= ch - m + 0.001, same: moved === (list._st !== was) });
      }
      const a = mk(144, 48, 300, 0), b = mk(144, 48, 40, 0);
      H.ops.grid.reveal(a.list, a.row); const below = a.list._st; const quiet = H.ops.grid.reveal(b.list, b.row);
      return { cases: out, below, quiet };`);
    const badReveal = fake.cases.filter((c) => !(c.okTop && c.okBottom && c.same));
    ok(!badReveal.length, 'G.reveal leaves a row fully visible with the margin above and below (300 random cases)', badReveal.slice(0, 3));
    ok(fake.below === 300 + 48 + 24 - 144, 'a row below the view scrolls up by exactly its overhang plus one line', fake.below);
    ok(fake.quiet === false, 'a row that already has the margin does not move the list', fake.quiet);
    const progT = r.terminals().find((x) => r.views(x.id).includes('editor'));
    ok(!!progT, 'a programming terminal with the editor view exists');
    r.ev("globalThis.__reveals = []; const g = H.ops.grid, o = g.reveal; g.reveal = (l, row) => { globalThis.__reveals.push({ k: row && row.getAttribute('data-k'), on: !!(row && String(row.className).includes(' on')) }); return o(l, row); }; return 1;");
    const pmain = r.render(progT.id, 'editor');
    const prow = pmain.querySelectorAll('.pg-pick [data-item]').filter((x) => /^pg:/.test(x.getAttribute('data-k')));
    ok(prow.length >= 3, 'the Programs pick list has rows', prow.length);
    ok(r.ev('return globalThis.__reveals.length;') === 0, 'a plain render does not move the pick list');
    const want = prow[2].getAttribute('data-k');
    prow[2].click();
    const rv = r.ev('return globalThis.__reveals;');
    ok(rv.length >= 1 && rv[rv.length - 1].k === want && rv[rv.length - 1].on, 'picking a row reveals the picked row of the rebuilt list', { want, rv });
    // Note: focusEl needs real layout (scrollHeight), which the stub lacks; the wiring is asserted on the source.
    const fe = /function focusEl\([\s\S]*?\n  }\n/.exec(uiText);
    ok(!!fe && /closest\('\.og-list'\)/.test(fe[0]) && /OPS\.grid\.reveal\(l, e\)/.test(fe[0]), 'focusEl reveals a row of a scrolling .og-list through OPS.grid.reveal');
    // Note: 5: group headings (RC17-ui-4): the error catalogue shows words, never the chapter key of the owner.
    // Note: V-028/V-054: the HUD prompt sits below the crosshair band (panel legends and wall-screen plates are read at crosshair height); the touch rule is unchanged.
    let html = fs.readFileSync(path.join(SRC, '../index.html'), 'utf8');
    for (const [, from, to] of htmlEdits) html = replaceOnce(html, from, to, 'index.html');
    const hp = /#hud-prompt \{[^}]*?\btop:\s*(\d+)%/.exec(html);
    ok(!!hp && +hp[1] >= 70 && +hp[1] <= 85, 'the HUD prompt top is 70 to 85 percent of the screen (clear of crosshair-height legends and plates)', hp && hp[1]);
    // Note: V-066: durations join number and unit with U+00A0, so a narrow column never splits '47 min'; rows wrap at word breaks, not anywhere.
    const durs = r.ev('const u = H.ops.ui; return [0, 7, 59, 61, 125, 3600, 3725, 11000, 86400, 200000].flatMap((a) => [u.fmtDur(a), u.fmtAge(a)]);');
    ok(durs.length === 20 && durs.every((x) => !/\d (h|min|s|d)\b/.test(x)) && durs.some((x) => /\d\u00a0min/.test(x)) && durs.some((x) => /\d\u00a0h/.test(x)), 'fmtDur and fmtAge join number and unit with a no-break space', durs);
    const rowRule = rules.filter((q) => q.sel === '.og-row').map((q) => q.decls['overflow-wrap']);
    ok(rowRule.length === 1 && rowRule[0] === 'break-word', 'a grid row breaks words only as the last resort (no overflow-wrap: anywhere on the row)', rowRule);
    // Note: V-029: the C&W strip never wraps (ellipsis) and drops the key hint below 1000 px; the first-frame history note reads as a reading state.
    const stripRule = rules.filter((q) => q.sel === '#ops-ws .cws > span').map((q) => q.decls);
    ok(stripRule.length === 1 && stripRule[0]['white-space'] === 'nowrap' && stripRule[0]['text-overflow'] === 'ellipsis', 'the C&W strip spans never wrap and cut with an ellipsis', stripRule);
    ok(/@media \(max-width: 1000px\) \{ #ops-ws \.cws \.khint \{ display: none; \} \}/.test(uiText), 'the C&W strip key hint is hidden below 1000 px');
    ok(/if \(!data\) hist = \[G\.note\('Reading C&W history from the simulation\.'\)\];/.test(uiText) && /else if \(!Array\.isArray\(data\.history\)\) hist = \[G\.note\('C&W history is unavailable/.test(uiText), 'no answer yet reads "Reading ...", only an answer without history reads "unavailable"');
    ok(seen.groups >= 3, 'the error catalogue renders its group rows', seen.groups);
    ok(!bad.head.length, 'error catalogue group heads are human titles (no code prefixes, interface ids or keys)', bad.head.slice(0, 4));
    ok(seen.ids >= 5 && seen.breakable >= 3, 'identifier cells with dots, underscores or slashes were scanned', { ids: seen.ids, breakable: seen.breakable });
    ok(!bad.wrap.length, 'every dotted, underscored or slashed identifier has a <wbr> break point after each separator', bad.wrap.slice(0, 4));
    const owners = r.ev('return [...new Set(H.ops.diag.defs().map((d) => d.owner))].map((o) => [o, H.ops.diag.owner(o)]);');
    ok(owners.length >= 8 && owners.every(([o, t]) => t && t !== o && !/[-_]/.test(t) && /^[A-Z][a-z]/.test(t)), 'every diagnostic owner has a human title in OPS.diag.owner', owners.filter(([o, t]) => !t));
    ok(!bad.key.length, 'group rows carry no chapter key as text', bad.key.slice(0, 4));
    return { rules: rules.length, rendered, rows: seen.rows, inputs: seen.inputs, groups: seen.groups };
  } finally { r.close(); }
}
(async () => {
  if (arg) {
    const name = arg.slice(9);
    await runMutant(name, Object.keys(MUTANTS), async () => {
      const html = (MUTANTS[name] || []).filter((e) => e[0] === 'index.html'), js = (MUTANTS[name] || []).filter((e) => e[0] !== 'index.html');
      try { await withMutantDir({ edits: js, prefix: 'ui-layout' }, (dir) => run(dir, html)); return { failed: 0, detail: 'every property still holds' }; } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: String(e.message).split('\n')[0] }; throw e; }
    });
    return;
  }
  try {
    const s = await run();
    console.log(`guided-ui-layout-check OK: ${pass.length} assertions; ${s.rules} CSS rules, ${s.rendered} views, ${s.rows} rows, ${s.inputs} fields, ${s.groups} group rows`);
  } catch (e) {
    console.error('guided-ui-layout-check FAILED: ' + (e && e.message));
    process.exit(1);
  }
})();
