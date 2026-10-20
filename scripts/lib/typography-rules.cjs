'use strict';
// Note: G20 typography ratchet core: finds every CSS literal and inline style in the terminal sources, parses it and applies the token rules (no DOM, no browser).
const fs = require('node:fs');
const path = require('node:path');

// Note: ALLOWED is the only place to loosen the ratchet; the token block in the CSS must equal it.
const ALLOWED = {
  families: ['--font', '--mono'],
  sizeTokens: { '--fs': '16px', '--fs-sm': '13px' },
  weights: ['400', '700', 'normal', 'bold', 'inherit'],
  colourTokens: { '--ink': '#1b2127', '--muted': '#5d666e', '--paper': '#fff', '--line': 'rgba(27,33,39,0.14)', '--accent': '#ff7a1a' },
  textColours: ['--ink', '--muted', '--paper'],
  colourKeywords: ['transparent', 'inherit', 'currentcolor'],
  letterSpacing: ['0', '0px', '0em', 'normal', 'none'],
  textTransform: ['none'],
  // Note: caution and warning strip (ship annunciator hardware) may use literal colours, nothing else is exempt.
  exempt: /\.(?:cws|cw-emergency|cw-warning|cw-caution|cwlamp)(?![\w-])/,
  // Note: G21.6 (T2): bold is a semantic marker; these selectors are the only CSS that may set weight 700 (the grid option strong writes [data-strong]).
  boldSelectors: [
    /^(?:#ops-ws |#ops-tablet )?\[data-strong(?:=["']?\w+["']?)?\]$/,
    /^#ops-ws \.hd \.tl$/,
    /^#ops-ws \.nav button\.on$/,
    /^#ops-ws \.sk \.mode$/,
    /^#ops-ws \.doc-surface (?:h1|h2|\.view-title)$/,
    /^#ops-tablet \.tb-tabs button\.on$/,
  ],
  // Note: elements whose user-agent default is bold; each terminal root must reset them to 400.
  boldResetTags: ['b', 'strong', 'th', 'h3', 'h4', 'summary'],
  boldResetRoots: ['#ops-ws', '#ops-tablet'],
};

// Note: scope = every 87*.js file plus these; other files are scanned only for CSS literals that style the terminal (#ops-ws, .og-).
const SCOPE = { pattern: /^87.*\.js$/, extra: ['95-ops-controls.js'], terminalSelector: /#ops-ws|\.og-/ };

const NAMED = 'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(' ');
const NAMED_RE = new RegExp('(?<![\\w-])(' + NAMED.join('|') + ')(?![\\w-])', 'gi');
const FUNC_RE = /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\((?:[^()]|\([^()]*\))*\)/gi;
const HEX_RE = /#[0-9a-f]{3,8}(?![\w-])/gi;
const COLOUR_PROPS = /^(color|background|background-color|border|border-(top|right|bottom|left|block|inline)(-color)?|border-color|outline|outline-color|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration|text-decoration-color|column-rule|column-rule-color|scrollbar-color|-webkit-text-fill-color|-webkit-text-stroke)$/;
const TYPO_PROPS = /^(font|font-size|font-family|font-weight|font-style|font-variant|letter-spacing|text-transform)$/;
const IMPORTANT_PROPS = /^(font|font-size|font-family|font-weight|font-style|color|background|background-color|letter-spacing|text-transform)$/;
const CSS_PROP = /^(--[\w-]+|-?(?:webkit-|moz-)?(?:color|background|font|display|margin|padding|border|width|height|min-|max-|gap|grid|flex|position|top|left|right|bottom|cursor|overflow|line-height|text-|letter-spacing|box-|outline|opacity|white-space|align|justify|z-index|transition|animation|transform|content|visibility|pointer-events|user-select|resize|word-|vertical-align|list-style|caret|fill|stroke|filter|inset|order|place-|row-gap|column-|scroll|appearance|tab-size|isolation|contain|aspect-ratio|object-))[\w-]*$/;
const STYLE_API = /createElement\(\s*['"`]style['"`]\s*\)|\binsertRule\s*\(|\bnew\s+CSSStyleSheet\b|\badoptedStyleSheets\b|<style[\s>]/;
const CSS_VAR_DECL = /\b(?:const|let|var)\s+(\w*CSS\w*)\s*=/g;
const DOM_STYLE_PROPS = /^(font|fontSize|fontFamily|fontWeight|fontStyle|letterSpacing|textTransform|color|background|backgroundColor|borderColor|outlineColor)$/;

// Note: minimal JS lexer: strings, templates (with nested expressions), regex literals, comments; enough to find literals and object keys.
const KW_BEFORE_RE = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof']);
function lex(src) {
  const toks = [];
  const n = src.length;
  let i = 0;
  const run = (inExpr) => {
    let depth = 0, last = null;
    const push = (t) => { toks.push(t); last = t; return t; };
    while (i < n) {
      const c = src[i], d = src[i + 1];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
      if (c === '/' && d === '/') { const e = src.indexOf('\n', i); i = e < 0 ? n : e; continue; }
      if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
      if (c === "'" || c === '"') {
        const s = i; i++;
        while (i < n && src[i] !== c && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1;
        i++;
        push({ t: 'str', s, e: i, cs: s + 1, v: src.slice(s + 1, i - 1) });
        continue;
      }
      if (c === '`') {
        const s = i; i++;
        const tok = push({ t: 'tpl', s, e: s, cs: s + 1, v: '' });
        const parts = [];
        let a = i;
        while (i < n && src[i] !== '`') {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === '$' && src[i + 1] === '{') {
            parts.push(src.slice(a, i));
            const ps = i; i += 2; run(true);
            // Note: interpolations become \u0001 runs of equal length so offsets keep pointing at the source.
            parts.push('\u0001'.repeat(i - ps)); a = i; continue;
          }
          i++;
        }
        parts.push(src.slice(a, i)); i++;
        tok.e = i; tok.v = parts.join(''); last = tok;
        continue;
      }
      if (c === '/') {
        const re = !last || (last.t === 'p' && !')]'.includes(last.v)) || (last.t === 'id' && KW_BEFORE_RE.has(last.v));
        if (re) {
          const s = i; i++; let cls = false;
          while (i < n && src[i] !== '\n') {
            if (src[i] === '\\') { i += 2; continue; }
            if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; else if (src[i] === '/' && !cls) break;
            i++;
          }
          i++;
          while (i < n && /[a-z]/i.test(src[i])) i++;
          push({ t: 're', s, e: i });
          continue;
        }
      }
      if (/[A-Za-z_$\u0080-￿]/.test(c)) { const s = i; while (i < n && /[\w$\u0080-￿]/.test(src[i])) i++; push({ t: 'id', s, e: i, v: src.slice(s, i) }); continue; }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(d))) { const s = i; while (i < n && /[\w.]/.test(src[i])) i++; push({ t: 'num', s, e: i }); continue; }
      if (c === '{' || c === '(' || c === '[') depth++;
      if (c === '}' || c === ')' || c === ']') {
        if (c === '}' && inExpr && depth === 0) { i++; return; }
        depth--;
      }
      push({ t: 'p', s: i, e: i + 1, v: c }); i++;
    }
  };
  run(false);
  return toks;
}

const lineAt = (src) => { const ls = [0]; for (let i = 0; i < src.length; i++) if (src[i] === '\n') ls.push(i + 1); return (off) => { let lo = 0, hi = ls.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ls[m] <= off) lo = m; else hi = m - 1; } return lo + 1; }; };
const blank = (s) => s.replace(/[^\n]/g, ' ');

// Note: a literal is CSS when it holds a selector block whose body has a known CSS property.
function looksCss(v) {
  const t = v.replace(/\/\*[\s\S]*?\*\//g, blank);
  for (const m of t.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    if (!/[.#\w\])*:>@%-]\s*$/.test(m[1].trim())) continue;
    const decl = m[2].split(';')[0];
    const k = /^\s*([\w-]+)\s*:/.exec(decl);
    if (k && CSS_PROP.test(k[1].toLowerCase())) return true;
  }
  return false;
}

// Note: declarations of one body; offsets are absolute in the source file.
function decls(body, base) {
  const out = [];
  let a = 0, par = 0, q = null;
  const flush = (e) => {
    const raw = body.slice(a, e);
    const m = /^(\s*)([\w-]+)\s*:([\s\S]*)$/.exec(raw);
    if (m && m[3].trim()) {
      let value = m[3].trim(); let important = false;
      if (/!\s*important\s*$/i.test(value)) { important = true; value = value.replace(/!\s*important\s*$/i, '').trim(); }
      out.push({ prop: m[2].toLowerCase(), value, important, off: base + a + m[1].length });
    } else if (raw.trim()) out.push({ prop: '', value: raw.trim(), important: false, off: base + a, bad: true });
    a = e + 1;
  };
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c; else if (c === '(') par++; else if (c === ')') par--; else if (c === ';' && par === 0) flush(i);
  }
  flush(body.length);
  return out;
}

// Note: CSS parser for one literal: flattens @media/@supports, records @keyframes membership, rejects nesting.
function parseCss(text, base, onRule, onError) {
  const t = text.replace(/\/\*[\s\S]*?\*\//g, blank);
  const match = (i) => { let d = 0; for (let k = i; k < t.length; k++) { if (t[k] === '{') d++; else if (t[k] === '}') { d--; if (d === 0) return k; } } return -1; };
  const walk = (s, e, ctx) => {
    let i = s;
    while (i < e) {
      while (i < e && /\s/.test(t[i])) i++;
      if (i >= e) break;
      const ob = t.indexOf('{', i), semi = t.indexOf(';', i);
      if (t[i] === '@' && semi >= 0 && semi < e && (ob < 0 || semi < ob)) { i = semi + 1; continue; }
      if (ob < 0 || ob >= e) { if (t.slice(i, e).trim()) onError(base + i, 'unparsed CSS text: ' + t.slice(i, Math.min(e, i + 40)).trim()); break; }
      const cb = match(ob);
      if (cb < 0 || cb > e) { onError(base + i, 'unbalanced braces in CSS'); break; }
      const head = t.slice(i, ob).trim().replace(/\s+/g, ' ');
      if (head.startsWith('@')) {
        const kf = /^@(?:-webkit-)?keyframes\s+([\w-]+)/.exec(head);
        walk(ob + 1, cb, kf ? Object.assign({}, ctx, { keyframes: kf[1] }) : Object.assign({}, ctx, { at: head }));
      } else {
        const body = t.slice(ob + 1, cb);
        if (body.includes('{')) onError(base + ob, 'nested CSS rule under "' + head + '" (the ratchet does not read nesting)');
        else onRule({ sel: head, decls: decls(body, base + ob + 1), off: base + i, bodyOff: base + ob + 1, keyframes: ctx.keyframes || null, at: ctx.at || null });
      }
      i = cb + 1;
    }
  };
  walk(0, t.length, {});
}

// Note: inline style tokens: string literals of the value expression after a `style:` key, plus style="..." inside any literal.
function inlineStyles(toks, src) {
  const out = [];
  for (let k = 0; k < toks.length - 1; k++) {
    const a = toks[k], b = toks[k + 1];
    const key = (a.t === 'id' && a.v === 'style') || (a.t === 'str' && a.v === 'style');
    const prev = toks[k - 1];
    if (key && b.t === 'p' && b.v === ':' && !(prev && prev.t === 'p' && prev.v === '?')) {
      let depth = 0;
      for (let j = k + 2; j < toks.length; j++) {
        const x = toks[j];
        if (x.t === 'p') {
          if ('([{'.includes(x.v)) depth++;
          else if (')]}'.includes(x.v)) { if (depth === 0) break; depth--; }
          else if ((x.v === ',' || x.v === ';') && depth === 0) break;
        }
        // Note: a concatenated operand becomes \u0001, so 'background:' + x reads as a dynamic value.
        const plus = (t) => t && t.t === 'p' && t.v === '+';
        if ((x.t === 'str' || x.t === 'tpl') && /[\w-]\s*:/.test(x.v)) out.push({ text: (plus(toks[j - 1]) ? '\u0001' : '') + x.v + (plus(toks[j + 1]) ? '\u0001' : ''), off: x.cs, via: 'style:' });
      }
    }
    // Note: el.style.<typography or colour prop> = <literal> and setAttribute('style', ...) are inline styles too.
    if (a.t === 'id' && a.v === 'style' && prev && prev.t === 'p' && prev.v === '.' && b.t === 'p' && b.v === '.') {
      const p = toks[k + 2], eq = toks[k + 3];
      if (p && p.t === 'id' && eq && eq.t === 'p' && eq.v === '=' && src[eq.s + 1] !== '=') {
        const lits = [];
        for (let j = k + 4; j < toks.length && !(toks[j].t === 'p' && (toks[j].v === ';' || toks[j].v === '}')); j++) if (toks[j].t === 'str' || toks[j].t === 'tpl') lits.push(toks[j]);
        if (p.v === 'cssText') for (const l of lits) out.push({ text: l.v, off: l.cs, via: '.style.cssText' });
        else if (DOM_STYLE_PROPS.test(p.v) && lits.some((l) => l.v.trim())) out.push({ text: p.v.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()) + ':' + lits.map((l) => l.v).join(' '), off: p.s, via: '.style.' + p.v });
      }
    }
    if (a.t === 'id' && a.v === 'setAttribute' && toks[k + 2] && toks[k + 2].t === 'str' && toks[k + 2].v === 'style') {
      for (let j = k + 3; j < toks.length && !(toks[j].t === 'p' && toks[j].v === ')'); j++) if (toks[j].t === 'str' || toks[j].t === 'tpl') out.push({ text: toks[j].v, off: toks[j].cs, via: "setAttribute('style')" });
    }
    if (a.t === 'str' || a.t === 'tpl') for (const m of a.v.matchAll(/\bstyle\s*=\s*(["'])([^"']*)\1/g)) out.push({ text: m[2], off: a.cs + m.index, via: 'style="..."' });
  }
  return out;
}

// Note: G21.6: JS that makes text bold by another route than the grid option strong: a `bold:` key, a class word `bold`, or a b/strong element.
function boldJs(toks, line) {
  const out = [];
  for (let k = 0; k < toks.length; k++) {
    const a = toks[k], b = toks[k + 1], prev = toks[k - 1];
    if (((a.t === 'id' && a.v === 'bold') || (a.t === 'str' && a.v === 'bold')) && b && b.t === 'p' && b.v === ':' && !(prev && prev.t === 'p' && prev.v === '?')) out.push({ line: line(a.s), msg: 'the bold: option (use strong with a reason)' });
    if ((a.t === 'str' || a.t === 'tpl') && /^[\w-]+(?: [\w-]+)*$/.test(a.v) && /(^|\s)bold(\s|$)/.test(a.v)) out.push({ line: line(a.s), msg: 'class word "bold" in "' + a.v.slice(0, 40) + '"' });
    if (a.t === 'id' && (a.v === 'el' || a.v === 'createElement') && b && b.v === '(' && toks[k + 2] && toks[k + 2].t === 'str' && /^(b|strong)$/.test(toks[k + 2].v)) out.push({ line: line(a.s), msg: 'a <' + toks[k + 2].v + '> element (use [data-strong] through the grid)' });
    if (a.t === 'tpl' && /<(b|strong)[\s>]/.test(a.v)) out.push({ line: line(a.s), msg: 'a <b>/<strong> element in markup text' });
  }
  return out;
}

// Note: reads the source map { file: text } and returns the census: CSS literals, rules, inline styles, files that build CSS unseen.
function census(files) {
  const lits = [], rules = [], inline = [], errors = [], unread = [], jsBold = [];
  for (const [file, src] of Object.entries(files)) {
    const inScope = SCOPE.pattern.test(file) || SCOPE.extra.includes(file);
    const toks = lex(src), line = lineAt(src);
    let found = 0;
    for (const t of toks) {
      if ((t.t !== 'str' && t.t !== 'tpl') || !t.v.includes('{') || !looksCss(t.v)) continue;
      if (!inScope && !SCOPE.terminalSelector.test(t.v)) continue;
      found++;
      const lit = { file, line: line(t.s), rules: 0 };
      lits.push(lit);
      parseCss(t.v, t.cs, (r) => { lit.rules++; rules.push(Object.assign(r, { file, line: line(r.off), lineOf: line })); }, (off, msg) => errors.push({ file, line: line(off), kind: 'PARSE', msg }));
    }
    if (!inScope) continue;
    for (const f of boldJs(toks, line)) jsBold.push(Object.assign({ file }, f));
    for (const s of inlineStyles(toks, src)) inline.push({ file, line: line(s.off), text: s.text, via: s.via, off: s.off });
    const names = [...src.matchAll(CSS_VAR_DECL)].map((m) => m[1]);
    if (!found && (STYLE_API.test(src) || names.length)) unread.push({ file, why: STYLE_API.test(src) ? 'injects a style element or sheet' : 'declares ' + names.join(', ') });
  }
  return { lits, rules, inline, errors, unread, jsBold };
}

const norm = (v) => v.toLowerCase().replace(/\s+/g, ' ').replace(/\s*([(),/])\s*/g, '$1').trim();
const stripQuoted = (v) => v.replace(/"[^"]*"|'[^']*'/g, '""').replace(/url\([^)]*\)/gi, 'url()');
function colourLiterals(v) {
  const s = stripQuoted(v), out = [];
  for (const re of [HEX_RE, FUNC_RE, NAMED_RE]) { re.lastIndex = 0; for (const m of s.matchAll(re)) out.push(m[0].toLowerCase()); }
  return out;
}
const varsIn = (v) => [...v.matchAll(/var\(\s*(--[\w-]+)\s*(?:,([^)]*))?\)/g)].map((m) => ({ name: m[1], fb: m[2] === undefined ? null : m[2].trim() }));
const isVar = (v, names) => { const m = /^var\(\s*(--[\w-]+)\s*(?:,([^)]*))?\)$/.exec(v.trim()); return m && names.includes(m[1]) ? { name: m[1], fb: m[2] === undefined ? null : m[2].trim() } : null; };

// Note: evaluates every rule and inline style; returns { fails: [{kind, file, line, msg}], counts }.
function evaluate(files) {
  const C = census(files);
  const fails = C.errors.slice();
  const fail = (kind, where, msg) => fails.push({ kind, file: where.file, line: where.line, msg });
  const use = { families: new Map(), sizes: new Map(), weights: new Map(), colours: new Map() };
  const count = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  const sizeNames = Object.keys(ALLOWED.sizeTokens), colourNames = Object.keys(ALLOWED.colourTokens);
  const tokenNames = sizeNames.concat(colourNames);
  // Note: custom properties defined anywhere in the parsed CSS (name -> values), for var() lookups.
  const defs = new Map();
  for (const r of C.rules) for (const d of r.decls) if (d.prop.startsWith('--')) { if (!defs.has(d.prop)) defs.set(d.prop, []); defs.get(d.prop).push({ r, d }); }
  // Note: token block: every token defined exactly once, all in one rule, with exactly the ALLOWED value.
  const blocks = new Set();
  for (const name of tokenNames) {
    const ds = defs.get(name) || [];
    const want = ALLOWED.sizeTokens[name] || ALLOWED.colourTokens[name];
    if (ds.length !== 1) fail('TOKEN', ds[0] ? { file: ds[0].r.file, line: ds[0].r.line } : { file: '-', line: 0 }, `token ${name} must be defined exactly once in the token block, found ${ds.length}` + (ds.length ? ' (' + ds.map((x) => x.r.file + ':' + x.r.lineOf(x.d.off)).join(', ') + ')' : ''));
    for (const { r, d } of ds) { blocks.add(r); if (norm(d.value) !== norm(want)) fail('TOKEN', { file: r.file, line: r.lineOf(d.off) }, `token ${name} is ${d.value}, ALLOWED says ${want} (loosen only in ALLOWED)`); }
  }
  if (blocks.size > 1) fail('TOKEN', { file: '-', line: 0 }, 'tokens are split over ' + blocks.size + ' rules; one token block expected');
  const exemptRule = (r) => r.sel.split(',').every((s) => ALLOWED.exempt.test(s));
  const exemptFrames = new Set();
  for (const r of C.rules) if (!r.keyframes && exemptRule(r)) for (const d of r.decls) if (/^animation(-name)?$/.test(d.prop)) for (const w of d.value.split(/[\s,]+/)) exemptFrames.add(w);
  let exempt = 0;
  // Note: one checker for CSS declarations and inline declarations; inline forbids typography and colour properties outright.
  const checkDecl = (d, where, o) => {
    const v = d.value, lv = v.toLowerCase();
    if (d.bad) { fail('PARSE', where, `unreadable declaration "${v.slice(0, 40)}"`); return; }
    if (v.includes('\u0001') && (TYPO_PROPS.test(d.prop) || COLOUR_PROPS.test(d.prop))) fail('DYNAMIC', where, `${d.prop} uses a \${} interpolation or concatenation the ratchet cannot see`);
    if (o.inline && TYPO_PROPS.test(d.prop)) fail(d.prop === 'font-size' || d.prop === 'font' ? 'SIZE' : d.prop === 'font-family' ? 'FAMILY' : d.prop === 'font-weight' ? 'WEIGHT' : d.prop === 'font-style' ? 'ITALIC' : d.prop === 'letter-spacing' ? 'SPACING' : 'TRANSFORM', where, `inline ${d.prop}:${v} (typography belongs to the CSS tokens)`);
    if (o.inline && d.prop === 'color') fail('COLOUR', where, `inline color:${v}`);
    if (d.important && IMPORTANT_PROPS.test(d.prop)) fail('IMPORTANT', where, `!important on ${d.prop}`);
    if (d.prop === 'font-family' || d.prop === 'font' || d.prop === 'font-size' || d.prop === 'font-weight') {
      let fam = null, size = null, weight = null, style = null;
      if (d.prop === 'font-family') fam = v;
      else if (d.prop === 'font-size') size = v;
      else if (d.prop === 'font-weight') weight = v;
      else if (lv !== 'inherit') {
        const parts = v.replace(/\s*\/\s*/g, '/').replace(/\s*,\s*/g, ',').match(/(?:[^\s(]+|\([^)]*\))+/g) || [];
        fam = parts.length ? parts[parts.length - 1] : '';
        size = parts.length > 1 ? parts[parts.length - 2].split('/')[0] : '';
        for (const p of parts.slice(0, -2)) { if (/^(\d+|bold|bolder|lighter)$/i.test(p)) weight = p; else if (/^(italic|oblique)$/i.test(p)) style = p; }
      }
      if (fam !== null) { const fv = isVar(fam, ALLOWED.families); count(use.families, fv ? 'var(' + fv.name + ')' : norm(fam)); if (norm(fam) !== 'inherit' && !isVar(fam, ALLOWED.families)) fail('FAMILY', where, `${d.prop} "${fam}" is not var(--font) or var(--mono)`); }
      if (size !== null) {
        const tv = isVar(size, sizeNames);
        count(use.sizes, tv ? 'var(' + tv.name + ')' : norm(size));
        if (norm(size) !== 'inherit' && (!tv || (tv.fb && norm(tv.fb) !== ALLOWED.sizeTokens[tv.name]))) fail('SIZE', where, `${d.prop} "${size}" is not var(--fs) or var(--fs-sm)`);
      }
      if (weight !== null) { count(use.weights, norm(weight)); if (!ALLOWED.weights.includes(norm(weight))) fail('WEIGHT', where, `font weight ${weight} (allowed ${ALLOWED.weights.join('/')})`); }
      if (style) fail('ITALIC', where, `${d.prop} with ${style}`);
    }
    if (d.prop === 'font-style' && /italic|oblique/.test(lv)) fail('ITALIC', where, `font-style: ${v}`);
    if (d.prop === 'text-transform' && !ALLOWED.textTransform.includes(norm(v))) fail('TRANSFORM', where, `text-transform: ${v}`);
    if (d.prop === 'letter-spacing' && !ALLOWED.letterSpacing.includes(norm(v))) fail('SPACING', where, `letter-spacing: ${v}`);
    if (o.tokenDef) return;
    const lits = colourLiterals(v);
    for (const c of lits) count(use.colours, c);
    if (lits.length && !o.exempt) fail('COLOUR', where, `colour literal ${lits.join(', ')} in ${d.prop} (only var(--ink|--muted|--paper|--line|--accent))`);
    if (COLOUR_PROPS.test(d.prop) && !o.exempt) {
      for (const x of varsIn(v)) {
        if (colourNames.includes(x.name)) { count(use.colours, 'var(' + x.name + ')'); if (x.fb && norm(x.fb) !== norm(ALLOWED.colourTokens[x.name])) fail('COLOUR', where, `fallback ${x.fb} of var(${x.name}) differs from the token`); continue; }
        const ds = defs.get(x.name);
        if (!ds || ds.some(({ d: dd }) => colourLiterals(dd.value).length)) fail('COLOUR', where, `${d.prop} uses var(${x.name}), not a colour token`);
      }
      if (d.prop === 'color') {
        const tv = isVar(v, colourNames);
        if (tv && !ALLOWED.textColours.includes(tv.name)) fail('COLOUR', where, `text colour var(${tv.name}) (accent and line are never text colours)`);
        if (!tv && !ALLOWED.colourKeywords.includes(norm(v)) && !lits.length) fail('COLOUR', where, `text colour "${v}" is not a token`);
      }
    }
  };
  for (const r of C.rules) {
    const ex = r.keyframes ? exemptFrames.has(r.keyframes) : exemptRule(r);
    if (ex) exempt++;
    const where = { file: r.file, line: r.line };
    if (/\[\s*style\b/i.test(r.sel)) fail('OVERRIDE', where, `[style...] override rule "${r.sel}"`);
    for (const d of r.decls) {
      const tokenDef = blocks.has(r) && tokenNames.includes(d.prop);
      checkDecl(d, { file: r.file, line: r.lineOf(d.off) }, { exempt: ex, tokenDef });
    }
  }
  // Note: G21.6 (T1/T2): weight 700 only through the allow-listed selectors; every other bold route is a BOLD finding.
  const boldW = (d) => (d.prop === 'font-weight' && /^(bold|bolder|[6-9]00)$/i.test(d.value.trim())) || (d.prop === 'font' && (d.value.match(/(?:[^\s(]+|\([^)]*\))+/g) || []).some((p) => /^(bold|bolder|[6-9]00)$/i.test(p)));
  const normSel = (x) => x.trim().replace(/\s+/g, ' ');
  for (const r of C.rules) {
    if (r.keyframes || exemptRule(r)) continue;
    if (!r.decls.some(boldW)) continue;
    for (const sel of r.sel.split(',').map(normSel)) if (!ALLOWED.boldSelectors.some((re) => re.test(sel))) fail('BOLD', { file: r.file, line: r.line }, `selector "${sel}" sets bold (allowed: .hd .tl, .nav button.on, [data-strong], doc h1/h2, .sk .mode, tablet tab)`);
  }
  for (const f of C.jsBold) fails.push({ kind: 'BOLD', file: f.file, line: f.line, msg: f.msg });
  if (files['87-ops-ui.js'] !== undefined) {
    const soft = new Set();
    for (const r of C.rules) if (r.decls.some((d) => d.prop === 'font-weight' && /^(400|normal)$/.test(d.value.trim()))) for (const sel of r.sel.split(',').map(normSel)) soft.add(sel);
    for (const root of ALLOWED.boldResetRoots) {
      if (!C.rules.some((r) => r.sel.split(',').some((x) => normSel(x).startsWith(root + ' ')))) continue;
      for (const tag of ALLOWED.boldResetTags) if (!soft.has(root + ' ' + tag)) fails.push({ kind: 'BOLD', file: '-', line: 0, msg: `${root} ${tag} has no font-weight 400 reset (the browser default is bold)` });
    }
  }
  for (const s of C.inline) {
    const ds = decls(s.text, 0);
    for (const d of ds) checkDecl(d, { file: s.file, line: s.line }, { inline: true, via: s.via });
  }
  for (const u of C.unread) fail('HIDDEN', { file: u.file, line: 0 }, `${u.why} but the ratchet parsed no CSS literal there (inline the CSS as a literal)`);
  // Note: the Ops tablet (C-034, G19) must stay in the ratchet: its CSS literal has to be parsed or the check fails.
  if (files['87e-ops-tablet-ui.js'] !== undefined && !C.rules.some((r) => r.file === '87e-ops-tablet-ui.js' && /#ops-tablet/.test(r.sel))) fails.push({ kind: 'PARSE', file: '87e-ops-tablet-ui.js', line: 0, msg: 'no #ops-tablet CSS rule parsed (the tablet is outside the typography ratchet)' });
  if (C.rules.length < 10) fail('PARSE', { file: '-', line: 0 }, 'only ' + C.rules.length + ' CSS rules parsed; the source discovery is broken');
  const counts = {
    files: Object.keys(files).filter((f) => SCOPE.pattern.test(f) || SCOPE.extra.includes(f)).length,
    cssLiterals: C.lits.length, rules: C.rules.length, exemptRules: exempt, inlineStyles: C.inline.length,
    families: [...use.families.keys()], sizes: [...use.sizes.keys()], weights: [...use.weights.keys()], colours: [...use.colours.keys()],
    literals: C.lits.map((l) => `${l.file}:${l.line} (${l.rules} rules)`),
  };
  return { fails, counts, census: C };
}

// Note: loads every .js file of the source dir (scope filtering happens in census).
function load(dir) {
  const out = {};
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js')).sort()) out[f] = fs.readFileSync(path.join(dir, f), 'utf8');
  return out;
}

// Note: mutants rewrite the in-memory source only; `rule` inserts into the first plain rule, `append` adds JS at a file end, `file` adds a file.
const MUTANTS = {
  family: { kind: 'FAMILY', rule: 'font-family: Georgia;' },
  color: { kind: 'COLOUR', rule: 'color: #123456;' },
  'color-named': { kind: 'COLOUR', rule: 'border-bottom: 1px solid teal;' },
  'color-inline': { kind: 'COLOUR', append: "\n;void ({ style: 'color:#8b6100' });\n" },
  weight300: { kind: 'WEIGHT', rule: 'font-weight: 300;' },
  weight600: { kind: 'WEIGHT', rule: 'font-weight: 600;' },
  size: { kind: 'SIZE', rule: 'font-size: 15px;' },
  'size-inline': { kind: 'SIZE', append: "\n;void ({ style: 'font-size:10.5px' });\n" },
  shorthand: { kind: 'WEIGHT', rule: 'font: 600 15px/1.4 Georgia;' },
  italic: { kind: 'ITALIC', rule: 'font-style: italic;' },
  uppercase: { kind: 'TRANSFORM', rule: 'text-transform: uppercase;' },
  spacing: { kind: 'SPACING', rule: 'letter-spacing: 0.06em;' },
  'tablet-family': { kind: 'FAMILY', tablet: 'font-family: Georgia;' },
  'tablet-size': { kind: 'SIZE', tablet: 'font-size: 15px;' },
  override: { kind: 'OVERRIDE', css: '\n  #ops-ws [style*="font-size"] { font-size: var(--fs-sm) !important; }\n' },
  important: { kind: 'IMPORTANT', rule: 'color: var(--ink) !important;' },
  token: { kind: 'TOKEN', token: ['--fs', '15px'] },
  'token-dup': { kind: 'TOKEN', rule: '--ink: #1b2127;' },
  'new-file': { kind: 'SIZE', file: ['87y-ops-new.js', "'use strict';\n{ const CSS = `\n  #ops-ws .y { font-size: 14px; }\n  `; }\n"] },
  outside: { kind: 'COLOUR', file: ['40-hud-mutant.js', "'use strict';\nconst HUD_CSS = '#ops-ws .x { color: #123456; }';\n"] },
  'bold-kc': { kind: 'BOLD', css: '\n  #ops-ws .kc { font-weight: 700; }\n' },
  'bold-button': { kind: 'BOLD', css: '\n  #ops-ws button.b { font-weight: 700; }\n' },
  'bold-shorthand': { kind: 'BOLD', css: '\n  #ops-ws .tag { font: 700 var(--fs) var(--font); }\n' },
  'bold-option': { kind: 'BOLD', append: "\n;void ({ bold: 'body' });\n" },
  'bold-tag': { kind: 'BOLD', append: "\n;void el('b', null, 'x');\n" },
  'bold-class': { kind: 'BOLD', append: "\n;void ({ class: 'og-row full bold' });\n" },
  'bold-no-reset': { kind: 'BOLD', replace: ['87-ops-ui.js', /#ops-ws b, #ops-ws strong, /, '#ops-ws strong, '] },
  hidden: { kind: 'HIDDEN', file: ['87z-ops-mutant.js', "'use strict';\n{ const s = document.createElement('style'); s.textContent = '#ops-ws .z{' + 'color:#123456' + '}'; document.head.appendChild(s); }\n"] },
};
function mutate(files, name) {
  const m = MUTANTS[name];
  if (!m) throw new Error('unknown mutant ' + name + ' (known: ' + Object.keys(MUTANTS).join(', ') + ')');
  const out = Object.assign({}, files);
  const C = census(files);
  const tokenRule = C.rules.find((r) => r.decls.some((d) => d.prop === '--fs'));
  const target = C.rules.find((r) => !r.keyframes && !r.at && r !== tokenRule && !r.sel.split(',').every((s) => ALLOWED.exempt.test(s)));
  const ins = (file, off, text) => { out[file] = out[file].slice(0, off) + text + out[file].slice(off); };
  if (m.replace) { const [f, from, to] = m.replace; if (out[f] === undefined || !(from instanceof RegExp ? from.test(out[f]) : out[f].includes(from))) throw new Error('mutant ' + name + ': anchor not found in ' + f); out[f] = out[f].replace(from, to); return { files: out, where: f + ' (replace)' }; }
  if (m.rule) { if (!target) throw new Error('no plain CSS rule to mutate'); ins(target.file, target.bodyOff, ' ' + m.rule + ' '); return { files: out, where: target.file + ':' + target.line + ' ' + target.sel }; }
  if (m.tablet) {
    const tr = C.rules.find((r) => r.file === '87e-ops-tablet-ui.js' && /#ops-tablet/.test(r.sel) && !r.at);
    if (!tr) throw new Error('no #ops-tablet CSS rule to mutate');
    ins(tr.file, tr.bodyOff, ' ' + m.tablet + ' ');
    return { files: out, where: tr.file + ':' + tr.line + ' ' + tr.sel };
  }
  if (m.css) { if (!target) throw new Error('no CSS literal to mutate'); ins(target.file, target.off, m.css); return { files: out, where: target.file + ':' + target.line + ' (new rule before it)' }; }
  if (m.append) { const f = target ? target.file : Object.keys(files)[0]; out[f] = out[f] + m.append; return { files: out, where: f + ' (end of file)' }; }
  if (m.token) {
    if (!tokenRule) throw new Error('no token block to mutate');
    const d = tokenRule.decls.find((x) => x.prop === m.token[0]);
    const src = out[tokenRule.file], vs = src.indexOf(':', d.off) + 1;
    const ve = src.indexOf(d.value, vs);
    out[tokenRule.file] = src.slice(0, ve) + m.token[1] + src.slice(ve + d.value.length);
    return { files: out, where: tokenRule.file + ':' + tokenRule.lineOf(d.off) + ' ' + m.token.join(': ') };
  }
  if (m.file) { out[m.file[0]] = m.file[1]; return { files: out, where: m.file[0] + ' (new file)' }; }
  throw new Error('mutant ' + name + ' has no action');
}

module.exports = { ALLOWED, SCOPE, MUTANTS, lex, looksCss, parseCss, decls, census, evaluate, load, mutate, colourLiterals };
