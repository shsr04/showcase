#!/usr/bin/env node
'use strict';
// Note: G22.4/G22.5/G22.7/V-062 (C-002, C-022, C-031): one placement rule over every floor text and decal pad: no overlap, none under a door or wall, no colour words, lane text in its half, side-aware lane decals, entrance pads toward the door.
// Note: evidence class Simulation verified (Node, headless ring and routes, real text() registry); no browser. Built-in mutants prove each detector can fail.
const { loadRing } = require('./lib/ring-headless.cjs');
const mutate = require('./lib/mutate.cjs');
// Note: Usage: node scripts/guided-floor-decal-check.cjs   (MUTANT=<name> env runs one built-in mutant; it must exit 1 with MUTANT-KILLED)

let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail).slice(0, 900))); if (!cond) failed++; };
const COLOUR = /\b(BLUE|RED|GREEN|YELLOW|ORANGE|LIME|PURPLE|CYAN|AMBER|MAGENTA|VIOLET|PINK)\b/;
const BAND_IN = 0.2;

function evaluate(H) {
  const C = H.C, R = C.R_FLOOR, CIRC = 2 * Math.PI * R, deg = (s) => +(s / R * 180 / Math.PI).toFixed(2);
  const wd = (a, b) => ((((a - b) % CIRC) + CIRC + CIRC / 2) % CIRC) - CIRC / 2;
  const hit = (a, b, g = 0) => Math.abs(wd(a.s, b.s)) < a.hs + b.hs - g && Math.abs(a.y - b.y) < a.hy + b.hy - g;
  const T = H.ring.floorTexts.map((t) => Object.assign({ k: 'text' }, t)), P = H.ring.floorPads.map((p) => Object.assign({ k: 'pad', str: p.text }, p));
  const res = {};
  // Note: a text that lies inside a pad is that pad's own row when the pad text names it (row texts joined by ' / ').
  const ownRow = (t, p) => p.text && p.text.toUpperCase().split(' / ').some((row) => row.replace('@', '').trim() === t.str.replace(/[←→]/g, '').trim() || row === t.str);
  // Note: s-buckets wrap at s = 0, so a pair across the seam is compared too.
  const idx = new Map(), all = T.concat(P), wrapS = (s) => ((s % CIRC) + CIRC) % CIRC;
  const keys = (s, hs) => { const out = new Set(), s0 = wrapS(s), add = (a, b) => { for (let k = Math.floor(Math.max(0, a) / 10); k <= Math.floor(Math.min(CIRC - 1e-9, b) / 10); k++) out.add(k); }; add(s0 - hs, s0 + hs); if (s0 - hs < 0) add(s0 - hs + CIRC, CIRC); if (s0 + hs >= CIRC) add(0, s0 + hs - CIRC); return out; };
  all.forEach((o, i) => { for (const k of keys(o.s, o.hs)) { if (!idx.has(k)) idx.set(k, []); idx.get(k).push(i); } });
  res.overlap = []; const seen = new Set();
  for (const list of idx.values()) for (let x = 0; x < list.length; x++) for (let z = x + 1; z < list.length; z++) {
    const i = Math.min(list[x], list[z]), j = Math.max(list[x], list[z]), key = i + ':' + j;
    if (seen.has(key)) continue; seen.add(key);
    const a = all[i], b = all[j];
    if (Math.abs(a.base - b.base) > 0.5) continue;
    if (a.k !== b.k && ownRow(a.k === 'text' ? a : b, a.k === 'text' ? b : a)) continue;
    if (hit(a, b, 0.005)) res.overlap.push({ a: a.str, b: b.str, theta: deg(a.s), y: +a.y.toFixed(2) });
  }
  const doors = H.ring.doors.map(H.ring.floorDoorRect);
  res.underDoor = [];
  for (const o of all) for (const d of doors) if (Math.abs(o.base - d.base) <= 0.5 && hit(o, d)) res.underDoor.push({ str: o.str, theta: deg(o.s), y: +o.y.toFixed(2), door: d.id });
  // Note: walls and floor obstacles (colliders) of the same floor; a 1 mm tolerance for rects that touch.
  const walls = H.ring.obstacles.filter((o) => o.tag === 'ring' || o.tag === 'lower').map(H.ring.floorObRect);
  res.underWall = [];
  for (const o of all) for (const w of walls) if (Math.abs(o.base - w.base) <= 0.5 && hit(o, w, 0.001)) { res.underWall.push({ str: o.str, theta: deg(o.s), y: +o.y.toFixed(2), wall: [+w.y.toFixed(2), +w.hs.toFixed(2), +w.hy.toFixed(2)] }); break; }
  res.colour = all.filter((o) => COLOUR.test(String(o.str || '').toUpperCase())).map((o) => ({ str: o.str, theta: deg(o.s) }));
  // Note: lane band: every text on the middle lane lies inside one half (|y| in BAND_IN .. half - BAND_IN), never across the centre line or the lane edge.
  const half = C.LANE.half;
  res.lane = T.filter((t) => Math.abs(t.base - R) < 0.5 && Math.abs(t.y) - t.hy < half && Math.abs(t.y) + t.hy > 0 && Math.abs(t.y) < half)
    .filter((t) => Math.abs(t.y) - t.hy < BAND_IN - 1e-6 || Math.abs(t.y) + t.hy > half - BAND_IN + 1e-6).map((t) => ({ str: t.str, theta: deg(t.s), y0: +(t.y - t.hy).toFixed(2), y1: +(t.y + t.hy).toFixed(2) }));
  // Note: G22.7: a lane decal read along dir stands on the side of the belt half that carries dir (C.LANE.halves).
  const halfSide = (dir) => Math.sign((C.LANE.halves.find((h) => h.dir === Math.sign(dir)) || { y: 0 }).y);
  const laneDecals = H.routes.decals.filter((d) => !d.failed && !d.kind && d.dir);
  res.sideAware = laneDecals.filter((d) => Math.sign(d.y0 + d.y1) !== halfSide(d.dir)).map((d) => ({ text: d.text, theta: deg(d.s), dir: d.dir, y: +((d.y0 + d.y1) / 2).toFixed(2) }));
  // Note: V-062: a pad with a straight-ahead arrow within DOOR_NEAR of a door reads toward that door (text up = walking direction into the door).
  const DOOR_NEAR = 4;
  res.aheadPads = 0;
  res.awayFromDoor = [];
  for (const p of P) {
    if (!/↑/.test(String(p.text || '')) || !p.dir) continue;
    let best = null;
    for (const d of doors) { if (Math.abs(d.base - p.base) > 0.5) continue; const ds = wd(d.s, p.s), dy = d.y - p.y, dist = Math.hypot(ds, dy); if (dist < DOOR_NEAR && (!best || dist < best.dist)) best = { d, ds, dy, dist }; }
    if (!best) continue;
    res.aheadPads++;
    const up = p.axis === 'y' ? [0, p.dir] : [p.dir, 0];
    if ((best.ds * up[0] + best.dy * up[1]) / best.dist < 0.5) res.awayFromDoor.push({ text: p.text, theta: deg(p.s), y: +p.y.toFixed(2), axis: p.axis, dir: p.dir, door: best.d.id });
  }
  res.skipped = (H.ring.floorSkipped || []).map((q) => q.str + '@' + deg(q.s));
  res.failedPads = H.routes.decals.filter((d) => d.failed).map((d) => d.text + '@' + deg(d.s));
  res.counts = { texts: T.length, pads: P.length, doors: doors.length, walls: walls.length, laneDecals: laneDecals.length };
  return res;
}
const verdict = (r) => !r.awayFromDoor.length && r.aheadPads > 0 && !r.sideAware.length && r.counts.laneDecals > 0 && !r.overlap.length && !r.underDoor.length && !r.underWall.length && !r.colour.length && !r.lane.length && !r.skipped.length && !r.failedPads.length;

const MUTANTS = {
  // Note: overlap: the shared rule ignores claimed texts and pads, so back-to-back pads land on each other again.
  overlap: { '30-ring.js': [["if (fbHit(r, o, kind === 'text' || kind === 'pad' ? FLOOR_GAP : 0)) return kind;", "if (kind !== 'text' && kind !== 'pad' && fbHit(r, o, 0)) return kind;"]] },
  // Note: under-door: door thresholds dropped from the rule.
  'under-door': { '30-ring.js': [["for (; fbDone.d < doorList.length; fbDone.d++) fbAdd('door', doorRect(doorList[fbDone.d]));", "fbDone.d = doorList.length;"]], '37-routes.js': [["decal(sP + 10.5, sg * 16.9, -sg,", "decal(sP + 10.5, sg * 15.4, -sg,"]] },
  'colour-word': { '37-routes.js': [["{ t: 'MEDICAL · SECTOR 1', px: 0.03 }", "{ t: 'RED LINE', px: 0.03 }"]] },
  // Note: mirrored: lane decals stand beside the opposite belt half.
  mirrored: { '37-routes.js': [['decalOut(q.s, laneSide(q.dir), q.dir,', 'decalOut(q.s, -laneSide(q.dir), q.dir,']] },
  // Note: by-facility: the pre-G22.7 state, lane decals on the facility side whatever their reading direction.
  'by-facility': { '37-routes.js': [['decalOut(q.s, laneSide(q.dir), q.dir,', 'decalOut(q.s, q.side, q.dir,']] },
  // Note: pad-away: level entrance pads read away from their level door (the V-062 state).
  'pad-away': { '37-routes.js': [["decal(sP + 10.5, sg * 16.9, -sg,", "decal(sP + 10.5, sg * 16.9, sg,"]] },
  'lane-wide': { '30-ring.js': [['LANE_BAND = C.LANE.half - 0.5', 'LANE_BAND = 99']] },
  // Note: seam: bucket ranges wrap by bucket number again (CIRC is no multiple of the bucket), so a text at s < 0 misses the obstacle just below CIRC.
  seam: { '30-ring.js': [['s0 = wrapS(s), lo = s0 - hs', 's0 = s, lo = s0 - hs'], ['add(lo, hi); if (lo < 0) add(lo + CIRC, CIRC); if (hi >= CIRC) add(0, hi - CIRC);', 'for (let b = Math.floor(lo / FB); b <= Math.floor(hi / FB); b++) out.add(((b % Math.ceil(CIRC / FB)) + Math.ceil(CIRC / FB)) % Math.ceil(CIRC / FB));']] },
};

(async () => {
  const only = process.env.MUTANT;
  if (only) {
    mutate.checkName(only, Object.keys(MUTANTS));
    const m = MUTANTS[only];
    const { H } = await loadRing({ patch: (f, src) => (m[f] ? m[f].reduce((t, [a, b]) => mutate.replaceOnce(t, a, b, f), src) : src), tolerateLoadErrors: true });
    const r = evaluate(H);
    if (verdict(r)) mutate.survived(only);
    mutate.killed(only, JSON.stringify({ overlap: r.overlap.length, underDoor: r.underDoor.length, underWall: r.underWall.length, colour: r.colour.length, lane: r.lane.length, sideAware: r.sideAware.length, awayFromDoor: r.awayFromDoor.length, failedPads: r.failedPads.length }));
  }
  const { H } = await loadRing({});
  const r = evaluate(H);
  console.log('counts ' + JSON.stringify(r.counts));
  ok('F1 no two floor texts/pads overlap', !r.overlap.length, r.overlap);
  ok('F2 no floor text/pad under a door threshold', !r.underDoor.length, r.underDoor);
  ok('F3 no floor text/pad under a wall or floor obstacle', !r.underWall.length, r.underWall);
  ok('F4 no colour words in floor text', !r.colour.length, r.colour);
  ok('F5 lane text inside its lane half band', !r.lane.length, r.lane);
  ok('F7 lane decals stand beside the belt half of their reading direction (' + r.counts.laneDecals + ')', r.counts.laneDecals > 0 && !r.sideAware.length, r.sideAware.slice(0, 6));
  ok('F8 arrow-ahead pads near a door read toward it (' + r.aheadPads + ')', r.aheadPads > 0 && !r.awayFromDoor.length, r.awayFromDoor);
  ok('F6 every floor text/pad found a free spot', !r.skipped.length && !r.failedPads.length, { skipped: r.skipped, failedPads: r.failedPads });
  console.log(failed ? 'FAIL guided-floor-decal-check (' + failed + ')' : 'PASS guided-floor-decal-check');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
