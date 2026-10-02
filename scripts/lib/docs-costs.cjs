'use strict';
// Note: F-docs-7 logic (README cost cells equal the runner manifest costs), moved out of guided-docs-check.cjs; pure functions over two texts.
// Note: README cost cell grammar (README-endurance.md, "Cost column"): `about N s` = the entry named like the script (guided-X-check.cjs -> X); more entries `; <entry-id> about N s`; a trailing `(note)` is free text; `unmeasured` only for files without manifest entries.
// Note: The routes mode table maps `(none)` -> routes and `m` -> routes-m; its mode words must equal the manifest args.

// Note: a mutant entry may cost at most MUT_FLOOR s or MUT_FACTOR times the dearest non-mutant entry of its script; the README states no mutant cost, so this bound is the only comparison (rm17-K5).
const MUT_FLOOR = 60, MUT_FACTOR = 3;
const ENTRY_RE = /^\s*\{ id: '([^']+)', file: '([^']+)'([^\n]*)\}/gm;
const primaryOf = (file) => file.replace(/^guided-/, '').replace(/-check\.cjs$/, '');
const argsOf = (raw) => { const m = /args: \[([^\]]*)\]/.exec(raw); return m ? [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]) : []; };
// Note: the cost cell is the cell before the last one; i and j are the separator offsets so a cell can be replaced in place.
const cellsOf = (line) => { const s = line.replace(/\s*\|\s*$/, ''); const j = s.lastIndexOf(' | '), i = s.lastIndexOf(' | ', j - 1); return { first: s.slice(1, s.indexOf(' | ', 1)).trim(), cost: s.slice(i + 3, j).trim(), i, j, s }; };

const costOf = (readmeText, runnerText) => {
  const out = { entries: [], idLines: 0, parseErrors: [], readme: {}, dupes: [], mismatches: [], phantom: [], missing: [], modeArgs: [], mutantCosts: [] };
  // Note: manifest entries are keyed by entry id; args, env and mutant entries are all parsed (no regex lookahead that drops them).
  out.idLines = (runnerText.match(/^\s*\{ id: '/gm) || []).length;
  for (const m of runnerText.matchAll(ENTRY_RE)) {
    const c = /cost: ([\d.]+|null)/.exec(m[3]);
    out.entries.push({ id: m[1], file: m[2], raw: m[3], args: argsOf(m[3]), cost: c && c[1] !== 'null' ? Number(c[1]) : null, costRaw: c ? c[1] : undefined, mutant: /expect: 'fail'/.test(m[3]) });
  }
  const byId = new Map(out.entries.map((e) => [e.id, e]));
  const filesInManifest = new Set(out.entries.map((e) => e.file));
  // Note: the same entry may be timed twice (routes row and mode table) only with the same number.
  const add = (id, v, where) => { if (id in out.readme && out.readme[id] !== v) out.dupes.push(id + ' (' + where + '): ' + out.readme[id] + ' vs ' + v); out.readme[id] = v; };
  const parseCell = (cell, primary, where) => {
    if (/^unmeasured\b/.test(cell)) return primary === null ? [] : (out.parseErrors.push(where + ': "unmeasured" but the file has manifest entries'), []);
    const toks = cell.replace(/ \([^)]*\)/g, '').split('; '), res = []; // Note: free-text notes in parentheses are dropped before the split
    for (let i = 0; i < toks.length; i++) {
      const m = (i === 0 ? /^()(?:about|under) ([\d.]+) s(?: \([^)]*\))?$/ : /^`?([a-z0-9-]+)`? (?:about|under) ([\d.]+) s(?: \([^)]*\))?$/).exec(toks[i].trim());
      if (!m) { out.parseErrors.push(where + ': cannot parse "' + toks[i].trim().slice(0, 60) + '"'); continue; }
      const id = i === 0 ? primary : m[1];
      if (i === 0 && id === null) { out.parseErrors.push(where + ': a timing for a file without manifest entry'); continue; }
      res.push([id, Number(m[2])]);
    }
    return res;
  };
  let inModes = false;
  for (const line of readmeText.split('\n')) {
    if (/^#{2,4} /.test(line)) inModes = /^### `guided-routes-check\.cjs` modes/.test(line);
    if (inModes && /^\| (?:\(none\)|`[^`]+`|<leg-name>) \|/.test(line) && !/^\| `<leg-name>`/.test(line)) {
      const { first, cost } = cellsOf(line);
      if (/^`?<leg-name>`?$/.test(first)) continue;
      const id = first === '(none)' ? 'routes' : 'routes-' + first.replace(/`/g, '').replace(/ /g, '-');
      // Note: rm17-K6 mode words equal the manifest args of the entry they time (the hyphen spelling `speed22-interlock` is not a mode word).
      const e = byId.get(id), words = first === '(none)' ? [] : first.replace(/`/g, '').split(' ');
      if (e && e.args.join(' ') !== words.join(' ')) out.modeArgs.push(first + ': args [' + e.args.join(' ') + ']');
      for (const [i2, v] of parseCell(cost, id, 'mode table row ' + first)) add(i2, v, 'mode table');
      continue;
    }
    const r = /^\| `(guided-[^`]+\.cjs)` \|/.exec(line);
    if (!r) continue;
    const file = r[1], { cost } = cellsOf(line);
    const primary = filesInManifest.has(file) ? primaryOf(file) : null;
    if (primary !== null && !(byId.has(primary) && byId.get(primary).file === file)) { out.parseErrors.push(file + ': no manifest entry "' + primary + '" for the first timing'); continue; }
    for (const [i2, v] of parseCell(cost, primary, file)) add(i2, v, file);
  }
  for (const [id, v] of Object.entries(out.readme)) {
    if (!byId.has(id)) out.phantom.push(id);
    else if (byId.get(id).cost !== v) out.mismatches.push([id, 'manifest ' + byId.get(id).cost, 'README ' + v]);
  }
  // Note: every non-mutant manifest entry (default, args, env, opt-in) needs a README timing; single-mutant entries (expect fail) are optional.
  for (const e of out.entries) if (!e.mutant && !(e.id in out.readme)) out.missing.push(e.id);
  for (const e of out.entries) {
    if (!e.mutant) continue;
    const top = Math.max(0, ...out.entries.filter((x) => x.file === e.file && !x.mutant).map((x) => x.cost || 0));
    if (e.cost === null || e.cost > Math.max(MUT_FLOOR, MUT_FACTOR * top)) out.mutantCosts.push(e.id + ' cost ' + e.costRaw);
  }
  return out;
};
const findings = (o) => o.parseErrors.length + o.dupes.length + o.mismatches.length + o.phantom.length + o.missing.length + o.modeArgs.length + o.mutantCosts.length + (o.idLines === o.entries.length ? 0 : 1);

// Note: a self-mutant edit returns null when its anchor is absent, so the caller fails the mutant instead of letting it become a no-op.
const editCell = (text, start, fn) => {
  const lines = text.split('\n'), k = lines.findIndex((l) => l.startsWith(start));
  if (k < 0) return null;
  const c = cellsOf(lines[k]), next = fn(c.cost);
  if (next === c.cost) return null;
  lines[k] = c.s.slice(0, c.i + 3) + next + c.s.slice(c.j) + ' |';
  return lines.join('\n');
};
const editRow = (text, file, fn) => editCell(text, '| `' + file + '` |', fn);
const editMode = (text, mode, fn) => editCell(text, '| `' + mode + '` |', fn);
const bump = (cost, id) => cost.replace(id ? new RegExp('(' + id + ' (?:about|under) )([\\d.]+)( s)') : /((?:about|under) )([\d.]+)( s)/, (m, p, n, q) => p + (Number(n) + 1000) + q);
const editLine = (runnerText, id, fn) => {
  const re = new RegExp("^\\s*\\{ id: '" + id + "',[^\\n]*\\}", 'm'), m = re.exec(runnerText);
  if (!m) return null;
  const next = fn(m[0]);
  return next === m[0] ? null : runnerText.slice(0, m.index) + next + runnerText.slice(m.index + m[0].length);
};
const addBefore = (runnerText, line) => { const m = /^\s*\{ id: '/m.exec(runnerText); return m ? runnerText.slice(0, m.index) + line + '\n' + runnerText.slice(m.index) : null; };

// Note: returns [name, cond, detail] rows for the caller's `ok`; every self-mutant cell and entry is picked from the parsed manifest and table, never typed in.
const check = (readme, runner) => {
  const rows = [];
  const real = costOf(readme, runner);
  rows.push(['F-docs-7: the manifest (' + real.entries.length + ' entries by id) and the README timings (' + Object.keys(real.readme).length + ' entries) were both parsed, every manifest id line matched', real.entries.length >= 100 && Object.keys(real.readme).length >= 50 && real.idLines === real.entries.length, [real.idLines, real.entries.length]]);
  rows.push(['F-docs-7: every README cost cell parses (no free-text cost)', real.parseErrors.length === 0, real.parseErrors]);
  rows.push(['F-docs-7: no entry id has two different README timings', real.dupes.length === 0, real.dupes]);
  rows.push(['F-docs-7: no README timing names an unknown manifest entry id', real.phantom.length === 0, real.phantom]);
  rows.push(['F-docs-7: every non-mutant manifest entry (args and opt-in included) has a README timing', real.missing.length === 0, real.missing]);
  rows.push(['F-docs-7: every README timing equals the manifest cost of the same entry id', real.mismatches.length === 0, real.mismatches]);
  rows.push(['F-docs-7: every routes mode word list equals the manifest args of its entry', real.modeArgs.length === 0, real.modeArgs]);
  rows.push(['F-docs-7: every mutant entry cost is a number within the bound (max(' + MUT_FLOOR + ', ' + MUT_FACTOR + ' x the dearest non-mutant entry of its script)); mutant costs are not compared with the README', real.mutantCosts.length === 0, real.mutantCosts]);
  // Note: self-mutants edit the real texts in memory; each must add exactly one more finding than the real tree has, or none for the negative control; an absent anchor fails the mutant.
  const base = findings(real);
  const withReadme = (t) => (t === null ? null : findings(costOf(t, runner)));
  const withRunner = (t) => (t === null ? null : findings(costOf(readme, t)));
  const mut = (name, n, ctl) => rows.push(['F-docs-7 mutant: ' + name, n !== null && (ctl ? n === base : n >= base + 1), n === null ? 'anchor missing: the edit would be a no-op' : [n, base]]);
  const fileOf = (e) => e.file;
  const hasTiming = (e) => e.id in real.readme && !e.mutant;
  const prim = (e) => primaryOf(e.file) === e.id;
  const plain = real.entries.find((e) => hasTiming(e) && prim(e) && !/args:|env:/.test(e.raw));
  const withArgs = real.entries.find((e) => hasTiming(e) && prim(e) && /args:/.test(e.raw));
  const second = real.entries.find((e) => hasTiming(e) && !prim(e) && real.entries.some((x) => x.file === e.file && prim(x)));
  const aMutant = real.entries.find((e) => e.mutant);
  const aMode = real.entries.find((e) => e.file === 'guided-routes-check.cjs' && e.args.length === 1 && !e.mutant && !/env:/.test(e.raw) && e.id === 'routes-' + e.args[0]);
  mut('README drift on a plain default entry (' + (plain && plain.id) + ')', plain && withReadme(editRow(readme, fileOf(plain), (c) => bump(c, null))));
  mut('README drift on an args entry (' + (withArgs && withArgs.id) + ')', withArgs && withReadme(editRow(readme, fileOf(withArgs), (c) => bump(c, null))));
  mut('README drift on a second entry of a row (' + (second && second.id) + ')', second && withReadme(editRow(readme, fileOf(second), (c) => bump(c, second.id))));
  mut('README drift in the routes mode table (' + (aMode && aMode.id) + ')', aMode && withReadme(editMode(readme, aMode.args[0], (c) => bump(c, null))));
  mut('a mode word list that differs from the manifest args (hyphen spelling of a two-word mode)', (() => { const two = real.entries.find((e) => e.file === 'guided-routes-check.cjs' && e.args.length === 2 && !e.mutant && !/env:/.test(e.raw) && e.id === 'routes-' + e.args.join('-') && readme.includes('| `' + e.args.join(' ') + '` |')); if (!two) return null; const t = readme.replace('| `' + two.args.join(' ') + '` |', '| `' + two.args.join('-') + '` |'); return t === readme ? null : withReadme(t); })());
  mut('a manifest cost edited on an args entry (' + (withArgs && withArgs.id) + ')', withArgs && withRunner(editLine(runner, withArgs.id, (l) => l.replace(/cost: [\d.]+/, 'cost: 999'))));
  mut('a mutant entry cost far above its script (' + (aMutant && aMutant.id) + ')', aMutant && withRunner(editLine(runner, aMutant.id, (l) => l.replace(/cost: [\d.]+/, 'cost: 999'))));
  mut('a README row removed (missing timings)', withArgs && withReadme(readme.split('\n').some((l) => l.startsWith('| `' + withArgs.file + '` |')) ? readme.split('\n').filter((l) => !l.startsWith('| `' + withArgs.file + '` |')).join('\n') : null));
  mut('a README cost cell turned into free text (' + (plain && plain.file) + ')', plain && withReadme(editRow(readme, plain.file, () => 'see below')));
  mut('a non-mutant manifest entry without README timing', plain && withRunner(addBefore(runner, "  { id: 'zz-extra', file: '" + plain.file + "', args: ['--extra'], cost: 5, cls: 'x' },")));
  mut('a README timing for an unknown entry id', plain && withReadme(editRow(readme, plain.file, (c) => c + '; ' + plain.id + '-ghost about 3 s')));
  mut('negative control: an added mutant-only manifest row with another cost changes nothing (keyed by id, last row does not win)', plain && withRunner(addBefore(runner, "  { id: 'zz-" + plain.id + "-mutant', file: '" + plain.file + "', args: ['--mutate=x'], expect: 'fail', cost: 50, cls: 'x' },")), true);
  return rows;
};

module.exports = { costOf, findings, check, MUT_FLOOR, MUT_FACTOR };
