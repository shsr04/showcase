'use strict';
// Note: C-022/C-032 role plates and headers (Thread 019 rogue audit V-047, V-036/V-055/V-016/V-017, V-034/V-053/V-022, V-052, RM19-4): every panel has a header, headers stand on their cabinet, legible lines, two-sided lane stations, no plate image covering another from the stand or door eye, one machinery name per console group, console plates on one post, one cabinet-top formula.
// Note: evidence class: geometry/grid proof (real placement code via lib/ship-headless.cjs, perspective projection from eye points); not a walkthrough or a rendered still.
// Note: Usage: node scripts/guided-plate-mount-check.cjs [--json] [--mutate=no-panel-header|noposts|tiny-line|one-sided|no-sight|dup-name|stubs|top-copy|num-flush|bare-lamp|hot-lamp|no-aim-ring|ring-off-control|legend-wide|kit-tall|__list__]   (exit 1 on FAIL; mutant contract: lib/mutate.cjs)
const fs = require('node:fs');
const path = require('node:path');
const { loadShip, DEFAULT_MODULES } = require('./lib/ship-headless.cjs');
const { runMutant, replaceOnce } = require('./lib/mutate.cjs');
const JSON_OUT = process.argv.includes('--json');
const MUTANT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
// Note: legibility floor of a header line (sign px = plate height / 11), largest gap between a cabinet top and its header without a post, eye height, image overlap that counts (rad), sight range (m).
const MIN_PX = 0.013, FOOT_MAX = 0.06, EYE_H = 1.65, PEN = 0.006, RANGE = 9;
// Note: cabinet top of an equipment panel (87-ops-ui buildProps: body centre 0.97 m, height 1.86 m) and display top of a console post (display centre 1.4 m, 0.56 m high, orange bar to 1.707 m).
const PANEL_TOP = 1.9, DISPLAY_TOP = 1.71;
// Note: P9 least gap between a door number and its jamb (m); P10 least bezel rim around a door lamp (m) and the emissive above which bloom smears.
const DOOR_GAP = 0.15, BEZEL_RIM = 0.015, GLOW_MAX = 0.5;
// Note: P13 row view: eye distance along the row (m), eye offset in front of the cabinet (m), plate range (m), hidden share of the plate's sample grid that counts.
const ROW_BACK = 3, ROW_AISLE = 1.2, ROW_RANGE = 6, HIDE_FRAC = 0.5;
const ROLE_TITLES = new Set(['PROGRAMS', 'MANUALS', 'OPERATIONS', 'ALT OPS', 'STORES', 'RECORDS']);

// Note: mutants: no-panel-header = equipment panels without header (V-047); noposts = header posts of zero length (V-036); tiny-line = lines shrink below the floor instead of wrapping (V-017); one-sided = no back header on lane stations (V-016); no-sight = plate placement without the sight rule (V-034/V-022); dup-name = repeated machinery name (V-034b); stubs = console post starts at the old 1.96 m stub height (V-052); top-copy = stations() computes its own cabinet top again (RM19-4).
const MUTANTS = {
  'no-panel-header': ['87-ops-ui.js', '      if (H.ringKit && H.ringKit.consolePlate) H.ringKit.consolePlate(mb, c, base, t);', '      if (!panel && H.ringKit && H.ringKit.consolePlate) H.ringKit.consolePlate(mb, c, base, t);'],
  noposts: ['30-ring.js', 'st.n[0] * 0.02, st.y + wv[1] * e - st.n[1] * 0.02, top, h1, st.base);', 'st.n[0] * 0.02, st.y + wv[1] * e - st.n[1] * 0.02, h1, h1, st.base);'],
  'tiny-line': ['30-ring.js', 'if (px < MIN_PX - 1e-9) { if (check) return null; px = MIN_PX; }', 'if (px < 0) return null;'],
  'one-sided': ['30-ring.js', '    if (st.free) ls.forEach(', '    if (false) ls.forEach('],
  'no-sight': ['30-ring.js', 'for (const E of g.eye ? eyes.concat([g.eye]) : eyes) if (sightClash(A, B, E, SIGHT_GAP)) return true;', 'void 0;'],
  'dup-name': ['30-ring.js', "    if (sub && signList.some((g) => g.site === 'console-role' && g.label === sub", "    if (false && signList.some((g) => g.site === 'console-role' && g.label === sub"],
  stubs: ['30-ring.js', 'platePost(mb, t.id, ps, py, DISPLAY_TOP, h1 + 0.01, base);', 'platePost(mb, t.id, ps, py, 1.96, h1 + 0.01, base);'],
  'top-copy': ['95-ops-controls.js', 'top: cabinetTop(s), free:', 'top: PLATE_Y + (s.rows * CELL_H) / 2 + 0.14, free:'],
  'num-flush': ['30-ring.js', 'DOOR_NUM_GAP = 0.2,', 'DOOR_NUM_GAP = 0,'],
  'bare-lamp': ['30-ring.js', 'BEZEL_HALF = 0.07,', 'BEZEL_HALF = 0.05,'],
  'hot-lamp': ['30-ring.js', 'LAMP_GLOW = 0.45,', 'LAMP_GLOW = 0.7,'],
  'no-aim-ring': ['95-ops-controls.js', 'if (!pick || !pick.c.local || zoneCode(pick.st.pz) !== z) return null;', 'if (true) return null;'],
  'ring-off-control': ['95-ops-controls.js', 'm4.multiply(out, pick.st.M, m4.fromTranslation(m4.create(), pick.c.local))', 'm4.multiply(out, pick.st.M, m4.create())'],
  'legend-wide': ['95-ops-controls.js', 'const LEGEND_FIT = 0.94;', 'const LEGEND_FIT = 5;'],
  'kit-tall': ['91-ops-fx.js', 'const KIT_H = 1.45,', 'const KIT_H = 2.0,'],
};
// Note: P1..P8 = groups below; a mutant counts as killed only by its own group.
const TARGET = { 'no-panel-header': 'P1', noposts: 'P2', 'tiny-line': 'P3', 'one-sided': 'P4', 'no-sight': 'P5', 'dup-name': 'P6', stubs: 'P7', 'top-copy': 'P8', 'num-flush': 'P9', 'bare-lamp': 'P10', 'hot-lamp': 'P10', 'no-aim-ring': 'P11', 'ring-off-control': 'P11', 'legend-wide': 'P12', 'kit-tall': 'P13' };
let patchErr = null, patched = false;
const sources = {};
function patch(f, src) {
  const m = MUTANT && MUTANTS[MUTANT];
  let out = src;
  if (m && f === m[0]) { try { out = replaceOnce(src, m[1], m[2], f); patched = true; } catch (e) { patchErr = e; throw e; } }
  sources[f] = out;
  return out;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Note: perspective image of a plate seen from E in the frame (f forward, a right, b up): four corners as tangent-plane coordinates, or null when a corner is behind the eye.
function image(g, E, f, a, b) {
  const r = cross(g.up, g.n), out = [];
  for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const x = [0, 1, 2].map((k) => g.pos[k] + r[k] * (g.w / 2) * i + g.up[k] * (g.h / 2) * j - E[k]), z = dot(x, f);
    if (z < 0.05) return null;
    out.push([dot(x, a) / z, dot(x, b) / z]);
  }
  return out;
}
// Note: penetration of two convex quads (SAT over all edge normals): > 0 when they overlap, by the smallest overlap width.
function quadPen(P, Q) {
  let pen = Infinity;
  for (const poly of [P, Q]) for (let i = 0; i < 4; i++) {
    const p = poly[i], q = poly[(i + 1) % 4], ax = [q[1] - p[1], p[0] - q[0]], l = Math.hypot(ax[0], ax[1]) || 1;
    const span = (S) => { let lo = Infinity, hi = -Infinity; for (const v of S) { const t = (v[0] * ax[0] + v[1] * ax[1]) / l; lo = Math.min(lo, t); hi = Math.max(hi, t); } return [lo, hi]; };
    const s1 = span(P), s2 = span(Q);
    pen = Math.min(pen, Math.min(s1[1], s2[1]) - Math.max(s1[0], s2[0]));
  }
  return pen;
}

function audit(H) {
  const fails = [], notes = [], OPS = H.ops, R = H.C.R_FLOOR, signs = H.ring.signs, posts = H.ring.platePosts || [];
  const hgt = (p, base) => base - Math.hypot(p[0], p[2]);
  const role = signs.filter((g) => g.site === 'station-role' || g.site === 'console-role');
  const byOwner = new Map();
  for (const g of role) if (g.owner) { if (!byOwner.has(g.owner)) byOwner.set(g.owner, []); byOwner.get(g.owner).push(g); }
  const stations = OPS.panelControls.stations().filter((s) => s.placed && s.pz === 'ring' && s.style !== 'callpoint');
  const panels = OPS.term.list('panel').filter((t) => t.pos);
  const consoles = OPS.term.list().filter((t) => t.pos && t.role !== 'panel' && ROLE_TITLES.has({ prog: 'PROGRAMS', doc: 'MANUALS', ops: 'OPERATIONS', altops: 'ALT OPS', stores: 'STORES', info: 'RECORDS' }[t.role]));
  notes.push(stations.length + ' placed ring stations, ' + panels.length + ' equipment panels, ' + consoles.length + ' consoles, ' + role.length + ' role plates, ' + posts.length + ' plate posts');
  // Note: the header plates of a cabinet: front plates owned by it whose centre lies within 0.6 m of the cabinet's vertical axis.
  const upAt = (p) => norm([-p[0], 0, -p[2]]);
  const onAxis = (g, pos) => { const d = sub(g.pos, pos), u = upAt(pos), v = dot(d, u); return Math.hypot(d[0] - u[0] * v, d[1] - u[1] * v, d[2] - u[2] * v) < 0.6 && v > 0; };
  const cabinets = stations.map((s) => ({ id: s.id, pos: s.pos, n: s.normal, base: s.base, top: s.top, free: s.free })).concat(panels.map((t) => ({ id: t.id, pos: t.pos, n: t.normal, base: t.base, top: PANEL_TOP, free: false })));
  let lifted = 0, desks = 0;
  for (const cb of cabinets) {
    const mine = (byOwner.get(cb.id) || []).filter((g) => onAxis(g, cb.pos));
    // Note: a header moved onto the cabinet front (desk, sight fallback) is exempt from the stack rules P2/P4 but keeps P3.
    const deskF = mine.filter((g) => g.desk && dot(g.n, cb.n) > 0.7);
    for (const g of deskF) if (g.h / 11 < MIN_PX - 1e-6) fails.push('P3 ' + cb.id + ': cabinet-front line "' + g.label + '" type ' + (g.h / 11 * 1000).toFixed(1) + ' mm');
    if (deskF.length) { desks++; continue; }
    const front = mine.filter((g) => dot(g.n, cb.n) > 0.7), back = mine.filter((g) => dot(g.n, cb.n) < -0.7);
    // Note: P1 (V-047) every cabinet carries a front header.
    if (!front.length) { fails.push('P1 ' + cb.id + ': no header plate on the cabinet'); continue; }
    // Note: P2 (V-036/V-055/V-016) the stack starts at the cabinet top or a post carries it from there; lines touch (gap <= FOOT_MAX).
    const st = front.map((g) => ({ g, lo: hgt(g.pos, cb.base) - g.h / 2, hi: hgt(g.pos, cb.base) + g.h / 2 })).sort((a, b) => a.lo - b.lo);
    const gap = st[0].lo - cb.top;
    if (gap > FOOT_MAX) {
      lifted++;
      const ok = posts.filter((p) => p.owner === cb.id && p.h0 <= cb.top + 0.01 && p.h1 >= st[0].lo - 0.01);
      if (ok.length < 1) fails.push('P2 ' + cb.id + ': header "' + st[0].g.label + '" floats ' + gap.toFixed(2) + ' m above the cabinet top with no post');
    }
    if (gap < -0.005) fails.push('P2 ' + cb.id + ': header "' + st[0].g.label + '" sinks ' + (-gap).toFixed(3) + ' m into the cabinet');
    for (let i = 1; i < st.length; i++) if (st[i].lo - st[i - 1].hi > FOOT_MAX) fails.push('P2 ' + cb.id + ': header lines "' + st[i - 1].g.label + '" / "' + st[i].g.label + '" are ' + (st[i].lo - st[i - 1].hi).toFixed(2) + ' m apart');
    // Note: P3 (V-017) each header line at least MIN_PX type.
    for (const g of front) if (g.h / 11 < MIN_PX - 1e-6) fails.push('P3 ' + cb.id + ': header line "' + g.label + '" type ' + (g.h / 11 * 1000).toFixed(1) + ' mm (< ' + MIN_PX * 1000 + ' mm)');
    // Note: P4 (V-016) a free-standing cabinet shows the same header lines on its back.
    if (cb.free) { const fl = front.map((g) => g.label).sort().join('|'), bl = back.map((g) => g.label).sort().join('|'); if (fl !== bl) fails.push('P4 ' + cb.id + ': free-standing, back header [' + bl + '] differs from front [' + fl + ']'); }
  }
  notes.push(cabinets.length + ' cabinets tested, ' + lifted + ' headers lifted above the foot gap, ' + desks + ' on the cabinet front, ' + cabinets.filter((c) => c.free).length + ' free-standing');
  // Note: P5 (V-034/V-053/V-022) eye points: every operator stand (consoles, panels, stations) and every room door at EYE_H; a role plate's image may not overlap another role plate or a wall display (ops-wall) in the same room.
  const rooms = [];
  for (const w of Object.values(H.ring.wings)) for (const r of w.rooms || []) {
    const yH = r.y1 - 1.5 * r.inw;
    rooms.push({ label: r.label, s0: r.s0, s1: r.s1, yH, inw: r.inw, depth: Math.max(3, 2 * Math.abs(r.yc - yH)), door: r.door });
  }
  const L = 2 * Math.PI * R, wrap = (d) => ((((d + L / 2) % L) + L) % L) - L / 2;
  const toSY = (p) => [((H.geo.theta(p) * R) % L + L) % L, p[1]];
  const roomOf = (p, base) => { if (Math.abs(base - R) > 1) return null; const [s, y] = toSY(p); return rooms.find((r) => { const ds = wrap(s - r.s0), dy = (y - r.yH) * r.inw; return ds >= 0 && ds <= wrap(r.s1 - r.s0) && dy >= 0 && dy <= r.depth; }) || null; };
  const eyes = [];
  const eyeOf = (p, base) => { const u = upAt(p); return [p[0] + u[0] * EYE_H, p[1], p[2] + u[2] * EYE_H]; };
  for (const t of OPS.term.list()) if (t.pos && t.stand) eyes.push({ E: eyeOf(t.stand, t.base), room: roomOf(t.stand, t.base), why: 'stand ' + t.id });
  for (const s of stations) if (s.stand) eyes.push({ E: eyeOf(s.stand, s.base), room: roomOf(s.stand, s.base), why: 'stand ' + s.id });
  for (const r of rooms) if (r.door !== null && r.door !== undefined) { const p = H.geo.cyl(r.door / R, r.yH + r.inw * 1.4, R); eyes.push({ E: eyeOf(p, R), room: r, why: 'door ' + r.label }); }
  const cand = signs.filter((g) => g.site === 'station-role' || g.site === 'console-role' || g.site === 'ops-wall').map((g) => Object.assign({ room: roomOf(g.pos, g.base === undefined ? R : g.base) }, g));
  const seen = new Set();
  let pairs = 0;
  for (const e of eyes) {
    // Note: a plate on a desk or cabinet front is exempt: the opaque body it is fixed to already stands in front of whatever is behind it (a layout matter, not a floating plate).
    const vis = cand.filter((g) => !g.desk && g.room === e.room && dist(g.pos, e.E) < RANGE && dot(sub(e.E, g.pos), g.n) > 0);
    for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
      const A = vis[i], B = vis[j];
      if (A.site === 'ops-wall' && B.site === 'ops-wall') continue;
      if (A.owner && A.owner === B.owner) continue;
      const f = norm(sub(A.pos, e.E)), a = norm(cross(upAt(e.E), f)), b = cross(f, a);
      const P = image(A, e.E, f, a, b), Q = image(B, e.E, f, a, b);
      if (!P || !Q) continue;
      pairs++;
      const pen = quadPen(P, Q), key = [A.label, B.label].sort().join(' x ') + '@' + (e.room ? e.room.label : '-');
      if (pen > PEN && !seen.has(key)) { seen.add(key); fails.push('P5 from ' + e.why + ': "' + A.label + '" [' + A.site + '] and "' + B.label + '" [' + B.site + '] overlap by ' + (pen * 1000).toFixed(0) + ' mrad'); }
    }
  }
  notes.push(eyes.length + ' eye points, ' + pairs + ' plate pairs projected');
  // Note: P6 (V-034b) a machinery name appears once per console group (same facing, within 3.5 m).
  const subs = role.filter((g) => g.site === 'console-role' && !ROLE_TITLES.has(g.label));
  for (let i = 0; i < subs.length; i++) for (let j = i + 1; j < subs.length; j++) if (subs[i].label === subs[j].label && dot(subs[i].n, subs[j].n) > 0.7 && dist(subs[i].pos, subs[j].pos) < 3.5) fails.push('P6 machinery name "' + subs[i].label + '" twice within ' + dist(subs[i].pos, subs[j].pos).toFixed(1) + ' m');
  // Note: P7 (V-052) every console post stack (not a desk-front plate) is carried by one post from the display top to its lowest plate.
  let deskN = 0;
  for (const t of consoles) {
    const mine = (byOwner.get(t.id) || []);
    if (!mine.length) { fails.push('P7 ' + t.id + ': console without role plates'); continue; }
    if (mine.every((g) => g.desk)) { deskN++; continue; }
    const lo = Math.min(...mine.map((g) => hgt(g.pos, t.base) - g.h / 2)), ok = posts.some((p) => p.owner === t.id && p.h0 <= DISPLAY_TOP + 0.01 && p.h1 >= lo - 0.01);
    if (!ok) fails.push('P7 ' + t.id + ': role plates (lowest edge ' + lo.toFixed(2) + ' m) not carried by a post from the display top');
  }
  notes.push(consoles.length + ' consoles, ' + deskN + ' with desk-front plates (sight fallback)');
  // Note: P8 (RM19-4) the cabinet top and legend plate height formulas are written once in 95-ops-controls.js.
  const src = sources['95-ops-controls.js'] || fs.readFileSync(path.join(__dirname, '../public/endurance/js/95-ops-controls.js'), 'utf8');
  const nTop = (src.match(/rows \* CELL_H\) \/ 2/g) || []).length, nPh = (src.match(/rows \* CELL_H \+ 0\.08/g) || []).length;
  if (nTop !== 1 || nPh !== 1) fails.push('P8 95-ops-controls.js writes the cabinet top ' + nTop + ' times and the plate height ' + nPh + ' times (one helper each expected)');
  // Note: P9 (V-004) a door number keeps DOOR_GAP clear of the jamb outer edge it stands beside, so the 0.10 m proud jamb cannot hide the first glyph from an oblique view.
  const marks = H.ring.doorMarks || [];
  if (!marks.length) fails.push('P9 no door numbers registered on H.ring.doorMarks');
  for (const m of marks) if (m.s0 - m.jamb < DOOR_GAP - 1e-6) fails.push('P9 door number "' + m.label + '" starts ' + (m.s0 - m.jamb).toFixed(3) + ' m from the jamb (< ' + DOOR_GAP + ' m)');
  notes.push(marks.length + ' cabin door numbers');
  // Note: P10 (V-042) every door lamp has a dark bezel rim of at least BEZEL_RIM and glows at most GLOW_MAX (bloom smear).
  const lamps = H.ring.doorLamps || [];
  if (!lamps.length) fails.push('P10 no door lamps registered on H.ring.doorLamps');
  const bad = lamps.filter((l) => l.rim < BEZEL_RIM - 1e-6 || l.glow > GLOW_MAX + 1e-6);
  if (bad.length) fails.push('P10 ' + bad.length + ' of ' + lamps.length + ' door lamps without a ' + BEZEL_RIM * 1000 + ' mm bezel or glowing above ' + GLOW_MAX + ' (first ' + bad[0].door + ': rim ' + bad[0].rim.toFixed(3) + ', glow ' + bad[0].glow + ')');
  notes.push(lamps.length + ' door lamps');
  // Note: P11 (V-054 part 2) aiming at a control from 0.6 m in front returns that control and an aim-ring model matrix centred on it (2 mm); aiming away returns nothing.
  let aimOk = 0, aimTried = 0;
  const ctl = new Map(OPS.panelControls.list().map((c) => [c.id, c]));
  for (const st of OPS.panelControls.stations().filter((q) => q.placed && q.pz === 'ring' && q.style !== 'callpoint' && q.normal).slice(0, 12)) for (const c of st.controls.map((id) => ctl.get(id)).filter((q) => q && q.pos && !q.foreign).slice(0, 2)) {
    c.normal = st.normal;
    aimTried++;
    const eye = [0, 1, 2].map((k) => c.pos[k] + c.normal[k] * 0.6), look = c.normal.map((x) => -x);
    const a = OPS.panelControls.aimTest(eye, look), away = OPS.panelControls.aimTest(eye, c.normal);
    const m = a && a.model, dm = m ? Math.hypot(m[12] - c.pos[0], m[13] - c.pos[1], m[14] - c.pos[2]) : Infinity;
    if (!a || a.id !== c.id) fails.push('P11 ' + c.id + ': aiming at the control returns ' + (a ? a.id : 'nothing'));
    else if (dm > 0.002) fails.push('P11 ' + c.id + ': aim ring ' + (m ? dm.toFixed(3) + ' m off the control' : 'has no model matrix'));
    else aimOk++;
    if (away) fails.push('P11 ' + c.id + ': looking away still aims ' + away.id);
  }
  if (aimTried < 10) fails.push('P11 only ' + aimTried + ' controls could be aimed at (>= 10 expected)');
  notes.push(aimOk + ' of ' + aimTried + ' aimed controls carry the ring');
  // Note: P12 (V-054 part 3) both legend lines of the plate go through fitLegend capped at LEGEND_FIT (<= 0.96) of the cell width (source check).
  const fitUses = (src.match(/fitLegend\(ctx, [^;]*CELL_W \* sx \* LEGEND_FIT\)/g) || []).length, fitVal = /const LEGEND_FIT = ([0-9.]+);/.exec(src);
  if (fitUses < 2) fails.push('P12 only ' + fitUses + ' legend lines use fitLegend with CELL_W * sx * LEGEND_FIT (2 expected)');
  if (!fitVal || !(parseFloat(fitVal[1]) > 0.5 && parseFloat(fitVal[1]) <= 0.96)) fails.push('P12 LEGEND_FIT is ' + (fitVal ? fitVal[1] : 'missing') + ' (0.5..0.96 expected)');
  notes.push('legend fit ' + (fitVal ? fitVal[1] : '?') + ' on ' + fitUses + ' lines');
  // Note: P13 (V-037) row view: from ROW_BACK m along the aisle (both directions) at EYE_H, no station/console plate within ROW_RANGE m may be hidden by a kit cabinet box (more than HIDE_FRAC of a 3x3 sample grid on the plate).
  const FX = H.opsFx, kits = FX ? FX.stations().filter((s) => s.zone === 'ring') : [];
  if (kits.length < 50) fails.push('P13 only ' + kits.length + ' ring kit stations on H.opsFx (>= 50 expected)');
  const box = (FX && FX.kitBox) || { hw: 0.26, hd: 0.46, cx: 0.05, h: 2.0 };
  const frames = kits.map((s) => {
    const m = H.geo.basis(s.pos, s.yaw), T = (x, y, z) => H.m4.transformPoint([0, 0, 0], m, [x, y, z]), o = T(0, 0, 0);
    return { id: s.id, o, ex: sub(T(1, 0, 0), o), ey: sub(T(0, 1, 0), o), ez: sub(T(0, 0, 1), o) };
  });
  const toLocal = (f, p) => { const d = sub(p, f.o); return [dot(d, f.ex), dot(d, f.ey), dot(d, f.ez)]; };
  // Note: slab test of the segment a..b against the kit box in the kit's own frame (x depth, y up, z width).
  const blocked = (f, a, b) => {
    const A = toLocal(f, a), B = toLocal(f, b), lo = [box.cx - box.hw, 0, -box.hd], hi = [box.cx + box.hw, box.h, box.hd];
    let t0 = 0, t1 = 1;
    for (let k = 0; k < 3; k++) {
      const d = B[k] - A[k];
      if (Math.abs(d) < 1e-9) { if (A[k] < lo[k] || A[k] > hi[k]) return false; continue; }
      let u = (lo[k] - A[k]) / d, v = (hi[k] - A[k]) / d;
      if (u > v) { const x = u; u = v; v = x; }
      t0 = Math.max(t0, u); t1 = Math.min(t1, v);
      if (t0 > t1) return false;
    }
    return true;
  };
  const roleP = role.filter((g) => !g.desk);
  let rowViews = 0;
  const hiddenSeen = new Set();
  for (const f of frames) {
    for (const sgn of [1, -1]) {
      const base = [f.o[0] + f.ex[0] * ROW_AISLE + f.ez[0] * ROW_BACK * sgn, f.o[1] + f.ex[1] * ROW_AISLE + f.ez[1] * ROW_BACK * sgn, f.o[2] + f.ex[2] * ROW_AISLE + f.ez[2] * ROW_BACK * sgn];
      // Note: kit up is the local +Y (radial); the eye stands EYE_H above the floor along it.
      const eye = [base[0] + f.ey[0] * EYE_H, base[1] + f.ey[1] * EYE_H, base[2] + f.ey[2] * EYE_H];
      rowViews++;
      for (const g of roleP) {
        if (dist(g.pos, eye) > ROW_RANGE || dot(sub(eye, g.pos), g.n) <= 0) continue;
        const r = cross(g.up, g.n);
        let hid = 0, n = 0;
        for (const i of [-0.4, 0, 0.4]) for (const j of [-0.4, 0, 0.4]) {
          const p = [0, 1, 2].map((k) => g.pos[k] + r[k] * g.w * i + g.up[k] * g.h * j);
          n++;
          if (frames.some((F) => dist(F.o, p) < ROW_RANGE + 1 && blocked(F, eye, p))) hid++;
        }
        const key = g.label + '@' + (g.owner || '');
        if (hid / n > HIDE_FRAC && !hiddenSeen.has(key)) { hiddenSeen.add(key); fails.push('P13 plate "' + g.label + '" (' + (g.owner || g.site) + ') ' + hid + '/' + n + ' hidden by a kit cabinet from ' + ROW_BACK + ' m along the row at ' + f.id + (sgn > 0 ? ' (+)' : ' (-)')); }
      }
    }
  }
  notes.push(frames.length + ' kit cabinets, ' + rowViews + ' row views at ' + ROW_BACK + ' m, ' + hiddenSeen.size + ' plates hidden, kit box height ' + box.h + ' m');
  return { ok: fails.length === 0, notes, fails };
}

async function main() {
  let H;
  try { ({ H } = await loadShip({ log: () => {}, patch, modules: DEFAULT_MODULES.concat(['ops-fx']) })); } catch (e) { throw patchErr || e; }
  if (patchErr) throw patchErr;
  if (MUTANT && !patched) throw new Error('mutant ' + MUTANT + ': target file was never loaded');
  const r = audit(H);
  if (JSON_OUT) console.log(JSON.stringify(r));
  else { for (const n of r.notes) console.log('note: ' + n); for (const f of r.fails) console.log('FAIL ' + f); console.log(r.ok ? 'PASS plate-mount' : 'FAIL plate-mount (' + r.fails.length + ')'); }
  return r;
}
module.exports = { audit };
if (require.main === module) {
  if (process.argv.some((a) => a.startsWith('--mutate='))) {
    runMutant(MUTANT, Object.keys(MUTANTS), async () => {
      const r = await main(), T = TARGET[MUTANT], hit = r.fails.find((f) => f.startsWith(T + ' '));
      return { failed: hit ? 1 : 0, detail: hit || (r.ok ? '' : 'failed only outside ' + T + ': ' + r.fails[0]) };
    });
  } else {
    main().then((r) => process.exit(r.ok ? 0 : 1), (e) => { console.error(e); process.exit(2); });
  }
}
