'use strict';
// Note: C-023 G18 / RC16-shots-6: every facade name board is fully visible from a standing eye in front of the entrance, the canopy never cuts any part of it, and it does not overlap the door-code plate.
// Note: evidence class: geometry/grid proof (real placement code via lib/ship-headless.cjs, analytic side-view of canopy box and board); not a walkthrough.
// Note: Usage: node scripts/guided-facade-plate-check.cjs [--json] [--mutate=wall|behind|nocanopy|literal|no-fascia|status-inside]   (exit 1 on FAIL)
const { loadShip } = require('./lib/ship-headless.cjs');
const mutate = require('./lib/mutate.cjs');
const JSON_OUT = process.argv.includes('--json');
const MUTANT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const EYE_H = 1.65, EYE_OUT = [1, 2, 3, 5, 8, 12, 20, 40], LAT_TOL = 0.05;

// Note: Mutants rewrite 30-ring.js in the loader: wall = board back on the wall at 4.05 m (the Thread 016 placement); behind = board pulled back onto the canopy roof (1 m from the wall); nocanopy = canopy not registered; literal = the drawn canopy box back on literals (RC17-world-1).
let SRC30 = '';
const BOARD = 'sign(mb, S(e), dy(CANOPY.out + CANOPY.board), boardY,';
const EDITS = {
  wall: [BOARD, 'sign(mb, S(e), fy - dir * 0.06, 4.05,'],
  behind: [BOARD, 'sign(mb, S(e), dy(1.0), boardY,'],
  'noboard-one': [BOARD, "(o.key === 'fab' ? () => 0 : sign)(mb, S(e), dy(CANOPY.out + CANOPY.board), boardY,"],
  nocanopy: ['canopyList.push(', '(() => 0)('],
  'no-fascia': ['const fas = { z0: CANOPY.top, z1: CANOPY.top + CANOPY.lift,', 'const fas = { z0: CANOPY.top, z1: CANOPY.top,'],
  'status-inside': ['pp = geo.cyl(wrapS(pa - 1.6) / R, fy - dir * 0.05, R - 1.7)', 'pp = geo.cyl(wrapS(pa - 1.6) / R, fy + dir * 0.2, R - 1.7)'],
  literal: ['bx(mb, (pa + pb) / 2, dy(CANOPY.out / 2), (pb - pa) / 2 + 0.6, CANOPY.out / 2, CANOPY.z0, CANOPY.top);', 'bx(mb, (pa + pb) / 2, dy(1.1), (pb - pa) / 2 + 0.6, 1.1, 3.1, 3.35);'],
};
if (MUTANT && !EDITS[MUTANT]) mutate.unknown(MUTANT, Object.keys(EDITS));
// Note: replaceOnce throws on a missing or repeated anchor, which ends as MUTANT-ERROR, never as a kill.
function patch(f, src) {
  if (f !== '30-ring.js') return src;
  // Note: SRC30 is the text actually loaded (mutated or not), read by the F7 literal guard.
  SRC30 = MUTANT ? mutate.replaceOnce(src, EDITS[MUTANT][0], EDITS[MUTANT][1], f) : src;
  return SRC30;
}

// Note: does the segment (x0,z0)-(x1,z1) cross the axis-aligned box [bx0,bx1] x [bz0,bz1] (side view: x = out from the facade, z = height)?
function crosses(x0, z0, x1, z1, bx0, bx1, bz0, bz1) {
  let t0 = 0, t1 = 1;
  for (const [p, d, lo, hi] of [[x0, x1 - x0, bx0, bx1], [z0, z1 - z0, bz0, bz1]]) {
    if (Math.abs(d) < 1e-12) { if (p < lo || p > hi) return false; continue; }
    let a = (lo - p) / d, b = (hi - p) / d; if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return false;
  }
  return true;
}

async function main() {
  const { H } = await loadShip({ log: () => {}, patch });
  const fails = [], notes = [];
  const boards = H.ring.signs.filter((s) => s.site === 'facade'), codes = H.ring.signs.filter((s) => s.site === 'door-code');
  const canopies = H.ring.canopies || [];
  notes.push(boards.length + ' facade boards, ' + canopies.length + ' canopies, ' + codes.length + ' door-code plates');
  // Note: expected boards = one per wing that has a deck-side exterior (wing registry flag), so a new wing without a name board fails.
  const expected = Object.values(H.ring.wings).filter((w) => w && w.deck === true).length;
  const boardWings = new Set(boards.map((s) => s.wing));
  if (!(expected > 0) || boards.length !== expected || boardWings.size !== expected) fails.push('F0 coverage: ' + boards.length + ' facade boards over ' + boardWings.size + ' wings (expected ' + expected + ', one per deck wing)');
  // Note: F9 (V-026) a facade status panel stands outside the facade plane (at least 0.1 m toward the street), never behind the window glass.
  const stat = H.ring.signs.filter((s) => s.site === 'facade-status');
  if (!stat.length) fails.push('F9 no facade status panel registered (the guard would run on nothing)');
  for (const g of stat) { const c = canopies.find((k) => k.wing === g.wing); const out = c ? c.y0 - Math.abs(g.pos[1]) : NaN; if (!(out >= 0.1)) fails.push('F9 status panel "' + g.label + '" stands ' + out.toFixed(2) + ' m out of the facade plane (< 0.1 m: behind the glass)'); }
  const geo = (g) => { const rad = Math.hypot(g.pos[0], g.pos[2]); return { out: null, z: g.base - rad, rad }; };
  for (const g of boards) {
    const c = canopies.find((k) => k.wing === g.wing);
    if (!c) { fails.push('F1 board "' + g.label + '" (' + g.wing + ') has no registered canopy'); continue; }
    const out = c.y0 - Math.abs(g.pos[1]), z = geo(g).z, zb = z - g.h / 2, zt = z + g.h / 2;
    if (Math.abs(g.n[1]) < 0.99) fails.push('F2 board "' + g.label + '" does not face along the facade normal');
    // Note: sight lines from standing eyes at several distances in front of the canopy front edge to the bottom, middle and top of the board (lateral centre line); any crossing of the canopy box is a cut.
    const bad = [];
    for (const d of EYE_OUT) for (const zz of [zb + 0.01, z, zt - 0.01]) if (crosses(c.out + d, EYE_H, out, zz, 0, c.out, c.z0, c.top)) bad.push(d + 'm@' + zz.toFixed(2));
    if (bad.length) fails.push('F3 canopy cuts board "' + g.label + '" (board out ' + out.toFixed(2) + ' m, ' + zb.toFixed(2) + '..' + zt.toFixed(2) + ' m; canopy 0..' + c.out + ' m, ' + c.z0 + '..' + c.top + ' m): ' + bad.slice(0, 4).join(', '));
    if (zb < c.top - 1e-6 && out < c.out + 0.02) fails.push('F4 board "' + g.label + '" is inside the canopy volume');
    if (zt > c.wall + 0.45) fails.push('F5 board "' + g.label + '" top ' + zt.toFixed(2) + ' m above the roof parapet ' + (c.wall + 0.45).toFixed(2) + ' m');
    // Note: F8 (V-027/V-038) a solid fascia spans the gap from the canopy top to the board's lower edge, at least as wide as the board.
    const fc = c.fascia;
    if (!fc) fails.push('F8 board "' + g.label + '" (' + g.wing + ') has no fascia record');
    else if (fc.z0 > c.top + 0.01 || fc.z1 < zb - 0.01 || fc.half < g.w / 2 - 0.3) fails.push('F8 board "' + g.label + '" floats: fascia ' + fc.z0.toFixed(2) + '..' + fc.z1.toFixed(2) + ' m, board lower edge ' + zb.toFixed(2) + ' m, fascia half width ' + fc.half.toFixed(2) + ' vs board ' + (g.w / 2).toFixed(2));
    // Note: board against the door-code plate of the same wing: no overlap in the facade plane (same side, within 1 m depth).
    for (const k of codes.filter((q) => q.wing === g.wing)) {
      const dz = (k.base - Math.hypot(k.pos[0], k.pos[2])) - z, ds = Math.hypot(k.pos[0] - g.pos[0], k.pos[2] - g.pos[2]);
      if (Math.abs(dz) < (k.h + g.h) / 2 - LAT_TOL && ds < (k.w + g.w) / 2 - LAT_TOL) fails.push('F6 board "' + g.label + '" overlaps door-code plate "' + k.label + '"');
    }
  }
  // Note: F7 (RC17-world-1) the drawn canopy comes from the CANOPY table: the entrance-portal block of 30-ring.js (up to the name board) carries no canopy number as a literal (box depth/centre 2.2/1.1, z 3.1/3.35/3.07) and draws box, band and strip with CANOPY.* (Source inspected on the loaded text, so a literal edit of the drawn box cannot hide behind the registered record).
  const i0 = SRC30.indexOf('// Note: entrance portal'), i1 = SRC30.indexOf('const big = Math.min(', i0), blk = i0 >= 0 && i1 > i0 ? SRC30.slice(i0, i1) : '';
  if (!blk) fails.push('F7 entrance-portal block of 30-ring.js not found');
  else {
    const lits = (blk.match(/(?<![\w.])(2\.2|1\.1|3\.1|3\.35|3\.07)(?![\w.])/g) || []);
    if (lits.length) fails.push('F7 canopy drawn from literals ' + [...new Set(lits)].join(', ') + ' in the entrance-portal block (use CANOPY)');
    const n = (blk.match(/CANOPY\.(out|z0|top)/g) || []).length;
    if (n < 8) fails.push('F7 the entrance-portal block uses CANOPY.out/z0/top ' + n + ' times (expected the box, band and strip, at least 8)');
  }
  const ok = fails.length === 0;
  if (JSON_OUT) console.log(JSON.stringify({ ok, notes, fails }));
  else { for (const n of notes) console.log('note: ' + n); for (const f of fails) console.log('FAIL ' + f); console.log(ok ? 'PASS facade-plate' : 'FAIL facade-plate (' + fails.length + ')'); }
  // Note: runner contract: a killed mutant prints MUTANT-KILLED and exits 1; a survivor exits 3.
  if (MUTANT) { if (!ok) mutate.killed(MUTANT, fails[0]); mutate.survived(MUTANT); }
  process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error(e && e.stack || e); if (MUTANT) mutate.broken(MUTANT, e); process.exit(2); });
