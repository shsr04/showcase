'use strict';
// Note: C-004 AC5 / C-023 audit: measures every wing of H.ring.wings against the A30 provisional values in scripts/fixtures/guided-interiors-a30.json (data driven, no per-room code).
// Note: evidence class: Source inspected + headless ring geometry (lib/ring-headless.cjs); not a walkthrough, not a render.
// Usage: node scripts/guided-interiors-check.cjs [--audit] [--json] [--mutate=NAME|__list__]   (--audit prints the table and exits 0; otherwise exit 1 on any failure)
const fs = require('node:fs');
const path = require('node:path');
const { loadRing } = require('./lib/ring-headless.cjs');
const { checkName, judge, mutantArg } = require('./lib/mutate.cjs');

const TABLE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/guided-interiors-a30.json'), 'utf8'));
const MUTANTS = ['narrow-hall', 'low-ceiling', 'no-ribs', 'rib-gap', 'no-arch', 'missing-egress-width', 'unmapped-wing', 'no-door', 'narrow-arch', 'blocked-arch', 'low-core-ceiling', 'no-sign', 'tall-cab'];
const MUT = mutantArg(process.argv);
const AUDIT = process.argv.includes('--audit');
const JSON_OUT = process.argv.includes('--json');
const TOL = TABLE.tolerance;
const f2 = (x) => (Number.isFinite(x) ? Number(x.toFixed(2)) : x);

const signsOf = (H, key) => (H.ring.signs || []).filter((q) => q.wing === key).length;
// Note: smallest obstacle clearance (m) over the arch opening, both sides of the partition, from the real ring colliders (box/circle, taller than a step).
function archClear(H, w, a) {
  const items = H.phys.hashes.ring.items;
  const dist = (q, px, py) => {
    const ax = px - q.s, ay = py - q.y;
    if (q.type === 'circle') return Math.hypot(ax, ay) - q.r;
    const lx = ax * q.ca + ay * q.sa, ly = -ax * q.sa + ay * q.ca;
    return Math.hypot(lx - Math.max(-q.hw, Math.min(q.hw, lx)), ly - Math.max(-q.hd, Math.min(q.hd, ly)));
  };
  // Note: clearance of the best crossing line: max over y of the min distance along the walk through the arch (s -1.2..1.2).
  const cand = items.filter((o) => o.hMax >= 0.45 && Math.abs((o.rho0 === undefined ? H.C.R_FLOOR : o.rho0) - H.C.R_FLOOR) <= 1.2 && Math.abs(o.s - a.s) <= 8);
  let best = 0;
  // Note: the jambs count as obstacles: a lane y keeps min(y - a, b - y) from the posts, as the capsule (0.35 m + margin) needs.
  for (let y = a.a + 0.2; y <= a.b - 0.2 + 1e-6; y += 0.1) {
    let m = Math.min(y - a.a, a.b - y);
    for (const o of cand) for (let ds = -1.2; ds <= 1.2 + 1e-6; ds += 0.3) m = Math.min(m, dist(o, a.s + ds, y));
    best = Math.max(best, m);
  }
  return best;
}
// Note: plain measured copy of one wing, so a mutant can edit it without reloading the tree.
function measure(H, key) {
  const w = H.ring.wings[key];
  // Note: levels without a wing plan (Haven A, `core`) only have a ceiling (home-core height) and doors in the registry; hall width is unpublished.
  // Note: a plan-less level publishes its own A30 data in H.ring.planless[key] (hall width, ribs, arches, rooms); absent data stays unmeasured and fails W0/R1.
  if (!w) {
    const p = (H.ring.planless || {})[key] || {};
    return { key, deck: false, hallW: p.hallW === undefined ? null : p.hallW, hallH: p.hallH === undefined ? H.C.HOME_CORE.height : p.hallH, hc: p.hc === undefined ? H.C.HOME_CORE.height : p.hc, ribs: p.ribs || null, arches: (p.arches || []).map((a) => ({ ...a, clear: archClear(H, p, a) })), rooms: p.rooms || [], signs: signsOf(H, key), planless: true };
  }
  const doors = H.ring.doors;
  const rooms = w.rooms.map((r) => {
    const yw = w.y0 + w.dir * (r.band === 'b' ? w.hB : w.hA);
    const d = r.door === null || r.door === undefined ? null : doors.find((q) => Math.abs(q.s - r.door) < 0.3 && Math.abs(q.y - yw) < 0.6) || null;
    return { label: r.label, band: r.band, arch: r.arch, link: r.link, s0: r.s0, s1: r.s1, door: r.door, doorW: d ? d.w : null };
  });
  return { key, deck: w.deck, hallW: w.hB - w.hA, hallH: w.hallH || w.hc, hc: w.hc, arches: (w.arches || []).map((a) => ({ ...a, clear: archClear(H, w, a) })), signs: signsOf(H, key), ribs: w.ribs ? { step: w.ribs.step, first: w.ribs.first, last: w.ribs.last, at: w.ribs.at.slice(), doors: w.ribs.doors.slice(), doorClear: w.ribs.doorClear, stair: w.ribs.stair } : null, rooms };
}

// Note: one rule engine for every wing; the thresholds come from TABLE.kinds[kind] and TABLE.waivers[key].
function audit(m) {
  const fails = [];
  const kind = TABLE.kinds[m.deck ? 'deck' : 'below'];
  const waive = (TABLE.waivers || {})[m.key] || {};
  const add = (id, what, measured, required) => fails.push({ wing: m.key, id, what, measured, required });
  const group = Object.keys(TABLE.groups).find((g) => TABLE.groups[g].includes(m.key));
  if (!group) add('G0', 'wing not in any audit group', m.key, 'listed in groups');
  if (m.hallW === null) add('W0', 'hall width unpublished (no wing plan)', 'none', kind.hallWidthMin);
  else if (kind.hallWidthMin !== null && m.hallW < kind.hallWidthMin - TOL) add('W1', 'hall width m', f2(m.hallW), kind.hallWidthMin);
  if (kind.hallCeilingMin !== null && !waive.hallCeilingMin && !(m.hallH >= kind.hallCeilingMin - TOL)) add('H1', 'hall ceiling m', f2(m.hallH), kind.hallCeilingMin);
  if (kind.ribStep !== null) {
    const r = m.ribs;
    if (!r || !r.at.length) add('R1', 'ribs present', r ? 0 : 'none', '>=1');
    else {
      if (Math.abs(r.step - kind.ribStep) > TOL) add('R2', 'rib step m', r.step, kind.ribStep);
      const off = r.at.filter((s) => Math.abs(((s - r.first) / kind.ribStep) - Math.round((s - r.first) / kind.ribStep)) > 1e-6).length;
      if (off) add('R3', 'ribs off the 6 m grid', off, 0);
      // Note: a grid position without a rib must be explained by a door within doorClear or the stairwell.
      let unexplained = 0;
      for (let s = r.first; s < r.last; s += kind.ribStep) {
        if (r.at.some((a) => Math.abs(a - s) < 1e-6)) continue;
        if (r.doors.some((d) => Math.abs(d - s) < r.doorClear) || (r.stair && s > r.stair[0] && s < r.stair[1])) continue;
        unexplained++;
      }
      if (unexplained) add('R4', 'rib gaps without door/stair', unexplained, 0);
    }
  }
  for (const a of m.arches) {
    if (a.w < kind.archWidthMin - TOL) add('A2', 'arch width m at s=' + f2(a.s), f2(a.w), kind.archWidthMin);
    if (a.top < kind.archTopMin - TOL) add('A3', 'arch height m at s=' + f2(a.s), f2(a.top), kind.archTopMin);
    if (a.clear < kind.archClear) add('P1', 'collider blocks arch at s=' + f2(a.s) + ', clearance m', f2(a.clear), kind.archClear);
  }
  // Note: every room flagged arch must produce a published archway at its far partition.
  for (const r of m.rooms) if (r.arch && !m.arches.some((a) => Math.abs(a.s - r.s1) < 0.1)) add('A4', 'room ' + r.label + ' flagged arch without an archway', 'none', 1);
  if ((TABLE.kinds.deck.signMin || 0) > (m.signs || 0)) add('L1', 'wing name signs', m.signs || 0, kind.signMin);
  if (kind.archIfAdjacent) {
    const adj = m.rooms.some((a) => m.rooms.some((b) => a !== b && a.band === b.band && a.band !== 'x' && Math.abs(a.s1 - b.s0) < 0.25));
    const arches = m.rooms.filter((r) => r.arch).length;
    if (adj && !arches) add('A1', 'archways between adjacent rooms', arches, '>=1');
  }
  for (const r of m.rooms) {
    if (r.band === 'x') continue;
    const prev = m.rooms.find((q) => q !== r && q.band === r.band && Math.abs(q.s1 - r.s0) < 0.25);
    if (r.door === null || r.door === undefined) { if (!r.arch && !r.link && !(prev && (prev.link || prev.arch))) add('E1', 'room ' + r.label + ' has no door', 'none', 'door'); continue; }
    if (r.doorW === null) add('E2', 'room ' + r.label + ' door width unmeasured', 'none', kind.egressWidthMin);
    else if (r.doorW < kind.egressWidthMin - TOL) add('E3', 'room ' + r.label + ' door width m', f2(r.doorW), kind.egressWidthMin);
  }
  const isOpen = (f) => ((TABLE.open || {})[f.wing] || []).includes(f.id);
  return { group: group || 'unassigned', fails: fails.filter((f) => !isOpen(f)), open: fails.filter(isOpen) };
}

function mutate(name, ms, key) {
  const m = JSON.parse(JSON.stringify(ms[key]));
  if (name === 'narrow-hall') m.hallW = 2.5;
  else if (name === 'low-ceiling') m.hallH = 3.0;
  else if (name === 'no-ribs') m.ribs = null;
  else if (name === 'rib-gap') m.ribs.at.splice(1, 1);
  else if (name === 'no-arch') for (const r of m.rooms) r.arch = false;
  else if (name === 'missing-egress-width') { const r = m.rooms.find((q) => q.door !== null && q.door !== undefined && q.band !== 'x'); r.doorW = null; }
  else if (name === 'unmapped-wing') m.key = m.key + '-unlisted';
  else if (name === 'narrow-arch') m.arches[0].w = 1.2;
  else if (name === 'blocked-arch') m.arches[0].clear = 0.1;
  else if (name === 'low-core-ceiling') m.hallH = 3.0;
  else if (name === 'no-sign') m.signs = 0;
  else if (name === 'no-door') { const r = m.rooms.find((q) => q.door !== null && q.door !== undefined && q.band !== 'x' && !q.arch && !q.link && !m.rooms.some((p) => p !== q && p.band === q.band && Math.abs(p.s1 - q.s0) < 0.25 && (p.arch || p.link))); r.door = null; }
  return m;
}

// Note: ceiling dependency (lift cab 61-level-lifts.js, fx ceiling window 91-ops-fx.js): the cab with its roof must fit under the Home Core ceiling and the ceiling must lie in the fx window (1.5..60 m above the floor).
function ceilingDeps(H, cabH) {
  const lift = fs.readFileSync(path.join(__dirname, '../public/endurance/js/61-level-lifts.js'), 'utf8'), m = /const CAB = \{[^}]*\bh: ([0-9.]+), roof: ([0-9.]+)/.exec(lift);
  const hh = H.C.HOME_CORE.height, fails = [];
  if (!m) return ['CAB constants not found in 61-level-lifts.js'];
  const cab = (cabH === undefined ? +m[1] : cabH) + +m[2];
  if (cab > hh - 0.3) fails.push('lift cab ' + cab.toFixed(2) + ' m does not fit under the ' + hh + ' m ceiling');
  if (!(hh > 1.5 && hh < 60)) fails.push('ceiling ' + hh + ' m outside the fx window 1.5..60');
  if (Math.abs(H.C.HOME_CORE.floorRho - H.C.HOME_CORE.ceilingRho - hh) > 1e-6) fails.push('ceilingRho disagrees with the level height');
  return fails;
}

async function main() {
  checkName(MUT, MUTANTS.concat(['']));
  const { H } = await loadRing();
  if (MUT === 'tall-cab') judge(MUT, ceilingDeps(H, 5.0), 'cab 5.0 m');
  const keys = Object.keys(H.ring.wings).concat(Object.keys(H.ring.levels).filter((k) => !H.ring.wings[k]));
  const ms = {};
  for (const k of keys) ms[k] = measure(H, k);
  const res = keys.map((k) => ({ key: k, deck: ms[k].deck, rooms: ms[k].rooms.length, ...audit(ms[k]) }));
  const all = res.flatMap((r) => r.fails).concat(ceilingDeps(H).map((w) => ({ wing: 'core', id: 'D1', what: w, measured: '', required: '' })));
  if (MUT) {
    // Note: the mutant edits a wing that passes in the baseline; any new failure kills it.
    const clean = res.find((r) => !r.fails.length && !(TABLE.waivers || {})[r.key] && ms[r.key].deck && ms[r.key].arches.length && ms[r.key].ribs && ms[r.key].rooms.some((q) => q.door !== null && q.door !== undefined && !q.arch));
    if (!clean) require('./lib/mutate.cjs').broken(MUT, 'no baseline-clean deck wing');
    const mm = mutate(MUT, ms, clean.key);
    const got = audit(mm).fails;
    judge(MUT, got.map((f) => f.id + ' ' + f.what), clean.key + ' -> ' + got.map((f) => f.id).join(','));
  }
  if (JSON_OUT) console.log(JSON.stringify(res, null, 1));
  else {
    console.log('INTERIORS AUDIT vs A30 (' + keys.length + ' wings, ' + all.length + ' failures)');
    const groups = [...Object.keys(TABLE.groups), 'unassigned'];
    for (const g of groups) {
      const rs = res.filter((r) => r.group === g);
      if (!rs.length) continue;
      console.log('\n## ' + g);
      for (const r of rs) {
        console.log('- ' + r.key + ' (' + (r.deck ? 'deck' : 'below-deck') + ', ' + r.rooms + ' rooms): ' + (r.fails.length ? r.fails.length + ' FAIL' : 'PASS'));
        for (const f of r.open || []) console.log('    OPEN ' + f.id + ' ' + f.what + ': measured ' + f.measured + ' required ' + f.required);
        for (const f of r.fails) console.log('    ' + f.id + ' ' + f.what + ': measured ' + f.measured + ' required ' + f.required);
      }
    }
  }
  if (all.length && !AUDIT) { console.log('FAIL interiors: ' + all.length + ' failures (use --audit for a report-only run)'); process.exit(1); }
  console.log(all.length ? 'AUDIT-ONLY: ' + all.length + ' failures recorded, exit 0' : 'OK interiors audit');
}
main().catch((e) => { console.error(e); process.exit(2); });
