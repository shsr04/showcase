#!/usr/bin/env node
'use strict';
// Note: scripted route walk driver: one headless page per connection of scripts/lib/destinations.cjs, walked with W/A/S/D and look input only (no teleport, door forcing, state patch or time jump).
// Note: evidence class is Route walked only for the agent that executed it (E-045); reading or syntax-checking this file is Source inspected.
// Usage: node scripts/guided-route-walk.cjs [--list] [--only id,id] [--realtime]
//   --list      print the legs and whether each has waypoints; runs no browser, exit 0
//   --only      walk only the named connection ids (also --only=id,id)
//   --realtime  sleep to the wall clock (clock realtime); the default is frame-stepped (clock frame-stepped)
// Attention: the static origin of scripts/lib/browser.cjs (GUIDED_FAST_ORIGIN) must already run; this driver starts no server.
// Attention: a leg without waypoints prints NO-WAYPOINTS, counts as NOT walked and makes the run exit 1.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const evidence = require('./lib/evidence.cjs');

const ARGS = process.argv.slice(2);
const LIST = ARGS.includes('--list');
const REAL = ARGS.includes('--realtime');
const CLOCK = REAL ? 'realtime' : 'frame-stepped';

let D = null, loadErr = null;
// Note: the module may be missing while parallel work is in progress; the driver then reports it instead of crashing.
try { D = require('./lib/destinations.cjs'); } catch (e) { loadErr = e; }
// Note: destinations.cjs exports its legs as CONNECTIONS; the walk reads D.connections and falls back to that name.
const conns = D ? (D.connections || D.CONNECTIONS || []) : [];

const legId = (c) => c.id || (c.from + '>' + c.to);
// Note: waypoints are optional on the module; a missing function, a throw or an empty list all mean the leg is not walked.
function waypointsOf(c) {
  try {
    const w = D && typeof D.waypoints === 'function' ? D.waypoints(c) : null;
    return Array.isArray(w) && w.length ? w : null;
  } catch (e) { return null; }
}
function onlyIds() {
  const i = ARGS.indexOf('--only');
  if (i >= 0 && ARGS[i + 1]) return ARGS[i + 1].split(',');
  const e = ARGS.find((a) => a.startsWith('--only='));
  return e ? e.slice(7).split(',') : null;
}
function selected() {
  const only = onlyIds();
  return only ? conns.filter((c) => only.includes(legId(c))) : conns;
}
// Note: the marker hash covers this driver and the destinations data, so a changed leg list gives a new marker.
function scriptSha() {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(__filename));
  const dp = path.join(__dirname, 'lib', 'destinations.cjs');
  if (fs.existsSync(dp)) h.update(fs.readFileSync(dp));
  return h.digest('hex');
}

if (!D) {
  console.log('NO-DESTINATIONS scripts/lib/destinations.cjs not loadable: ' + ((loadErr && (loadErr.code || loadErr.message)) || 'missing'));
  process.exit(1);
}

if (LIST) {
  for (const c of selected()) {
    const id = legId(c);
    console.log('LEG ' + id + ' ' + c.from + ' -> ' + c.to + ' waypoints=' + (waypointsOf(c) ? 'yes' : 'no'));
    if (!waypointsOf(c)) console.log('NO-WAYPOINTS ' + id);
  }
  process.exit(0);
}

async function run() {
  const legs = selected();
  if (!legs.length) { console.log('NO-LEGS no connection matches --only'); process.exit(1); }
  const B = require('./lib/browser.cjs');
  const walkLib = require('./lib/walk.cjs');
  const mode = { pace: CLOCK, accept: false, fixtures: [] };
  const dirs = evidence.dirs(mode);
  const stamp = evidence.stamp();
  const logFile = path.join(dirs.evidence, 'route-walk-' + stamp + '.log');
  const rowsFile = path.join(dirs.evidence, 'route-walk-' + stamp + '.jsonl');
  const sink = evidence.sink(logFile, (l) => console.log(l));
  sink.start(evidence.header(mode, 'node scripts/guided-route-walk.cjs ' + ARGS.join(' ')));
  let fails = 0;
  const record = (row) => { fs.appendFileSync(rowsFile, JSON.stringify(row) + '\n'); };

  const browser = await B.launch();
  try {
    for (const c of legs) {
      const id = legId(c);
      const wps = waypointsOf(c);
      if (!wps) {
        sink.log('NO-WAYPOINTS ' + id);
        fails++;
        record({ leg: id, ok: false, walked: false, stalls: null, falls: null, jumps: null, gameSec: null, clock: CLOCK });
        continue;
      }
      let pg = null;
      try {
        pg = await B.openPage(browser, {});
        await B.setPace(pg.page, REAL ? 'realtime' : 'unpaced');
        await walkLib.install(pg.page);
        const r = await walkLib.walk(pg.page, wps, {});
        const ok = !!r.ok;
        if (!ok) fails++;
        sink.log('WALK', id, JSON.stringify(walkLib.brief(r)));
        record({ leg: id, ok, walked: true, stalls: r.stalls.length, falls: r.falls.length, jumps: r.jumps.length, gameSec: r.gameSec, clock: CLOCK });
      } catch (e) {
        fails++;
        const msg = String((e && e.message) || e).slice(0, 300);
        sink.log('WALK-ERROR', id, msg);
        record({ leg: id, ok: false, walked: false, stalls: null, falls: null, jumps: null, gameSec: null, clock: CLOCK, error: msg });
      } finally {
        if (pg) await B.closePage(pg);
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }

  // Note: the marker is stored in the matrix results file next to the candidate hash; per-leg ok lives in the jsonl rows and the exit code.
  const marker = { driver: 'guided-route-walk', clock: CLOCK, script: scriptSha() };
  evidence.saveResults(evidence.candidateHash(), [], { walk: marker });
  console.log('WALK-MARKER ' + JSON.stringify(marker));
  process.exitCode = fails ? 1 : 0;
}

run().catch((e) => { console.error('WALK-ERROR ' + (e && e.message ? e.message : e)); process.exit(1); });
