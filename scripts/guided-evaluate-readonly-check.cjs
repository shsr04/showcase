#!/usr/bin/env node
'use strict';
// Note: evaluation is read-only: a static scan of the functions reachable from each evaluate (94b analysis, 94c evidence, 94 campaign) plus a headless paired run with and without evaluate calls.
// Note: Evidence class: Source inspected (static scan) and Simulation verified (headless boot; every evidence label evaluated in one world, none in the other).
// Note: Exit 0 = GREEN, 1 = RED or mutant killed, 2 = mutant error, 3 = mutant survived.
// Note: usage: node scripts/guided-evaluate-readonly-check.cjs [--mutate=NAME | --mutate=__list__]
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SRC, checkName, judge, mutantArg } = require('./lib/mutate.cjs');

const KNOWN = ['evaluate-sets-release'];
const FILES = ['94b-ops-analysis.js', '94c-ops-evidence.js', '94-ops-campaign.js'];
const ROOT = 'run.fixture.evaluate';
// Note: a write to a release or prediction store: assignment, compound assignment, increment, delete or Object.assign into it.
const WRITE = /\bS\.(?:rel|pred)\b(?:\.[\w$]+|\[[^\]]*\])*\s*(?:(?<![=!<>])[+\-*\/]?=(?!=)|\+\+|--)/;
const DELETE = /\b(?:delete\s+S\.(?:rel|pred)\b|Object\.assign\(\s*S\.(?:rel|pred)\b)/;
// Note: an alias of the store (const r = S.rel) lets a later write escape the pattern above, so the alias itself is flagged.
const ALIAS = /=\s*S\.(?:rel|pred)\b(?![.\w$[])/;

// Note: definitions in the campaign file: function declarations (brace body) and single-line arrows.
function definitions(text) {
  const defs = new Map();
  const lines = text.split('\n');
  for (let i = 0; i < text.length;) {
    const m = /function\s+([\w$]+)\s*\(/g; m.lastIndex = i;
    const f = m.exec(text);
    if (!f) break;
    const open = text.indexOf('{', f.index + f[0].length);
    let depth = 0, end = open;
    for (let k = open; k < text.length; k++) {
      if (text[k] === '{') depth++;
      else if (text[k] === '}') { depth--; if (depth === 0) { end = k; break; } }
    }
    if (!defs.has(f[1])) defs.set(f[1], text.slice(f.index, end + 1));
    i = f.index + f[0].length;
  }
  for (const line of lines) {
    const a = /(?:const|let)\s+([\w$]+)\s*=\s*\([^)]*\)\s*=>(.*)$/.exec(line);
    if (a && !defs.has(a[1])) defs.set(a[1], line);
  }
  return defs;
}

// Note: functions reachable from evaluate by name (transitively), evaluate itself included.
function reachable(defs, start) {
  const seen = new Set([start]), queue = [start];
  while (queue.length) {
    const body = defs.get(queue.shift()) || '';
    for (const m of body.matchAll(/([\w$]+)\s*\(/g)) {
      const n = m[1];
      if (defs.has(n) && !seen.has(n)) { seen.add(n); queue.push(n); }
    }
  }
  return seen;
}

// Note: static part: every write, delete or alias of S.rel / S.pred inside a function reachable from an evaluate is a finding; at least one evaluate must exist.
function staticFindings(texts) {
  const fails = [], scope = [];
  for (const [file, text] of texts) {
    const defs = definitions(text);
    if (!defs.has('evaluate')) continue;
    for (const fn of [...reachable(defs, 'evaluate')].sort()) {
      scope.push(file + ':' + fn);
      (defs.get(fn) || '').split('\n').forEach((line) => {
        if (/^\s*\/\//.test(line)) return;
        const hit = WRITE.test(line) ? 'write' : DELETE.test(line) ? 'delete' : ALIAS.test(line) ? 'alias' : null;
        if (hit) fails.push(file + ' ' + fn + ' ' + hit + ': ' + line.trim().slice(0, 150));
      });
    }
  }
  if (!scope.length) fails.push('no evaluate found in ' + FILES.join(', '));
  return { fails, scope };
}

const sha = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

// Note: one headless world; with evaluation every evidence label is evaluated before and after the clock advances.
async function world(withEval, mutant) {
  const { boot } = require('./lib/walkgrid.cjs');
  const W = await boot();
  const O = W.O;
  const names = () => { let l = []; try { l = O.evidence && O.evidence.labels ? O.evidence.labels() : []; } catch (e) { l = []; } return l.map((x) => (x && typeof x === 'object' ? x.label : x)).filter(Boolean); };
  const evalAll = () => { let n = 0; for (const l of names()) { O.evidence.evaluate(l); n++; } try { O.evidence.conclusions(); O.evidence.view(); } catch (e) { /* Note: view reads only. */ } return n; };
  let evaluated = 0;
  if (withEval) evaluated += evalAll();
  O.advance(3, 40);
  if (withEval) evaluated += evalAll();
  if (withEval && mutant) {
    // Note: MUTANT evaluate-sets-release: after evaluate has run, the harness writes a release record (a flag that gates later content) into the world.
    O.records.add({ id: 'records.mutant.release', type: 'LOG', title: 'release flag', category: 'log', location: 'mutant', readAt: [], provenance: { source: 'mutant', t: O.clock.t, note: '' }, copies: [{ store: 'store.ops_servers', t: O.clock.t, ok: true }], data: { text: 'released' } });
  }
  // Note: the hash skips only the run identity part, which holds a wall-clock creation time that differs between boots.
  const snapNow = O.persist.snapshot();
  const { run, ...parts } = snapNow.parts;
  return { hash: sha({ clock: snapNow.clock, rng: snapNow.rng, seq: snapNow.seq, parts }), parts: Object.keys(parts).filter((k) => JSON.stringify(parts[k]) !== undefined), records: O.records.list().map((r) => r.id + '\u0001' + JSON.stringify(r)).sort(), evaluated, labels: names().length, snap: parts };
}

// Note: dynamic part: the same world with and without evaluate calls must be identical in every persisted part and every record.
async function dynamicFindings(mutant) {
  const A = await world(true, mutant);
  const B = await world(false, false);
  const fails = [];
  if (!A.labels || !A.evaluated) fails.push('evaluate not reached: labels ' + A.labels + ', evaluations ' + A.evaluated + ' (fixture broken)');
  for (const k of Object.keys(B.snap)) if (JSON.stringify(A.snap[k]) !== JSON.stringify(B.snap[k])) fails.push('persisted part changed by evaluate: ' + k + ' ' + JSON.stringify(A.snap[k]).slice(0, 100) + ' vs ' + JSON.stringify(B.snap[k]).slice(0, 100));
  const extra = A.records.filter((r) => !B.records.includes(r));
  const lost = B.records.filter((r) => !A.records.includes(r));
  for (const r of extra) fails.push('record changed by evaluate: ' + r.split('\u0001')[0]);
  if (lost.length) fails.push('records removed by evaluate: ' + lost.map((r) => r.split('\u0001')[0]).join(', '));
  if (A.hash !== B.hash && !fails.length) fails.push('plant hash differs with evaluate');
  return { fails, report: ['labels ' + A.labels + ', evaluations ' + A.evaluated, 'records with evaluate ' + A.records.length + ', without ' + B.records.length, 'hash ' + A.hash + ' vs ' + B.hash] };
}

(async () => {
  const name = mutantArg(process.argv);
  if (name) checkName(name, KNOWN);
  if (name === 'evaluate-sets-release') {
    const d = await dynamicFindings(true);
    judge(name, d.fails, d.fails[0]);
    return;
  }
  const s = staticFindings(FILES.map((f) => [f, fs.readFileSync(path.join(SRC, f), 'utf8')]));
  console.log('SCOPE ' + s.scope.join(', '));
  for (const f of s.fails) console.log('STATIC ' + f);
  const d = await dynamicFindings(false);
  for (const r of d.report) console.log('DYN ' + r);
  for (const f of d.fails) console.log('DYN-FAIL ' + f);
  const all = s.fails.length + d.fails.length;
  console.log(s.fails.length ? 'STATIC RED ' + s.fails.length + ' write site(s) reachable from evaluate' : 'STATIC GREEN no release or prediction write reachable from evaluate');
  console.log(d.fails.length ? 'DYN RED ' + d.fails.length : 'DYN GREEN evaluate left every persisted part and record unchanged');
  console.log(all ? 'RED' : 'GREEN');
  process.exit(all ? 1 : 0);
})().catch((e) => { require('./lib/mutate.cjs').broken('check', e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e); });
