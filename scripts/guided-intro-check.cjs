#!/usr/bin/env node
'use strict';
// Note: G22.1 / C-001: the intro cutscene ends at the real fresh-start spawn and names its place from the registries; compares the intro place with the spawn pose.
// Note: evidence class Simulation verified (headless geometry + real 70-ui intro functions), not a rendered flight and not a fresh-player result.
// Usage: node scripts/guided-intro-check.cjs [--mutate=NAME]   (exit 1 on any failure; a mutant must exit 1 with MUTANT-KILLED)
// Note: mutants: literal-room (intro room is a string), literal-sector, end-elsewhere (intro ends at another place), above-elsewhere (descent starts far from the spawn), caption-literal (a place name in the 70-ui source).
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./lib/geometry.cjs');
const { killed, survived, broken, checkName } = require('./lib/mutate.cjs');

const MUTATE = ((process.argv.find((x) => x.startsWith('--mutate=')) || '').slice(9)) || null;
const MUTANTS = ['literal-room', 'literal-sector', 'end-elsewhere', 'above-elsewhere', 'caption-literal'];
if (MUTATE) checkName(MUTATE, MUTANTS);
const JS = path.join(__dirname, '../public/endurance/js');

const PATCH = {
  'literal-room': [['70-ui.js', 'room = H.zone.label(feet, zone);', "room = 'Ring Deck';"]],
  'literal-sector': [['70-ui.js', 'const sector = lift ? lift.sector : Math.floor(chunk / (C.N_CHUNKS / C.N_SPOKES));', 'const sector = 2;']],
  'end-elsewhere': [['70-ui.js', 'P.eyeInterpolated(1, intro.end);', "v3.copy(intro.end, H.places.get('quarters').pos);"]],
  'above-elsewhere': [['70-ui.js', 'const above = geo.cyl(cy.theta - 12 / C.R_FLOOR,', 'const above = geo.cyl(cy.theta - 400 / C.R_FLOOR,']],
  'caption-literal': [['70-ui.js', "a.textContent = intro.info.place;", "a.textContent = 'Sleeping cabin C-09';"]],
}[MUTATE] || [];

const fails = [];
const need = (cond, msg) => { if (!cond) fails.push(msg); };

(async () => {
  let w;
  try {
    w = load({ extra: ['70-ui.js'], patch: PATCH });
    const H0 = w.H;
    for (const m of H0.modules.filter((q) => !q.headless && ['structure', 'ring'].includes(q.name))) await m.init({ gl: null, Q: H0.Q, progress() {}, headless: true });
  } catch (e) { if (MUTATE) broken(MUTATE, e); throw e; }
  const H = w.H, C = H.C, R = C.R_FLOOR;

  // Note: the spawn place id is read from the fresh-start code (99-main placeStart), not repeated here.
  const main = fs.readFileSync(path.join(JS, '99-main.js'), 'utf8');
  const m = /const want = forceFresh \? '([\w-]+)'/.exec(main);
  need(!!m, 'placeStart: fresh-start spawn id not found in 99-main.js');
  const spawnId = m ? m[1] : 'home-cabin';
  const spawn = H.places.get(spawnId);
  need(!!spawn, 'spawn place ' + spawnId + ' is not in the place registry');
  if (!spawn) return finish();
  H.player.teleport(spawn.pos, spawn.look);

  // Note: expectations come straight from the registries at the spawn pose; the intro must say the same.
  const room = H.zone.label(spawn.pos, H.zone.at(spawn.pos));
  const lift = C.LEVEL_LIFTS.find((l) => l.room === room);
  const th = H.geo.theta(spawn.pos), chunk = Math.floor((th + C.CHUNK_DTHETA / 2) / C.CHUNK_DTHETA) % C.N_CHUNKS;
  const sector = lift ? lift.sector : Math.floor(chunk / (C.N_CHUNKS / C.N_SPOKES));
  const f = w.H.ui.introFlight(32);
  need(f.info.placeId === spawnId, 'intro place id ' + f.info.placeId + ' != spawn ' + spawnId);
  need(f.info.place === spawn.label, 'intro place "' + f.info.place + '" != registry label "' + spawn.label + '"');
  need(f.info.room === room, 'intro room "' + f.info.room + '" != zone registry room "' + room + '"');
  need(f.info.sector === sector, 'intro sector ' + f.info.sector + ' != spawn sector ' + sector);
  need(f.info.sectorName === C.SEGMENT_PROGRAMS[sector], 'intro sector name "' + f.info.sectorName + '" is not the sector table entry');
  // Note: G22.1 acceptance anchors: the real fresh start is cabin C-09 in Haven A.
  need(/C-09/.test(spawn.label) && /Haven A/.test(room), 'spawn is not cabin C-09 in Haven A: "' + spawn.label + '" / "' + room + '"');

  // Note: camera: the flight ends on the player's real spawn eye and its descent starts in the spawn's own sector.
  const eye = [0, 0, 0];
  H.player.eyeInterpolated(1, eye);
  const dE = Math.hypot(f.end[0] - eye[0], f.end[1] - eye[1], f.end[2] - eye[2]);
  need(dE < 0.05, 'intro end ' + dE.toFixed(2) + ' m from the spawn eye');
  const last = f.eyes[f.eyes.length - 1];
  need(Math.hypot(last[0] - eye[0], last[1] - eye[1], last[2] - eye[2]) < 0.5, 'flight does not arrive at the spawn eye');
  const wrapD = (d) => { const L = 2 * Math.PI * R; return ((((d + L / 2) % L) + L) % L) - L / 2; };
  const aboveS = H.geo.theta(f.above) * R, eyeS = H.geo.theta(eye) * R;
  need(Math.abs(wrapD(aboveS - eyeS)) < 40, 'descent starts ' + Math.abs(wrapD(aboveS - eyeS)).toFixed(0) + ' m along the ring from the spawn');

  // Note: source rule: 70-ui holds no place name; names come from the registries (zone, places, level lifts, sector table, destinations).
  const ui = fs.readFileSync(path.join(JS, '70-ui.js'), 'utf8').replace(/\/\/.*$/gm, '');
  const names = new Set([...H.places.list().map((q) => q.label), ...C.LEVEL_LIFTS.map((l) => l.room), ...C.SEGMENT_PROGRAMS]);
  const patched = PATCH.length ? PATCH[0][2] : '';
  const src = ui + '\n' + patched;
  for (const n of names) if (n && src.includes("'" + n + "'")) need(false, '70-ui.js holds the place name literal "' + n + '"');
  for (const lit of ['Ring Deck', 'sleeping cabin', 'Sleeping cabin', 'Haven A', 'Home Core']) if (src.includes(lit)) need(false, '70-ui.js holds a place literal "' + lit + '"');
  finish();

  function finish() {
    if (MUTATE) { if (fails.length) killed(MUTATE, fails[0]); survived(MUTATE, 'no failure'); }
    if (fails.length) { for (const x of fails) console.log('FAIL ' + x); process.exit(1); }
    console.log('PASS intro-check: spawn ' + spawnId + ' = "' + spawn.label + '" (' + room + ', sector ' + (sector + 1) + '); intro names the same, ends on the spawn eye, descends in its sector');
    process.exit(0);
  }
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
