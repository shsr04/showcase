'use strict';
// Note: floating role plates (console-role, station-role) must not overlap each other, checked in world space over every station; also checks door plates on both sides.
// Note: evidence class: geometry/grid proof (real placement code via lib/ship-headless.cjs), not a walkthrough.
// Note: usage: node scripts/guided-label-overlap-check.cjs [--json]   (exit 1 on FAIL)
const { loadShip } = require('./lib/ship-headless.cjs');
const JSON_OUT = process.argv.includes('--json');
const SITES = new Set(['console-role', 'station-role']);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Note: the plate rectangle: centre, right = up x n, up, half sizes.
function rect(sg) {
  const r = cross(sg.up, sg.n);
  return { c: sg.pos, n: sg.n, r, u: sg.up, hw: sg.w / 2, hh: sg.h / 2, label: sg.label, site: sg.site };
}
// Note: 2-D SAT of two rectangles projected onto the plane of A; returns the overlap area bound (min penetration product) or 0.
function overlap2d(A, B) {
  const d = sub(B.c, A.c), pen = [];
  const axes = [A.r, A.u];
  const proj = (v) => [dot(v, A.r), dot(v, A.u)];
  const bR = proj(B.r), bU = proj(B.u), bc = proj(d);
  const bRn = Math.hypot(bR[0], bR[1]) || 1, bUn = Math.hypot(bU[0], bU[1]) || 1;
  const bax = [[bR[0] / bRn, bR[1] / bRn], [bU[0] / bUn, bU[1] / bUn]];
  const all = [[1, 0], [0, 1], bax[0], bax[1]];
  const ext = (R, hw, hh, ax) => hw * Math.abs(ax[0] * R.rx[0] + ax[1] * R.rx[1]) + hh * Math.abs(ax[0] * R.ux[0] + ax[1] * R.ux[1]);
  const Ra = { rx: [1, 0], ux: [0, 1] }, Rb = { rx: [bR[0], bR[1]], ux: [bU[0], bU[1]] };
  let minPen = Infinity;
  for (const ax of all) {
    const dist = Math.abs(bc[0] * ax[0] + bc[1] * ax[1]);
    const p = ext(Ra, A.hw, A.hh, ax) + ext(Rb, B.hw, B.hh, ax) - dist;
    if (p <= 0) return 0;
    minPen = Math.min(minPen, p);
  }
  return minPen;
}
function conflicts(signs) {
  const R = signs.map(rect), out = [];
  for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) {
    const A = R[i], B = R[j];
    const dc = Math.hypot(...sub(A.c, B.c));
    if (dc > A.hw + B.hw + A.hh + B.hh + 1) continue;
    // Note: visible from the same side (normals within 45 deg) and close in depth: the plates would overdraw each other.
    const same = dot(A.n, B.n) > 0.7, depth = Math.abs(dot(sub(B.c, A.c), A.n));
    if (!same || depth > 1.0) continue;
    const pen = overlap2d(A, B);
    if (pen > 0.05) { const dd = sub(B.c, A.c); out.push({ dx: +dot(dd, A.r).toFixed(2), dy: +dot(dd, A.u).toFixed(2), wa: +(2 * A.hw).toFixed(2), wb: +(2 * B.hw).toFixed(2), ha: +(2 * A.hh).toFixed(2), a: A.label, b: B.label, depth: +depth.toFixed(2), pen: +pen.toFixed(2), at: A.c.map((x) => +x.toFixed(1)) }); }
  }
  return out;
}

async function main() {
  const { H } = await loadShip({ log: (m) => { if (!JSON_OUT) console.error('[headless] ' + m); } });
  const fails = [], notes = [];
  const signs = H.ring.signs.filter((s) => SITES.has(s.site));
  notes.push(signs.length + ' role plates (' + signs.filter((s) => s.site === 'console-role').length + ' console, ' + signs.filter((s) => s.site === 'station-role').length + ' station)');
  const cf = conflicts(signs);
  for (const c of cf) fails.push('L1 plates overlap: "' + c.a + '" x "' + c.b + '" depth ' + c.depth + ' m, penetration ' + c.pen + ' m at ' + c.at.join(',') + ' [dx ' + c.dx + ' dy ' + c.dy + ' wA ' + c.wa + ' wB ' + c.wb + ' hA ' + c.ha + ']');
  if (signs.length < 20) fails.push('L0 too few role plates found: ' + signs.length);
  // Note: RC-S3: a door with a name plate on the hall side must have a plate on the room side too (opposite normal, within 0.6 m).
  const hallPl = H.ring.signs.filter((g) => g.site === 'room' || g.site === 'room-glass'), inPl = H.ring.signs.filter((g) => g.site === 'room-inside');
  const partner = (g) => inPl.find((q) => q.label === g.label && dot(q.n, g.n) < -0.9 && Math.hypot(...sub(q.pos, g.pos)) < 0.6);
  // Note: rooms without a doorway (window-only rooms, open links) are exempt: nobody enters them through the plate wall.
  const noDoor = new Set(); for (const w of Object.values(H.ring.wings)) for (const r of w.rooms) if (r.door === null || r.door === undefined) noDoor.add(r.label);
  const unpaired = hallPl.filter((g) => !noDoor.has(g.label) && !partner(g));
  notes.push(hallPl.length + ' hall-side door plates, ' + inPl.length + ' room-side, ' + unpaired.length + ' unpaired' + (unpaired.length ? ': ' + unpaired.map((g) => g.label).join(', ') : ''));
  const vault = hallPl.filter((g) => g.label === 'RECEIVING · RFID');
  if (vault.length !== 1 || !partner(vault[0])) fails.push('L2 Spares Vault RECEIVING door lacks a plate on one side (hall-side ' + vault.length + ')');
  if (unpaired.length) fails.push('L2 hall-side door plates without room-side plate: ' + unpaired.map((g) => g.label).join(', '));
  // Note: G18/RR-8: the wall-plate placement rule flags a plate that found no clear spot (blocked); gate and level-entry signage register through the same sign() and are counted per site.
  const bySite = {}; for (const g of H.ring.signs) bySite[g.site] = (bySite[g.site] || 0) + 1;
  notes.push('registered labels per site: ' + Object.entries(bySite).sort().map(([k, v]) => k + ' ' + v).join(', '));
  const stuck = H.ring.signs.filter((g) => g.blocked);
  notes.push(stuck.length + ' wall plates without a clear spot' + (stuck.length ? ': ' + stuck.map((g) => g.label).join(', ') : ''));
  for (const g of stuck) fails.push('L3 wall plate "' + g.label + '" [' + g.site + '] found no clear spot (see scripts/guided-wall-label-check.cjs)');
  for (const need of ['gate-legend', 'level-entry']) if (!bySite[need]) fails.push('L4 no ' + need + ' labels registered (signage left out of the audit)');
  const rep = { notes, fails };
  if (JSON_OUT) console.log(JSON.stringify(rep, null, 1));
  else { console.log(notes.join('\n')); for (const f of fails) console.log('FAIL ' + f); console.log(fails.length ? 'FAIL (' + fails.length + ')' : 'PASS'); }
  process.exit(fails.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
