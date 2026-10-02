'use strict';
// Note: headless loader: runs the real render-side scripts (namespace..screens) in a node:vm sandbox with inert WebGL/DOM stubs, then inits the 'structure' and 'ring' modules.
// Warning: nothing is drawn; only ring geometry data, ground providers, obstacles and door colliders are real. Nothing is cached on disk.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '../../public/endurance/js');
// Note: same order as the script list in public/endurance/index.html (render side only, up to the ring modules).
// Note: log line prefixes that mean the product did not load cleanly.
const FATAL_LOG = /^(LOAD FAIL|boot error|console\.error)/;
const FILES = ['app-bootstrap.js', '00-namespace.js', '01-math.js', '02-gl.js', '03-glsl.js', '04-material.js', '05-time.js', '06-camera.js', '07-input.js', '08-physics.js', '09-render.js', '10-sky.js', '15-post.js', '20-structure.js', '30-ring.js', '35-props.js', '36-screens.js', '37-routes.js'];
const INIT_MODULES = ['structure', 'ring', 'routes'];

// Note: inert callable stand-in; any property is another stub, any call returns a stub.
function stub(name) {
  const f = function () {};
  return new Proxy(f, {
    get: (t, k) => {
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'then') return undefined;
      if (k in t) return t[k];
      return stub(name + '.' + String(k));
    },
    apply: () => stub(name + '()'),
    construct: () => stub('new ' + name),
    set: () => true,
  });
}

// Note: opts.patch(file, source) -> source lets a check load a deliberately mutated tree (mutant proofs); omitted in normal runs.
async function loadRing(opts = {}) {
  // Warning: without a caller log a script that fails to load is an error, never silent (rm16-L2).
  // Attention: a caller log may print, never swallow: fatal lines (LOAD FAIL, boot error, console.error from the product wrapper) always throw (rm17-L2/Y5).
  const log = (m) => { if (opts.log) opts.log(m); if (!opts.tolerateLoadErrors && FATAL_LOG.test(m)) throw new Error(m); };
  const sandbox = {
    console: { log() {}, warn() {}, info() {}, error: (...a) => log('console.error ' + a.map(String).join(' ').slice(0, 200)) },
    setTimeout, clearTimeout, performance, URLSearchParams, TextEncoder, TextDecoder,
    location: { search: '', href: 'http://x/' },
    navigator: { userAgent: 'node', hardwareConcurrency: 4 },
    addEventListener() {}, removeEventListener() {}, requestAnimationFrame() {}, devicePixelRatio: 1, innerWidth: 960, innerHeight: 540,
  };
  sandbox.window = sandbox; sandbox.self = sandbox;
  sandbox.document = stub('document');
  vm.createContext(sandbox);
  for (const f of FILES) {
    try { vm.runInContext(opts.patch ? opts.patch(f, fs.readFileSync(path.join(DIR, f), 'utf8')) : fs.readFileSync(path.join(DIR, f), 'utf8'), sandbox, { filename: f }); } catch (e) { log('LOAD FAIL ' + f + ': ' + String(e.message).slice(0, 200)); }
  }
  const H = sandbox.H;
  if (!H) throw new Error('H namespace missing after load');
  H.gl.ctx = stub('glctx');
  if (!H.water) H.water = new Proxy({}, { get: () => () => {} });
  if (!H.veg) H.veg = new Proxy({}, { get: () => () => {} });
  const ctx = { gl: stub('gl'), progress() {}, Q: H.Q };
  for (const m of H.modules) {
    if (!INIT_MODULES.includes(m.name)) continue;
    try { await m.init(ctx); } catch (e) { log('init FAIL ' + m.name + ': ' + String(e.stack).split('\n').slice(0, 4).join(' | ')); throw e; }
  }
  for (const e of sandbox.__halcyonBootErrors || []) log('boot error: ' + (e && e.stack ? String(e.stack).split('\n')[0] : JSON.stringify(e)).slice(0, 200));
  if (!H.ring) throw new Error('H.ring missing after init');
  return { H, sandbox };
}

module.exports = { loadRing, DIR };
