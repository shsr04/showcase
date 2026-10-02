#!/usr/bin/env node
'use strict';
// Note: static shader lint (C-021, Thread 017, RC16-shaders-2, E-014): the ANGLE/D3D11 rules of AGENT-BRIEF 3.4 as a check over every GLSL template literal in public/endurance/js/*.js.
// Note: rules: (a) no shadow-map fetch reachable from a vertex shader, (b) no `for (int` loop whose start is not LOOP_ZERO or a literal (unrolled), (c) no uniform array indexed by a runtime expression.
// Note: SwiftShader (headless) never shows these; the user's D3D11 does. Evidence class: Source inspected (static, Node only, no GPU, no compile).
// Usage: node scripts/guided-shader-lint-check.cjs [--mutate=NAME] [--self-test] [--list-allow]   exit 0 = clean, 1 = violation, 2 = crash
// Note: shipped instances are in ALLOW_* below, each with a reason; only NEW instances fail. A stale allowlist entry (instance gone) also fails, so the list cannot rot.
const fs = require('node:fs');
const path = require('node:path');
const mutate = require('./lib/mutate.cjs');

const JS = path.join(__dirname, '..', 'public', 'endurance', 'js');
const argv = process.argv.slice(2);
const MUTATE = (argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);

// ------------------------------------------------------------ template literal scanner
// Note: walks JS source (strings, comments, regex literals, nested templates); returns each template with its `${...}` parts replaced by __JS<k>__ markers plus the parts' source text.
function scanTemplates(src, file) {
  const out = [], stack = [];
  let i = 0, mode = 'code', prevSig = '', line = 1;
  const n = src.length;
  let cur = null; // Note: {start, line, buf, extra, parts} parts[k] = source text of the k-th ${...}
  const REGEX_AFTER = '(,=:[!&|?{};+-*%<>~^';
  const endsWithWord = (w) => new RegExp('(^|[^\\w$])' + w + '\\s*$').test(src.slice(Math.max(0, i - 12), i));
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (mode === 'code') {
      if (c === '\n') { line++; i++; continue; }
      if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); if (e < 0) throw new Error(file + ': unterminated comment'); for (let k = i; k < e; k++) if (src[k] === '\n') line++; i = e + 2; continue; }
      if (c === '"' || c === "'") { i++; while (i < n && src[i] !== c) { if (src[i] === '\\') i++; if (src[i] === '\n') line++; i++; } i++; prevSig = c; continue; }
      if (c === '/') {
        if (prevSig === '' || REGEX_AFTER.includes(prevSig) || endsWithWord('return') || endsWithWord('typeof')) {
          i++; let cls = false;
          while (i < n && (src[i] !== '/' || cls)) { if (src[i] === '\\') i++; else if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; i++; }
          i++; while (/[a-z]/.test(src[i] || '')) i++; prevSig = '/'; continue;
        }
        prevSig = '/'; i++; continue;
      }
      if (c === '`') { cur = { start: i, line, buf: '', extra: [], parts: [] }; stack.push({ type: 'tpl', cur }); mode = 'tpl'; i++; continue; }
      if (c === '{') { if (stack.length && stack[stack.length - 1].type === 'expr') stack[stack.length - 1].depth++; prevSig = c; i++; continue; }
      if (c === '}') {
        const top = stack[stack.length - 1];
        if (top && top.type === 'expr') { if (top.depth === 0) { top.tplCur.parts[top.k] = src.slice(top.from, i); stack.pop(); mode = 'tpl'; cur = stack[stack.length - 1].cur; i++; continue; } top.depth--; }
        prevSig = c; i++; continue;
      }
      if (!/\s/.test(c)) prevSig = c;
      i++; continue;
    }
    // mode 'tpl'
    if (c === '\\') { cur.buf += src.slice(i, i + 2); if (d === '\n') line++; i += 2; continue; }
    if (c === '`') {
      stack.pop();
      out.push({ file, line: cur.line, text: cur.buf, extra: cur.extra, parts: cur.parts });
      const up = stack[stack.length - 1];
      if (up && up.type === 'tpl') { cur = up.cur; mode = 'tpl'; } else { mode = up && up.type === 'expr' ? 'code' : 'code'; cur = null; }
      prevSig = '`'; i++; continue;
    }
    if (c === '$' && d === '{') {
      // Note: the expression is skipped by the code mode; its own newlines advance `line` there, so remember them for the line map of this template.
      // Note: each interpolation becomes a numbered marker __JS<k>__; its source text is kept in parts[k] so the lint can expand or reject it.
      const k = cur.parts.length; cur.parts.push('');
      cur.buf += '__JS' + k + '__';
      stack.push({ type: 'expr', depth: 0, tplCur: cur, startLine: line, k, from: i + 2 });
      mode = 'code'; prevSig = '{'; i += 2; continue;
    }
    if (c === '\n') { line++; }
    cur.buf += c; i++;
  }
  if (stack.length) throw new Error(file + ': template scan ended inside a template or expression (scanner confused)');
  return out;
}

// ------------------------------------------------------------ GLSL helpers
const isGlsl = (t) => /\b(void|vec[234]|mat[234]|float|ivec[234])\s+\w+\s*[(=;\[]/.test(t.text) && /;/.test(t.text);
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
const lineOf = (t, off) => t.line + (t.text.slice(0, off).match(/\n/g) || []).length;
function matchBracket(s, open, o, c) { let d = 0; for (let k = o; k < s.length; k++) { if (s[k] === open) d++; else if (s[k] === c) { d--; if (d === 0) return k; } } return -1; }

// Note: functions of a GLSL text: name -> body text (brace matched); `main` is excluded from the global table.
function parseFunctions(text) {
  const fns = [], re = /(?:^|[\n;}])\s*(?:(?:const|highp|mediump|lowp|inout|in|out|flat)\s+)*[A-Za-z_]\w*\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{/g;
  let m;
  while ((m = re.exec(text))) {
    if (/^(if|for|while|switch|return|else)$/.test(m[1])) continue;
    const o = text.indexOf('{', m.index + m[0].length - 1), e = matchBracket(text, '{', o, '}');
    if (e < 0) continue;
    fns.push({ name: m[1], head: m[2], body: text.slice(o + 1, e) });
    re.lastIndex = o + 1;
  }
  return fns;
}

// Note: RC17-shader-2: a `${...}` marker inside an index is expanded, never trusted.
// Note: A numeric literal is a constant; a name of a known template constant is expanded (recursively) and its text judged; any other JS expression is opaque and fails.
function expandIndex(idx, parts, consts, unrolledVars, depth) {
  let why = '';
  const toks = idx.match(/__JS\d+__|[A-Za-z_]\w*|\d+|\S/g) || [];
  for (const x of toks) {
    const jm = /^__JS(\d+)__$/.exec(x);
    if (jm) {
      const src = (parts[+jm[1]] || '').trim();
      if (/^\d+$/.test(src)) continue;
      const named = /^[A-Za-z_$][\w$]*$/.test(src) && consts[src];
      if (named && depth < 4) {
        const sub = expandIndex(stripComments(named.text), named.parts || [], consts, unrolledVars, depth + 1);
        if (sub.dynamic) return { dynamic: true, why: 'the template constant ${' + src + '} (runtime expression: ' + sub.why + ')' };
        continue;
      }
      return { dynamic: true, why: 'an opaque interpolation ${' + src + '} (not a numeric literal or a known template constant; expand it to a constant)' };
    }
    if (/^[A-Za-z_]/.test(x) && !ALLCAPS.test(x) && !unrolledVars.has(x)) return { dynamic: true, why: 'the runtime name ' + x };
  }
  return { dynamic: false, why };
}
const SHADOW_TOK = /\b(uShadowMap\d*|sampler2DShadow|sampler2DArrayShadow|samplerCubeShadow)\b/;
const ALLCAPS = /^[A-Z][A-Z0-9_]*$/;

// ------------------------------------------------------------ the lint
// Note: allowlists key on file|array|index text (not line numbers) with a max count, so a moved line stays allowed and an added instance fails.
const ALLOW_INDEX = {
  '55-water.js|uRip|i': { n: 1, why: 'LOOP_ZERO loop over 4 ripples, shipped baseline; loop stays a real loop (no unroll)' },
  '40-veg.js|uFans|i': { n: 2, why: 'LOOP_ZERO loop over fans, shipped baseline' },
  '40-veg.js|uFanDir|i': { n: 2, why: 'LOOP_ZERO loop over fans, shipped baseline' },
  '55-water.js|uCover|i': { n: 1, why: 'LOOP_ZERO loop over 4 covers, shipped baseline' },
  '91-ops-fx.js|uNoz|k': { n: 1, why: 'LOOP_ZERO loop over nozzles, shipped baseline' },
  '91-ops-fx.js|uGlow|k': { n: 4, why: 'LOOP_ZERO loop over glow lights, shipped baseline' },
  '91-ops-fx.js|uGlowC|k': { n: 4, why: 'LOOP_ZERO loop over glow lights, shipped baseline' },
  '91-ops-fx.js|uGlowRoom|k': { n: 1, why: 'LOOP_ZERO loop over glow rooms, shipped baseline' },
  '91-ops-fx.js|uGlowRH|k': { n: 2, why: 'LOOP_ZERO loop over glow rooms, shipped baseline' },
};
const ALLOW_LOOP = {
  '15-post.js|0': { n: 2, why: 'sunVisible 9-tap and FXAA 10-step edge walk, shipped baseline in the post pass; constant loops, texture fetches, no compile report on record; open item, see implement-belts.md' },
};

function lint(templates) {
  const viol = [], used = { index: {}, loop: {} };
  const glsl = templates.filter(isGlsl).map((t) => ({ ...t, clean: stripComments(t.text) }));
  // global function table (all templates); main excluded
  const table = {};
  for (const t of glsl) for (const f of parseFunctions(t.clean)) if (f.name !== 'main') (table[f.name] = table[f.name] || []).push(f);
  // global named template constants for ${NAME} composition
  const consts = {};
  for (const t of templates) if (t.name) consts[t.name] = t; // Note: all templates, not only GLSL-looking ones, so an index fragment constant is found.
  for (const t of glsl) {
    const base = path.basename(t.file);
    // (a) shadow fetch reachable from a vertex shader
    if (/\bgl_Position\b/.test(t.clean)) {
      const fns = parseFunctions(t.clean), mains = fns.filter((f) => f.name === 'main');
      const seen = new Set(), todo = mains.map((f) => f.body);
      // Note: also scan the code outside functions of this template (macros, globals) is not needed; shadow fetches live in function bodies.
      let hit = null;
      while (todo.length && !hit) {
        const body = todo.pop(), tm = SHADOW_TOK.exec(body);
        if (tm) { hit = tm[1]; break; }
        for (const m of body.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) {
          const nm = m[1]; if (seen.has(nm)) continue; seen.add(nm);
          for (const f of (table[nm] || [])) todo.push(f.body);
        }
      }
      if (hit) viol.push({ rule: 'a', file: base, line: t.line, msg: 'vertex shader reaches a shadow-map fetch (' + hit + '); D3D11 fails every draw (shadow sampling only in fragment shaders)' });
    }
    // (b) for (int v = START
    const unrolledVars = new Set();
    for (const m of t.clean.matchAll(/\bfor\s*\(\s*int\s+(\w+)\s*=\s*([^;]+);/g)) {
      const start = m[2].trim();
      if (/^LOOP_ZERO(\s*[-+]\s*\d+)?$/.test(start)) continue;
      // Note: a literal-start loop is unrolled by FXC, so its variable counts as a constant index in rule (c); the loop itself is still a rule (b) violation unless allowlisted.
      if (/^\d+$/.test(start)) {
        unrolledVars.add(m[1]);
        // Note: a literal start with a literal bound <= 4 is a deliberate tiny unrolled loop (its variable is a constant index); larger ones need an ALLOW_LOOP entry.
        const bound = new RegExp('^\\s*' + m[1] + '\\s*<\\s*(\\d+)\\s*;').exec(t.clean.slice(m.index + m[0].length));
        if (bound && +bound[1] <= 4) continue;
      }
      const key = base + '|' + start; // Note: the allowlist key is file|start text.
      if (ALLOW_LOOP[key] && (used.loop[key] = (used.loop[key] || 0) + 1) <= ALLOW_LOOP[key].n) continue;
      viol.push({ rule: 'b', file: base, line: lineOf(t, m.index), msg: 'for (int ' + m[1] + ' = ' + start + ' ...): loop start must be LOOP_ZERO (or LOOP_ZERO +- literal, or a literal start with a literal bound <= 4); constant loops get unrolled by FXC, compiles take 40 s' });
    }
    // (c) uniform array with a non-constant index
    for (const m of t.clean.matchAll(/\b(u[A-Z]\w*)\s*\[/g)) {
      const before = t.clean.slice(Math.max(0, m.index - 16), m.index);
      if (/\b(vec[234]|ivec[234]|mat[234]|float|int|uint|sampler\w+)\s+$/.test(before)) continue; // declaration
      let pos = m.index + m[0].length - 1, first = true;
      while (t.clean[pos] === '[') {
        const e = matchBracket(t.clean, '[', pos, ']');
        if (e < 0) break;
        const idx = t.clean.slice(pos + 1, e).trim();
        const ex = expandIndex(idx, t.parts || [], consts, unrolledVars, 0);
        const dynamic = ex.dynamic;
        if (dynamic) {
          const key = base + '|' + m[1] + '|' + idx.replace(/\s+/g, ' ');
          const al = ALLOW_INDEX[key];
          if (al && (used.index[key] = (used.index[key] || 0) + 1) <= al.n) { /* allowed */ } else {
            viol.push({ rule: 'c', file: base, line: lineOf(t, pos), msg: m[1] + '[' + idx + ']: uniform array indexed by ' + (ex.why || 'a runtime expression') + '; unroll to a constant-index select (see BELT_IDX_GLSL) or add a justified ALLOW_INDEX entry' });
          }
        }
        first = false; pos = e + 1;
      }
    }
  }
  // stale allowlist entries
  if (!MUTATE) for (const [k, v] of Object.entries(ALLOW_LOOP)) if ((used.loop[k] || 0) !== v.n) viol.push({ rule: 'allow', file: k.split('|')[0], line: 0, msg: 'allowlist entry "' + k + '" expects ' + v.n + ' instance(s), found ' + (used.loop[k] || 0) });
  if (!MUTATE) for (const [k, v] of Object.entries(ALLOW_INDEX)) if ((used.index[k] || 0) !== v.n) viol.push({ rule: 'allow', file: k.split('|')[0], line: 0, msg: 'allowlist entry "' + k + '" expects ' + v.n + ' instance(s), found ' + (used.index[k] || 0) + ' (update or remove it)' });
  return viol;
}

// ------------------------------------------------------------ load, mutants
function load() {
  const all = [];
  for (const f of fs.readdirSync(JS).filter((x) => x.endsWith('.js')).sort()) {
    const src = fs.readFileSync(path.join(JS, f), 'utf8');
    for (const t of scanTemplates(src, f)) {
      // Note: remember the identifier a template is assigned to (const NAME = `...`) for debugging only.
      const pre = /([A-Za-z_$][\w$]*)\s*[:=]\s*$/.exec(src.slice(Math.max(0, src.indexOf(t.text.slice(0, 20)) - 40), src.indexOf(t.text.slice(0, 20)) > 0 ? src.indexOf(t.text.slice(0, 20)) - 1 : 0));
      if (pre) t.name = pre[1];
      all.push(t);
    }
  }
  return all;
}
// Note: mutants are injected as extra in-memory templates in a virtual file; the healthy tree has none of them.
const MUT = {
  'vs-shadow-direct': 'void main() { float s = textureLod(uShadowMap0, vec3(0.5), 0.0); gl_Position = vec4(s); }',
  'vs-shadow-call': 'void main() { float s = shadowAt(vec3(0.0), vec3(0.0, 1.0, 0.0)); gl_Position = vec4(s); }',
  'vs-shadow-wrapper': 'float vsHelper(vec3 p) { return shadowTap(p, 3.0) + garden_moteSun(); }\nvoid main() { gl_Position = vec4(vsHelper(vec3(0.0))); }',
  'loop-zero-missing': 'float f() { float a = 0.0; for (int i = 0; i < 64; i++) { a += 1.0; } return a; }',
  'loop-start-variable': 'float f(int k) { float a = 0.0; for (int i = k; i < 4; i++) { a += 1.0; } return a; }',
  'index-runtime': 'float f(int bu) { return uBeltPh[bu >> 2].x; }',
  'index-loop-zero': 'float f() { float a = 0.0; for (int i = LOOP_ZERO; i < 4; i++) { a += uNewLights[i].x; } return a; }',
  // Note: RC17-shader-2 mutants: a `${...}` JS part inside an index is opaque to the lint unless expanded; each form below must fail rule (c).
  'index-template-opaque': { text: 'float f() { return uFoo[__JS0__].x; }', parts: ['bspan >> 2'] },
  'index-template-call': { text: 'float f(int k) { return uBeltPh[__JS0__ + k].x; }', parts: ['Math.floor(C.X)'] },
  'index-template-named-dynamic': { text: 'float f() { return uFoo[__JS0__].x; }', parts: ['DYN_IDX'], extra: [{ text: 'bu >> 2', name: 'DYN_IDX', parts: [] }] },
  'index-new-allowlisted-array': 'float f(int i) { vec4 q = uAreaLight[i >> 2]; return q.x; }',
};
const ruleOf = (nm) => (nm.startsWith('vs-') ? 'a' : nm.startsWith('loop') ? 'b' : 'c');
function main() {
  let templates = load();
  const names = Object.keys(MUT);
  if (argv.includes('--list-allow')) { for (const [k, v] of Object.entries(ALLOW_INDEX)) console.log(k + ' x' + v.n + ' :: ' + v.why); return 0; }
  const run = (extra) => lint(templates.concat(extra ? [{ file: extra.file, line: 1, text: extra.text, name: 'mutant' }] : []));
  const report = (v) => { for (const x of v) console.log('FAIL [' + x.rule + '] ' + x.file + ':' + x.line + ' ' + x.msg); };
  if (argv.includes('--self-test')) {
    let bad = 0;
    const healthy = run(null);
    console.log((healthy.length === 0 ? 'PASS' : 'FAIL') + ' healthy tree clean (' + healthy.length + ' violations)'); bad += healthy.length ? 1 : 0; report(healthy);
    for (const nm of names) { process.env.X = ''; const v = lintMut(nm); const want = ruleOf(nm); const ok = v.some((x) => x.rule === want); console.log((ok ? 'PASS' : 'FAIL') + ' mutant ' + nm + ' flagged by rule ' + want); bad += ok ? 0 : 1; }
    const okCases = [
      ['numeric literal interpolation', 'float f() { return uFoo[__JS0__].x; }', ['3'], []],
      ['named constant template', 'float f() { return uFoo[__JS0__].x; }', ['K_IDX'], [{ file: 'probe.js', line: 1, text: '2', name: 'K_IDX', parts: [] }]],
    ];
    for (const [label, text, parts, extra] of okCases) { const v = lintOk(text, parts, extra).filter((x) => x.rule === 'c'); console.log((v.length === 0 ? 'PASS' : 'FAIL') + ' accepted ' + label + ' (' + v.length + ' rule c violations)'); bad += v.length ? 1 : 0; }
    return bad ? 1 : 0;
  }
  function lintMut(nm) { const m = typeof MUT[nm] === 'string' ? { text: MUT[nm] } : MUT[nm]; return lint(templates.concat((m.extra || []).map((x) => ({ file: nm + '.js', line: 1, ...x })), [{ file: nm + '.js', line: 1, name: 'mutant', parts: [], ...m }])); }
  // Note: healthy-side probe, a numeric-literal interpolation and a constant named template must NOT be flagged (guards against an over-strict expansion).
  function lintOk(text, parts, extra) { return lint(templates.concat(extra || [], [{ file: 'probe.js', line: 1, text, name: 'probe', parts }])); }
  const v = MUTATE ? (MUT[MUTATE] ? lintMut(MUTATE) : mutate.unknown(MUTATE, names)) : run(null);
  report(v);
  // Note: runner protocol (rm16-M2): a mutant run prints MUTANT-KILLED with the rule that caught it, only when the rule the mutant targets fires.
  if (MUTATE) { const want = ruleOf(MUTATE), hit = v.find((x) => x.rule === want); if (hit) mutate.killed(MUTATE, 'FAIL [' + hit.rule + '] ' + hit.file + ':' + hit.line + ' ' + hit.msg); mutate.survived(MUTATE, 'rule ' + want + ' did not fire'); }
  const nTpl = templates.filter(isGlsl).length;
  console.log((v.length ? 'FAIL' : 'PASS') + ' shader lint: ' + nTpl + ' GLSL templates in ' + new Set(templates.map((t) => t.file)).size + ' files, ' + v.length + ' violation(s)' + (MUTATE ? ' (mutant ' + MUTATE + ')' : ''));
  return v.length ? 1 : 0;
}
try { process.exit(main()); } catch (e) { console.error('CRASH ' + (e && e.stack || e)); if (MUTATE) mutate.broken(MUTATE, e); process.exit(2); }
