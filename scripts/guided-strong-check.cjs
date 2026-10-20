'use strict';
// Note: G21.6 bold discipline of every rendered terminal view (DOM stub, fresh state and the seed-731 dead end): bold is data-strong only, with a reason, rarely, never on ids, keys or sentences.
// Note: usage: node scripts/guided-strong-check.cjs [--stats]; env STRONG_MUTANT=<name> runs one mutant (exit 1 MUTANT-KILLED when the check fails on it).
const { createRenderer } = require('./lib/render-smoke.cjs');
const { eachState, eachView } = require('./lib/ui-states.cjs');
const { withMutantDir, runMutant } = require('./lib/mutate.cjs');
const MUT = process.env.STRONG_MUTANT || '';
const STATS = process.argv.includes('--stats');
const ENUM = ['title', 'here', 'attention', 'next', 'match'];
// Note: share of the visible text a view may print in attention, next and match; titles and the one 'here' marker are the headings and are not counted.
const BUDGET = 0.10;
const ATTENTION_WORDS = 3;
// Note: each mutant is a real source edit in a temporary copy of the product files; the check must fail on it.
const MUTANTS = {
  // Note: every note (a sentence) is printed in attention.
  'bold-sentence': ['87c-ops-grid.js', "G.note = (text, o = {}) => el('div', { class: 'og-row full muted' + (o.cls ? ' ' + o.cls : '') }, text);", "G.note = (text, o = {}) => el('div', { class: 'og-row full muted' + (o.cls ? ' ' + o.cls : ''), 'data-strong': 'attention' }, text);"],
  // Note: every id button is bold.
  'bold-id': ['87c-ops-grid.js', "const b = el('button', { class: 'ref', type: 'button', 'data-ref': id,", "const b = el('button', { class: 'ref', type: 'button', 'data-strong': 'attention', 'data-ref': id,"],
  // Note: an attention row bolds its lead as well as its trail.
  'two-cells': ['87c-ops-grid.js', "].setAttribute('data-strong', o.strong);", "].setAttribute('data-strong', o.strong); if (o.strong === 'attention') cells[0].setAttribute('data-strong', 'attention');"],
  // Note: a reason outside the enum reaches the markup.
  'bad-reason': ['87c-ops-grid.js', "].setAttribute('data-strong', o.strong);", "].setAttribute('data-strong', o.strong === 'attention' ? 'attn' : o.strong);"],
  // Note: every body cell is bold (a match mark on every row): far over the budget.
  'bold-body': ['87c-ops-grid.js', "for (const c of cells) r.appendChild(c);", "for (const c of cells) r.appendChild(c); cells[1].setAttribute('data-strong', 'match');"],
};
const words = (s) => String(s).replace(/\u00a0/g, '\u0001').split(/\s+/).filter((w) => w && w !== '·' && w !== '—').length;
const text = (e) => String(e.textContent || '');
const NEVER = (e) => e.tagName === 'BUTTON' || e.tagName === 'TH' || e.tagName === 'PRE' || e.hasAttribute('data-ref') || e.classList.contains('kc') || e.classList.contains('ek') || e.classList.contains('sub-head') || e.classList.contains('id');
function walkAll(root, fn) { const go = (e) => { if (e.nodeType !== 1) return; fn(e); for (const c of e.childNodes) go(c); }; go(root); }

// Note: collects findings of one rendered view into f; returns {strongChars, total} for the budget.
function scanView(root, where, f) {
  const total = text(root).length;
  let counted = 0;
  const titles = new Map();
  walkAll(root, (e) => {
    if (e.classList.contains('bold')) f.push(`${where}: class bold on <${e.tagName.toLowerCase()}> "${text(e).slice(0, 40)}"`);
    if (e.tagName === 'B' || e.tagName === 'STRONG') f.push(`${where}: <${e.tagName.toLowerCase()}> element "${text(e).slice(0, 40)}"`);
    if (!e.hasAttribute('data-strong')) return;
    const r = e.getAttribute('data-strong');
    if (!ENUM.includes(r)) { f.push(`${where}: data-strong="${r}" is not one of ${ENUM.join('|')}`); return; }
    if (NEVER(e)) f.push(`${where}: data-strong on <${e.tagName.toLowerCase()}${e.className ? '.' + String(e.className).split(' ')[0] : ''}> "${text(e).slice(0, 40)}" (id, key, button, th, code or sub-heading)`);
    if (r === 'attention' && words(text(e)) > ATTENTION_WORDS) f.push(`${where}: attention "${text(e).slice(0, 60)}" is ${words(text(e))} words (max ${ATTENTION_WORDS})`);
    if (r === 'attention' && /[.!?]\s+\S/.test(text(e).trim())) f.push(`${where}: attention "${text(e).slice(0, 60)}" is a sentence`);
    if (r === 'title') { const sec = e.closest('.og-pn') || root; titles.set(sec, (titles.get(sec) || 0) + 1); }
    if (r === 'attention' || r === 'next' || r === 'match') counted += text(e).length;
    // Note: a strong element nested in a strong element would count twice and bold twice.
    if (e.parentNode && e.parentNode.nodeType === 1 && e.parentNode.closest && e.parentNode.closest('[data-strong]')) f.push(`${where}: data-strong "${text(e).slice(0, 30)}" nested in another strong element`);
  });
  for (const [sec, n] of titles) if (n > 1) f.push(`${where}: ${n} title rows in one panel "${text(sec).slice(0, 40)}"`);
  // Note: at most one bold cell per row; a row that is itself strong holds no other.
  walkAll(root, (e) => {
    if (!e.classList.contains('og-row')) return;
    let n = e.hasAttribute('data-strong') ? 1 : 0;
    walkAll(e, (c) => { if (c !== e && c.hasAttribute && c.hasAttribute('data-strong') && c.parentNode && !(c.parentNode !== e && c.parentNode.closest && c.parentNode.closest('[data-strong]'))) n++; });
    if (n > 1) f.push(`${where}: ${n} bold cells in one row "${text(e).slice(0, 50)}"`);
  });
  const nexts = []; walkAll(root, (e) => { if (e.hasAttribute('data-strong') && e.getAttribute('data-strong') === 'next') nexts.push(e); });
  if (nexts.length > 1) f.push(`${where}: ${nexts.length} next lines in one view`);
  return { counted, total };
}

async function run(directory) {
  const R = await createRenderer({ directory });
  const f = [];
  const stats = [];
  let views = 0, strong = 0;
  try {
    await eachState(R, (state) => {
      eachView(R, (t, v, root) => {
        const where = `${state} ${t.id}/${v}`;
        const s = scanView(root, where, f);
        views++;
        let n = 0; walkAll(root, (e) => { if (e.hasAttribute('data-strong')) n++; });
        strong += n;
        if (s.total && s.counted / s.total > BUDGET) f.push(`${where}: attention/next/match is ${(100 * s.counted / s.total).toFixed(1)}% of the text (budget ${BUDGET * 100}%)`);
        stats.push({ where, n, pct: s.total ? (100 * s.counted / s.total) : 0, total: s.total });
      });
    });
  } finally { R.close(); }
  if (STATS) { stats.sort((a, b) => b.pct - a.pct); for (const s of stats.slice(0, 15)) console.log(`  ${s.pct.toFixed(1)}% of ${s.total} chars, ${s.n} strong: ${s.where}`); }
  if (views < 100) f.push(`only ${views} views rendered (expected the whole terminal set)`);
  if (strong < 20) f.push(`only ${strong} strong elements in all views (the discipline is vacuous)`);
  if (f.length) { const e = new Error(`${f.length} finding(s)\n - ` + f.slice(0, 40).join('\n - ')); e.code = 'ERR_ASSERTION'; throw e; }
  console.log(`guided-strong-check OK: ${views} views (fresh + dead end), ${strong} strong elements, budget ${BUDGET * 100}%`);
}

(async () => {
  if (MUT) {
    await runMutant(MUT, Object.keys(MUTANTS), async () => {
      try { await withMutantDir({ edits: [MUTANTS[MUT]], prefix: 'strong-mut' }, run); } catch (e) { if (e && e.code === 'ERR_ASSERTION') return { failed: 1, detail: e.message.split('\n').slice(0, 3).join(' | ') }; throw e; }
      return { failed: 0 };
    });
    return;
  }
  await run();
})().then(() => process.exit(0), (e) => { console.error('guided-strong-check FAILED\n' + (e && e.code === 'ERR_ASSERTION' ? e.message : e && e.stack || e)); process.exit(1); });
