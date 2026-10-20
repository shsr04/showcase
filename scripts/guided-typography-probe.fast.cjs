// Note: G20 computed typography probe (A63): every text element of the listed terminals and tabs at 960x540 and 1280x720 must use the token families, sizes, weights and text colours.
// Note: G21.6: every bold text node carries data-strong (or is one of the listed heading selectors), and attention, next and match text stay within 10% of the visible characters of each view.
// Note: also asserts no horizontal overflow, at most 3 column offsets per indent level inside each .og-pn panel, and no panel that is only a title.
// Note: --mutate=family|color|weight|size injects a runtime style tag; the run then holds one check that fails when the mutant is caught (manifest expect: 'fail').
const { probe } = require('./lib/harness.cjs');

const VIEWPORTS = [{ width: 960, height: 540 }, { width: 1280, height: 720 }];
// Note: tabs 'all' reads the console's own [data-view] tab buttons, so new tabs are covered without editing this table.
const TERMINALS = [
  { id: 'term.comms.prog', tabs: 'all' },
  { id: 'term.thermal.prog', tabs: ['readings', 'work'] },
  { id: 'doc.ops', tabs: 'all' },
  { id: 'term.ops.main', tabs: 'all' },
  { id: 'term.stores', tabs: 'all' },
];
const MUTANTS = {
  family: { cat: 'family', css: '#ops-ws, #ops-ws *, #ops-tablet, #ops-tablet * { font-family: Georgia, serif !important; }' },
  color: { cat: 'color', css: '#ops-ws, #ops-ws *, #ops-tablet, #ops-tablet * { color: #123456 !important; }' },
  weight: { cat: 'weight', css: '#ops-ws, #ops-ws *, #ops-tablet, #ops-tablet * { font-weight: 300 !important; }' },
  size: { cat: 'size', css: '#ops-ws, #ops-ws *, #ops-tablet, #ops-tablet * { font-size: 15px !important; }' },
  // Note: tablet-only mutants prove the tablet is measured on its own (a console-only measurement would miss them).
  'tablet-family': { cat: 'family', css: '#ops-tablet, #ops-tablet * { font-family: Georgia, serif !important; }' },
  'tablet-size': { cat: 'size', css: '#ops-tablet, #ops-tablet * { font-size: 15px !important; }' },
  // Note: bold without a reason: every muted cell turns bold, outside data-strong and the heading selectors.
  bold: { cat: 'bold', css: '#ops-ws .muted, #ops-ws .lead, #ops-tablet .muted { font-weight: 700 !important; }' },
};
// Note: the Ops tablet (C-034, G19) is measured like a terminal: its three tabs (Control, Here, Program) at both viewports through OPS.tabletUi; Control and Program show the first editable binding (data-driven).
const TABLET_TABS = ['control', 'here', 'program'];
const CATS = ['family', 'size', 'weight', 'color', 'bold'];
// Note: the share of visible characters that attention, next and match may take in one view (G21.6).
const STRONG_BUDGET = 0.10;

// Note: runs in the page: measures the current tab of the open console (rootId 'ops-ws') or of the raised tablet ('ops-tablet').
function measure(rootId) {
  const root = document.getElementById(rootId || 'ops-ws');
  if (!root) return { missing: true };
  const vw = window.innerWidth;
  const resolve = (prop, value) => { const s = document.createElement('span'); s.style.setProperty(prop, value); root.appendChild(s); const v = getComputedStyle(s)[prop === 'font-family' ? 'fontFamily' : 'color']; s.remove(); return v; };
  const fam = { font: resolve('font-family', 'var(--font)'), mono: resolve('font-family', 'var(--mono)') };
  const col = {}; for (const n of ['ink', 'muted', 'paper', 'accent', 'line']) col[n] = resolve('color', 'var(--' + n + ')');
  const famOk = new Set([fam.font, fam.mono]), sizeOk = new Set(['16px', '13px']), weightOk = new Set(['400', '700']);
  const textOk = new Map([[col.ink, 'ink'], [col.muted, 'muted'], [col.paper, 'paper']]);
  const path = (e) => { const p = []; for (let x = e; x && x !== root && p.length < 4; x = x.parentElement) p.unshift(x.tagName.toLowerCase() + (x.className && typeof x.className === 'string' ? '.' + x.className.trim().split(/\s+/).join('.') : '')); return p.join(' > '); };
  const visible = (e) => { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const combos = new Map(), bad = { family: [], size: [], weight: [], color: [], bold: [] };
  let texts = 0, shown = 0, strongShown = 0;
  // Note: bold headings that are not a data-strong reason: the page title, the nav tab in use, the mode key, doc h1/h2, the tablet tab in use.
  const HEADING = '.hd .tl, .nav button.on, .sk .mode, .doc-surface h1, .doc-surface h2, .doc-surface .view-title, .tb-tabs button.on';
  const vh = window.innerHeight;
  for (const e of root.querySelectorAll('*')) {
    if (e.closest('.cws, .cwlamp') || e.tagName === 'CANVAS' || e.tagName === 'STYLE' || e.tagName === 'SCRIPT') continue;
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || (/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && (e.value || e.placeholder));
    if (!own || !visible(e)) continue;
    texts++;
    const cs = getComputedStyle(e);
    const c = { family: cs.fontFamily, size: cs.fontSize, weight: cs.fontWeight, color: cs.color };
    const k = [c.family === fam.font ? 'font' : c.family === fam.mono ? 'mono' : c.family, c.size, c.weight, textOk.get(c.color) || c.color].join(' | ');
    combos.set(k, (combos.get(k) || 0) + 1);
    const sample = { at: path(e), text: (e.textContent || e.value || '').trim().slice(0, 40) };
    if (!famOk.has(c.family)) bad.family.push(Object.assign({ value: c.family }, sample));
    if (!sizeOk.has(c.size)) bad.size.push(Object.assign({ value: c.size }, sample));
    if (!weightOk.has(c.weight)) bad.weight.push(Object.assign({ value: c.weight }, sample));
    if (!textOk.has(c.color)) bad.color.push(Object.assign({ value: c.color === col.accent ? 'accent as text colour' : c.color }, sample));
    const heavy = Number(c.weight) >= 600;
    const strongEl = e.closest('[data-strong]');
    if (heavy && !strongEl && !e.closest(HEADING)) bad.bold.push(Object.assign({ value: c.weight }, sample));
    // Note: visible characters: own text of elements inside the viewport; strong ones count when their reason is attention, next or match.
    const rect = e.getBoundingClientRect();
    if (rect.bottom > 0 && rect.top < vh) {
      const n = [...e.childNodes].filter((x) => x.nodeType === 3).reduce((a, x) => a + x.textContent.trim().length, 0);
      shown += n;
      if (strongEl && /^(attention|next|match)$/.test(strongEl.getAttribute('data-strong') || '')) strongShown += n;
    }
  }
  // Note: horizontal overflow: a box whose content is wider than itself, or that reaches past the viewport.
  const overflow = [];
  for (const e of [root, ...root.querySelectorAll('*')]) {
    if (!visible(e) || getComputedStyle(e).display === 'inline') continue;
    const r = e.getBoundingClientRect();
    if ((e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1) || r.right > vw + 1) overflow.push({ at: path(e), scrollWidth: e.scrollWidth, clientWidth: e.clientWidth, right: Math.round(r.right) });
  }
  // Note: grid alignment: per panel and indent level, row cells start at <= 3 distinct left offsets.
  const align = [], empty = [];
  for (const pn of root.querySelectorAll('.og-pn')) {
    if (!visible(pn)) continue;
    const title = pn.firstElementChild && pn.firstElementChild.matches('.og-row.full[data-strong="title"]') ? pn.firstElementChild : null;
    const rest = [...pn.children].filter((x) => x !== title && visible(x));
    if (!rest.length) empty.push({ at: path(pn), title: title ? title.textContent.trim().slice(0, 40) : null });
    const levels = new Map();
    for (const row of pn.querySelectorAll('.og-row')) {
      if (!visible(row) || row.closest('.og-pn') !== pn) continue;
      const lvl = (/\bsub(\d?)\b/.exec(row.className) || [null, null])[1];
      const key = lvl === null ? '0' : lvl || '1';
      if (!levels.has(key)) levels.set(key, new Set());
      for (const cell of row.children) if (visible(cell)) levels.get(key).add(Math.round(cell.getBoundingClientRect().left));
    }
    for (const [lvl, set] of levels) if (set.size > 3) align.push({ at: path(pn), indent: lvl, lefts: [...set].sort((a, b) => a - b) });
  }
  // Note: the dark-screen notice is the only child of .main; .unavail elsewhere marks single unreadable values.
  const unavail = !!root.querySelector('.main > .unavail:only-child');
  return { tokens: { fam, col }, texts, shown, strongShown, combos: [...combos].map(([k, n]) => k + ' x' + n), bad, overflow: overflow.slice(0, 12), overflowCount: overflow.length, align, empty, panels: root.querySelectorAll('.og-pn').length, unavail };
}

probe({ file: __filename, log: (argv) => 'guided-typography-probe' + ((argv.find((a) => a.startsWith('--mutate=')) || '').replace('--mutate=', '-mutant-')) }, async (h) => {
  const mArg = h.args.find((a) => a.startsWith('--mutate='));
  const mutant = mArg ? mArg.slice('--mutate='.length) : null;
  if (mutant && !MUTANTS[mutant]) { h.check('known mutant (' + Object.keys(MUTANTS).join('|') + ')', false, mutant); return; }
  const { page } = await h.page({ viewport: VIEWPORTS[0] });
  if (mutant) { await page.addStyleTag({ content: MUTANTS[mutant].css }); h.log('# mutant ' + mutant + ' injected: ' + MUTANTS[mutant].css); }
  const known = await page.evaluate(() => H.ops.ui.terminals().map((t) => t.id));
  const tally = { family: 0, size: 0, weight: 0, color: 0, bold: 0 };
  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    const tag = vp.width + 'x' + vp.height;
    for (const term of TERMINALS) {
      if (!known.includes(term.id)) { if (!mutant) h.check(`${tag} ${term.id}: terminal exists`, false, { known: known.length }); continue; }
      await page.evaluate((id) => H.ops.ui.open(id), term.id);
      await h.step(page, 30);
      const tabs = await page.evaluate(() => [...document.querySelectorAll('#ops-ws [data-view]')].map((b) => b.getAttribute('data-view')));
      const want = term.tabs === 'all' ? tabs : term.tabs;
      if (!mutant) h.check(`${tag} ${term.id}: tabs ${want.join(',')} offered`, want.length && want.every((v) => tabs.includes(v)), { offered: tabs });
      for (const view of want) {
        await page.evaluate((v) => H.ops.ui.setView(v), view);
        await h.step(page, 10);
        const m = await page.evaluate(measure, 'ops-ws');
        const at = `${tag} ${term.id} ${view}`;
        if (m.missing) { h.check(`${at}: console workspace present`, false); continue; }
        h.quiet(`# ${at}: ${m.texts} text elements, ${m.panels} panels; ${m.combos.join('; ')}`);
        for (const c of CATS) tally[c] += m.bad[c].length;
        if (mutant) continue;
        h.check(`${at}: renders a view (not unpowered)`, !m.unavail && m.texts > 0, { texts: m.texts });
        for (const c of CATS) h.check(`${at}: ${c} inside the token set`, !m.bad[c].length, m.bad[c].length ? { count: m.bad[c].length, samples: m.bad[c].slice(0, 5) } : undefined);
        h.check(`${at}: no horizontal overflow`, !m.overflowCount, m.overflowCount ? { count: m.overflowCount, samples: m.overflow } : undefined);
        h.check(`${at}: panel rows share <= 3 column offsets per indent level`, !m.align.length, m.align.length ? m.align.slice(0, 5) : undefined);
        h.check(`${at}: no panel is only a title`, !m.empty.length, m.empty.length ? m.empty.slice(0, 5) : undefined);
        h.check(`${at}: attention, next and match stay within ${STRONG_BUDGET * 100}% of the visible characters`, !m.shown || m.strongShown / m.shown <= STRONG_BUDGET, { shown: m.shown, strong: m.strongShown });
      }
      await page.evaluate(() => H.ops.ui.close());
      await h.step(page, 5);
    }
    // Note: the tablet needs walk mode and no console; the probe page starts there, so a false open is a failed check, not a skip.
    const opened = await page.evaluate(() => !!(H.ops.tabletUi && (H.ops.tabletUi.isOpen() || H.ops.tabletUi.open())));
    if (!opened) { if (!mutant) h.check(`${tag} tablet: raised through OPS.tabletUi`, false); }
    else {
      await page.evaluate(() => { for (const c of H.ops.controls.list()) { const b = H.ops.tablet.bindingsOf(c.id).find((p) => H.ops.tablet.authority(c.id, p).ok); if (b) { H.ops.tabletUi.pick(c.id); H.ops.tabletUi.edit(b); return; } } });
      for (const tab of TABLET_TABS) {
        await page.evaluate((k) => H.ops.tabletUi.setTab(k), tab);
        await h.step(page, 10);
        const m = await page.evaluate(measure, 'ops-tablet');
        const at = `${tag} tablet ${tab}`;
        if (m.missing) { h.check(`${at}: tablet present`, false); continue; }
        h.quiet(`# ${at}: ${m.texts} text elements, ${m.panels} panels; ${m.combos.join('; ')}`);
        for (const c of CATS) tally[c] += m.bad[c].length;
        if (mutant) continue;
        h.check(`${at}: renders text`, m.texts > 0, { texts: m.texts });
        for (const c of CATS) h.check(`${at}: ${c} inside the token set`, !m.bad[c].length, m.bad[c].length ? { count: m.bad[c].length, samples: m.bad[c].slice(0, 5) } : undefined);
        h.check(`${at}: no horizontal overflow`, !m.overflowCount, m.overflowCount ? { count: m.overflowCount, samples: m.overflow } : undefined);
        h.check(`${at}: panel rows share <= 3 column offsets per indent level`, !m.align.length, m.align.length ? m.align.slice(0, 5) : undefined);
        h.check(`${at}: no panel is only a title`, !m.empty.length, m.empty.length ? m.empty.slice(0, 5) : undefined);
        h.check(`${at}: attention, next and match stay within ${STRONG_BUDGET * 100}% of the visible characters`, !m.shown || m.strongShown / m.shown <= STRONG_BUDGET, { shown: m.shown, strong: m.strongShown });
      }
      await page.evaluate(() => H.ops.tabletUi.close());
      await h.step(page, 5);
    }
  }
  // Note: under a mutant only the mutated category decides the exit status; the other findings stay in the log.
  if (mutant) {
    const cat = MUTANTS[mutant].cat;
    h.log(`# mutant ${mutant}: ${tally[cat]} ${cat} findings (${CATS.map((c) => c + ' ' + tally[c]).join(', ')})`);
    h.check(`mutant ${mutant}: ${cat} stays inside the token set (fails when the mutant is caught)`, tally[cat] === 0, { findings: tally[cat] });
  }
});
