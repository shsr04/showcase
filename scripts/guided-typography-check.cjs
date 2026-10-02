'use strict';
// Note: G20 typography ratchet (static): every CSS literal and inline style of the terminal sources must use the token vocabulary in lib/typography-rules.cjs ALLOWED.
// Note: usage: node scripts/guided-typography-check.cjs [--src=<js dir>] [--mutate=<name> | --self-test [--expect-clean]] [--json] [--list]; env TYPO_MUTANT=<name> equals --mutate.
// Note: --mutate follows the mutant contract (lib/mutate.cjs): exit 1 + MUTANT-KILLED only when a new finding of the mutant's own kind appears, crash or unknown name exit 2, survivor exit 3.
const path = require('node:path');
const T = require('./lib/typography-rules.cjs');
const M = require('./lib/mutate.cjs');

const argv = process.argv.slice(2);
const opt = (n) => { const a = argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : null; };
const src = path.resolve(opt('src') || path.join(__dirname, '../public/endurance/js'));
const mutant = opt('mutate') || process.env.TYPO_MUTANT || null;
const json = argv.includes('--json');

const fmt = (f) => `[${f.kind}] ${f.file}${f.line ? ':' + f.line : ''} ${f.msg}`;
const summary = (c) => `${c.files} files, ${c.cssLiterals} CSS literals, ${c.rules} rules (${c.exemptRules} exempt C&W), ${c.inlineStyles} inline styles; families ${c.families.length} [${c.families.join(' | ')}], sizes ${c.sizes.length} [${c.sizes.join(' | ')}], weights ${c.weights.length} [${c.weights.join(' | ')}], colours ${c.colours.length} [${c.colours.join(' | ')}]`;
// Note: a failure key ignores line numbers so a mutant's inserted text does not make every later failure look new.
const key = (f) => f.kind + '|' + f.file + '|' + f.msg;
const fresh = (base, mut) => {
  const left = new Map();
  for (const f of base) left.set(key(f), (left.get(key(f)) || 0) + 1);
  return mut.filter((f) => { const n = left.get(key(f)) || 0; if (n) { left.set(key(f), n - 1); return false; } return true; });
};
const applyMutant = (files, base, name) => {
  const m = T.mutate(files, name);
  const got = fresh(base.fails, T.evaluate(m.files).fails);
  const own = got.filter((f) => f.kind === T.MUTANTS[name].kind);
  return { name, kind: T.MUTANTS[name].kind, where: m.where, caught: own.length > 0, own, other: got.filter((f) => f.kind !== T.MUTANTS[name].kind) };
};

const files = T.load(src);
const base = T.evaluate(files);

if (argv.includes('--list')) { console.log(Object.entries(T.MUTANTS).map(([n, m]) => n + ' -> ' + m.kind).join('\n')); process.exit(0); }

if (argv.includes('--self-test')) {
  const rows = Object.keys(T.MUTANTS).map((n) => { try { return applyMutant(files, base, n); } catch (e) { return { name: n, kind: T.MUTANTS[n].kind, caught: false, err: e.message, own: [], other: [] }; } });
  console.log(`guided-typography-check self-test on ${src}`);
  console.log(`baseline: ${base.fails.length ? 'FAIL (' + base.fails.length + ' findings)' : 'PASS'}; ${summary(base.counts)}`);
  for (const r of rows) console.log(`  ${r.caught ? 'CAUGHT  ' : 'SURVIVED'} ${r.name.padEnd(13)} ${r.kind.padEnd(9)} ${r.err ? 'error: ' + r.err : (r.own[0] ? fmt(r.own[0]) : 'no new ' + r.kind + ' finding') + ' @ ' + r.where}`);
  const bad = rows.filter((r) => !r.caught);
  const cleanOk = !argv.includes('--expect-clean') || !base.fails.length;
  console.log(`${rows.length - bad.length}/${rows.length} mutants caught${cleanOk ? '' : '; baseline is not clean (--expect-clean)'}`);
  process.exit(bad.length || !cleanOk ? 1 : 0);
}

if (mutant) {
  M.runMutant(mutant, Object.keys(T.MUTANTS), async () => {
    const r = applyMutant(files, base, mutant);
    return { failed: r.own.length, detail: r.own.map(fmt).join(' ; ') + ' @ ' + r.where };
  });
  return;
}

if (json) console.log(JSON.stringify({ ok: !base.fails.length, counts: base.counts, fails: base.fails }, null, 1));
if (base.fails.length) {
  const byKind = {};
  for (const f of base.fails) byKind[f.kind] = (byKind[f.kind] || 0) + 1;
  console.error(`guided-typography-check FAILED: ${base.fails.length} findings (${Object.entries(byKind).map(([k, n]) => k + ' ' + n).join(', ')})`);
  for (const f of base.fails) console.error(' - ' + fmt(f));
  console.error('census: ' + summary(base.counts));
  process.exit(1);
}
if (!json) console.log('guided-typography-check OK: ' + summary(base.counts));
