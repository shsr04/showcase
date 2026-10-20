#!/usr/bin/env node
'use strict';
// Note: C-026 / A45 mandatory generality: seven groups over the operational mechanisms and the inherited campaign code; Simulation verified plus Source inspected (not a walk).
// Usage: node scripts/guided-generality-check.cjs [--group=A,B,..] [--mutate=NAME] [--dir=JS_DIR] [--verbose]
// Note: groups: A registry census (ten registries) | B ID-literal scan | C forbidden constructs | D rename invariance | E fixtures by data | F flag and label injection | G seeded history only historical.
// Note: --mutate=NAME  inject one defect; killed means the mutant produces a violation key the clean run does not have (so the check stays meaningful while the tree is still RED): see MUTANTS.
// Note: stub-first: a registry, API or marker the owners have not built yet is a violation named with its owner, never a crash; the contract lives in INVENTORY, API and REGIONS below.
// Warning: no shipped scenario ID is written in this file; scenario tokens and IDs are derived from the live registries and the marked scenario data regions.
const fs = require('node:fs');
const path = require('node:path');
const { createSimulation } = require('./lib/simulation.cjs');
const { mutantDir, checkName, judge, mutantArg } = require('./lib/mutate.cjs');

const argv = process.argv.slice(2);
const JS_DIR = path.resolve(mutantArg(argv, '--dir=') || path.join(__dirname, '../public/endurance/js'));
const GROUPS = (mutantArg(argv, '--group=') || 'A,B,C,D,E,F,G').split(',').filter(Boolean);
const VERBOSE = argv.includes('--verbose');

// ---------------------------------------------------------------- the contract owners implement (post of the same text in comms)
// Note: ops.audit contract (package ident, 81-ops-core.js): O.audit.register(category, {list: () => items, requiredFields: ['origin.kind', ...], extra: (item) => [problem strings]}); O.audit.census() -> {category: {count, violations: [{id, problem}]}}.
// Note: each package registers its own category in its own file, at load: records(ident), sources(source: sources, datasets, offers, plans), parts, controls, connections, work (origins owners), analysis(analysis: profiles, predicates), handlers, events, outcomes(evidence: label table).
const INVENTORY = [
  { cat: 'records', owner: 'ident', get: (O) => O.records && O.records.list(), required: ['id', 'origin.kind', 'producedAt', 'contentId', 'revision'] },
  { cat: 'sources', owner: 'source', census: ['sources', 'datasets', 'offers', 'plans'], get: (O) => O.sources && [].concat(call(O.sources, 'list'), call(O.sources, 'datasets'), call(O.sources, 'offers'), call(O.plans, 'list')), required: ['id|datasetId|offerId|planId', 'bytes|output|inputs|ops'] },
  { cat: 'parts', owner: 'origins', get: (O) => O.equip && O.equip.list(), required: ['id', 'label', 'kind'] },
  { cat: 'controls', owner: 'origins', get: (O) => O.controls && O.controls.list().concat(O.prog.list((p) => p.kind === 'binding')), required: ['id', 'kind'] },
  { cat: 'connections', owner: 'origins', get: (O) => O.net && Array.isArray(O.net.edges) ? O.net.edges : (O.net && O.net.edges && O.net.edges()), required: ['id', 'a', 'b'] },
  { cat: 'work', owner: 'origins', get: (O) => O.work && O.work.categories(), required: ['id', 'label', 'entries'] },
  { cat: 'analysis', owner: 'analysis', census: ['analysis'], get: (O) => [].concat(call(O.analysis, 'profiles'), call(O.evidence, 'predicates')), required: ['id', 'class|requires'] },
  { cat: 'handlers', owner: 'core', get: (O) => O.native && O.native.handlers(), required: ['key', 'phase', 'decl.resp', 'decl.what'], extra: (h) => (/story|plot|campaign|beat/i.test(h.key + ' ' + ((h.decl && h.decl.what) || '')) ? ['handler declaration names a story, plot, campaign or beat'] : []) },
  { cat: 'events', owner: 'origins', get: (O) => O.content && O.content.scenario && O.content.scenario.events, required: ['id', 't|kind'] },
  { cat: 'outcomes', owner: 'evidence', census: ['evidence', 'claims'], get: (O) => call(O.evidence, 'labels'), required: ['label', 'requires'] }
];
// Note: API names the dynamic groups call on the future tree (one table: an owner renames here only); absence is a violation.
const API = {
  register: [['sources', 'define'], ['sources', 'seed'], ['sources', 'offers'], ['sources', 'clockClasses'], ['traffic', 'offers'], ['analysis', 'profiles'], ['analysis', 'addProfile'], ['evidence', 'labels'], ['evidence', 'addLabel'], ['evidence', 'conclusions'], ['audit', 'census'], ['audit', 'register']]
};
// Note: every registry on O with a list-like reader is audited or listed here with its reason; a new one without either fails group A.
const AUDITED = { records: 'records', equip: 'parts', controls: 'controls', prog: 'controls', net: 'connections', work: 'work', native: 'handlers', sources: 'sources', traffic: 'sources (offers)', plans: 'sources (plans)', analysis: 'analysis', evidence: 'outcomes' };
const EXEMPT = {
  entity: 'derived world index over audited equipment', catalog: 'interface catalogue, types not instances', types: 'type system', term: 'terminals are views of controls and programs', docs: 'documentation pages are text, not mechanisms',
  op: 'operation register, runtime state', runs: 'program run register, runtime state', stores: 'stock categories audited through parts', recordStores: 'storage places of records, audited through records holders', robots: 'robots are parts', damage: 'damage models live on parts',
  fire: 'hazard zones live on parts', stations: 'derived player stations', panelControls: 'panel views of controls', tablet: 'tablet views of programs and records', events: 'event bus, audited through scenario events', persist: 'persistence keys', deps: 'dependency view of parts',
  consoles: 'terminal views', faults: 'fault view of parts', thermview: 'thermal view of parts', progui: 'program editor view', save: 'save format', cw: 'caution and warning view of parts', campaign: 'scenario glue, audited by groups B, C and F', content: 'authored data, audited by records, events and groups B and G',
  flight: 'orbit and target data, audited by group B', services: 'service registry, audited through parts and connections', lang: 'language tools', diag: 'diagnostic view', profile: 'timing profile', rng: 'random source', clock: 'clock', ident: 'pure helper', audit: 'the audit itself', world: 'plant state'
};
// Note: data region markers the rewrite of the campaign file must place around its scenario data; mechanism code stays outside them.
const REGION_RE = /\/\/ Note: SCENARIO DATA begin ([\w.-]+)[^\n]*\n[\s\S]*?\/\/ Note: SCENARIO DATA end \1[^\n]*/g;
// Note: per-file ratchet of ID literals (baseline measured at thread 022 start, may only fall); every other mechanism file must hold none.
const RATCHET = { '84-ops-services.js': null, '85-ops-flight.js': null };
const STRICT_FILE = /^(81|82|87[\w-]*|94[a-z][\w-]*|94-ops-campaign)\.js$|^(81|82)-[\w-]+\.js$/;
const MECH_FILE = /^(81|82|84|85|87[\w-]*|94[\w-]*)\.js$|^(81|82|84|85|87[\w-]*|94[\w-]*)-[\w-]+\.js$/;

// ---------------------------------------------------------------- helpers
function call(obj, name) { try { return obj && typeof obj[name] === 'function' ? (obj[name]() || []) : []; } catch (e) { return []; } }
function dig(o, p) { return p.split('.').reduce((a, k) => (a === null || a === undefined ? undefined : a[k]), o); }
const present = (v) => v !== undefined && v !== null && v !== '' && !(typeof v === 'number' && !Number.isFinite(v));
// Note: "a|b" means either field is enough.
const hasField = (o, spec) => spec.split('|').some((p) => present(dig(o, p)));
const idOf = (x) => String((x && (x.id || x.datasetId || x.offerId || x.planId || x.key || x.label || x.name)) || '?');
const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };

// Note: strip comments and blank string contents is NOT done; literals are returned with kind so scans can ask for strings only.
function scan(text) {
  const lits = [], code = [];
  let i = 0, prev = '', line = 1;
  const n = text.length;
  while (i < n) {
    const c = text[i], d = text[i + 1];
    if (c === '\n') { line++; code.push(c); i++; continue; }
    if (c === '/' && d === '/') { while (i < n && text[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { const e = text.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; for (let k = i; k < end; k++) if (text[k] === '\n') { line++; code.push('\n'); } i = end; continue; }
    if (c === '\'' || c === '"' || c === '`') {
      let j = i + 1, s = '';
      while (j < n && text[j] !== c) { if (text[j] === '\\') { s += text[j + 1] || ''; j += 2; continue; } if (text[j] === '\n') line++; s += text[j]; j++; }
      lits.push({ s, line, tpl: c === '`' && s.includes('${') });
      code.push(c + 'S' + c); i = j + 1; prev = 'S'; continue;
    }
    if (c === '/' && '(,=:[!&|?{};'.includes(prev) || (c === '/' && prev === '')) {
      let j = i + 1, cls = false;
      while (j < n && text[j] !== '\n') { if (text[j] === '\\') { j += 2; continue; } if (text[j] === '[') cls = true; else if (text[j] === ']') cls = false; else if (text[j] === '/' && !cls) break; j++; }
      code.push('/R/'); i = j + 1; prev = 'R'; continue;
    }
    code.push(c); if (!/\s/.test(c)) prev = c; i++;
  }
  return { lits, code: code.join('') };
}
function blankRegions(text) { return text.replace(REGION_RE, (m) => m.replace(/[^\n]/g, ' ')); }
function lineOf(text, idx) { return text.slice(0, idx).split('\n').length; }

// ---------------------------------------------------------------- violations: key = stable identity (no line numbers), msg = readable
function newReport() { const m = new Map(); return { m, add(group, key, msg) { const k = group + '|' + key; if (!m.has(k)) m.set(k, { group, msg }); } }; }

// ---------------------------------------------------------------- static scans (groups B, C): operate on files, regions blanked
function staticScans(dir, R, ids, tokens) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && MECH_FILE.test(f)).sort();
  const info = { files: files.length, regions: 0 };
  const idSet = new Set(ids);
  const tokRes = tokens.map((t) => ({ t, re: new RegExp('(^|[^A-Za-z0-9])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^A-Za-z0-9]|$)', 'i') }));
  const ratchetHits = {};
  for (const f of files) {
    const raw = fs.readFileSync(path.join(dir, f), 'utf8');
    info.regions += (raw.match(REGION_RE) || []).length;
    const text = blankRegions(raw);
    const { lits, code } = scan(text);
    const strict = STRICT_FILE.test(f);
    // ---- group B: ID literals and scenario tokens
    for (const l of lits) {
      if (l.tpl || l.s.length < 3) continue;
      const hitId = idSet.has(l.s) ? l.s : null;
      const hitTok = hitId ? null : (tokRes.find((x) => x.re.test(l.s)) || {}).t;
      if (!hitId && !hitTok) continue;
      const what = hitId ? 'ID literal' : 'scenario token';
      if (strict) R.add('B', f + '|' + (hitId || hitTok) + '|' + hash(l.s), f + ':' + l.line + ' ' + what + ' ' + JSON.stringify(l.s.slice(0, 60)));
      else if (f in RATCHET) (ratchetHits[f] = ratchetHits[f] || []).push(f + ':' + l.line + ' ' + JSON.stringify(l.s.slice(0, 40)));
    }
    // ---- group C: forbidden constructs (code with literals reduced to S)
    const rawNoComment = text;
    const rule = (name, re, only) => {
      if (only && !only.test(f)) return;
      for (const m of rawNoComment.matchAll(re)) {
        const ln = lineOf(rawNoComment, m.index);
        // Note: matches inside comment or string are skipped by checking the scanned code skeleton.
        const lineText = rawNoComment.split('\n')[ln - 1];
        if (/^\s*\/\//.test(lineText)) continue;
        R.add('C', name + '|' + f + '|' + hash(lineText.trim()), f + ':' + ln + ' ' + name + ': ' + m[0].replace(/\s+/g, ' ').slice(0, 80));
      }
    };
    const ENGINE = /^(94[\w-]*)\.js$|^94[\w-]*-/;
    rule('have-literal', /(^|[^\w$])have\(\s*['"`][^'"`]*['"`]/g, null);
    rule('state-bookkeeping-store', /\bS\.(flags|rel|pred|exp|series|plates|pkg)\b/g, ENGINE);
    rule('record-evidence-flag', /\bevidence\s*:\s*(true|false)\b/g, null);
    rule('story-keyed-table', /\{(?=[^}]*[A-Z]\d\s*['"]?\s*:)\s*['"]?[A-Z][A-Z0-9]{0,2}['"]?\s*:\s*[\d.]+\s*(,\s*['"]?[A-Z][A-Z0-9]{0,2}['"]?\s*:\s*[\d.]+\s*){2,}\}/g, null);
    rule('story-ranked-add', /\badd\(\s*['"][\w:.-]+['"]\s*,\s*\d+\s*(,\s*true\s*)?\)/g, ENGINE);
    // Note: story keys are upper-case ('P:', 'F9:'); lower-case UI focus keys such as 'set:' are not story dispatch.
    rule('key-prefix-dispatch', /\.startsWith\(\s*['"][A-Z][A-Z0-9]{0,2}:['"]\s*\)/g, null);
    rule('unmeasured-size-default', /\bsizeMB\s*:\s*(?!0\b)\d+(\.\d+)?\b/g, /^(81|82|84|85)-/);
    rule('monkey-patch-module', /(^|[^\w$.])(C|content)\.\w+\s*=[^=]/g, ENGINE);
    rule('plot-native-declare', /native\.declare\(\s*['"][^'"]*['"]\s*,\s*['"][^'"]*['"]\s*,\s*['"][^'"]*(story|plot|campaign|beat)[^'"]*['"]/gi, null);
    rule('plot-native-key', /native\.declare\(\s*['"][^'"]*(story|plot|campaign|beat)[^'"]*['"]/gi, null);
  }
  for (const f of Object.keys(RATCHET)) {
    const hits = ratchetHits[f] || [];
    if (RATCHET[f] === null) RATCHET[f] = hits.length; // Note: first run on an unfrozen baseline only reports; see FROZEN below.
    info['ratchet ' + f] = hits.length;
    const allowed = FROZEN[f];
    if (allowed !== undefined && hits.length > allowed) R.add('B', f + '|ratchet', f + ' holds ' + hits.length + ' ID literal/token hits, ratchet ' + allowed + ': ' + hits.slice(allowed, allowed + 3).join('; '));
  }
  return info;
}
// Note: baseline ID-literal counts of the two mixed files at thread 022 start; they may only fall (set by the first measured run, see report).
const FROZEN = { '84-ops-services.js': 24, '85-ops-flight.js': 42 };

// ---------------------------------------------------------------- dynamic groups on a booted simulation
async function dynamic(dir, R, patch, ctxOut) {
  const w = createSimulation({ seed: 731, directory: dir });
  try {
    await w.init();
    const O = w.sandbox.H.ops;
    if (patch) patch(O);
    // ---------------- group A: registry census
    const audit = O.audit && typeof O.audit.census === 'function' ? safe(() => O.audit.census()) : null;
    if (!audit) R.add('A', 'audit-missing', 'ops.audit.census is missing (owner ident, 81-ops-core.js); falling back to the inventory read below');
    // Note: real shape is {categories: {name: {count, violations: [{id, missing}]}}, violations}; the old {name: {...}} shape stays accepted.
    const cens = audit && !audit.error ? (Array.isArray(audit) ? Object.fromEntries(audit.map((x) => [x.category, x])) : (audit.categories || audit)) : {};
    const counts = {};
    for (const reg of INVENTORY) {
      let items = null;
      const got = safe(() => reg.get(O));
      if (got && !got.error && Array.isArray(got)) items = got;
      else if (got && !got.error && got !== null && typeof got === 'object') items = Object.values(got);
      const cats = reg.census || [reg.cat];
      const registered = cats.filter((c) => c in cens);
      for (const cn of registered) {
        const c = cens[cn];
        counts[cn] = c.count !== undefined ? c.count : 0;
        for (const v of c.violations || []) { const why = [].concat(v.missing || v.problem || '?').join(', '); R.add('A', cn + '|audit|' + (v.id || '?') + '|' + hash(why), cn + ' ' + (v.id || '?') + ' (ops.audit): ' + why); }
      }
      if (audit) for (const cn of cats.filter((c) => !(c in cens))) R.add('A', cn + '|unregistered', 'category "' + cn + '" has no ops.audit registration (owner ' + reg.owner + ')');
      if (!items || !items.length) {
        if (!registered.length || !registered.some((cn) => counts[cn])) R.add('A', reg.cat + '|empty', 'registry "' + reg.cat + '" is missing or empty (owner ' + reg.owner + ')');
        continue;
      }
      if (!registered.length) counts[reg.cat] = items.length;
      for (const it of items) {
        const miss = reg.required.filter((p) => !hasField(it, p));
        if (miss.length) R.add('A', reg.cat + '|field|' + idOf(it), reg.cat + ' ' + idOf(it) + ' lacks ' + miss.join(', '));
        for (const p of (reg.extra ? reg.extra(it) : [])) R.add('A', reg.cat + '|extra|' + idOf(it) + '|' + hash(p), reg.cat + ' ' + idOf(it) + ': ' + p);
      }
    }
    // Note: a registry on O with a list-like reader that is neither audited nor exempt is the next one nobody audited.
    for (const k of Object.keys(O)) {
      const v = O[k];
      if (!v || typeof v !== 'object') continue;
      const reader = ['list', 'all', 'handlers', 'categories', 'profiles', 'labels', 'offers', 'datasets'].find((f) => typeof v[f] === 'function');
      if (reader && !(k in AUDITED) && !(k in EXEMPT)) R.add('A', 'unaudited-registry|' + k, 'registry O.' + k + '.' + reader + '() is neither audited nor exempt');
    }
    ctxOut.counts = counts;
    // ---------------- ids and tokens for group B (derived, never typed here)
    const ids = new Set();
    for (const r of safe(() => O.records.list()) || []) if (r && r.id) ids.add(r.id);
    for (const r of call(O.sources, 'list').concat(call(O.sources, 'datasets'), call(O.sources, 'offers'))) for (const k of ['id', 'datasetId', 'offerId']) if (r && r[k]) ids.add(r[k]);
    for (const e of (O.content && O.content.scenario && O.content.scenario.events) || []) if (e && e.id) ids.add(e.id);
    for (const t of safe(() => O.flight.targets()) || []) if (t) ids.add(typeof t === 'string' ? t : t.id);
    const toks = new Set();
    // Note: scenario tokens come only from records whose ID literal sits in scenario data (marked regions, else the campaign files), so shared part codes and room names are not tokens.
    const scenText = fs.readdirSync(dir).filter((f) => /^94[\w-]*\.js$/.test(f) || /^94[a-z]?-/.test(f)).map((f) => { const raw = fs.readFileSync(path.join(dir, f), 'utf8'); const reg = raw.match(REGION_RE); return reg ? reg.join('\n') : raw; }).join('\n');
    const texts = (safe(() => O.records.list()) || []).filter((r) => r.id && scenText.includes("'" + r.id + "'")).map((r) => (r.title || '') + ' ' + JSON.stringify((r.data && r.data.text) || '').slice(0, 4000));
    for (const t of texts) for (const m of t.matchAll(/\b[A-Z]{1,3}-\d{1,4}\b/g)) toks.add(m[0]);
    const partText = (safe(() => O.equip.list()) || []).map((e) => (e.label || '') + ' ' + (e.id || '')).join('\n');
    const tokenList = [...toks].filter((t) => t.length >= 3 && !partText.includes(t));
    const idList = [...ids].filter((x) => typeof x === 'string' && x.length >= 4 && /[._-]/.test(x) || (typeof x === 'string' && x.length >= 5));
    ctxOut.ids = idList; ctxOut.tokens = tokenList;
    // ---------------- group G: seeded history is historical only
    const rec = safe(() => O.records.list()) || [];
    for (const r of rec) {
      const k = r.origin && r.origin.kind;
      if (!k) { R.add('G', 'no-origin|' + r.id, 'record ' + r.id + ' has no origin.kind (cannot prove it is historical)'); continue; }
      if (k !== 'historical') R.add('G', 'not-historical|' + r.id, 'seeded record ' + r.id + ' has origin.kind ' + k);
      if (present(r.producedAt) && r.producedAt > 0 && k !== 'received') R.add('G', 'future-produced|' + r.id, 'seeded record ' + r.id + ' has producedAt ' + r.producedAt + ' after the run start');
    }
    for (const d of call(O.sources, 'datasets')) {
      if (!(d.origin && d.origin.kind === 'historical')) R.add('G', 'dataset-not-historical|' + idOf(d), 'seeded dataset ' + idOf(d) + ' origin.kind ' + (d.origin && d.origin.kind));
      if (present(d.producedAt) && d.producedAt > 0) R.add('G', 'dataset-future|' + idOf(d), 'seeded dataset ' + idOf(d) + ' producedAt ' + d.producedAt);
    }
    if (O.campaign) for (const fn of ['outcome', 'have', 'released', 'predictions', 'plates', 'experiments', 'bundleOf']) if (typeof O.campaign[fn] === 'function') R.add('C', 'legacy-verdict-api|' + fn, 'O.campaign.' + fn + ' is the legacy package/flag verdict surface (outcome records and verdicts must come from typed data)');
    // Note: the trace is taken before F and E add their fixtures, so a second boot (D) compares the shipped data alone.
    ctxOut.base = traceOf(O);
    // ---------------- group F: flag and label injection
    // Note: signature = what a consumer sees: the transfer queue (order, bytes, class, state) and each conclusion label with its verdict, through the real APIs.
    const sig = () => JSON.stringify({ q: safe(() => O.traffic.offers().map((x) => [x.offerId, x.bytes, x.state, x.position, x.metadata && x.metadata.class])), c: safe(() => O.evidence.conclusions().labels.map((l) => [l.label, l.supported])) });
    const before = sig();
    // Note: the counterfeit takes the title of a label that is currently unsupported, so a flip to supported is visible.
    const unsup = ((safe(() => O.evidence.conclusions().labels) || []).find((l) => !l.supported) || {}).label;
    const outLabel = unsup || ((safe(() => O.evidence.labels()) || [])[0] || {}).label || 'A';
    const counter = { id: 'records.fixture.counterfeit_a', type: 'LOG', title: outLabel, category: 'log', evidence: true, data: { text: outLabel + '\nF9\nframe 9 of 11\n' + outLabel } , copies: [{ store: (safe(() => O.recordStores.list()[0].id)) || 'x', ok: true, t: 0 }] };
    safe(() => O.records.add(counter));
    safe(() => { const s = O.campaign && O.campaign.state && O.campaign.state(); return s; });
    const after = sig();
    if (before !== after) R.add('F', 'label-injection', 'a counterfeit record titled like an outcome label changes the queue or the conclusion: ' + before.slice(0, 120) + ' -> ' + after.slice(0, 120));
    if (O.campaign && typeof O.campaign.released === 'function') R.add('F', 'flag-store-readable', 'O.campaign.released() exposes a release-flag store: a flag, not data, can gate a transfer');
    // ---------------- group E: comparable fixtures added by data only
    safe(() => O.records.add({ id: 'records.fixture.second', type: 'LOG', title: 'second fixture', category: 'log', data: { text: 'x' }, copies: [] }));
    const fx = (safe(() => O.records.list()) || []).find((r) => r.id === 'records.fixture.second');
    if (!fx) R.add('E', 'fixture-record-missing', 'a record added by data only is missing from the census read');
    else {
      // Note: an unknown production time is honest: producedAt may be null only when origin.kind is 'unknown'.
      for (const p of ['origin.kind', 'contentId']) if (!hasField(fx, p)) R.add('E', 'fixture-record-field|' + p, 'a record added by data only lacks ' + p + ' (normaliser must default it)');
      if (!(Number.isFinite(fx.producedAt) || (fx.producedAt === null && fx.origin && fx.origin.kind === 'unknown'))) R.add('E', 'fixture-record-field|producedAt', 'a record added by data only has producedAt ' + fx.producedAt + ' with origin ' + (fx.origin && fx.origin.kind));
    }
    const missing = API.register.filter(([m, f]) => !(O[m] && typeof O[m][f] === 'function')).map(([m, f]) => m + '.' + f);
    if (missing.length) R.add('E', 'api-missing', 'fixture API not built yet (owners source/analysis/evidence/ident): ' + missing.join(', '));
    else await groupE(O, R);
    // ---------------- group D1: rename invariance over marked scenario data
    w.close();
  } finally { try { w.close(); } catch (e) { /* closed */ } }
}
function safe(fn) { try { return fn(); } catch (e) { return { error: String(e && e.message || e) }; } }
// Note: normalised trace: what a consumer can observe, with every ID/title replaced through the given reverse map.
// Note: offer and dataset ids are content-derived by design (they hash the producer name), so the trace keeps position, bytes, state, class and the producer name instead.
function traceOf(O) {
  const q = safe(() => O.traffic.offers().map((x) => ({ src: x.sourceId, b: x.bytes, s: x.state, p: x.position, c: x.metadata && x.metadata.class }))) || [];
  const concl = safe(() => O.evidence.conclusions().labels.map((l) => ({ label: l.label, supported: l.supported })));
  const recs = safe(() => O.records.list().map((r) => r.id).sort());
  return { q, concl, recs };
}
async function groupE(O, R) {
  // Note: two compatible instances (neutral names and shipped-token names) go through the same registries; the traces must be equal modulo the names.
  const run = (scheme) => {
    const nm = (s) => (scheme === 'shipped' ? 'fixture.' + s + '.' + (FIXTURE_TOKEN || 'x') : 'fixture.' + s + '.' + scheme);
    try {
      const cc = Object.keys(O.sources.clockClasses())[0];
      const def = O.sources.define({ id: nm('src'), kind: 'equipment', inputs: [], output: { kind: 'frames', format: 'text' }, emission: { when: { kind: 'at' }, retention: { kind: 'forever' }, retransmit: 'never' }, clockClass: cc });
      if (!def || def.ok === false) throw new Error('define refused: ' + (def && def.why));
      O.sources.seed(nm('src'), { producedAt: -3600, title: nm('title'), frames: [0, 1, 2, 3].map((i) => ({ ordinal: i, text: 'x'.repeat(100 * (i + 1)), state: i === 2 ? 'absent' : 'present' })) });
      const pr = O.analysis.addProfile({ id: nm('prof'), class: 'fixture', calibration: { before: false, after: false }, minSamples: 1, qualityMin: 0.1, consistencySigma: 3, sourcePeriodS: 1, sourceWindowS: 1, uncertaintyModel: 'none', timingMarginS: 1 });
      if (!pr || pr.ok === false) throw new Error('addProfile refused: ' + (pr && pr.why));
      const lb = O.evidence.addLabel({ label: nm('label'), requires: [{ kind: 'alive' }] });
      if (!lb || lb.ok === false) throw new Error('addLabel refused: ' + (lb && lb.why));
      const mine = (o) => o.sourceId === nm('src');
      const concl = O.evidence.conclusions().labels.find((l) => l.label === nm('label'));
      return { offers: O.sources.offers().filter(mine).map((o) => [o.bytes, o.metadata && o.metadata.class, o.frames.length]), queued: O.traffic.offers().filter(mine).map((o) => [o.bytes, o.state]), profiles: O.analysis.profiles().some((p) => p.id === nm('prof')), label: O.evidence.labels().some((l) => l.label === nm('label')), supported: !!(concl && concl.supported) };
    } catch (e) { R.add('E', 'crash|' + scheme, 'fixture scheme ' + scheme + ' threw: ' + String(e && e.message).slice(0, 120)); return null; }
  };
  const a = run('neutral'), b = run('shipped');
  if (a && !(a.offers.length && a.queued.length && a.profiles && a.label && a.supported)) R.add('E', 'fixture-not-flowing', 'data-only fixture did not appear in offers, profiles and labels: ' + JSON.stringify(a).slice(0, 160));
  if (a && b && JSON.stringify(a) !== JSON.stringify(b)) R.add('E', 'name-sensitive', 'same fixture under shipped-token names behaves differently: ' + JSON.stringify(a).slice(0, 80) + ' vs ' + JSON.stringify(b).slice(0, 80));
}
let FIXTURE_TOKEN = '';

// ---------------------------------------------------------------- group D1: consistent rename of marked data regions
async function groupD(dir, R, ctx) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const regionsOf = (f) => (fs.readFileSync(path.join(dir, f), 'utf8').match(REGION_RE) || []);
  const total = files.reduce((n, f) => n + regionsOf(f).length, 0);
  if (!total) { R.add('D', 'no-scenario-regions', 'no "// Note: SCENARIO DATA begin <name>" region in any JS file (owner rewrite94): rename invariance cannot run'); return; }
  const rename = new Map();
  for (const id of ctx.ids || []) rename.set(id, id + '_rn');
  const edits = [];
  for (const f of files) {
    const raw = fs.readFileSync(path.join(dir, f), 'utf8');
    const out = raw.replace(REGION_RE, (m) => { let s = m; for (const [a, b] of rename) s = s.split("'" + a + "'").join("'" + b + "'").split('"' + a + '"').join('"' + b + '"'); return s; });
    if (out !== raw) edits.push([f, raw, out]);
  }
  if (!edits.length) return;
  const m = mutantDir({ src: dir, edits: edits.map(([f, a, b]) => [f, a, b]), prefix: 'generality-rename' });
  try {
    const sub = { base: null };
    const R2 = newReport();
    await dynamic(m.dir, R2, null, sub);
    const back = (v) => { let s = JSON.stringify(v); for (const [a, b] of rename) s = s.split(b).join(a); return s; };
    if (VERBOSE && back(sub.base) !== JSON.stringify(ctx.base)) { const x = back(sub.base), y = JSON.stringify(ctx.base); let k = 0; while (k < x.length && x[k] === y[k]) k++; console.log('D first difference at ' + k + ': ' + x.slice(Math.max(0, k - 60), k + 80) + ' | ' + y.slice(Math.max(0, k - 60), k + 80)); }
    if (back(sub.base) !== JSON.stringify(ctx.base)) R.add('D', 'trace-differs', 'renamed scenario data changes offers, conclusions or records: ' + back(sub.base).slice(0, 100) + ' vs ' + JSON.stringify(ctx.base).slice(0, 100));
  } finally { m.cleanup(); }
}

// ---------------------------------------------------------------- run one tree
async function collect(dir, groups, patch) {
  const R = newReport();
  const ctx = {};
  const dummy = newReport();
  // Note: dynamic first (it derives IDs and tokens); each group's keys are kept only when the group is selected.
  await dynamic(dir, dummy, patch, ctx);
  FIXTURE_TOKEN = (ctx.tokens && ctx.tokens[0] ? ctx.tokens[0].replace(/[^A-Za-z0-9]/g, '_') : '');
  const sRep = newReport();
  const info = staticScans(dir, sRep, ctx.ids || [], ctx.tokens || []);
  if (groups.includes('D')) await groupD(dir, dummy, ctx);
  for (const rep of [dummy, sRep]) for (const [k, v] of rep.m) if (groups.includes(v.group)) R.m.set(k, v);
  R.info = Object.assign({ counts: ctx.counts, ids: (ctx.ids || []).length, tokens: ctx.tokens }, info);
  return R;
}

// ---------------------------------------------------------------- mutants (name -> group list, tree edit, runtime patch)
const append = (file, text) => (dir) => fs.appendFileSync(path.join(dir, file), '\n' + text + '\n');
// Note: ids whose quoted literal sits inside a marked scenario region (the ones the D rename touches).
const regionIds = (dir, ids) => { const reg = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => (fs.readFileSync(path.join(dir, f), 'utf8').match(REGION_RE) || []).join('\n')).join('\n'); return ids.filter((x) => reg.includes("'" + x + "'")); };
const MUTANTS = {
  'story-rank': { groups: ['C'], tree: append('84-ops-services.js', 'const RANKS_X = { E1: 0, E2: 1, F9: 3, A: 4 };') },
  'literal-in-engine': { groups: ['B'], tree: (dir, ctx) => fs.writeFileSync(path.join(dir, '94c-ops-evidence-mutant.js'), "'use strict';\nconst only = " + JSON.stringify((ctx.tokens && ctx.tokens[0]) || (ctx.ids || [])[0]) + ';\n') },
  'have-literal': { groups: ['C'], tree: append('94-ops-campaign.js', 'function mutantHave() { return have(\'Q7\'); }') },
  'evidence-flag-verdict': { groups: ['C'], tree: append('84-ops-services.js', 'const mutantRec = { id: \'x\', evidence: true };') },
  'native-story-handler': { groups: ['C'], tree: append('94-ops-campaign.js', 'if (false) { O.native.declare(\'record:story-beat\', \'runtime\', \'Story bookkeeping for beats\'); }') },
  'flag-write-in-evaluate': { groups: ['C'], tree: append('94-ops-campaign.js', 'function mutantEval() { S.flags.mutantDone = 1; }') },
  'rename-breaks': { groups: ['B'], tree: (dir, ctx) => append('81-ops-core.js', 'const mutantId = ' + JSON.stringify((ctx.ids || []).find((x) => /^records\./.test(x)) || (ctx.ids || [])[0]) + ';')(dir) },
  'new-engine-file': { groups: ['B', 'C'], tree: (dir, ctx) => fs.writeFileSync(path.join(dir, '94z-ops-late-engine.js'), "'use strict';\nconst k = " + JSON.stringify((ctx.ids || [])[0]) + ";\nfunction f() { return have('Z9'); }\n") },
  'unregistered-registry': { groups: ['A'], patch: (O) => { O.mutantRegistry = { list: () => [{ id: 'x' }] }; } },
  'census-hole': { groups: ['A', 'G'], patch: (O) => { O.records.add({ id: 'records.mutant.hole', type: 'LOG', title: 'hole', category: 'log', data: { text: 'x' }, copies: [] }); const r = O.records.get('records.mutant.hole'); if (r) { delete r.origin; delete r.contentId; } } },
  'seeded-current-obs': { groups: ['G'], patch: (O) => { O.records.add({ id: 'records.mutant.current_obs', type: 'OBS_LOG', title: 'obs', category: 'observatory', data: { text: 'x' }, copies: [], producedAt: 1e6, origin: { kind: 'produced' } }); } },
  'fixture-skipped': { groups: ['E', 'A'], patch: (O) => { const l = O.records.list; O.records.list = (...a) => l.apply(O.records, a).filter((r) => !/^records\.fixture\./.test(r.id)); } },
  'counterfeit-label-wins': { groups: ['F'], patch: (O) => { const bad = () => O.records.list().some((x) => x.id === 'records.fixture.counterfeit_a'); const oo = O.traffic.offers; O.traffic.offers = (c) => { const r = oo.call(O.traffic, c); return bad() ? r.slice().reverse() : r; }; const cc = O.evidence.conclusions; O.evidence.conclusions = () => { const r = cc.call(O.evidence); return bad() ? { labels: r.labels.map((l) => Object.assign({}, l, { supported: true })), current: r.current } : r; }; } },
  'counterfeit-title-wins': { groups: ['F'], patch: (O) => { const cc = O.evidence.conclusions; O.evidence.conclusions = () => { const r = cc.call(O.evidence); const titles = O.records.list().filter((x) => x.evidence === true).map((x) => x.title); return { labels: r.labels.map((l) => (titles.includes(l.label) ? Object.assign({}, l, { supported: true }) : l)), current: r.current }; }; } },
  'fixture-name-sensitive': { groups: ['E'], patch: (O) => { const oo = O.sources.offers; O.sources.offers = (t) => oo.call(O.sources, t).map((o) => (/\.src\.[A-Z]_\d+$/.test(o.sourceId) ? Object.assign({}, o, { bytes: o.bytes + 1 }) : o)); } },
  'rename-leak': { groups: ['D'], tree: (dir, ctx) => fs.appendFileSync(path.join(dir, '94-ops-campaign.js'), "\nH.addModule({ name: 'mutant-rename-leak', order: 99.95, headless: true, init() { const o = H.ops.traffic.offers; H.ops.traffic.offers = (c) => o.call(H.ops.traffic, c).map((x, i) => (i === 0 && H.ops.records.get(" + JSON.stringify(regionIds(dir, ctx.ids || [])[0]) + ") ? Object.assign({}, x, { bytes: x.bytes + 1 }) : x)); } });\n") },
  'prefix-dispatch-upper': { groups: ['C'], tree: append('87-ops-ui.js', 'function mutantDispatch(k) { return k.startsWith(\'P:\'); }') },
  'scan-misses-new-file': { groups: ['B'], tree: (dir, ctx) => fs.writeFileSync(path.join(dir, '82-ops-late-mutant.js'), "'use strict';\nconst k = " + JSON.stringify((ctx.ids || [])[0]) + ";\n") },
  'audit-category-hole': { groups: ['A'], patch: (O) => { O.audit.census = () => ({ categories: { records: { count: 1, violations: [] } }, violations: 0 }); } }
};
const MUTANT_NAMES = Object.keys(MUTANTS);

// ---------------------------------------------------------------- main
function printReport(R, label) {
  const by = new Map();
  for (const [, v] of R.m) { if (!by.has(v.group)) by.set(v.group, []); by.get(v.group).push(v.msg); }
  const names = { A: 'registry census', B: 'ID-literal scan', C: 'forbidden constructs', D: 'rename invariance', E: 'fixtures by data', F: 'flag and label injection', G: 'seeded history' };
  for (const g of GROUPS) {
    const l = by.get(g) || [];
    console.log((l.length ? 'FAIL ' : 'PASS ') + g + ' ' + names[g].padEnd(26) + (l.length ? l.length + ' violation(s)' : 'ok'));
    for (const m of l.slice(0, VERBOSE ? 400 : 12)) console.log('  ' + m);
    if (l.length > (VERBOSE ? 400 : 12)) console.log('  ... ' + (l.length - (VERBOSE ? 400 : 12)) + ' more (use --verbose)');
  }
  const total = [...R.m.values()].filter((v) => GROUPS.includes(v.group)).length;
  console.log('census: ' + JSON.stringify(R.info.counts) + ' | ids ' + R.info.ids + ' | tokens ' + (R.info.tokens || []).join(',') + ' | ratchets ' + Object.keys(R.info).filter((k) => /^ratchet /.test(k)).map((k) => k.slice(8) + '=' + R.info[k]).join(',') + ' | mechanism files ' + R.info.files + ' | scenario regions ' + R.info.regions);
  console.log(total ? 'generality check FAILED: ' + total + ' violation(s)' : 'generality check passed');
  return total;
}

(async () => {
  const name = mutantArg(argv);
  if (name) {
    checkName(name, MUTANT_NAMES);
    const M = MUTANTS[name];
    const base = await collect(JS_DIR, M.groups, null);
    let fails = [], detail = '';
    const copy = mutantDir({ src: JS_DIR, edits: [], prefix: 'generality-mutant' });
    try {
      const ctx = { ids: base.info.ids ? [] : [], tokens: base.info.tokens };
      // Note: mutants that need IDs get them from a probe run of the clean tree.
      const probe = {};
      const sim = createSimulation({ seed: 731, directory: JS_DIR });
      await sim.init();
      const O0 = sim.sandbox.H.ops;
      ctx.ids = (safe(() => O0.records.list()) || []).map((r) => r.id).concat((safe(() => O0.flight.targets()) || []).map((t) => (typeof t === 'string' ? t : t.id)));
      sim.close();
      if (M.tree) M.tree(copy.dir, ctx);
      const mut = await collect(copy.dir, M.groups, M.patch || null);
      for (const [k, v] of mut.m) if (!base.m.has(k)) fails.push(v.msg);
      detail = fails[0] || 'no new violation key';
    } finally { copy.cleanup(); }
    judge(name, fails, detail);
    return;
  }
  const R = await collect(JS_DIR, GROUPS, null);
  const total = printReport(R);
  process.exit(total ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
