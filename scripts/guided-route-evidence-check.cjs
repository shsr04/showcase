#!/usr/bin/env node
'use strict';
// Note: C-004 PK-1b: validates the per-connection route evidence (spec F2 last paragraph): anchors, door ids, walkway/lift edges, total normal-speed time, slowest door/lift wait, no teleport.
// Note: evidence class Source inspected (data rules); the records themselves come from scripts/guided-routes-check.cjs --out FILE (Simulation verified + geometric, not a browser walk).
// Note: Usage: node scripts/guided-route-evidence-check.cjs [--file EVIDENCE.json] [--require all|ID,ID] [--mutate=NAME] (--mutate=__list__ prints the names). Without --file a well-formed fixture built from the register is checked, so coverage and rules are proven without a walk.
const fs = require('node:fs');
const D = require('./lib/destinations.cjs');
const { runMutant } = require('./lib/mutate.cjs');

const MAX_MPS = 2.5;
// Note: open records are allowed only for the connection modes listed here, with a stated reason (never silent).
const OPEN_MODES = ['spoke-lift'];

// Note: well-formed record for a connection: the shape routes-check writes, with plausible numbers (length m / 2.4 m/s plus waits).
function fixture(c) {
  const lift = c.mode === 'lift-down' || c.mode === 'lift-up';
  if (c.mode === 'spoke-lift') return { id: c.id, name: c.name, status: 'walked', reason: null, anchors: [c.from, c.to], doors: ['ring-door-1'], edges: [{ kind: 'walkway', m: 166, sec: 70 }, { kind: 'spoke-lift', ringKey: 'spokeA', dir: c.back ? 'down' : 'up', waitSec: 3, rideSec: 96 }], lengthM: 166, totalSec: 190, slowestWaitSec: 3, lift: { ringKey: 'spokeA', dir: c.back ? 'down' : 'up', waitSec: 3, rideSec: 96 }, teleports: 0 };
  return { id: c.id, name: c.name, status: 'walked', reason: null, anchors: [c.from, c.to], doors: ['ring-door-1'], edges: [{ kind: 'walkway', m: 240, sec: 100 }].concat(lift ? [{ kind: 'lift', waitSec: 12, rideSec: 9 }] : []), lengthM: 240, totalSec: 100 + (lift ? 21 : 0), slowestWaitSec: lift ? 12 : 0.5, lift: lift ? { waitSec: 12, rideSec: 9 } : null, teleports: 0 };
}

function validate(records, require, wpFn) {
  const checks = [], ok = (name, cond, detail) => checks.push({ name, ok: !!cond, detail: cond ? undefined : detail });
  const byId = new Map(records.map((r) => [r.id, r])), conns = new Map(D.CONNECTIONS.map((c) => [c.id, c]));
  ok('evidence.ids-are-connections', records.every((r) => conns.has(r.id)), records.filter((r) => !conns.has(r.id)).map((r) => r.id));
  const need = require === 'all' ? D.evidenceIds() : (require || []);
  ok('evidence.every-required-connection-has-a-record', need.every((id) => byId.has(id)), need.filter((id) => !byId.has(id)));
  const bad = { open: [], anchors: [], time: [], wait: [], tele: [], edges: [], lift: [] };
  for (const r of records) {
    const c = conns.get(r.id) || {};
    if (r.status === 'open') { if (!OPEN_MODES.includes(c.mode) || !r.reason) bad.open.push(r.id); continue; }
    if (r.status !== 'walked') { bad.open.push(r.id + ':' + r.status); continue; }
    if (!Array.isArray(r.anchors) || r.anchors.length < 2 || !Array.isArray(r.doors)) bad.anchors.push(r.id);
    if (!(r.totalSec > 0) || r.totalSec < r.lengthM / MAX_MPS) bad.time.push({ id: r.id, totalSec: r.totalSec, lengthM: r.lengthM });
    if (typeof r.slowestWaitSec !== 'number' || !(r.slowestWaitSec >= 0)) bad.wait.push(r.id);
    if (r.teleports !== 0 || /teleport|jump|advance/i.test(String(r.clock || ''))) bad.tele.push(r.id);
    if (!Array.isArray(r.edges) || !r.edges.length) bad.edges.push(r.id);
    if (c.mode === 'lift-down' || c.mode === 'lift-up') { if (!r.lift || !(r.lift.waitSec > 0) || !(r.lift.rideSec > 0) || !r.edges.some((e) => e.kind === 'lift') || !(r.slowestWaitSec >= r.lift.waitSec)) bad.lift.push(r.id); }
  }
  // Note: a walked Garden leg must carry the real cab ride (spoke-lift edge, ride of 60 s or more) and a Garden anchor end.
  const badSpoke = records.filter((r) => (conns.get(r.id) || {}).mode === 'spoke-lift' && r.status === 'walked' && !(Array.isArray(r.edges) && r.edges.some((e) => e.kind === 'spoke-lift' && e.rideSec >= 60) && r.lift && r.lift.rideSec >= 60)).map((r) => r.id);
  ok('evidence.spoke-walked-has-real-ride', !badSpoke.length, badSpoke);
  ok('evidence.open-only-with-reason-and-listed-mode', !bad.open.length, bad.open);
  ok('evidence.anchors-and-door-ids', !bad.anchors.length, bad.anchors);
  ok('evidence.time-above-straight-line-bound', !bad.time.length, bad.time);
  ok('evidence.slowest-wait-present', !bad.wait.length, bad.wait);
  ok('evidence.no-teleport', !bad.tele.length, bad.tele);
  ok('evidence.edges-present', !bad.edges.length, bad.edges);
  ok('evidence.lift-wait-and-ride-recorded', !bad.lift.length, bad.lift);
  // Note: every plain walk connection (no lift, no spoke, no ACK press) has route anchors for the browser walk driver; the others report NO-WAYPOINTS on purpose.
  const wpOf = wpFn || D.waypoints, noWp = D.CONNECTIONS.filter((c) => !c.mode && !c.ack && !wpOf(c)).map((c) => c.id);
  ok('evidence.walk-connections-have-waypoints', !noWp.length, noWp);
  ok('evidence.waypoints-are-ring-points', D.CONNECTIONS.filter((c) => !c.mode && !c.ack).every((c) => { const w = wpOf(c) || []; return w.every((q) => Number.isFinite(q.s) && Number.isFinite(q.y)); }), 'non-finite waypoint');
  return checks;
}

const MUTANTS = {
  'teleport': { expect: 'evidence.no-teleport', mut: (rs) => { rs[3].teleports = 1; } },
  'time-too-short': { expect: 'evidence.time-above-straight-line-bound', mut: (rs) => { rs[2].totalSec = 1; rs[2].lengthM = 500; } },
  'missing-wait': { expect: 'evidence.slowest-wait-present', mut: (rs) => { delete rs[1].slowestWaitSec; } },
  'lift-wait-zero': { expect: 'evidence.lift-wait-and-ride-recorded', mut: (rs) => { const r = rs.find((x) => x.lift && /^lift-/.test(String((D.CONNECTIONS.find((c) => c.id === x.id) || {}).mode))); r.lift.waitSec = 0; } },
  'missing-connection': { expect: 'evidence.every-required-connection-has-a-record', mut: (rs) => { rs.pop(); } },
  'waypoints-stale': { expect: 'evidence.walk-connections-have-waypoints', wp: (c) => (c.id === 'ops-thermal' ? null : D.waypoints(c)) },
  'garden-walked-without-ride': { expect: 'evidence.spoke-walked-has-real-ride', mut: (rs) => { const r = rs.find((x) => x.id === 'ops-garden'); r.edges = r.edges.filter((e) => e.kind !== 'spoke-lift'); r.lift = null; } },
  'teleport-in-ride': { expect: 'evidence.no-teleport', mut: (rs) => { rs.find((x) => x.id === 'garden-ops').teleports = 1; } },
  'silent-open': { expect: 'evidence.open-only-with-reason-and-listed-mode', mut: (rs) => { const r = rs.find((x) => x.status === 'open') || rs[0]; r.status = 'open'; r.reason = null; } },
};

(async () => {
  const argv = process.argv.slice(2), arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const mutArg = argv.find((a) => a.startsWith('--mutate='));
  if (mutArg) {
    await runMutant(mutArg.slice(9), Object.keys(MUTANTS), async () => {
      const m = MUTANTS[mutArg.slice(9)], rs = D.CONNECTIONS.map(fixture);
      if (m.mut) m.mut(rs);
      const failedNames = validate(rs, 'all', m.wp).filter((c) => !c.ok).map((c) => c.name), hit = failedNames.includes(m.expect);
      return { failed: hit ? failedNames.length : 0, detail: 'failed [' + failedNames.join(', ') + '], expected ' + m.expect + (hit ? '' : ' MISSING') };
    });
    return;
  }
  const file = arg('--file'), req = arg('--require');
  const records = file ? JSON.parse(fs.readFileSync(file, 'utf8')).connections : D.CONNECTIONS.map(fixture);
  const checks = validate(records, file ? (req === 'all' ? 'all' : req ? req.split(',') : records.map((r) => r.id)) : 'all');
  // Note: the walk driver must be able to produce every connection: each is a generated leg or a mode connection.
  const legIds = D.legs().map((l) => l.id).concat(D.CONNECTIONS.filter((c) => c.mode).map((c) => c.id));
  checks.push({ name: 'evidence.every-connection-has-a-driver', ok: D.evidenceIds().every((id) => legIds.includes(id)), detail: D.evidenceIds().filter((id) => !legIds.includes(id)) });
  let failed = 0;
  for (const c of checks) { console.log((c.ok ? 'PASS ' : 'FAIL ') + c.name + (c.ok ? '' : ' :: ' + JSON.stringify(c.detail))); if (!c.ok) failed++; }
  console.log('INFO records ' + records.length + (file ? ' from ' + file : ' (fixture)'));
  console.log(failed ? 'FAILED ' + failed + ' of ' + checks.length : 'ALL PASS ' + checks.length);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
