'use strict';
// Note: C-022/C-032 gate wall furniture (RC17-shots2-1, thread-014 D1, RC17-shots2-2): no status lamp covers a gate legend plate, no release-cabinet header plate touches a dP gauge disc, an unsupplied release cabinet shows a supply cue and a readable footer.
// Note: evidence class: Source/geometry (real placement code via lib/ship-headless.cjs, analytic plane overlap) plus Simulation verified for the plate drawing (recording 2D context); not a walkthrough or a rendered still. Usage: node scripts/guided-gate-plate-check.cjs [--json] [--mutate=lamp-low|plate-wide|nocue|tinyfoot|__list__]   (exit 1 on FAIL, about 25 s; mutant contract: lib/mutate.cjs)
const { loadShip } = require('./lib/ship-headless.cjs');
const { runMutant, replaceOnce } = require('./lib/mutate.cjs');
const JSON_OUT = process.argv.includes('--json');
const MUTANT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const MIN_FOOT_M = 0.014, LAMP_CLEAR = 0.02;

// Note: mutants rewrite product sources in the loader: lamp-low = legend plate back at the Thread 017 height 4.4 m; plate-wide = release header plate allowed 0.8 m half width; nocue = no supply cue on the plate; tinyfoot = footer back at 0.011 m.
const MUTANTS = {
  'lamp-low': ['37-routes.js', 'legendY = lampTop + 0.05 + 5.5 * 0.05', 'legendY = 4.4'],
  'plate-wide': ['95-ops-controls.js', 'GATE_REL_PLATE_HALF = 0.5', 'GATE_REL_PLATE_HALF = 0.1'],
  'nocue': ['95-ops-controls.js', 'cue = (q) => (q.cue ? safe(q.cue, null) : null)', 'cue = () => null'],
  'tinyfoot': ['95-ops-controls.js', 'FOOT_CAP = 0.02', 'FOOT_CAP = 0.011'],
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
// Note: circle (centre c, radius r, in the plate plane) against the plate rectangle: distance from the circle centre to the rectangle.
function circleHitsPlate(sg, c, r, clear) {
  const d = sub(c, sg.pos), rt = cross(sg.up, sg.n), x = dot(d, rt), y = dot(d, sg.up), z = dot(d, sg.n);
  if (z < -0.05 || z > 1.0) return null;
  const dx = Math.max(Math.abs(x) - sg.w / 2, 0), dy = Math.max(Math.abs(y) - sg.h / 2, 0);
  return Math.hypot(dx, dy) < r + clear ? { x, y, z } : null;
}

// Note: recording 2D context: remembers every fillText with its font size (px) so the plate drawing can be asserted without a browser.
function recCtx() {
  const calls = [];
  const c = { calls, font: '', fillStyle: '', strokeStyle: '', textAlign: '', textBaseline: '', lineWidth: 1 };
  for (const k of ['fillRect', 'beginPath', 'arc', 'stroke', 'moveTo', 'lineTo', 'fill', 'save', 'restore', 'clearRect', 'rect', 'closePath']) c[k] = () => {};
  const pxOf = () => parseFloat((/(\d+(?:\.\d+)?)px/.exec(c.font) || [0, 10])[1]);
  c.measureText = (s) => ({ width: String(s).length * pxOf() * 0.6 });
  c.fillText = (s, x, y) => calls.push({ s: String(s), x, y, px: pxOf(), fill: c.fillStyle, align: c.textAlign });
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
  // Note: G2 (D1) the header plate of every release cabinet against the dP gauge discs of the same wall (the disc is the lens bbox of radius gaugeR at gaugeH).
  const stations = H.ops.panelControls.stations().filter((s) => /^station\.gate_/.test(s.id));
  notes.push(stations.length + ' release stations');
  if (!stations.length) fails.push('G0 no release stations found');
  const hdrs = signs.filter((s) => s.site === 'station-role');
  for (const s of stations) {
    const gi = H.C.GATE_TAGS.findIndex((t) => s.id.startsWith('station.gate_' + t + '_'));
    const f = H.geo.frameAt(th[gi]);
    for (const sg of [-1, 1]) {
      const g = H.geo.cyl(th[gi], kit.gaugeY, H.C.R_FLOOR - kit.gaugeH), gp = [g[0] + f.t[0] * sg * 0.4, g[1], g[2] + f.t[2] * sg * 0.4];
      const mine = hdrs.filter((q) => Math.hypot(q.pos[0] - s.pos[0], q.pos[1] - s.pos[1], q.pos[2] - s.pos[2]) < 1.6);
      for (const q of mine) { const hit = circleHitsPlate(q, gp, kit.gaugeR, 0.03); if (hit) fails.push('G2 ' + s.id + ': header plate "' + q.label + '" (' + q.w.toFixed(2) + ' m wide) touches the dP gauge disc of side ' + sg + ' (disc at x ' + hit.x.toFixed(2) + ' y ' + hit.y.toFixed(2) + ')'); }
    }
  }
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
  const ok = fails.length === 0;
  if (JSON_OUT) console.log(JSON.stringify({ ok, notes, fails }));
  else { for (const n of notes) console.log('note: ' + n); for (const f of fails) console.log('FAIL ' + f); console.log(ok ? 'PASS gate-plate' : 'FAIL gate-plate (' + fails.length + ')'); }
  return { ok, fails };
}
// Note: runner contract (lib/mutate.cjs): a killed mutant exits 1 with MUTANT-KILLED, a survivor 3, a stale anchor or crash 2.
if (process.argv.some((a) => a.startsWith('--mutate='))) {
  // Note: a mutant counts as killed only by its own group (lamp-low G1, plate-wide G2, nocue and tinyfoot G3), never by an unrelated failure.
  runMutant(MUTANT, Object.keys(MUTANTS), async () => {
    const r = await main(), TARGET = { 'lamp-low': 'G1', 'plate-wide': 'G2', nocue: 'G3', tinyfoot: 'G3' }[MUTANT], hit = r.fails.find((f) => f.startsWith(TARGET + ' '));
    return { failed: hit ? 1 : 0, detail: hit || (r.ok ? '' : 'failed only outside ' + TARGET + ': ' + r.fails[0]) };
  });
} else {
  main().then((r) => process.exit(r.ok ? 0 : 1), (e) => { console.error(e); process.exit(2); });
}
