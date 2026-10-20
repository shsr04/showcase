#!/usr/bin/env node
'use strict';
// Note: static lint of the walk path: no teleport, door forcing, state write or time jump in the walk files, and the route walk driver records its clock and marker.
// Note: evidence class Source inspected (reads three files, runs no browser, under 2 s); it proves the walk path has no forbidden input, not that any walk passes.
// Usage: node scripts/guided-walk-script-lint-check.cjs [--mutate=NAME | --mutate=__list__]
const fs = require('node:fs');
const path = require('node:path');
const { checkName, judge, mutantArg } = require('./lib/mutate.cjs');

const ROOT = path.join(__dirname, '..');
const DRIVER = path.join(__dirname, 'guided-route-walk.cjs');
const WALK = path.join(__dirname, 'lib', 'walk.cjs');
const SCRIPT = path.join(__dirname, 'lib', 'walk-script.json');

// Note: each mutant edits the in-memory text of one scanned file; the file on disk is never touched.
const MUTANTS = {
  'inject-teleport': (t) => { t[DRIVER] += '\nwindow.__halcyon.teleport({});\n'; },
  'inject-forcedoor': (t) => { t[WALK] += '\nforceDoor(1);\n'; },
  'inject-state-write': (t) => { t[WALK] += '\nH.ops.clock.t = 0;\n'; },
  'drop-clock': (t) => { t[DRIVER] = t[DRIVER].replace(/\bclock(\s*:)/g, 'pace$1'); },
  'drop-marker': (t) => { t[DRIVER] = t[DRIVER].replace(/WALK-MARKER/g, 'WALK-NOTE'); },
  'walk-without-waypoints-ok': (t) => { t[DRIVER] = t[DRIVER].replace(/(NO-WAYPOINTS[\s\S]{0,400}?ok:\s*)false/, '$1true'); },
  // Note: a forbidden call after a same-line block comment must still be found, so a naive comment strip would be killed here.
  'comment-hides-nothing': (t) => { t[WALK] += '\nconst safe = 1; /* harmless */ H.player.pos.set(0, 0, 0);\n'; },
};
const KNOWN = Object.keys(MUTANTS);

// Note: forbidden tokens of the walk path; each rule is token based, so a longer identifier does not match by accident.
const RULES = [
  [/\bteleport\b/, 'teleport'],
  [/\bplaceStart\b/, 'placeStart'],
  [/\bforceDoor\b/, 'forceDoor'],
  [/\bopenDoor\s*\(/, 'openDoor('],
  [/\bsetPlant\b/, 'setPlant'],
  [/\.jump\s*\(/, '.jump('],
  [/\badvanceTime\b/, 'advanceTime'],
  [/H\.player\.pos\s*=[^=]/, 'H.player.pos ='],
  [/H\.player\.pos\.set\b/, 'H.player.pos.set'],
  [/\bops\.persist\b/, 'ops.persist'],
  [/\blocalStorage\.setItem\b/, 'localStorage.setItem'],
  // Note: an evaluate(...) string that assigns H.ops state is caught here too, because string literals stay in the scanned code.
  [/H\.ops\.[A-Za-z_.]*\s*=[^=]/, 'H.ops.<field> ='],
];

// Note: returns one string per source line with comments blanked out; strings are kept because page code runs inside them.
function stripComments(text) {
  const out = [];
  let line = '', i = 0, block = false, quote = null;
  const n = text.length;
  while (i < n) {
    const c = text[i], d = text[i + 1];
    if (c === '\n') { out.push(line); line = ''; i++; if (quote === "'" || quote === '"') quote = null; continue; }
    if (block) {
      if (c === '*' && d === '/') { block = false; line += '  '; i += 2; } else { line += ' '; i++; }
      continue;
    }
    if (quote) {
      line += c;
      if (c === '\\' && d !== undefined && d !== '\n') { line += d; i += 2; continue; }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '/' && d === '*') { block = true; line += '  '; i += 2; continue; }
    if (c === '/' && d === '/') { while (i < n && text[i] !== '\n') { line += ' '; i++; } continue; }
    if (c === "'" || c === '"' || c === '`') quote = c;
    line += c;
    i++;
  }
  out.push(line);
  return out;
}

function load() {
  const t = {};
  for (const f of [DRIVER, WALK]) t[f] = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  if (fs.existsSync(SCRIPT)) t[SCRIPT] = fs.readFileSync(SCRIPT, 'utf8');
  return t;
}

function scan(texts) {
  const found = [];
  for (const [file, text] of Object.entries(texts)) {
    stripComments(text).forEach((code, i) => {
      for (const [re, token] of RULES) if (re.test(code)) found.push('FAIL ' + path.relative(ROOT, file) + ':' + (i + 1) + ' forbidden ' + token);
    });
  }
  return found;
}

// Note: the driver must record its clock, emit WALK-MARKER and never report a leg ok when its waypoints are missing.
function contract(texts) {
  const out = [];
  const src = texts[DRIVER] || '';
  if (!src) return ['FAIL ' + path.relative(ROOT, DRIVER) + ' missing'];
  const code = stripComments(src).join('\n');
  const rel = path.relative(ROOT, DRIVER);
  if (!/\bclock\s*:/.test(code)) out.push('FAIL ' + rel + ' does not record clock');
  if (!/WALK-MARKER/.test(code)) out.push('FAIL ' + rel + ' does not emit WALK-MARKER');
  if (!/NO-WAYPOINTS[\s\S]{0,400}?ok:\s*false/.test(code)) out.push('FAIL ' + rel + ' may report a leg ok without waypoints (NO-WAYPOINTS missing)');
  return out;
}

const argv = process.argv;
const mutant = mutantArg(argv);
if (argv.some((a) => a.startsWith('--mutate='))) checkName(mutant, KNOWN);

const texts = load();
if (mutant) MUTANTS[mutant](texts);
const problems = scan(texts).concat(contract(texts));

if (mutant) judge(mutant, problems, problems[0]);
if (problems.length) {
  for (const p of problems) console.log(p);
  process.exit(1);
}
console.log('walk script lint passed');
process.exit(0);
