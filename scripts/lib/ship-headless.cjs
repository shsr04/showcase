'use strict';
// Note: headless loader: runs ALL scripts of public/endurance/index.html (except 99-main and app-finish) in a node:vm sandbox with inert DOM/WebGL stubs.
// Note: then runs the module inits/lateInits the browser runs for ring geometry, ops core and the console/panel placement (87-ops-ui placeAll, 95-ops-controls placeStation).
// Warning: nothing is drawn; ~20 s. Garden, vegetation, sky, post, audio, UI and ship map modules are not initialised (they do not change ring-room placement).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '../../public/endurance/js');
// Note: log line prefixes that mean the product did not load cleanly.
const FATAL_LOG = /^(LOAD FAIL|boot error|console\.error)/;
const SKIP_FILES = new Set(['99-main.js', 'app-finish.js']);
const DEFAULT_MODULES = ['structure', 'ring', 'routes', 'screens', 'ops', 'ops-plant', 'ops-flight', 'ops-services', 'ops-lang', 'ops-content', 'ops-docs', 'ops-save', 'ops-lifts', 'ops-belts', 'ops-bind', 'ops-terms', 'ops-ui', 'ops-cw', 'ops-damage', 'ops-campaign', 'ops-controls-reg', 'ops-controls'];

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

function scriptList() {
  const html = fs.readFileSync(path.join(DIR, '../index.html'), 'utf8');
  return [...html.matchAll(/<script src="js\/([^"]+)"/g)].map((m) => m[1]).filter((f) => !SKIP_FILES.has(f));
}

async function loadShip(opts = {}) {
  // Warning: without a caller log a script that fails to load is an error, never silent (rm16-L2).
  // Attention: a caller log may print, never swallow: fatal lines (LOAD FAIL, boot error, console.error from the product wrapper) always throw (rm17-L2/Y5).
  const log = (m) => { if (opts.log) opts.log(m); if (!opts.tolerateLoadErrors && FATAL_LOG.test(m)) throw new Error(m); };
  const want = new Set(opts.modules || DEFAULT_MODULES);
  const sandbox = {
    console: { log() {}, warn() {}, info() {}, error: (...a) => log('console.error ' + a.map(String).join(' ').slice(0, 200)) },
    setTimeout, clearTimeout, performance, URLSearchParams, TextEncoder, TextDecoder,
    location: { search: '', href: 'http://x/' },
    navigator: { userAgent: 'node', hardwareConcurrency: 4 },
    addEventListener() {}, removeEventListener() {}, requestAnimationFrame() {}, devicePixelRatio: 1, innerWidth: 960, innerHeight: 540,
    getComputedStyle() { return {}; },
  };
  sandbox.window = sandbox; sandbox.self = sandbox;
  sandbox.document = stub('document');
  vm.createContext(sandbox);
  for (const f of scriptList()) {
    try { vm.runInContext(opts.patch ? opts.patch(f, fs.readFileSync(path.join(DIR, f), 'utf8')) : fs.readFileSync(path.join(DIR, f), 'utf8'), sandbox, { filename: f }); } catch (e) { log('LOAD FAIL ' + f + ': ' + String(e.message).slice(0, 200)); }
  }
  const H = sandbox.H;
  if (!H) throw new Error('H namespace missing after load');
  H.gl.ctx = stub('glctx');
  if (!H.water) H.water = new Proxy({}, { get: () => () => {} });
  if (!H.veg) H.veg = new Proxy({}, { get: () => () => {} });
  const ctx = { gl: stub('gl'), progress() {}, Q: H.Q };
  const mods = H.modules.slice().sort((a, b) => a.order - b.order).filter((m) => want.has(m.name));
  for (const m of mods) {
    if (!m.init) continue;
    try { await m.init(ctx); } catch (e) { log('init FAIL ' + m.name + ': ' + String(e.stack).split('\n').slice(0, 4).join(' | ')); throw e; }
  }
  for (const m of mods) {
    if (!m.lateInit) continue;
    try { await m.lateInit(ctx); } catch (e) { log('lateInit FAIL ' + m.name + ': ' + String(e.stack).split('\n').slice(0, 4).join(' | ')); throw e; }
  }
  for (const e of sandbox.__halcyonBootErrors || []) log('boot error: ' + (e && e.stack ? String(e.stack).split('\n')[0] : JSON.stringify(e)).slice(0, 200));
  if (!H.ring || !H.ops || !H.ops.panelControls) throw new Error('ring or ops missing after init');
  return { H, sandbox };
}

module.exports = { loadShip, DIR, DEFAULT_MODULES };
