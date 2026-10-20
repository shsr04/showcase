const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ALL = ['h0', 'route', 'watch', 'geometry', 'sign', 'blind'];
// Note: embedded bundle modules to probe groups; a module missing here maps to every probe.
const WALK = ['route', 'watch', 'geometry', 'sign', 'blind', 'h0'];
const MODULES = {
  '00-namespace.js': ALL, '01-math.js': ALL, '05-time.js': ALL, '06-camera.js': ALL, '07-input.js': ALL, '08-physics.js': WALK, '99-main.js': ALL,
  '02-gl.js': ['route', 'blind', 'h0'], '03-glsl.js': ['route', 'blind', 'h0'], '04-material.js': ['route', 'blind', 'h0'], '09-render.js': ['route', 'blind', 'h0'], '10-sky.js': ['route', 'blind', 'h0'], '15-post.js': ['route', 'blind', 'h0'],
  '20-structure.js': ['route', 'geometry', 'watch', 'sign', 'blind'], '30-ring.js': ['route', 'geometry', 'watch', 'sign', 'blind'],
  '35-props.js': ['route', 'h0', 'blind', 'geometry'], '36-screens.js': ['route', 'h0', 'blind'], '40-veg.js': ['route', 'blind'], '50-garden.js': ['route', 'blind'], '55-water.js': ['route', 'blind'],
  '60-elevators.js': ['route', 'geometry', 'blind'], '61-level-lifts.js': ['route', 'geometry', 'blind'], '62-belt-drive.js': ['route', 'geometry', 'blind'], '70-ui.js': ['h0', 'route', 'blind'], '71-shipmap.js': ['h0', 'route', 'blind'], '80-audio.js': ['h0'],
  '81-ops-core.js': ['route', 'h0', 'watch', 'blind'], '82-ops-lang.js': ['route', 'h0', 'blind'], '83-ops-plant.js': ['route', 'h0', 'watch', 'blind'], '84-ops-services.js': ['route', 'h0', 'watch', 'blind'],
  '85-ops-flight.js': ['route', 'h0', 'blind'], '86-ops-content.js': ['route', 'h0', 'blind'], '87-ops-ui.js': ['route', 'h0', 'blind'], '88-ops-save.js': ['route', 'h0'], '89-ops-bind.js': ['route', 'h0', 'watch', 'geometry', 'blind'], '89a-ops-belts.js': ['route', 'h0', 'watch', 'geometry', 'blind'],
  '90-ops-cw.js': ['route', 'h0', 'blind'], '91-ops-fx.js': ['route', 'h0', 'blind'], '92-ops-damage.js': ['route', 'h0', 'watch', 'blind'], '93-ops-dmgfx.js': ['route', 'h0', 'blind'], '94-ops-campaign.js': ['route', 'h0', 'blind'], '94c-ops-evidence.js': ['route', 'h0', 'blind'], '94a-ops-source.js': ['route', 'h0', 'blind'], '94b-ops-analysis.js': ['route', 'h0', 'blind'], '94b-ops-traffic.js': ['route', 'h0', 'blind'], '95-ops-controls.js': ['route', 'h0', 'blind'], '95a-ops-tablet.js': ['route', 'h0', 'blind'], '87e-ops-tablet-ui.js': ['route', 'h0', 'blind'],
  '87c-ops-grid.js': ['route', 'h0', 'blind'], '87h-ops-deps.js': ['route', 'h0', 'blind'],
  // Note: older parts and worker/boot glue were unlisted (every probe by default); named here so the coverage check can require an owner for every product file.
  '37-routes.js': ALL, '86a-ops-docs.js': ALL, '87a-ops-progui.js': ALL, '87r-ops-recfacts.js': ALL, '94d-ops-reception.js': ['route', 'h0', 'blind'], '94e-ops-science.js': ['route', 'h0', 'blind'], '87b-ops-faults.js': ALL, '87d-ops-docview.js': ALL, '87t-ops-thermal-view.js': ALL, '87w-ops-work.js': ALL,
  'app-bootstrap.js': ALL, 'app-finish.js': ALL, 'sim-worker.js': ALL, 'sim-worker-runtime.js': ALL, 'worker-manifest.js': ALL, 'worker-preamble.js': ALL,
  '96-ops-sim-host.js': ['route', 'h0', 'watch', 'geometry', 'blind'], 'sim-worker': ['route', 'h0', 'watch', 'geometry', 'blind'], 'page': ['h0', 'route', 'blind'],
};

// Note: names of product parts (js file basenames and 'page') with no owning probe group in the table; an unlisted part would silently map to every probe.
function unowned(names, modules = MODULES) {
  return names.filter(name => { const groups = modules[name]; return !Array.isArray(groups) || groups.length === 0 || !groups.every(g => ALL.includes(g)); });
}
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
// Note: splits the bundle into its embedded modules, the worker runtime and the remaining page (markup, styles, boot glue).
function bundleParts(file, text) {
  if (text === undefined) {
    const graph = require('./source-graph.cjs').sourceGraph(file);
    if (graph.length > 1) return Object.fromEntries(graph.map(asset => [asset.name === 'index.html' ? 'page' : path.basename(asset.name), sha(asset.source)]));
  }
  const src = text === undefined ? fs.readFileSync(file, 'utf8') : text, parts = {};
  const w0 = src.indexOf('<script type="text/plain" id="sim-worker">'), w1 = src.indexOf('</script>', w0);
  parts['sim-worker'] = sha(src.slice(w0, w1));
  const re = /\/\* ==== ([\w.-]+) ==== \*\//g, marks = [];
  let m;
  while ((m = re.exec(src))) if (m.index > w1) marks.push({ name: m[1], at: m.index });
  for (let i = 0; i < marks.length; i++) parts[marks[i].name] = sha(src.slice(marks[i].at, i + 1 < marks.length ? marks[i + 1].at : src.length));
  parts.page = sha(src.slice(0, w0) + src.slice(w1, marks.length ? marks[0].at : src.length));
  return parts;
}

function referenceParts(file, html, readReference) {
  if (!/<script\b[^>]*\bsrc\s*=/.test(html)) return bundleParts(null, html);
  const parts = { page: sha(html) };
  for (const asset of require('./source-graph.cjs').sourceGraph(file)) {
    if (!asset.name.endsWith('.js')) continue;
    const source = readReference(asset.name);
    if (source !== null && source !== undefined) parts[path.basename(asset.name)] = sha(source);
  }
  return parts;
}
module.exports = { bundleParts, referenceParts, unowned, MODULES, ALL, sha };
