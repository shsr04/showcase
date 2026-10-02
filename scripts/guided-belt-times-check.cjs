#!/usr/bin/env node
'use strict';
// Note: A54 / G15.10 / C-002 / C-031 AC7: route leg travel times with the lane belts powered and unpowered, on the real 08-physics capsule and the real 62-belt-drive floor drive (headless, no browser).
// Note: evidence class Simulation verified; never a walked route. Usage: node scripts/guided-belt-times-check.cjs [--mutate=<name>]. Exit 0 = all PASS, 1 = any FAIL, 2 = unknown mutant.
// Attention: the planner knows no belts; the plan uses the o.pen hook (belt half of the travel direction x1, wrong half x3, off-lane inside belt extents x1.3) and both belt states walk the SAME planned path.
// Attention: belts-on feeds every unit at the nominal speed through H.beltDrive.set every 0.25 s (the 4 Hz snapshot rate); belts-off feeds nothing (the plain walk).
// Warning: sprint legs are not asserted here (14 m/s overshoots the 1 m planner corner at the Home Core hall); walk and run only.
const { boot } = require('./lib/walkgrid.cjs');

// Note: each mutant is a vm source patch (file, from, to), a belts-on feed change, or a leaf block; every one must make this check FAIL.
const MUTANTS = {
  'feed-zero': { feed: 0 },
  'feed-reverse': { patch: [['62-belt-drive.js', 'const k = rows[n].dir * api.speed(n);', 'const k = -rows[n].dir * api.speed(n);']] },
  'no-drive': { patch: [['62-belt-drive.js', "if (groundId !== 'ring-deck' || Math.abs(groundRho - R) > 0.02) return false;", 'return false;']] },
  'unpowered-moves': { patch: [['62-belt-drive.js', 'const k = rows[n].dir * api.speed(n);', 'const k = rows[n].dir * B.speed;']] },
  'gate-leaf-blocks': { blockGates: true, leg: 1 },
  'feed-half': { feedEvery: 2, leg: 1 },
};
const MUTATE = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
if (MUTATE && !MUTANTS[MUTATE]) { console.error('unknown --mutate=' + MUTATE + ' (known: ' + Object.keys(MUTANTS).join(', ') + ')'); process.exit(2); }
const MUT = MUTATE ? MUTANTS[MUTATE] : {};

// Note: own speeds of 08-physics (walk 2.4, run 7); the floor drive adds the unit speed on top (the belt-physics check proves 10.4 / 15 ground-frame).
const OWN = { walk: 2.4, run: 7 };
// Note: 'lane:' = the lane centre at the stop's s, 'walk:' = coarse 1 m planning inside a +-12 m band.
const LEGS = [
  // Note: slackS = allowance for the 1 m planner corners and the belt entry/exit ease on a short leg; the walk stalls at the unit end (10.4 m/s vs the 0.8 m look-ahead follower, RC16-routetimes-2), so this leg is asserted at run speed only.
  { name: 'Thermal -> Switchgear', stops: ['term.thermal.prog', 'lane:term.thermal.prog', 'walk:lane:term.power.prog', 'term.power.prog'], speeds: ['run'], plainSpeeds: ['walk'], maxOnOffRatio: { run: 0.9 }, slackS: 8 },
  { name: 'Ops -> Fabrication (gate F2)', stops: ['term.ops.main', 'lane:term.ops.main', 'walk:lane:term.robotics.prog', 'term.robotics.prog'], speeds: ['run'], plainSpeeds: [], maxOnOffRatio: { run: 0.7 }, slackS: 0 },
];
// Note: a mutant runs one leg (the short Thermal leg, or the gate-crossing Ops leg where the mutant says so), which keeps the mutant runs short.
const legs = MUTATE ? [LEGS[MUT.leg || 0]] : LEGS;

let failed = 0, firstFail = null;
const ck = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) { failed++; if (!firstFail) firstFail = name; } };

function resolveStop(W, spec) {
  let kind = 'fine', s = spec;
  if (s.startsWith('walk:')) { kind = 'walk'; s = s.slice(5); }
  if (s.startsWith('lane:')) { const q = resolveStop(W, s.slice(5)).p; return { kind, p: { s: q.s, y: 0, rho: W.R } }; }
  const t = W.O.term.get(s);
  if (!t) throw new Error('unknown terminal ' + s);
  const c = W.H.geo.toCyl(t.stand);
  return { kind, p: { s: c.theta * W.R, y: c.y, rho: c.rho } };
}

const lenOf = (W, pts) => { let l = 0; for (let i = 1; i < pts.length; i++) l += Math.hypot(W.wrap(pts[i].s - pts[i - 1].s), pts[i].y - pts[i - 1].y); return l; };
// Note: path metres inside a belt unit (same lookup the floor drive uses).
const beltM = (W, pts) => { let l = 0; for (let i = 1; i < pts.length; i++) if (W.H.beltDrive.at(pts[i].s, pts[i].y) >= 0) l += Math.hypot(W.wrap(pts[i].s - pts[i - 1].s), pts[i].y - pts[i - 1].y); return l; };

// Note: mode 'off' = nothing fed (plain walk), 'zero' = every unit explicitly fed 0, 'on' = every unit fed the nominal speed (or the mutant's feed).
function walkOnce(W, start, pts, speed, mode) {
  // Note: the walk stops at 3 x the plain time (>= 60 s): a mutant that carries the walker backwards must fail fast, not wander for minutes.
  const capSec = Math.max(60, 3 * lenOf(W, pts) / OWN[speed]);
  const H = W.H, rows = H.beltDrive.rows, B = H.C.BELT.speed, orig = W.frame;
  const level = mode === 'on' && MUT.feed !== undefined ? MUT.feed : B;
  let fed = -1;
  const feed = mode === 'on' || mode === 'zero';
  W.frame = function (dt, fwd) {
    if (feed && H.phys.simT - fed >= 0.25 - 1e-9) { fed = H.phys.simT; for (const r of rows) H.beltDrive.set(r.n, mode === 'zero' ? 0 : (MUT.feedEvery && r.n % MUT.feedEvery ? 0 : level), 0); }
    return orig.call(this, dt, fwd);
  };
  let restore = null;
  if (mode === 'on' && MUT.blockGates) {
    const saved = H.phys.doors.filter((d) => /^structure-gate-/.test(d.id)).map((d) => [d, d.leaf, d.isOpen]);
    for (const [d] of saved) { d.leaf = () => 0; d.isOpen = () => false; }
    restore = () => { for (const [d, l, o] of saved) { d.leaf = l; d.isOpen = o; } };
  }
  try {
    W.place(start, 0);
    H.input.run = speed === 'run';
    // Note: let a stale override sample expire (1.5 s) before an unfed run that follows a fed one.
    if (!feed) for (let i = 0; i < 100; i++) W.frame(1 / 60, false);
    const w = W.walk(pts, { maxSec: capSec });
    return { ok: w.ok, sec: w.gameSec, stalls: w.stalls.length, falls: w.falls, firstStall: w.stalls[0] ? w.stalls[0].at : null };
  } finally { if (restore) restore(); W.frame = orig; H.input.run = false; H.input.sprint = false; }
}

async function main() {
  const t00 = Date.now();
  const table = [];
  for (const def of legs) {
    const t0 = Date.now();
    // Note: load errors of any product file throw inside boot (lib/geometry.cjs __halcyonFileError); engine errors are counted below.
    const W = await boot(MUT.patch ? { patch: MUT.patch } : {});
    const H = W.H;
    const stops = def.stops.map((s) => resolveStop(W, s));
    let pts = [];
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i], b = stops[i + 1], coarse = b.kind === 'walk';
      const dirSign = Math.sign(W.wrap(b.p.s - a.p.s)) || 1;
      const hf = dirSign > 0 ? 0 : 1, ly = H.C.LANE.halves[hf].y;
      const pen = coarse ? (s, y) => (H.beltDrive.at(s, ly) < 0 ? 1 : (Math.abs(y) < 3 ? (y * ly > 0 ? 1 : 3) : 1.3)) : null;
      const r = W.plan(a.p, b.p, { pen, cell: coarse ? 1 : 0.2, yBand: coarse ? [-12, 12] : undefined, goalRho: b.p.rho, tol: coarse ? 1 : 0.6, maxExpand: 1.5e6 });
      ck(def.name + ': plan ' + (i + 1) + '/' + (stops.length - 1), r.ok, r.reason);
      if (!r.ok) { pts = null; break; }
      pts = pts.concat(r.points);
    }
    if (!pts) continue;
    const dist = lenOf(W, pts), onBelt = beltM(W, pts);
    ck(def.name + ': the planned path runs on the belt lane (>= 40% of ' + dist.toFixed(0) + ' m)', onBelt >= 0.4 * dist, { dist, onBelt });
    // Note: plain walk at 2.4 m/s (the standard walk of walkgrid): unpowered time = path / 2.4 m/s, and units fed 0 m/s change nothing; belts-on at walk speed stalls at the unit end (RC16-routetimes-2), so only these two runs are made.
    for (const sp of def.plainSpeeds) {
      const plain = dist / OWN[sp], off = walkOnce(W, stops[0].p, pts, sp, 'off'), zero = walkOnce(W, stops[0].p, pts, sp, 'zero');
      const tag = def.name + ' (' + sp + ' ' + OWN[sp] + ' m/s, plain)';
      console.log('ROW ' + JSON.stringify({ leg: def.name, speed: sp, own: OWN[sp], distM: +dist.toFixed(0), offS: off.sec, zeroFedS: zero.sec, plainModelS: +plain.toFixed(1) }));
      table.push({ leg: def.name, speed: sp, own: OWN[sp], distM: +dist.toFixed(0), beltM: +onBelt.toFixed(0), offS: off.sec, onS: '-', ratio: '-' });
      ck(tag + ': belts-off walk finished without stall or fall', off.ok, off);
      ck(tag + ': belts-off time ' + off.sec + ' s = plain walk ' + plain.toFixed(1) + ' s (-6% -1 s .. +6% +1 s)', off.sec >= 0.94 * plain - 1 && off.sec <= 1.06 * plain + 1, { off: off.sec, plain });
      ck(tag + ': units fed 0 m/s give the same time as unfed (' + zero.sec + ' vs ' + off.sec + ' s)', zero.ok && Math.abs(zero.sec - off.sec) <= 0.5, zero);
    }
    for (const sp of def.speeds) {
      const own = OWN[sp], B = H.C.BELT.speed;
      const plain = dist / own, model = onBelt / (own + B) + (dist - onBelt) / own;
      const off = walkOnce(W, stops[0].p, pts, sp, 'off');
      const on = walkOnce(W, stops[0].p, pts, sp, 'on');
      const ratio = off.ok && on.ok ? on.sec / off.sec : null;
      const row = { leg: def.name, speed: sp, own, distM: +dist.toFixed(0), beltM: +onBelt.toFixed(0), offS: off.sec, onS: on.sec, ratio: ratio === null ? null : +ratio.toFixed(3), plainModelS: +plain.toFixed(1), beltModelS: +model.toFixed(1) };
      table.push(row);
      console.log('ROW ' + JSON.stringify(row));
      const tag = def.name + ' (' + sp + ' ' + own + ' m/s)';
      ck(tag + ': belts-off walk finished without stall or fall', off.ok, off);
      ck(tag + ': belts-on walk finished without stall or fall (no stall)', on.ok, on);
      // Note: the unpowered leg time is the plain walk: path length / own speed; never faster (-6% -1 s), at most 6% + 1 s + the leg slack slower (corners, door waits).
      ck(tag + ': belts-off time ' + off.sec + ' s = plain walk ' + plain.toFixed(1) + ' s', off.sec >= 0.94 * plain - 1 && off.sec <= 1.06 * plain + 1 + def.slackS, { off: off.sec, plain, slackS: def.slackS });
      ck(tag + ': belts help, on/off ratio ' + (ratio === null ? 'n/a' : ratio.toFixed(3)) + ' < ' + def.maxOnOffRatio[sp], ratio !== null && ratio < def.maxOnOffRatio[sp], { ratio, max: def.maxOnOffRatio[sp] });
      // Note: belts-on time follows the on-belt share: belt metres at (own + 8) m/s, the rest at own speed (+-15%, + slack on a short leg).
      ck(tag + ': belts-on time ' + on.sec + ' s within 15% of the share model ' + model.toFixed(1) + ' s', on.ok && Math.abs(on.sec - model) <= 0.15 * model + 1 + def.slackS, { on: on.sec, model });
    }
    console.log('leg wall s ' + ((Date.now() - t0) / 1000).toFixed(0));
    ck(def.name + ': no engine errors', H.errors.length === W.errorsBefore, H.errors.slice(0, 3).map(String));
  }
  console.log('TABLE leg | speed | path m | on-belt m | belts off s | belts on s | on/off');
  for (const r of table) console.log('TABLE ' + [r.leg, r.speed + ' ' + r.own, r.distM, r.beltM, r.offS, r.onS, r.ratio].join(' | '));
  console.log('\nfailures: ' + failed + (MUTATE ? ' (mutant ' + MUTATE + ')' : '') + ', wall ' + ((Date.now() - t00) / 1000).toFixed(0) + ' s');
  // Note: runner contract: a killed mutant prints MUTANT-KILLED and exits 1; a survivor exits 3.
  if (MUTATE) { console.log(failed ? 'MUTANT-KILLED ' + MUTATE + ': ' + firstFail : 'MUTANT-SURVIVED ' + MUTATE); process.exit(failed ? 1 : 3); }
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(3); });
