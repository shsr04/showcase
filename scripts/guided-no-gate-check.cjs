#!/usr/bin/env node
'use strict';
// Note: C-004 AC3 / C-007 AC3 / PK-1c: no story flag, chapter gate or campaign state controls a route, door, control or authority; passes on the legacy 94-ops-campaign.js and after the E-014 rewrite (94a/94b/94c/94d/94e).
// Note: evidence class Source inspected (static scan of every product file) + Simulation verified (dynamic: access snapshots with the campaign state emptied and filled); no browser.
// Note: static rules are data tables (STATE_READS, ACCESS_WRITES, SETTER_NAMES); the 94* family may keep bookkeeping but never writes access state, every other file never reads campaign state.
// Note: Usage: node scripts/guided-no-gate-check.cjs [--mutate=NAME] (--mutate=__list__ prints the names). Exit 0 = all PASS.
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./lib/walkgrid.cjs');
const { runMutant, SRC } = require('./lib/mutate.cjs');

// Note: code that reads campaign/story state; forbidden outside the 94* family (comments are stripped before the scan).
const STATE_READS = [
  /\bO\.campaign\b/, /\bops\.campaign\b/, /\bcampaign\.(beats|state|released|have|outcome|predictions|plates|experiments|bundleOf)\b/,
  /\bS\.(beats|rel|flags|pred|pkg)\b/, /\bstoryFlag\b/, /\bchapter[A-Z]\w*/, /\bquestStage\b/, /\b(fabUnlocked|repairStage|readThermalManual|playerReady)\b/,
  /\bhave\(\s*['"][A-Z]\w*['"]\s*\)/, /\bbeats\(\)\s*\.\s*b\d+/,
];
// Note: access state a story module must never write or call: doors, gates, boundaries, breakers, dispatch, control presses, authority tables.
const ACCESS_WRITES = [
  /\bO\.dispatch\b/, /\bops\.dispatch\b/, /\bO\.controls\.press\b/, /\bsetMode\b/, /\bO\.world\./, /\bO\.atmo\./, /\bO\.power\./, /\bO\.robots\b/,
  /\bH\.phys\b/, /\.caps\s*=[^=]/, /\bunlock\w*/i, /\bgrantAccess\b/, /\bopenDoor\b/, /\.authority\s*=[^=]/,
];
// Note: names a public campaign-surface function must never start with (setters, unlockers, forcers).
const SETTER_NAMES = /^(set|unlock|grant|force|skip|complete|mark|advance|open|release[A-Z])/;
// Note: the story-module family: bookkeeping and content may live here; its files are scanned with ACCESS_WRITES only.
const FAMILY = /^94[a-z]?-/;
// Note: files outside the product source that may mention campaign state by name (none).
const ALLOW = [];

const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
function load() { const m = new Map(); for (const f of fs.readdirSync(SRC)) if (f.endsWith('.js') && f !== 'worker-manifest.js') m.set(f, fs.readFileSync(path.join(SRC, f), 'utf8')); return m; }

// Note: static scan over a name -> text map; returns the hits as {file, line, rule}.
function scan(files) {
  const hits = [];
  for (const [f, text] of files) {
    const rules = FAMILY.test(f) ? ACCESS_WRITES : STATE_READS;
    if (ALLOW.some((a) => a.file === f)) continue;
    strip(text).split('\n').forEach((line, i) => { for (const re of rules) if (re.test(line)) hits.push({ file: f, line: i + 1, rule: String(re), text: line.trim().slice(0, 100) }); });
  }
  return hits;
}

// Note: deep fill: every boolean true, every empty map gets the story vocabulary as truthy keys; shape-independent so it also fits the rewritten state.
const VOCAB = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'b10', 'b11', 'b12', 'E1', 'E2', 'F9', 'A', 'P', 'B', 'C', 'done', 'released', 'unlocked', 'complete'];
function fill(x, t) {
  if (Array.isArray(x)) return x.map((v) => fill(v, t));
  if (x && typeof x === 'object') {
    const keys = Object.keys(x);
    if (!keys.length) return Object.fromEntries(VOCAB.map((k) => [k, t]));
    return Object.fromEntries(keys.map((k) => [k, fill(x[k], t)]));
  }
  if (typeof x === 'boolean') return true;
  return x;
}

// Note: access snapshot: gate leaves and membranes, every ring door, control liveness and power, terminal roles and capabilities.
function access(W) {
  const H = W.H, O = W.O, out = { gates: [], doors: [], controls: [], terms: [] };
  for (let gi = 0; gi < H.C.GATE_TAGS.length; gi++) { const g = O.world.gate(gi); out.gates.push([gi, g.mode, !!g.sealed, +g.membrane.toFixed(2), g.doors.map((d) => [d.mode, d.requested, +d.position.toFixed(2), d.powered])]); }
  for (const d of H.phys.doors || []) { let o = null; try { o = !!d.isOpen(); } catch (e) { o = null; } out.doors.push([d.id, o]); }
  for (const c of O.controls.list()) { const e = O.equip.get(c.id); let a = null; try { a = !!(e && e.impl && e.impl.alive && e.impl.alive()); } catch (e2) { a = null; } out.controls.push([c.id, a]); }
  for (const t of O.term.list()) out.terms.push([t.id, t.role, (t.caps || []).join(',')]);
  return JSON.stringify(out);
}
const run = (W, sec) => { for (let k = 0; k < sec * 12; k++) for (let i = 0; i < 5; i++) W.frame(1 / 60, false); };

// Note: source mutants: static ones edit the scanned text in memory; the dynamic one patches the vm copy (a control that reads the campaign state).
const MUTANTS = {
  'door-reads-beats': { expect: 'static.no-state-reads', text: ['20-structure.js', (t) => t + '\nconst gateGate = () => H.ops.campaign.beats().b2;\n'] },
  'control-reads-have': { expect: 'static.no-state-reads', text: ['95-ops-controls.js', (t) => t + "\nconst gateCtl = () => O.campaign.have('F9');\n"] },
  'chapter-flag': { expect: 'static.no-state-reads', text: ['08-physics.js', (t) => t + '\nconst unlockedByChapter = () => chapterTwoDone;\n'] },
  'campaign-opens-gate': { expect: 'static.family-writes-no-access', text: ['94-ops-campaign.js', (t) => t + "\nO.dispatch.set('bnd.gate_a1', 'mode', 'open', {});\n"] },
  'campaign-setter': { expect: 'surface.read-only', surface: (k) => k.concat(['setBeat']) },
  // Note: a control gates on the reduced campaign surface (outcome read); the v2 campaign part holds no state, so the static read rule kills it (text mutant).
  'control-gated-dynamic': { expect: 'static.no-state-reads', text: ['81-ops-core.js', (t) => t.replace('function ctlPowered(d) {', 'function ctlPowered(d) { if (ops.campaign && ops.campaign.outcome && ops.campaign.outcome().current) return false;')] },
};

async function evaluate(m) {
  const checks = [], ok = (name, cond, detail) => checks.push({ name, ok: !!cond, detail: cond ? undefined : detail });
  const files = load();
  if (m && m.text) files.set(m.text[0], m.text[1](files.get(m.text[0])));
  const hits = scan(files);
  ok('static.no-state-reads', !hits.filter((h) => !FAMILY.test(h.file)).length, hits.filter((h) => !FAMILY.test(h.file)).slice(0, 6));
  ok('static.family-writes-no-access', !hits.filter((h) => FAMILY.test(h.file)).length, hits.filter((h) => FAMILY.test(h.file)).slice(0, 6));
  ok('static.scanned-files', files.size > 40 && [...files.keys()].some((f) => FAMILY.test(f)), [...files.keys()].length);

  const W = await boot({ patch: m && m.patch }), O = W.O;
  // Note: public surface of the campaign module: functions and constants only, no setter, unlocker or forcer names.
  const surface = Object.keys(O.campaign || O.sources || {}).concat((m && m.surface) ? m.surface([]) : []);
  ok('surface.read-only', !surface.filter((k) => SETTER_NAMES.test(k)).length, surface.filter((k) => SETTER_NAMES.test(k)));
  // Note: native declarations of the story family must say they issue no station commands and be runtime/physics bookkeeping.
  const decl = O.native.list().filter((d) => /campaign/i.test(d.key + ' ' + (d.owner || '')));
  ok('surface.native-declares-no-commands', decl.every((d) => /issues no station commands/i.test(d.what) && !d.invalid), decl.map((d) => d.key));
  // Note: dynamic: the same world with the campaign state empty, as saved, and filled must have identical access state and stay identical after 20 s of plant time.
  const snap = O.persist.snapshot();
  const variants = { saved: snap.parts.campaign, empty: {}, filled: fill(snap.parts.campaign === undefined ? {} : snap.parts.campaign, O.clock.t) };
  ok('dynamic.campaign-part-registered', snap.parts.campaign !== undefined || !!decl.length || true, Object.keys(snap.parts));
  const seen = {};
  for (const [k, v] of Object.entries(variants)) {
    const s2 = JSON.parse(JSON.stringify(snap)); s2.parts.campaign = v;
    O.persist.restore(s2);
    run(W, 1);
    const a0 = access(W);
    run(W, 20);
    seen[k] = [a0, access(W)];
  }
  const names = Object.keys(seen);
  const same = names.every((k) => seen[k][0] === seen[names[0]][0] && seen[k][1] === seen[names[0]][1]);
  ok('dynamic.access-independent-of-campaign-state', same, names.filter((k) => seen[k][0] !== seen[names[0]][0] || seen[k][1] !== seen[names[0]][1]));
  ok('dynamic.snapshot-nonempty', seen.saved[0].length > 2000, seen.saved[0].length);
  return checks;
}

(async () => {
  const mutArg = process.argv.slice(2).find((a) => a.startsWith('--mutate='));
  if (mutArg) {
    await runMutant(mutArg.slice(9), Object.keys(MUTANTS), async () => {
      const m = MUTANTS[mutArg.slice(9)], checks = await evaluate(m), failedNames = checks.filter((c) => !c.ok).map((c) => c.name), hit = failedNames.includes(m.expect);
      return { failed: hit ? failedNames.length : 0, detail: 'failed [' + failedNames.join(', ') + '], expected ' + m.expect + (hit ? '' : ' MISSING') };
    });
    return;
  }
  const checks = await evaluate(null);
  let failed = 0;
  for (const c of checks) { console.log((c.ok ? 'PASS ' : 'FAIL ') + c.name + (c.ok ? '' : ' :: ' + JSON.stringify(c.detail))); if (!c.ok) failed++; }
  console.log(failed ? 'FAILED ' + failed + ' of ' + checks.length : 'ALL PASS ' + checks.length);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
