#!/usr/bin/env node
'use strict';
// Note: G22.3 / C-010 / C-024: the Controls tab of every console lists only controls that are registered and physically placed; a stale reference fails across all consoles.
// Note: evidence class Simulation verified (real view code rendered detached for every terminal + headless placement), not a route walk and not a fresh-player result.
// Usage: node scripts/guided-controls-truth-check.cjs [--mutate=NAME]   (exit 1 on failure; a mutant must exit 1 with MUTANT-KILLED)
// Note: mutants: unplaced (a listed control has no placement), stale-literal (a control id literal that is not registered), stale-registry (a listed id missing from the registry).
const fs = require('node:fs');
const path = require('node:path');
const { createRenderer } = require('./lib/render-smoke.cjs');
const { loadShip } = require('./lib/ship-headless.cjs');
const { killed, survived, broken, checkName } = require('./lib/mutate.cjs');

const MUTATE = ((process.argv.find((x) => x.startsWith('--mutate=')) || '').slice(9)) || null;
const MUTANTS = ['unplaced', 'stale-literal', 'stale-registry'];
if (MUTATE) checkName(MUTATE, MUTANTS);
const JS = path.join(__dirname, '../public/endurance/js');
const fails = [];
const need = (c, m) => { if (!c) fails.push(m); };

(async () => {
  let r, ship;
  try { r = await createRenderer({ seed: 731 }); ship = await loadShip({ log() {} }); } catch (e) { if (MUTATE) broken(MUTATE, e); throw e; }
  const registry = new Set(r.ev('return H.ops.consoles.controls().map((c) => c.id);'));
  const OPS = ship.H.ops;
  const panel = new Map(OPS.panelControls.list().map((c) => [c.id, c]));
  const stations = new Map(OPS.panelControls.stations().map((s) => [s.id, s]));
  // Note: a control with a panel station is placed only when it has a pose; ids without a station (lift cab and landing buttons) are placed by their own module.
  const placed = (id) => { const c = panel.get(id); return c ? !!c.pos && !!(stations.get(c.station) || {}).placed : true; };
  if (MUTATE === 'unplaced') panel.set('cw.ack.haven_a', Object.assign({}, panel.get('cw.ack.haven_a'), { pos: null }));
  if (MUTATE === 'stale-registry') registry.delete('lighting.core.scene_selector');

  let consoles = 0, rows = 0;
  const per = [];
  for (const t of r.terminals()) {
    let views = [];
    try { views = r.views(t.id) || []; } catch (e) { views = []; }
    const names = views.map((v) => (Array.isArray(v) ? v[0] : v && v.id ? v.id : v));
    if (!names.includes('controls')) continue;
    consoles++;
    let el;
    try { el = r.render(t.id, 'controls'); } catch (e) { need(false, t.id + ': Controls view threw ' + String(e.message).slice(0, 80)); continue; }
    const ids = el.querySelectorAll('[data-item]').map((e) => e.getAttribute('data-k') || '').filter((k) => k.startsWith('ctl:')).map((k) => k.slice(4));
    rows += ids.length;
    per.push(t.id + ':' + ids.length);
    for (const id of ids) {
      need(registry.has(id), t.id + ' lists "' + id + '" which is not a registered control');
      need(placed(id), t.id + ' lists "' + id + '" which has no placement in the world');
    }
  }
  need(consoles >= 5, 'only ' + consoles + ' consoles with a Controls tab were found');
  need(rows > 0, 'no control rows rendered');

  // Note: source rule: every control-id literal in the view and control files names a registered control (a hard-coded stale id fails here).
  const files = fs.readdirSync(JS).filter((f) => /^(87[\w-]*|95-ops-controls)\.js$/.test(f));
  const re = /'([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+_(?:button|switch|selector|key))'/g;
  let literals = 0;
  for (const f of files) {
    let txt = fs.readFileSync(path.join(JS, f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    if (MUTATE === 'stale-literal' && f === '87-ops-ui.js') txt += "\nconst X = 'lighting.core.removed_switch';";
    for (const m of txt.matchAll(re)) { if (m[1].startsWith('fire.det.')) continue; literals++; need(registry.has(m[1]), f + ' hard-codes control id "' + m[1] + '" which is not registered'); }
  }
  if (MUTATE) { if (fails.length) killed(MUTATE, fails[0]); survived(MUTATE, 'no failure'); }
  if (fails.length) { for (const x of fails.slice(0, 20)) console.log('FAIL ' + x); process.exit(1); }
  console.log('PASS controls-truth: ' + consoles + ' consoles, ' + rows + ' listed controls all registered and placed; ' + literals + ' control-id literals all registered');
  console.log(per.join(' '));
  process.exit(0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
