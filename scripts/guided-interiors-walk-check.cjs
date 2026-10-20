'use strict';
// Note: C-004/C-023 grid + walk proof: every published archway can be planned and walked through, and every wing hall (deck and below deck) can be traversed end to end (real colliders, real 08-physics capsule).
// Note: evidence class: Simulation verified + geometric; not a browser walkthrough. Usage: node scripts/guided-interiors-walk-check.cjs [--garden]  (exit 1 on any failure)
const { boot } = require('./lib/walkgrid.cjs');
const { checkName, judge, mutantArg } = require('./lib/mutate.cjs');

const MUTANTS = ['blocked-arch', 'narrow-gap'];
const MUT = mutantArg(process.argv);
// Note: 'blocked-arch' leaves the arch published but its partition solid; 'narrow-gap' cuts the opening to 0.6 m; both must fail the walk.
const PATCHES = {
  'blocked-arch': [['30-ring.js', "ops.push({ a: a0, b: b0, k: 'gap', top: 2.5 }); (W.arches", '(W.arches']],
  'narrow-gap': [['30-ring.js', 'a0 = Math.min(yh - 1, yh + 1), b0 = Math.max(yh - 1, yh + 1);', 'a0 = Math.min(yh - 0.3, yh + 0.3), b0 = Math.max(yh - 0.3, yh + 0.3);']],
};

async function main() {
  checkName(MUT, MUTANTS.concat(['']));
  const garden = process.argv.includes('--garden');
  const opts = garden ? { extra: ['40-veg.js', '50-garden.js'], settle: false } : { settle: false };
  if (MUT) opts.patch = PATCHES[MUT];
  const W = await boot(opts);
  const H = W.H, R = H.C.R_FLOOR, fails = [];
  let n = 0, RH = R;
  // Note: first free cell found scanning from `from` by `step` (m along s) and over the lane offsets in y; null when none within `max` m.
  const pick = (sFrom, dir, y, max) => {
    for (let d = 0; d <= max; d += 0.2) for (const dy of [0, 0.4, -0.4, 0.8, -0.8]) if (W.free(sFrom + dir * d, y + dy, RH)) return { s: sFrom + dir * d, y: y + dy };
    return null;
  };
  // Note: the real capsule is placed at the start, then plans and walks; it must arrive within 1 m of the goal.
  const trip = (name, a, b, o = {}) => {
    n++;
    if (!a || !b) { fails.push(name + ': no free start/goal cell'); return null; }
    W.place({ s: a.s, y: a.y, rho: RH });
    const p = W.plan({ s: a.s, y: a.y, rho: RH }, { s: b.s, y: b.y, rho: RH }, { maxExpand: 4e5, yBand: o.yBand });
    if (!p.ok) { fails.push(name + ': plan ' + (p.reason || 'failed') + (p.nearest ? ' nearest ' + p.nearest.dist + ' m' : '')); return null; }
    const r = W.walk(p.points, {});
    const e = W.cur();
    if (!r.ok) fails.push(name + ': walk stalled ' + JSON.stringify(r.stalls || []).slice(0, 120));
    else if (Math.hypot(W.wrap(e.s - b.s), e.y - b.y) > 1.0) fails.push(name + ': walk ended ' + Math.hypot(W.wrap(e.s - b.s), e.y - b.y).toFixed(1) + ' m from the goal');
    return p;
  };
  for (const [k, w] of Object.entries(H.ring.wings)) {
    // Note: below-deck wings stand on the Home Core floor (HOME_CORE.floorRho); the capsule is placed there directly (the lift ride has its own route legs).
    RH = w.deck ? R : H.C.HOME_CORE.floorRho;
    // Note: the lane is limited to the arch width + 0.3 m each side, so the path cannot go round through the hall and the arch itself must be passed.
    for (const a of w.arches || []) {
      const yc = (a.a + a.b) / 2;
      const p = trip(k + ' arch s=' + a.s.toFixed(1), pick(a.s - 1.5, -1, yc, 5), pick(a.s + 1.5, 1, yc, 5), { yBand: [a.a - 0.3, a.b + 0.3] });
      if (p && !p.points.some((q, i) => i && (q.s - a.s) * (p.points[i - 1].s - a.s) <= 0 && q.y >= a.a - 0.05 && q.y <= a.b + 0.05)) fails.push(k + ' arch s=' + a.s.toFixed(1) + ': path does not cross inside the arch opening');
    }
    const seg = w.hallSegs.reduce((m, q) => (q[1] - q[0] > m[1] - m[0] ? q : m));
    trip(k + ' hall end to end', pick(seg[0] + 1.0, 1, w.hallY, 4), pick(seg[1] - 1.0, -1, w.hallY, 4));
  }
  if (garden) { const g = H.phys.groundBelow(H.geo.cyl(0.5, -20, H.C.GARDEN_RHO0)); if (!g) fails.push('garden ground provider returns nothing at the probe point'); n++; }
  if (MUT) judge(MUT, fails, fails.length + ' failures, first: ' + fails[0]);
  console.log((fails.length ? 'FAIL' : 'OK') + ' interiors walk: ' + n + ' trips, ' + fails.length + ' failures' + (fails.length ? '\n  ' + fails.join('\n  ') : ''));
  process.exit(fails.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
