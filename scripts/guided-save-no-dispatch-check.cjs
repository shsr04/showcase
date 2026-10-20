#!/usr/bin/env node
'use strict';
// Note: Save installs a program revision and never starts work: a static call-site scan of the Ops UI files plus a headless Save-then-tick proof per program kind.
// Note: Evidence class: Source inspected (static scan) and Simulation verified (headless boot, no browser).
// Note: Exit 0 = GREEN, 1 = RED or mutant killed, 2 = mutant error, 3 = mutant survived.
// Note: usage: node scripts/guided-save-no-dispatch-check.cjs [--mutate=NAME | --mutate=__list__]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SRC, replaceOnce, checkName, judge, mutantArg } = require('./lib/mutate.cjs');

const KNOWN = ['save-starts-run', 'unlisted-callsite'];

// Note: forbidden = calls that start a program run, dispatch an operation, fire an event or press a control.
const FORBID = [
  ['run', /\b(?:P|O\.prog|OPS\.prog|H\.ops\.prog|PG)\.run\(/],
  ['invoke', /\.invoke\(/],
  ['startRun', /\bstartRun\(/],
  ['stop', /\b(?:RU|O\.runs|OPS\.runs)\.stop\(/],
  ['dispatch', /\.dispatch\.(?:call|set|write)\(/],
  ['op-create', /\.op\.create\(/],
  ['event-fire', /\.events\.fire\(/],
  ['press', /\b(?:C2|OPS\.controls|O\.controls)\.(?:press|select)\(/],
];

// Note: ALLOW rows are the only legitimate call sites; a row with no matching site is stale and fails the check.
const ALLOW = [
  { file: '87-ops-ui.js', fn: 'panelPress', callee: 'C2.press', reason: 'physical panel push-button: the control path that starts work, never a Save.' },
  { file: '87-ops-ui.js', fn: 'panelPress', callee: 'C2.select', reason: 'physical panel selector: the control path that sets a value, never a Save.' },
  { file: '87-ops-ui.js', fn: 'onclick', callee: 'OPS.controls.press', reason: 'desk acknowledge button: a physical control press, not a Save.' },
];

// Note: the scanned set is the Ops UI and tablet UI files (87*, 95a, 96*); the model files (82, 84, 89) are not UI.
function scannedNames() {
  return fs.readdirSync(SRC).filter((f) => /^87.*\.js$/.test(f) || f === '95a-ops-tablet.js' || /^96.*\.js$/.test(f)).sort();
}

// Note: nearest enclosing named function above a line (declaration, method, or object arrow property); '(top)' when none.
const HEADS = [
  /function\s+([\w$]+)\s*\(/,
  /(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:\(|function\b|[\w$]+\s*=>)/,
  /^\s*(?:async\s+)?([\w$]+)\s*\([^)]*\)\s*\{\s*$/,
  /([\w$]+)\s*:\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/,
  /([\w$]+)\s*:\s*function\b/,
];
function enclosing(lines, i) {
  for (let k = i; k >= 0 && k > i - 400; k--) {
    for (const re of HEADS) { const m = re.exec(lines[k]); if (m) return m[1]; }
  }
  return '(top)';
}

// Note: scans in-memory texts (name -> source); returns every forbidden site with its enclosing function.
function scanTexts(texts) {
  const sites = [];
  for (const [file, text] of texts) {
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      for (const [kind, re] of FORBID) {
        const g = new RegExp(re.source, 'g');
        let m;
        while ((m = g.exec(line))) {
          const callee = m[0].replace(/\($/, '').replace(/^\W+/, '');
          sites.push({ file, line: i + 1, kind, callee, fn: enclosing(lines, i), text: line.trim().slice(0, 140) });
        }
      }
    });
  }
  return sites;
}

// Note: a site is legal when an ALLOW row names its file, enclosing function and callee; Save-named functions are never legal.
function judgeSites(sites) {
  const bad = [];
  const used = new Set();
  for (const s of sites) {
    const row = ALLOW.find((a) => a.file === s.file && a.fn === s.fn && a.callee === s.callee);
    if (row) { used.add(row); continue; }
    bad.push(s.file + ':' + s.line + ' ' + s.fn + ' ' + s.callee + ' (unlisted): ' + s.text);
  }
  for (const s of sites) if (/save|commit/i.test(s.fn)) bad.push(s.file + ':' + s.line + ' Save handler ' + s.fn + ' calls ' + s.callee);
  for (const a of ALLOW) if (!used.has(a)) bad.push('stale allowlist row ' + a.file + ' ' + a.fn + ' ' + a.callee);
  return [...new Set(bad)];
}

function loadTexts(mutantEdits) {
  const texts = new Map();
  for (const f of scannedNames()) texts.set(f, fs.readFileSync(path.join(SRC, f), 'utf8'));
  for (const [file, from, to] of mutantEdits || []) texts.set(file, replaceOnce(texts.get(file), from, to, file));
  return texts;
}

// Note: the boot is headless and saves through the same APIs the UI calls (tablet saveVia for bindings, consoles.save for procedures and rules).
async function dynamicCheck(wrap) {
  const { boot } = require('./lib/walkgrid.cjs');
  const W = await boot();
  const O = W.O;
  if (wrap) {
    // Note: MUTANT save-starts-run: the Save API also starts a run of the saved program.
    const origC = O.consoles.save, origT = O.tablet.saveVia;
    O.consoles.save = (id, text, tid) => { const r = origC(id, text, tid); if (r && r.ok) O.prog.run(id, null, {}); return r; };
    O.tablet.saveVia = (id, text, c) => { const r = origT(id, text, c); if (r && r.ok) O.prog.run(id, null, {}); return r; };
  }
  const termsP = O.term.list('prog').map((t) => t.id);
  const kinds = {};
  for (const p of O.prog.list()) (kinds[p.kind] = kinds[p.kind] || []).push(p.id);
  const fails = [], report = [];
  const runIds = () => new Set(O.runs.list().map((r) => r.id));
  const opIds = () => new Set(O.op.list().map((o) => o.id));
  // Note: a run or op is attributable to the saved program when its program, its by-field or its origin names the saved id.
  const mine = (id, before) => {
    const runs = O.runs.list().filter((r) => !before.r.has(r.id)).filter((r) => r.program === id || String(r.by || '').includes(id) || (r.origin && r.origin.program === id));
    const ops = O.op.list().filter((o) => !before.o.has(o.id)).filter((o) => o.origin && o.origin.program === id);
    return runs.map((r) => 'run ' + r.id).concat(ops.map((o) => 'op ' + o.id));
  };
  const snap = () => ({ r: runIds(), o: opIds(), n: [O.runs.list().length, O.op.list().length] });
  for (const kind of ['procedure', 'rule', 'binding']) {
    const ids = (kinds[kind] || []).sort();
    let ok = 0, tried = 0;
    for (const id of ids) {
      if (ok >= 3 || tried >= 25) break;
      const p = O.prog.get(id);
      if (!p || !p.active || p.active.text === null || p.active.text === undefined) continue;
      tried++;
      const vis = kind === 'binding' ? null : termsP.find((t) => O.prog.list(t).some((x) => x.id === id));
      if (kind !== 'binding' && !vis) continue;
      const text = p.active.text + '\n';
      const before = snap();
      const r = kind === 'binding' ? O.tablet.saveVia(id, text, { control: O.tablet.controlOf(id) }) : O.consoles.save(id, text, vis);
      const afterSave = snap();
      if (r && r.ok) ok++;
      // Note: the immediate Save must add no run or op and keep both counts equal.
      if (JSON.stringify(afterSave.n) !== JSON.stringify(before.n) || afterSave.r.size !== before.r.size && [...afterSave.r].some((x) => !before.r.has(x))) fails.push(kind + ' ' + id + ': Save changed the run/op list');
      O.advance(0.5, 2);
      const afterTwo = snap();
      const newTwo = [...afterTwo.r, ...afterTwo.o].filter((x) => !before.r.has(x) && !before.o.has(x));
      O.advance(3, 40);
      const afterSec = snap();
      const newSec = [...afterSec.r, ...afterSec.o].filter((x) => !before.r.has(x) && !before.o.has(x));
      const tag = kind + ' ' + id + ' ' + (r && r.ok ? 'saved r' + r.rev : 'refused');
      const bg = newSec.length ? ' new-after-3s ' + newSec.length + ' (' + [...new Set(O.runs.list().filter((x) => newSec.includes('run:' + x.id) || newSec.includes(x.id)).map((x) => x.program))].join(',') + ')' : '';
      report.push(tag + ' runs ' + before.n[0] + '->' + afterTwo.n[0] + '->' + afterSec.n[0] + ' ops ' + before.n[1] + '->' + afterTwo.n[1] + '->' + afterSec.n[1] + bg);
      if (newTwo.length) fails.push(tag + ': new run/op within 2 plant ticks: ' + newTwo.join(', '));
      const att = mine(id, before);
      if (att.length) fails.push(tag + ': saved program started work within 3 s: ' + att.join(', '));
    }
    if (ok < 1) fails.push(kind + ': no successful Save found (fixture broken)');
    report.push(kind + ': ' + ok + ' successful Save(s) of ' + tried + ' tried');
  }
  return { fails, report };
}

(async () => {
  const name = mutantArg(process.argv);
  if (name) checkName(name, KNOWN);
  const edits = name === 'unlisted-callsite'
    ? [['87w-ops-work.js', 'const finished = O.op.finished(o);', "const finished = O.op.finished(o); O.prog.run('x', null, {});"]]
    : [];
  const fails = [];
  const texts = loadTexts(edits);
  const sites = scanTexts(texts);
  if (!sites.length) fails.push('static scan found no call sites (scan broken)');
  const staticBad = judgeSites(sites);
  for (const b of staticBad) fails.push('STATIC ' + b);
  if (!name) for (const s of sites) console.log('SITE ' + s.file + ':' + s.line + ' ' + s.fn + ' ' + s.callee);
  if (name === 'unlisted-callsite') {
    judge(name, fails, fails[0]);
    return;
  }
  if (name === 'save-starts-run') {
    const d = await dynamicCheck(true);
    judge(name, d.fails, d.fails[0]);
    return;
  }
  // Note: plain run: the static scan and the headless proof both must pass.
  const d = await dynamicCheck(false);
  for (const r of d.report) console.log('DYN ' + r);
  for (const f of fails) console.log('FAIL ' + f);
  for (const f of d.fails) console.log('FAIL ' + f);
  const all = fails.concat(d.fails);
  console.log(all.length ? 'RED ' + all.length + ' failed propert' + (all.length === 1 ? 'y' : 'ies') : 'GREEN save never dispatches (' + sites.length + ' forbidden site(s), all allowlisted; ' + d.report.length + ' report rows)');
  process.exit(all.length ? 1 : 0);
})().catch((e) => { require('./lib/mutate.cjs').broken('check', e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e); });
