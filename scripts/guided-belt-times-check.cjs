#!/usr/bin/env node
'use strict';
// Note: A54 / G15.10 / C-002 / C-031 AC7: route leg travel times with the lane belts powered and unpowered, on the real 08-physics capsule and the real 62-belt-drive floor drive (headless, no browser).
// Note: evidence class Simulation verified; never a walked route. Usage: node scripts/guided-belt-times-check.cjs [--mutate=<name>]. Exit 0 = all PASS, 1 = any FAIL, 2 = unknown mutant.
// Attention: the planner knows no belts; the plan uses the o.pen hook (belt half of the travel direction x1, wrong half x3, off-lane inside belt extents x1.3) and both belt states walk the SAME planned path.
// Attention: belts-on feeds every unit at the nominal speed through H.beltDrive.set every 0.25 s (the 4 Hz snapshot rate); belts-off feeds nothing (the plain walk).
// Warning: sprint legs are not asserted here (14 m/s overshoots the 1 m planner corner at the Home Core hall); walk and run only.
// Note: RC17-itemsA-5 / RC16-routetimes-2 decided HARNESS, not product: the old Thermal walk 'stall' was the follower (the planner crosses the wrong-direction half diagonally and the capsule is carried backwards past the forward-only 40-point window).
// Note: The joint probe asserts the unit joint on a straight lane; the planned-path belts-on walk at 2.4 m/s now runs with walkgrid o.lateral (steer across the belt while carried behind the path) and lane stops in the travel-direction half, not on the y = 0 seam.
const { boot } = require('./lib/walkgrid.cjs');
const mutate = require('./lib/mutate.cjs');

// Note: each mutant is a vm source patch (file, from, to), a belts-on feed change, or a leaf block; every one must make this check FAIL.
const MUTANTS = {
  'feed-zero': { feed: 0 },
  'feed-reverse': { patch: [['62-belt-drive.js', 'const k = rows[n].dir * api.speed(n);', 'const k = -rows[n].dir * api.speed(n);']] },
  'no-drive': { patch: [['62-belt-drive.js', "if (groundId !== 'ring-deck' || Math.abs(groundRho - R) > 0.02) return false;", 'return false;']] },
  'unpowered-moves': { patch: [['62-belt-drive.js', 'const k = rows[n].dir * api.speed(n);', 'const k = rows[n].dir * B.speed;']] },
  'gate-leaf-blocks': { blockGates: true, leg: 1 },
  'feed-half': { feedEvery: 2, leg: 1 },
  'feed-half-thermal': { feedEvery: 2, leg: 2 },
  // Note: half speed from 5 s to 10 s of the walk (= 2.5 s lost, no standing stall for the detector) in BOTH runs: the on/off ratio stays inside its bound, only the absolute bounds see it.
  'stall-both': { stallFrames: 120, leg: 0 },
  'ease-slow': { patch: [['62-belt-drive.js', 'H.geo.tangent(P.pos, tg);', 'out.ease = 2; H.geo.tangent(P.pos, tg);']], leg: 0 },
  // Note: the lookup leaves a 3 m gap at every unit joint (the drift decays at the exit friction there); only the joint probe runs.
  // Note: the 2.4 m/s walk without the walkgrid cross-track steering is carried back by the wrong-direction half and never arrives.
  'walk-no-lateral': { noLateral: true, leg: 0 },
  'joint-gap': { patch: [['62-belt-drive.js', 'if (sw >= list[i].s0 && sw < list[i].s1) return list[i].n;', 'if (sw >= list[i].s0 + 1.5 && sw < list[i].s1 - 1.5) return list[i].n;']], probeOnly: true },
};
const MUTATE = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
if (MUTATE && !MUTANTS[MUTATE]) mutate.unknown(MUTATE, Object.keys(MUTANTS));
const MUT = MUTATE ? MUTANTS[MUTATE] : {};

// Note: own speeds of 08-physics (walk 2.4, run 7); the floor drive adds the unit speed on top (the belt-physics check proves 10.4 / 15 ground-frame).
const OWN = { walk: 2.4, run: 7 };
// Note: 'lane:' = the lane centre at the stop's s, 'walk:' = coarse 1 m planning inside a +-12 m band.
const LEGS = [
  // Note: slackS = belts-off allowance over 1.06 x plain + 1 s (planner corners, door waits); cornerS = the same loss in the belts-on bound; exitS = the extra off-belt time after leaving the belt at (own + belt) m/s into a 1 m planner corner.
  // Note: All three are measured (implement-belts-times.md) plus about 1 s margin.
  { name: 'Thermal -> Switchgear', stops: ['term.thermal.prog', 'lane:term.thermal.prog', 'walk:lane:term.power.prog', 'term.power.prog'], speeds: ['run', 'walk'], plainSpeeds: ['walk'], maxOnOffRatio: { run: 0.9, walk: 0.75 }, slackS: 3.5, cornerS: 5.5, exitS: 3, beltExtraS: 0,
    // Note: measured at 2.4 m/s own (RC17-belts walk): the capsule is carried back in the wrong half and steered across (walkgrid o.lateral), no corner loss at 10.4 m/s; bounds are the measurement plus about 1 s.
    perSpeed: { walk: { cornerS: 1.5, exitS: 1, beltExtraS: 2.2, wrongS: 3 } } },
  { name: 'Ops -> Fabrication (gate F2)', stops: ['term.ops.main', 'lane:term.ops.main', 'walk:lane:term.robotics.prog', 'term.robotics.prog'], speeds: ['run'], plainSpeeds: [], maxOnOffRatio: { run: 0.7 }, slackS: 0, cornerS: 7.3, exitS: 3.2, beltExtraS: 0 },
  // Note: RC17-cp2-2, spec gate S:769 / H545: the one leg the H12 gate names.
  { name: 'Ops -> Thermal', stops: ['term.ops.main', 'lane:term.ops.main', 'walk:lane:term.thermal.prog', 'term.thermal.prog'], speeds: ['run'], plainSpeeds: [], maxOnOffRatio: { run: 0.6 }, slackS: 0, cornerS: 8.5, exitS: 8.6, beltExtraS: 1.5 },
];
// Note: a mutant runs one leg (the short Thermal leg, or the gate-crossing Ops leg where the mutant says so), which keeps the mutant runs short.
const legs = MUTATE ? (MUT.probeOnly ? [] : [LEGS[MUT.leg || 0]]) : LEGS;

let failed = 0, firstFail = null;
const ck = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) { failed++; if (!firstFail) firstFail = name; } };

function resolveStop(W, spec) {
  let kind = 'fine', s = spec;
  if (s.startsWith('walk:')) { kind = 'walk'; s = s.slice(5); }
  if (s.startsWith('lane:')) { const q = resolveStop(W, s.slice(5)).p; return { kind, lane: true, p: { s: q.s, y: 0, rho: W.R } }; }
  const t = W.O.term.get(s);
  if (!t) throw new Error('unknown terminal ' + s);
  const c = W.H.geo.toCyl(t.stand);
  return { kind, p: { s: c.theta * W.R, y: c.y, rho: c.rho } };
}

// Note: a lane stop sits at the centre y of the belt half of the travel direction; other stops keep their own y.
const onLane = (st, y) => (st.lane ? Object.assign({}, st, { p: Object.assign({}, st.p, { y }) }) : st);
const lenOf = (W, pts) => { let l = 0; for (let i = 1; i < pts.length; i++) l += Math.hypot(W.wrap(pts[i].s - pts[i - 1].s), pts[i].y - pts[i - 1].y); return l; };
// Note: path metres inside a belt unit (same lookup the floor drive uses).
const beltM = (W, pts) => { let l = 0; for (let i = 1; i < pts.length; i++) if (W.H.beltDrive.at(pts[i].s, pts[i].y) >= 0) l += Math.hypot(W.wrap(pts[i].s - pts[i - 1].s), pts[i].y - pts[i - 1].y); return l; };

// Note: mode 'off' = nothing fed (plain walk), 'zero' = every unit explicitly fed 0, 'on' = every unit fed the nominal speed (or the mutant's feed).
function walkOnce(W, start, pts, speed, mode, legDir) {
  // Note: the walk stops at 3 x the plain time (>= 60 s): a mutant that carries the walker backwards must fail fast, not wander for minutes.
  const capSec = Math.max(60, 3 * lenOf(W, pts) / OWN[speed]);
  const H = W.H, rows = H.beltDrive.rows, B = H.C.BELT.speed, orig = W.frame;
  const level = mode === 'on' && MUT.feed !== undefined ? MUT.feed : B;
  let fed = -1;
  const feed = mode === 'on' || mode === 'zero';
  let nf = 0;
  const cls = { off: 0, right: 0, wrong: 0 };
  W.frame = function (dt, fwd) {
    nf++; if (MUT.stallFrames && nf >= 300 && nf < 300 + MUT.stallFrames && nf % 2) fwd = false;
    if (feed && H.phys.simT - fed >= 0.25 - 1e-9) { fed = H.phys.simT; for (const r of rows) H.beltDrive.set(r.n, mode === 'zero' ? 0 : (MUT.feedEvery && r.n % MUT.feedEvery ? 0 : level), 0); }
    const r = orig.call(this, dt, fwd), c = W.cur(), n = H.beltDrive.at(c.s, c.y);
    // Note: time per class while the walker steers: off any unit, on a unit of the travel direction, on a unit of the opposite direction (the lane crossing).
    if (fwd) cls[n < 0 ? 'off' : (rows[n].dir === legDir ? 'right' : 'wrong')] += dt;
    return r;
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
    // Note: the 2.4 m/s belts-on walk steers across a belt when it is carried behind the path (walkgrid o.lateral); the diagonal crossing of the wrong-direction half carries the capsule backwards.
    const w = W.walk(pts, { maxSec: capSec, lateral: speed === 'walk' && mode === 'on' && !MUT.noLateral ? { y: H.C.LANE.halves[legDir > 0 ? 0 : 1].y, dir: legDir } : null });
    return { ok: w.ok, sec: w.gameSec, cls: { off: +cls.off.toFixed(1), right: +cls.right.toFixed(1), wrong: +cls.wrong.toFixed(1) }, stalls: w.stalls.length, falls: w.falls, firstStall: w.stalls[0] ? w.stalls[0].at : null };
  } finally { if (restore) restore(); W.frame = orig; H.input.run = false; H.input.sprint = false; }
}

// Note: RC17-itemsA-5 joint probe: the real capsule walks a STRAIGHT lane (0.2 m points, belts fed, 2.4 m/s own = 10.4 m/s ground) across a unit joint (lobby | sector at a gate plane) and along the whole unit; a stall or speed loss at the joint fails.
// Note: Straight points keep the follower out of the question.
function jointProbe(W) {
  const H = W.H, rows = H.beltDrive.rows, B = H.C.BELT.speed, ground = OWN.walk + B;
  const j = rows.find((r) => rows.some((q) => q.half === r.half && Math.abs(q.s0 - r.s1) < 1e-6));
  const nxt = rows.find((q) => q.half === j.half && Math.abs(q.s0 - j.s1) < 1e-6), J = j.s1;
  const orig = W.frame, tr = [];
  let fed = -1, prev = null;
  W.frame = function (dt, fwd) {
    if (H.phys.simT - fed >= 0.25 - 1e-9) { fed = H.phys.simT; for (const r of rows) H.beltDrive.set(r.n, B, 0); }
    const r = orig.call(this, dt, fwd), c = W.cur();
    if (prev !== null && fwd) tr.push({ d: c.s - J, v: W.wrap(c.s - prev) / dt, n: H.beltDrive.at(c.s, c.y) });
    prev = c.s;
    return r;
  };
  try {
    const sgn = j.dir, pts = [];
    for (let k = -40; k <= 40; k += 0.2) pts.push({ s: J + sgn * k, y: j.y });
    W.place({ s: J - sgn * 40, y: j.y, rho: W.R }, sgn > 0 ? 0 : Math.PI);
    prev = null; H.input.run = false;
    const w = W.walk(pts, { maxSec: 40 });
    // Note: the first 8 m of the entry ramp (drift eased up at the drift ease) are excluded; the window is the joint +-15 m.
    const win = tr.filter((t) => Math.abs(t.d) <= 15).map((t) => Math.abs(t.v)), minV = Math.min(...win);
    const units = new Set(tr.filter((t) => t.n >= 0).map((t) => t.n));
    return { ok: w.ok, stalls: w.stalls.length, sec: w.gameSec, minV: +minV.toFixed(2), ground, units: [...units], j: j.n, nxt: nxt.n, J: +J.toFixed(1) };
  } finally { W.frame = orig; H.input.run = false; }
}

async function main() {
  const t00 = Date.now();
  const table = [];
  {
    const W = await boot(MUT.patch ? { patch: MUT.patch } : {});
    const p = jointProbe(W);
    console.log('JOINT ' + JSON.stringify(p));
    ck('joint probe: straight-lane walk at ' + p.ground + ' m/s over the joint of units ' + p.j + ' | ' + p.nxt + ' finished without stall', p.ok && p.units.includes(p.j) && p.units.includes(p.nxt), p);
    ck('joint probe: ground speed within 15 m of the joint never below 90% of ' + p.ground + ' m/s (min ' + p.minV + ')', p.minV >= 0.9 * p.ground, p);
    ck('joint probe: no engine errors', W.H.errors.length === W.errorsBefore, W.H.errors.slice(0, 3).map(String));
  }
  for (const def of legs) {
    const t0 = Date.now();
    // Note: load errors of any product file throw inside boot (lib/geometry.cjs __halcyonFileError); engine errors are counted below.
    const W = await boot(MUT.patch ? { patch: MUT.patch } : {});
    const H = W.H;
    // Note: a lane stop is the centre of the belt half of the travel direction (never the y = 0 seam between the halves, where the two belts cancel and the walker crawls).
    const raw = def.stops.map((s) => resolveStop(W, s));
    const dir0 = Math.sign(W.wrap(raw[raw.length - 1].p.s - raw[0].p.s)) || 1;
    const stops = raw.map((st) => onLane(st, H.C.LANE.halves[dir0 > 0 ? 0 : 1].y));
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
    const dist = lenOf(W, pts), onBelt = beltM(W, pts), legDir = Math.sign(W.wrap(stops[stops.length - 1].p.s - stops[0].p.s)) || 1;
    ck(def.name + ': the planned path runs on the belt lane (>= 40% of ' + dist.toFixed(0) + ' m)', onBelt >= 0.4 * dist, { dist, onBelt });
    // Note: plain walk at 2.4 m/s (the standard walk of walkgrid): unpowered time = path / 2.4 m/s, and units fed 0 m/s change nothing; belts-on at walk speed stalls at the unit end (RC16-routetimes-2), so only these two runs are made.
    for (const sp of def.plainSpeeds) {
      const plain = dist / OWN[sp], off = walkOnce(W, stops[0].p, pts, sp, 'off', legDir), zero = walkOnce(W, stops[0].p, pts, sp, 'zero', legDir);
      const tag = def.name + ' (' + sp + ' ' + OWN[sp] + ' m/s, plain)';
      console.log('ROW ' + JSON.stringify({ leg: def.name, speed: sp, own: OWN[sp], distM: +dist.toFixed(0), offS: off.sec, zeroFedS: zero.sec, plainModelS: +plain.toFixed(1) }));
      table.push({ leg: def.name, speed: sp, own: OWN[sp], distM: +dist.toFixed(0), beltM: +onBelt.toFixed(0), offS: off.sec, onS: '-', ratio: '-' });
      ck(tag + ': belts-off walk finished without stall or fall', off.ok, off);
      ck(tag + ': belts-off time ' + off.sec + ' s = plain walk ' + plain.toFixed(1) + ' s (-6% -1 s .. +6% +1 s)', off.sec >= 0.94 * plain - 1 && off.sec <= 1.06 * plain + 1, { off: off.sec, plain });
      ck(tag + ': units fed 0 m/s give the same time as unfed (' + zero.sec + ' vs ' + off.sec + ' s)', zero.ok && Math.abs(zero.sec - off.sec) <= 0.5, zero);
    }
    for (const sp of def.speeds) {
      const own = OWN[sp], B = H.C.BELT.speed, bounds = Object.assign({}, def, def.perSpeed && def.perSpeed[sp]);
      const plain = dist / own, model = onBelt / (own + B) + (dist - onBelt) / own;
      const off = walkOnce(W, stops[0].p, pts, sp, 'off', legDir);
      const on = walkOnce(W, stops[0].p, pts, sp, 'on', legDir);
      const ratio = off.ok && on.ok ? on.sec / off.sec : null;
      const row = { leg: def.name, speed: sp, own, distM: +dist.toFixed(0), beltM: +onBelt.toFixed(0), offS: off.sec, onS: on.sec, ratio: ratio === null ? null : +ratio.toFixed(3), plainModelS: +plain.toFixed(1), beltModelS: +model.toFixed(1) };
      table.push(row);
      console.log('ROW ' + JSON.stringify(row));
      const tag = def.name + ' (' + sp + ' ' + own + ' m/s)';
      ck(tag + ': belts-off walk finished without stall or fall', off.ok, off);
      ck(tag + ': belts-on walk finished without stall or fall (no stall)', on.ok, on);
      // Note: the unpowered leg time is the plain walk: path length / own speed; never faster (-6% -1 s), at most 6% + 1 s + the leg slack slower (corners, door waits).
      ck(tag + ': belts-off time ' + off.sec + ' s in [' + (0.94 * plain - 1).toFixed(1) + ', ' + (1.06 * plain + 1 + bounds.slackS).toFixed(1) + '] s (plain walk ' + plain.toFixed(1) + ' s -6% -1 s .. +6% +1 s + slack ' + bounds.slackS + ' s)', off.sec >= 0.94 * plain - 1 && off.sec <= 1.06 * plain + 1 + bounds.slackS, { off: off.sec, plain, slackS: bounds.slackS });
      ck(tag + ': belts help, on/off ratio ' + (ratio === null ? 'n/a' : ratio.toFixed(3)) + ' < ' + bounds.maxOnOffRatio[sp], ratio !== null && ratio < bounds.maxOnOffRatio[sp], { ratio, max: bounds.maxOnOffRatio[sp] });
      // Note: belts-on bound = share model + the measured planner corner loss of the leg (cornerS) + the belt entry ease (belt speed / drift ease = 1.33 s: the walker is eased up to the belt speed) + the post-belt corner time (exitS) + beltExtraS (the extra eases at gate joints on a long leg); the sum is printed, no percentage and no hidden slack.
      const ease = H.C.BELT.speed / H.C.BELT.driftEase, bound = model + bounds.cornerS + ease + bounds.beltExtraS + bounds.exitS;
      ck(tag + ': belts-on time ' + on.sec + ' s <= ' + bound.toFixed(1) + ' s (share model ' + model.toFixed(1) + ' + corners ' + bounds.cornerS + ' + belt ease ' + ease.toFixed(2) + ' + extra joint eases ' + bounds.beltExtraS + ' + post-belt ' + bounds.exitS + ')', on.ok && on.sec <= bound && on.sec >= 0.85 * model - 1, { on: on.sec, model, bound });
      // Note: attribution of the loss against the model (measured per class): corners/doors off the belt, belt entry/exit ease on the belt, the diagonal wrong-direction half crossing.
      const offBeltOn = on.cls.off + on.cls.wrong, offBeltOff = off.cls.off + off.cls.wrong, beltModel = onBelt / (own + H.C.BELT.speed);
      console.log('BREAKDOWN ' + JSON.stringify({ leg: def.name, speed: sp, lossVsModelS: +(on.sec - model).toFixed(1), offBeltOnS: +offBeltOn.toFixed(1), offBeltOffRunS: +offBeltOff.toFixed(1), offBeltModelS: +((dist - onBelt) / own).toFixed(1), beltRightS: on.cls.right, beltModelS: +beltModel.toFixed(1), beltEaseS: +(on.cls.right - beltModel).toFixed(2) }));
      ck(tag + ': belt part ' + on.cls.right + ' s <= ' + (beltModel + ease + bounds.beltExtraS + 0.5).toFixed(1) + ' s (belt model ' + beltModel.toFixed(1) + ' + ease ' + ease.toFixed(2) + ' + 0.5): entry/exit ease only', on.cls.right <= beltModel + ease + bounds.beltExtraS + 0.5, { right: on.cls.right, beltModel });
      ck(tag + ': off-belt part ' + offBeltOn.toFixed(1) + ' s <= belts-off run ' + offBeltOff.toFixed(1) + ' s + ' + bounds.exitS + ' s post-belt corner', offBeltOn <= offBeltOff + bounds.exitS, { offBeltOn, offBeltOff });
      if (bounds.wrongS !== undefined) ck(tag + ': time in the wrong-direction half ' + on.cls.wrong + ' s <= ' + bounds.wrongS + ' s (one crossing, steered across)', on.cls.wrong <= bounds.wrongS, { wrong: on.cls.wrong, max: bounds.wrongS });
    }
    console.log('leg wall s ' + ((Date.now() - t0) / 1000).toFixed(0));
    ck(def.name + ': no engine errors', H.errors.length === W.errorsBefore, H.errors.slice(0, 3).map(String));
  }
  console.log('TABLE leg | speed | path m | on-belt m | belts off s | belts on s | on/off');
  for (const r of table) console.log('TABLE ' + [r.leg, r.speed + ' ' + r.own, r.distM, r.beltM, r.offS, r.onS, r.ratio].join(' | '));
  console.log('\nfailures: ' + failed + (MUTATE ? ' (mutant ' + MUTATE + ')' : '') + ', wall ' + ((Date.now() - t00) / 1000).toFixed(0) + ' s');
  // Note: runner contract: a killed mutant prints MUTANT-KILLED and exits 1; a survivor exits 3.
  if (MUTATE) { if (failed) mutate.killed(MUTATE, firstFail); mutate.survived(MUTATE); }
  process.exit(failed ? 1 : 0);
}
// Warning: a crash is exit 2 under a mutant and exit 1 otherwise; exit 3 is reserved for a surviving mutant.
main().catch((e) => { console.error(e); if (MUTATE) mutate.broken(MUTATE, e); process.exit(1); });
