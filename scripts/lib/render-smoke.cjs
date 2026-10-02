'use strict';
// Note: Node render smoke (no browser): real simulation sandbox plus the DOM stub; renders terminal views detached via OPS.ui.renderDetached.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require('./simulation.cjs');
const { createDocument } = require('./dom-stub.cjs');
const JS0 = path.resolve(__dirname, '../../public/endurance/js');
async function createRenderer(opts = {}) {
  // Attention: the DOM half of 87-ops-ui.js loads only when document exists at file load, so the stub is injected into the context before the worker files run.
  const JS = opts.directory || JS0;
  const doc = createDocument();
  const realCreate = vm.createContext;
  vm.createContext = (sb) => { sb.document = doc; sb.getComputedStyle = () => ({ fontSize: '13px', font: '13px monospace' }); sb.requestAnimationFrame = (f) => setTimeout(f, 0); sb.setInterval = () => 0; sb.clearInterval = () => {}; sb.window = sb; sb.getComputedStyle.call = Function.prototype.call; return realCreate(sb); };
  let w;
  try { w = createSimulation({ seed: opts.seed || 731, directory: opts.directory }); } finally { vm.createContext = realCreate; }
  await w.init();
  for (const f of (opts.extraFiles || ['87c-ops-grid.js', '87d-ops-docview.js'])) vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), w.sandbox, { filename: path.join(JS, f) });
  const ev = (src) => vm.runInContext(`(() => { ${src} })()`, w.sandbox);
  // Note: render(termId, view) returns the detached element; throws on a view fault.
  const render = (id, view) => { w.sandbox.__r = null; vm.runInContext(`globalThis.__r = H.ops.ui.renderDetached(${JSON.stringify(id)}, ${JSON.stringify(view)});`, w.sandbox); return w.sandbox.__r; };
  return { w, doc, ev, render, views: (id) => ev(`return H.ops.ui.views(${JSON.stringify(id)});`), terminals: () => ev('return H.ops.term.list().map((t) => ({ id: t.id, role: t.role, caps: t.caps, subsystem: t.subsystem }));'), close: () => w.close && w.close() };
}
module.exports = { createRenderer };
