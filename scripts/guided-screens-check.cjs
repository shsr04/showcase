#!/usr/bin/env node
'use strict';
// Note: G22.2 / C-023 / C-024: every screen (registered quad) is bound through the layout registry to a live source with source/time/quality; no bare emissive screen box stands in the ring.
// Note: evidence class Simulation verified (headless geometry with the real 30-ring, 35-props and 36-screens), not a rendered still.
// Usage: node scripts/guided-screens-check.cjs [--with-ring-patch] [--mutate=NAME]   (exit 1 on failure; a mutant must exit 1 with MUTANT-KILLED)
//   --with-ring-patch  applies the C-09 patch text (RING_PATCH) in memory; GREEN proof before the owner of 30-ring.js has applied it
// Note: mutants: no-source (a layout without a binding), unregistered-box (a bare pattern-45 box), cabin-unbound (the C-09 screen shows another layout), bad-quality (a source without quality).
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./lib/geometry.cjs');
const { killed, survived, broken, checkName } = require('./lib/mutate.cjs');

const argv = process.argv.slice(2);
const MUTATE = ((argv.find((x) => x.startsWith('--mutate=')) || '').slice(9)) || null;
const WITH_PATCH = argv.includes('--with-ring-patch') || !!MUTATE;
const MUTANTS = ['no-source', 'unregistered-box', 'cabin-unbound', 'bad-quality'];
if (MUTATE) checkName(MUTATE, MUTANTS);
const JS = path.join(__dirname, '../public/endurance/js');
const QUALITY = new Set(['good', 'stale', 'none', 'model', 'simulated']);
// Note: pattern-45 boxes still allowed: the kit-less screen() fallback and the holo table cylinder (a projection, not a screen).
const ALLOWED_P45 = 2;

const OLD = "mt(mb, 0x9fd8ff, 0.2, 0, 0.3, 45); bx(mb, U(oc - 1.9), 6.5, 0.02, 0.8, 1.2, 1.9, FR);";
const RING_PATCH = "if (KIT) kitAdd('monitorWall', U(oc - 1.9) + 0.06, 6.5, 1.55, 't+', { w: 1.6, h: 0.7, area: 'haven', layout: layoutIdx('haven', 'cabin') }, FR);";
const patches = [];
// Note: the in-memory ring patch applies only while 30-ring.js still holds the old C-09 box (decals applied it in source, Thread 021).
if (WITH_PATCH && fs.readFileSync(path.join(JS, '30-ring.js'), 'utf8').includes(OLD)) patches.push(['30-ring.js', OLD, RING_PATCH]);
if (MUTATE === 'unregistered-box') patches.push(['30-ring.js', RING_PATCH, RING_PATCH + " mt(mb, 0x9fd8ff, 0.2, 0, 0.3, 45); bx(mb, U(oc - 1.5), 6.5, 0.02, 0.8, 1.2, 1.9, FR);"]);
if (MUTATE === 'cabin-unbound') patches.push(['30-ring.js', "layoutIdx('haven', 'cabin')", "layoutIdx('haven', 'dose')"]);
if (MUTATE === 'no-source') patches.push(['36-screens.js', "'haven/cabin': 'records.haven_a'", "'haven/x': 'records.haven_a'"]);
if (MUTATE === 'bad-quality') patches.push(['36-screens.js', "'sim.instrument': { read: () => safeRead('sim.instrument', () => ok('instrument simulation', { quality: 'simulated' })) }", "'sim.instrument': { read: () => safeRead('sim.instrument', () => ok('instrument simulation', { quality: undefined })) }"]);

const fails = [];
const need = (c, m) => { if (!c) fails.push(m); };

(async () => {
  let w;
  try {
    w = load({ patch: patches });
    for (const m of w.H.modules.filter((q) => !q.headless && ['structure', 'ring'].includes(q.name))) await m.init({ gl: null, Q: w.H.Q, progress() {}, headless: true });
  } catch (e) { if (MUTATE) broken(MUTATE, e); throw e; }
  const H = w.H, S = H.screens;
  let layouts = 0;
  for (const a of S.AREAS) for (const l of S.layouts(a)) {
    layouts++;
    const r = S.sourceOf(a, l.name);
    need(r.id && r.source, a + '/' + l.name + ' has no registered data source');
    need(QUALITY.has(r.quality), a + '/' + l.name + ' source "' + r.id + '" has no valid quality (' + r.quality + ')');
    need(r.t !== null && r.t !== undefined && Number.isFinite(Number(r.t)), a + '/' + l.name + ' source "' + r.id + '" has no time');
  }
  const quads = S.list();
  for (const q of quads) need(q.src && S.SOURCES().includes(q.src), 'placed screen ' + q.id + ' (' + q.area + '/' + q.name + ') resolves to no source');
  need(quads.length > 0, 'no placed screens');
  // Note: the C-09 cabin screen: a registered haven/cabin quad within 3 m of the spawn eye.
  const spawn = H.places.get('home-cabin');
  const near = quads.filter((q) => q.area === 'haven' && q.name === 'cabin' && Math.hypot(q.pos[0] - spawn.pos[0], q.pos[1] - spawn.pos[1], q.pos[2] - spawn.pos[2]) < 3.5);
  need(near.length === 1, 'cabin C-09 has ' + near.length + ' registered cabin screens (want 1)');
  // Note: no bare emissive screen box (pattern 45) beyond the allowed sites.
  const ring = fs.readFileSync(path.join(JS, '30-ring.js'), 'utf8');
  let txt = ring.replace(/\/\/.*$/gm, '');
  for (const p of patches) if (p[0] === '30-ring.js') txt = txt.replace(p[1], () => p[2]);
  const p45 = (txt.match(/, 45\)/g) || []).length;
  need(p45 <= ALLOWED_P45, 'pattern-45 emissive boxes in 30-ring.js: ' + p45 + ' (allowed ' + ALLOWED_P45 + '): a screen that is not an H.screens quad');
  if (MUTATE) { if (fails.length) killed(MUTATE, fails[0]); survived(MUTATE, 'no failure'); }
  if (fails.length) { for (const x of fails.slice(0, 20)) console.log('FAIL ' + x); process.exit(1); }
  console.log('PASS screens-check: ' + layouts + ' layouts bound, ' + quads.length + ' placed screens resolve to a source, C-09 cabin screen registered, pattern-45 boxes ' + p45);
  process.exit(0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
