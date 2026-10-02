#!/usr/bin/env node
// Note: RC17-regress-1: every `.installer(` call outside 82-ops-lang.js must be guarded in the same statement, so a boot without 82-ops-lang never throws.
// Note: Evidence class: Source inspected (static scan).
// Note: Exit 0 = all guarded, 1 = unguarded site(s) or mutant killed.
// Note: mutants (`--mutant=<name>` or `--mutate=<name>`) edit a copy of the product tree and must make the scan fail.
const fs = require('node:fs');
const path = require('node:path');
const { SRC, withMutantDir, runMutant } = require('./lib/mutate.cjs');

const OWNER = '82-ops-lang.js';
const GUARD = /typeof\s+[\w$.]+\.installer\s*===?\s*['"]function['"]/;

// Note: a guard must sit on the same line as the call and precede it.
function scan(dir) {
  const bad = [];
  let sites = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js') && x !== OWNER).sort()) {
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      const call = line.search(/\.installer\(/);
      if (call < 0) return;
      sites++;
      const g = line.search(GUARD);
      if (g < 0 || g > call) bad.push(f + ':' + (i + 1) + ': ' + line.trim().slice(0, 140));
    });
  }
  return { sites, bad };
}

const arg = process.argv.find((a) => /^--mutat(e|ion|)=|^--mutant=/.test(a));
const mutant = arg ? arg.slice(arg.indexOf('=') + 1) : null;
const G = (obj) => "if (" + obj + " && typeof " + obj + ".installer === 'function') ";
const MUTANTS = {
  // Note: unguard removes one guard in a copy; the scan must then fail.
  unguard: [['89a-ops-belts.js', G('O.prog') + 'O.prog.installer(installPrograms);', 'O.prog.installer(installPrograms);']],
  'unguard-content': [['86-ops-content.js', "if (O.prog && typeof O.prog.installer === 'function') O.prog.installer(content.installRoutines); else", 'O.prog.installer(content.installRoutines); else']],
  'guard-after-call': [['87-ops-ui.js', G('OPS.prog') + 'OPS.prog.installer(installPanelPrograms);', 'OPS.prog.installer(installPanelPrograms) && typeof OPS.prog.installer === \'function\';']],
};

(async () => {
  if (mutant) {
    await runMutant(mutant, Object.keys(MUTANTS), () => withMutantDir({ edits: MUTANTS[mutant], prefix: 'installer-guard' }, async (dir) => {
      const r = scan(dir);
      return { failed: r.bad.length, detail: r.bad.join(' | ') };
    }));
    return;
  }
  const r = scan(SRC);
  for (const b of r.bad) console.log('UNGUARDED ' + b);
  console.log(r.sites + ' installer call site(s) outside ' + OWNER + ', ' + r.bad.length + ' unguarded');
  if (!r.sites) { console.log('FAIL no call sites found (scan broken)'); process.exit(1); }
  process.exit(r.bad.length ? 1 : 0);
})();
