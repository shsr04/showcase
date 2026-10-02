'use strict';
// Note: comment rule of AGENT-BRIEF 3.5 as pure functions: extract comments from JS text, classify them, diff against a baseline.
// Note: rule: a comment starts with Note:, Attention:, Warning: or HACK: and is one short sentence; a pure separator line (// ----) and a generated `/* ==== file ==== */` marker are exempt.

const PREFIX = /^(Note|Attention|Warning|HACK):/;
const SEPARATOR = /^[-=*#_~ ]{3,}$/;
const MARKER = /^=+ .* =+$/;

// Note: tokenizer-lite: skips strings, template literals (with nested ${}) and regex literals; returns [{text, line, kind}] for // and /* */ comments.
function extract(src) {
  const out = [];
  let i = 0, line = 1, prev = '';
  const n = src.length;
  const tpl = []; // Note: stack of brace depths for open ${ inside template literals.
  let depth = 0;
  const skipString = (q) => { i++; while (i < n && src[i] !== q) { if (src[i] === '\\') i++; if (src[i] === '\n') line++; i++; } i++; };
  const skipTemplate = () => { // Note: i is after the opening backtick or after the closing brace of a ${}.
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '\n') line++;
      if (c === '`') { i++; return; }
      if (c === '$' && src[i + 1] === '{') { i += 2; tpl.push(depth); depth++; return; }
      i++;
    }
  };
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '\n') { line++; i++; continue; }
    if (c === '/' && d === '/') { const e = src.indexOf('\n', i); const end = e < 0 ? n : e; out.push({ text: src.slice(i + 2, end), line, kind: 'line' }); i = end; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; const text = src.slice(i + 2, e < 0 ? n : e); out.push({ text, line, kind: 'block' }); line += (src.slice(i, end).match(/\n/g) || []).length; i = end; continue; }
    if (c === '"' || c === "'") { skipString(c); prev = 'x'; continue; }
    if (c === '`') { i++; skipTemplate(); prev = 'x'; continue; }
    if (c === '{') { depth++; i++; prev = '{'; continue; }
    if (c === '}') { depth--; i++; if (tpl.length && tpl[tpl.length - 1] === depth) { tpl.pop(); skipTemplate(); prev = 'x'; } else prev = '}'; continue; }
    if (c === '/' && /[=(,:;!&|?{}[+\-*%<>~^]|^$/.test(prev)) { // Note: regex literal heuristic: a slash after an operator or an opening token.
      i++; let cls = false;
      while (i < n && src[i] !== '\n') { if (src[i] === '\\') i++; else if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; else if (src[i] === '/' && !cls) break; i++; }
      i++; while (/[a-z]/i.test(src[i] || '')) i++; prev = 'x'; continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}

// Note: weak = a mutant switch: 'unprefixed-banner-allowed', 'multi-sentence-allowed', 'separator-not-exempt'.
function classify(c, weak) {
  const t = c.text.trim();
  if (c.kind === 'block' && MARKER.test(t.replace(/\s+/g, ' '))) return null;
  if (!t) return null;
  if (SEPARATOR.test(t) && weak !== 'separator-not-exempt') return null;
  if (c.kind === 'block' && /^\*/.test(c.text)) return null; // Note: doc blocks are not part of the rule.
  if (!PREFIX.test(t)) {
    if (weak === 'unprefixed-banner-allowed' && /^[A-Z0-9 \-:/()]{6,}$/.test(t)) return null;
    return 'unprefixed';
  }
  const body = t.replace(PREFIX, '').trim();
  if (weak !== 'multi-sentence-allowed' && (/[.!?]\s+[A-Za-z(]/.test(body.replace(/\b(e\.g|i\.e|etc|vs)\./g, '')) || /\n/.test(body))) return 'multi-sentence';
  return null;
}

const norm = (c) => c.text.trim().replace(/\s+/g, ' ');
// Note: comments of `cur` that are not in `base` (multiset by normalized text); weak 'baseline-ignored' treats every comment as new, 'baseline-everything' none.
function added(baseSrc, curSrc, weak) {
  const have = new Map();
  if (baseSrc && weak !== 'baseline-ignored') for (const c of extract(baseSrc)) have.set(norm(c), (have.get(norm(c)) || 0) + 1);
  const res = [];
  for (const c of extract(curSrc)) {
    const k = norm(c);
    if ((have.get(k) || 0) > 0) { have.set(k, have.get(k) - 1); continue; }
    res.push(c);
  }
  return res;
}
// Note: violations of the added comments: [{line, kind, text}].
function violations(baseSrc, curSrc, weak) {
  const v = [];
  for (const c of added(baseSrc, curSrc, weak)) { const k = classify(c, weak); if (k) v.push({ line: c.line, kind: k, text: norm(c).slice(0, 100) }); }
  return v;
}

module.exports = { extract, classify, added, violations };
