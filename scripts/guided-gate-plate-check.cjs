'use strict';
// Note: C-022/C-032 gate wall furniture (RC17-shots2-1, thread-014 D1, RC17-shots2-2): no status lamp covers a gate legend plate, no release-cabinet header plate touches a dP gauge disc, an unsupplied release cabinet shows a supply cue and a readable footer.
// Note: evidence class: geometry/grid proof (real placement code via lib/ship-headless.cjs, analytic plane overlap) plus Simulation verified for the plate drawing (recording 2D context); not a walkthrough or a rendered still.
// Note: Usage: node scripts/guided-gate-plate-check.cjs [--json] [--mutate=lamp-low|plate-wide|cabinet-front|nocue|tinyfoot|legend-half|em-unrecorded|negzero|dup-hull|__list__]   (exit 1 on FAIL; mutant contract: lib/mutate.cjs)
const { loadShip } = require('./lib/ship-headless.cjs');
const { runMutant, replaceOnce } = require('./lib/mutate.cjs');
const JSON_OUT = process.argv.includes('--json');
const MUTANT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const MIN_FOOT_M = 0.014, LAMP_CLEAR = 0.02;
// Note: D3 legend legibility: the legend text unit (the sign's recorded font size `em`) must span at least MIN_EM_RAD seen from EM_EYE_M.
const MIN_EM_RAD = 0.0087, EM_EYE_M = 3;

// Note: mutants rewrite product sources in the loader: lamp-low = legend plate back at the Thread 017 height 4.4 m; plate-wide / cabinet-front see below; nocue = no supply cue on the plate; tinyfoot = footer back at 0.011 m.
const MUTANTS = {
  'lamp-low': ['37-routes.js', 'legendY = lampTop + 0.05 + 5.5 * 0.05', 'legendY = 4.4'],
  // Note: plate-wide = fixed-pose release cabinet body 0.8 m half width (wider than the lateral gap to the dP disc); cabinet-front = cabinet centred on the disc.
  'plate-wide': ['95-ops-controls.js', 'cols = Math.ceil(st.cells.length / st.rows); hw = Math.max(0.2,', 'cols = Math.ceil(st.cells.length / st.rows); hw = Math.max(0.8,'],
  'cabinet-front': ['95-ops-controls.js', 'GATE_REL_PLATE_HALF = 0.5', 'GATE_REL_PLATE_HALF = -0.3'],
  'nocue': ['95-ops-controls.js', 'cue = (q) => (q.cue ? safe(q.cue, null) : null)', 'cue = () => null'],
  'tinyfoot': ['95-ops-controls.js', 'FOOT_CAP = 0.02', 'FOOT_CAP = 0.011'],
  // Note: legend-half = passage legend font halved (0.05 -> 0.025 m).
  // Note: em-unrecorded = the sign no longer records its font size, so G4 has nothing to measure and must fail, not pass on NaN.
  'em-unrecorded': ['30-ring.js', "regSign(o.site || 'sign', str, M, w, hh, mount, o.route, base, px);", "regSign(o.site || 'sign', str, M, w, hh, mount, o.route, base);"],
  // Note: negzero = gate panel prints dP with plain toFixed (V-018); dup-hull = C&W strip keeps location segments the label already names.
  negzero: ['20-structure.js', 'fixedNoNegZero(dp, 3)', 'dp.toFixed(3)'],
  'dup-hull': ['90-ops-cw.js', 'function whereTail(label, where) {', 'function whereTail(label, where) { return where;'],
  'legend-half': ['37-routes.js', "'PEDESTRIAN PASSAGE · ' + name, 0.05,", "'PEDESTRIAN PASSAGE · ' + name, 0.025,"],
};
// Note: replaceOnce throws a MutantAnchorError for a stale anchor; the loader may wrap it, so the error is kept and rethrown after loadShip.
let patchErr = null, patched = false;
function patch(f, src) {
  const m = MUTANT && MUTANTS[MUTANT];
  if (!m || f !== m[0]) return src;
  try { const out = replaceOnce(src, m[1], m[2], f); patched = true; return out; } catch (e) { patchErr = e; throw e; }
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// Note: circle (centre c, radius r) against the plate rectangle within the depth window [z0, z1] along the plate normal: distance from the circle centre to the rectangle against radius plus clearance.
function hitsPlate(sg, c, r, clear, z0, z1) {
  const d = sub(c, sg.pos), rt = cross(sg.up, sg.n), x = dot(d, rt), y = dot(d, sg.up), z = dot(d, sg.n);
  if (z < z0 || z > z1) return null;
  const dx = Math.max(Math.abs(x) - sg.w / 2, 0), dy = Math.max(Math.abs(y) - sg.h / 2, 0);
  return Math.hypot(dx, dy) < r + clear ? { x, y, z } : null;
}
// Note: lamp against legend plate (in front of or just behind the plate) and planar projection overlap (either depth order, within 1.2 m).
const circleHitsPlate = (sg, c, r, clear) => hitsPlate(sg, c, r, clear, -0.05, 1.0);
const planarHit = (sg, c, r, clear) => hitsPlate(sg, c, r, clear, -1.2, 1.2);

// Note: recording 2D context: remembers every fillText with its font size (px) so the plate drawing can be asserted without a browser.
function recCtx() {
  const calls = [];
  const c = { calls, font: '', fillStyle: '', strokeStyle: '', textAlign: '', textBaseline: '', lineWidth: 1 };
  for (const k of ['fillRect', 'beginPath', 'arc', 'stroke', 'moveTo', 'lineTo', 'fill', 'save', 'restore', 'clearRect', 'rect', 'closePath']) c[k] = () => {};
  const pxOf = () => parseFloat((/(\d+(?:\.\d+)?)px/.exec(c.font) || [0, 10])[1]);
  c.measureText = (s) => ({ width: String(s).length * pxOf() * 0.6 });
  c.fillText = (s, x, y) => calls.push({ s: String(s), x, y, px: pxOf(), font: c.font, fill: c.fillStyle, align: c.textAlign });
  return c;
}

async function main() {
  let H;
  try { ({ H } = await loadShip({ log: () => {}, patch })); } catch (e) { throw patchErr || e; }
  if (patchErr) throw patchErr;
  if (MUTANT && !patched) throw new Error('mutant ' + MUTANT + ': target file was never loaded');
  const fails = [], notes = [];
  const kit = Object.assign({ lamp: { r: 0.12, off: 0.47, above: 0.45 }, spans: [[-47.7, -42.3, 3.2], [-3.9, 3.9, 3.8], [42.3, 47.7, 3.2]] }, H.structure.gateKit), th = H.C.GATE_THETA || [], signs = H.ring.signs;
  const kitOwn = H.structure.gateKit;
  const legends = signs.filter((s) => s.site === 'gate-legend');
  notes.push(th.length + ' gates, ' + legends.length + ' legend plates, kit ' + JSON.stringify({ lamp: kit.lamp, gaugeY: kit.gaugeY }));
  if (!kitOwn.lamp || !kitOwn.spans) fails.push('G0 H.structure.gateKit carries no lamp record / door spans (lamp and legend are not tied to one table)');
  if (legends.length < th.length * 4) fails.push('G0 coverage: ' + legends.length + ' gate legend plates (expected ' + th.length * 4 + ')');
  // Note: G1 every lamp lens (3 doors x 2 faces x gate) against every legend plate: the lens disc plus a clearance may not touch the plate rectangle.
  let pairs = 0;
  {
    for (let gi = 0; gi < th.length; gi++) {
      const f = H.geo.frameAt(th[gi]);
      for (const [a, b, h] of kit.spans) for (const sg of [-1, 1]) {
        const o = H.geo.cyl(th[gi], (a + b) / 2, H.C.R_FLOOR - (h + kit.lamp.above)), c = [o[0] + f.t[0] * sg * kit.lamp.off, o[1], o[2] + f.t[2] * sg * kit.lamp.off];
        for (const lg of legends) {
          if (Math.hypot(lg.pos[0] - c[0], lg.pos[1] - c[1], lg.pos[2] - c[2]) > 8) continue;
          pairs++;
          const hit = circleHitsPlate(lg, c, kit.lamp.r, LAMP_CLEAR);
          if (hit) fails.push('G1 gate ' + gi + ' door ' + (a + b) / 2 + ' side ' + sg + ': lamp lens covers legend "' + lg.label + '" (lamp at x ' + hit.x.toFixed(2) + ' y ' + hit.y.toFixed(2) + ' in the plate, plate ' + lg.w.toFixed(2) + ' x ' + lg.h.toFixed(2) + ' m)');
        }
      }
    }
  }
  notes.push(pairs + ' lamp/legend pairs tested');
  // Note: G2 (D1) the release cabinet (header plates and the body, floor to its top) against the dP gauge disc of the same wall: the planar projection of the disc may not touch either (a thing in front of the disc hides it).
  const stations = H.ops.panelControls.stations().filter((s) => /^station\.gate_/.test(s.id));
  notes.push(stations.length + ' release stations');
  if (!stations.length) fails.push('G0 no release stations found');
  const hdrs = signs.filter((s) => s.site === 'station-role');
  const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
  let plateCount = 0, bodyCount = 0;
  for (const s of stations) {
    const gi = H.C.GATE_TAGS.findIndex((t) => s.id.startsWith('station.gate_' + t + '_'));
    const f = H.geo.frameAt(th[gi]);
    // Note: up = inward radial at the station (the plates stand on posts, so match them by position off the vertical axis, not by 3D distance).
    const o0 = H.geo.cyl(th[gi], s.pos[1], H.C.R_FLOOR), o1 = H.geo.cyl(th[gi], s.pos[1], H.C.R_FLOOR - 1), up = unit(sub(o1, o0));
    const mine = hdrs.filter((q) => { const d = sub(q.pos, s.pos), v = dot(d, up); return Math.hypot(d[0] - up[0] * v, d[1] - up[1] * v, d[2] - up[2] * v) < 0.6 && v > 0.5 && v < 3; });
    if (!mine.length) fails.push('G2 ' + s.id + ': no header plate found above the cabinet (the guard would run on nothing)');
    plateCount += mine.length;
    if (!(s.top > 0.5)) fails.push('G2 ' + s.id + ': station record carries no cabinet top height');
    const body = { pos: [s.pos[0] + up[0] * s.top / 2, s.pos[1] + up[1] * s.top / 2, s.pos[2] + up[2] * s.top / 2], n: s.normal, up, w: 2 * s.hw, h: s.top };
    bodyCount++;
    for (const sg of [-1, 1]) {
      const g = H.geo.cyl(th[gi], kit.gaugeY, H.C.R_FLOOR - kit.gaugeH), gp = [g[0] + f.t[0] * sg * 0.4, g[1], g[2] + f.t[2] * sg * 0.4];
      for (const q of mine) { const hit = planarHit(q, gp, kit.gaugeR, 0.03); if (hit) fails.push('G2 ' + s.id + ': header plate "' + q.label + '" (' + q.w.toFixed(2) + ' m wide) touches the dP gauge disc of side ' + sg + ' (disc at x ' + hit.x.toFixed(2) + ' y ' + hit.y.toFixed(2) + ')'); }
      const hit = planarHit(body, gp, kit.gaugeR, 0.03);
      if (hit) fails.push('G2 ' + s.id + ': cabinet body (' + body.w.toFixed(2) + ' x ' + body.h.toFixed(2) + ' m) hides the dP gauge disc of side ' + sg + ' (disc at x ' + hit.x.toFixed(2) + ' y ' + hit.y.toFixed(2) + ')');
    }
  }
  notes.push(plateCount + ' header plates and ' + bodyCount + ' cabinet bodies tested against the dP discs');
  // Note: G3 (RC17-shots2-2) with the gate circuit dead the release cabinet says so in a readable footer; with supply it does not claim a battery state.
  const OPS = H.ops;
  const plate = (id) => (OPS.panelControls.drawPlateDebug ? OPS.panelControls.drawPlateDebug(id) : null);
  const probe = plate(stations[0] && stations[0].id);
  if (!probe) fails.push('G3 OPS.panelControls.drawPlateDebug(id) missing: the plate drawing cannot be asserted');
  else {
    for (const [supplied, want] of [[false, true], [true, false]]) {
      const ctx = recCtx(), r = probe(ctx, { rel: { supplied, cycles: 3, capacity: 3, state: 'ready' } });
      const foot = ctx.calls.filter((c) => c.y > r.h * 0.8);
      const cue = foot.find((c) => /SUPPLY/i.test(c.s));
      if (want && !cue) fails.push('G3 unsupplied release cabinet draws no supply cue in the footer (footer texts: ' + JSON.stringify(foot.map((c) => c.s)) + ')');
      if (!want && cue) fails.push('G3 supplied release cabinet draws a supply cue: ' + cue.s);
      for (const c of foot) { const m = c.px / r.sy; if (m < MIN_FOOT_M - 1e-9) fails.push('G3 footer "' + c.s + '" is ' + (m * 100).toFixed(2) + ' cm high (< ' + MIN_FOOT_M * 100 + ' cm)'); }
    }
  }
  // Note: G4 (D3) every gate legend plate's text unit seen from 3 m subtends at least MIN_EM_RAD.
  let minEm = Infinity;
  for (const lg of legends) { if (!(lg.em > 0)) { fails.push('G4 legend "' + lg.label + '" records no font size (em)'); continue; } const em = lg.em / EM_EYE_M; if (em < minEm) minEm = em; if (em < MIN_EM_RAD - 1e-9) fails.push('G4 legend "' + lg.label + '" em ' + em.toFixed(4) + ' rad from ' + EM_EYE_M + ' m (< ' + MIN_EM_RAD + ')'); }
  notes.push('G4 min legend em ' + minEm.toFixed(4) + ' rad from ' + EM_EYE_M + ' m over ' + legends.length + ' plates');
  // Note: G5 (V-018) a dP that rounds to zero prints 0.000 (never -0.000), and the C&W strip does not repeat a word of the alarm label in its location.
  {
    const A = H.ops.atmo, was = A.reading;
    let k = 0;
    A.reading = () => ({ pressureKPa: 101.3 + (k++ % 2) * 1e-7, o2Pct: 21, quality: 'good' });
    let rows = null;
    try { rows = H.structure.gatePanelRows(0, th[0]); } finally { A.reading = was; }
    const dpRow = rows && rows.find((r) => r[0] === '\u0394P');
    if (!dpRow) fails.push('G5 gate panel has no dP row under a stubbed pressure sample');
    else if (/^-0(\.0+)?$/.test(dpRow[1])) fails.push('G5 gate panel dP prints "' + dpRow[1] + '" (negative zero)');
    const CW = H.ops.cw, keepA = CW.S.alarms.slice();
    CW.S.alarms.length = 0;
    CW.S.alarms.push({ id: 'IMPACT:probe', code: 'IMPACT', cls: 'caution', title: 'HULL IMPACT', where: 'HULL \u00b7 SECTOR 4', acked: false, t: 0 });
    let ln = null;
    try { ln = CW.line(); } finally { CW.S.alarms.length = 0; keepA.forEach((a) => CW.S.alarms.push(a)); }
    if (!ln) fails.push('G5 C&W line() returned nothing for a seeded caution (the guard would run on nothing)');
    else if ((ln.text.match(/HULL/g) || []).length > 1) fails.push('G5 C&W strip repeats HULL: "' + ln.text + '"');
    notes.push('G5 dP row ' + (dpRow ? dpRow[1] : '-') + ', strip "' + (ln ? ln.text : '-') + '"');
  }
  const ok = fails.length === 0;
  if (JSON_OUT) console.log(JSON.stringify({ ok, notes, fails }));
  else { for (const n of notes) console.log('note: ' + n); for (const f of fails) console.log('FAIL ' + f); console.log(ok ? 'PASS gate-plate' : 'FAIL gate-plate (' + fails.length + ')'); }
  return { ok, fails };
}
// Note: runner contract (lib/mutate.cjs): a killed mutant exits 1 with MUTANT-KILLED, a survivor 3, a stale anchor or crash 2.
if (process.argv.some((a) => a.startsWith('--mutate='))) {
  // Note: a mutant counts as killed only by its own group (lamp-low G1, plate-wide and cabinet-front G2, nocue and tinyfoot G3, legend-half G4), never by an unrelated failure.
  runMutant(MUTANT, Object.keys(MUTANTS), async () => {
    const r = await main(), TARGET = { 'lamp-low': 'G1', 'plate-wide': 'G2', 'cabinet-front': 'G2', nocue: 'G3', tinyfoot: 'G3', 'legend-half': 'G4', 'em-unrecorded': 'G4', negzero: 'G5', 'dup-hull': 'G5' }[MUTANT], hit = r.fails.find((f) => f.startsWith(TARGET + ' '));
    return { failed: hit ? 1 : 0, detail: hit || (r.ok ? '' : 'failed only outside ' + TARGET + ': ' + r.fails[0]) };
  });
} else {
  main().then((r) => process.exit(r.ok ? 0 : 1), (e) => { console.error(e); process.exit(2); });
}
