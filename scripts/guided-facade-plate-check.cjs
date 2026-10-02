'use strict';
// Note: C-023 G18 / RC16-shots-6: every facade name board is fully visible from a standing eye in front of the entrance, the canopy never cuts any part of it, and it does not overlap the door-code plate.
// Note: evidence class: Source/geometry (real placement code via lib/ship-headless.cjs, analytic side-view of canopy box and board); not a walkthrough. Usage: node scripts/guided-facade-plate-check.cjs [--json] [--mutate=wall|behind|nocanopy]   (exit 1 on FAIL, about 20 s)
const { loadShip } = require('./lib/ship-headless.cjs');
const JSON_OUT = process.argv.includes('--json');
const MUTANT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const EYE_H = 1.65, EYE_OUT = [1, 2, 3, 5, 8, 12, 20, 40], LAT_TOL = 0.05;

// Note: Mutants rewrite 30-ring.js in the loader: wall = board back on the wall at 4.05 m (the Thread 016 placement); behind = board pulled back onto the canopy roof (1 m from the wall); nocanopy = canopy not registered.
function patch(f, src) {
  if (f !== '30-ring.js' || !MUTANT) return src;
  const need = (a) => { if (!src.includes(a)) throw new Error('mutant anchor missing: ' + a); };
  if (MUTANT === 'wall') { const a = 'sign(mb, S(e), dy(CANOPY.out + CANOPY.board), boardY,'; need(a); return src.replace(a, 'sign(mb, S(e), fy - dir * 0.06, 4.05,'); }
  if (MUTANT === 'behind') { const a = 'sign(mb, S(e), dy(CANOPY.out + CANOPY.board), boardY,'; need(a); return src.replace(a, 'sign(mb, S(e), dy(1.0), boardY,'); }
  if (MUTANT === 'nocanopy') { const a = 'canopyList.push('; need(a); return src.replace(a, '(() => 0)('); }
  throw new Error('unknown mutant ' + MUTANT);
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
  if (boards.length < 16) fails.push('F0 coverage: ' + boards.length + ' facade boards (expected 16)');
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
    // Note: board against the door-code plate of the same wing: no overlap in the facade plane (same side, within 1 m depth).
    for (const k of codes.filter((q) => q.wing === g.wing)) {
      const dz = (k.base - Math.hypot(k.pos[0], k.pos[2])) - z, ds = Math.hypot(k.pos[0] - g.pos[0], k.pos[2] - g.pos[2]);
      if (Math.abs(dz) < (k.h + g.h) / 2 - LAT_TOL && ds < (k.w + g.w) / 2 - LAT_TOL) fails.push('F6 board "' + g.label + '" overlaps door-code plate "' + k.label + '"');
    }
  }
  const ok = fails.length === 0;
  if (JSON_OUT) console.log(JSON.stringify({ ok, notes, fails }));
  else { for (const n of notes) console.log('note: ' + n); for (const f of fails) console.log('FAIL ' + f); console.log(ok ? 'PASS facade-plate' : 'FAIL facade-plate (' + fails.length + ')'); }
  // Note: runner contract: a killed mutant prints MUTANT-KILLED and exits 1; a survivor exits 3.
  if (MUTANT) { console.log(ok ? 'MUTANT-SURVIVED ' + MUTANT : 'MUTANT-KILLED ' + MUTANT + ': ' + fails[0]); process.exit(ok ? 3 : 1); }
  process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
