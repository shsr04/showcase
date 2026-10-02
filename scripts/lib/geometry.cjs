// Note: headless ship geometry + physics for route proofs: the real 00/01/08/20/30/35/36 modules and the real ops worker files run in ONE Node VM context; drawing APIs are inert stubs.
// Note: no browser; the player is the real 08-physics capsule, doors are the real colliders, gate leaves follow the real plant model.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '../../public/endurance/js');
const nativeNames = ['Math', 'JSON', 'Date', 'Map', 'Set', 'Symbol', 'Promise', 'Error', 'Number', 'String', 'Boolean', 'Array', 'Object', 'RegExp', 'isFinite', 'parseFloat', 'parseInt', 'Float32Array', 'Float64Array', 'Uint8Array', 'Uint16Array', 'Uint32Array', 'Int32Array', 'ArrayBuffer', 'WeakMap', 'Int8Array'];

// Note: inert callable stand-in: any property is another stub, any call returns a stub, it coerces to 0 / ''.
function makeStub(name) {
  const fn = function () {};
  const handler = {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'length') return 0;
      if (k === 'then') return undefined;
      if (k === Symbol.iterator) return function* () {};
      if (!(k in t)) t[k] = makeStub(name + '.' + String(k));
      return t[k];
    },
    set(t, k, v) { t[k] = v; return true; },
    apply() { return makeStub(name + '()'); },
    construct() { return makeStub('new ' + name); },
  };
  return new Proxy(fn, handler);
}

// Note: names of modules that draw or play; they are replaced by stubs unless a real module defines them first.
const STUB_NAMES = ['gl', 'glsl', 'mat', 'MeshBuilder', 'render', 'panel', 'glass', 'post', 'sky', 'audio', 'shadow', 'lights', 'ui', 'env', 'time', 'camera', 'status', 'input', 'text', 'font', 'screensKit', 'veg', 'fx', 'dust', 'particles', 'water', 'veg', 'garden', 'elevators', 'shipmap', 'ambience', 'sound'];

function load(options = {}) {
  const messages = [];
  const sandbox = {
    console: options.quiet === false ? console : { log() {}, warn() {}, info() {}, error: (...a) => messages.push(a.map(String).join(' ')) },
    URLSearchParams, TextEncoder, TextDecoder, setTimeout, clearTimeout,
    performance: { now: () => 0 },
    location: { search: '', href: 'http://offline/endurance/' },
    addEventListener() {}, removeEventListener() {}, getComputedStyle: () => ({ getPropertyValue: () => '' }), innerWidth: 960, innerHeight: 540,
    postMessage() {},
    document: { hidden: false, body: makeStub('body'), documentElement: makeStub('html'), head: makeStub('head'), addEventListener() {}, removeEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => makeStub('el') },
  };
  sandbox.self = sandbox; sandbox.window = sandbox;
  sandbox.__HALCYON_BOOT = { seed: options.seed ?? 731, storage: {}, search: options.search ?? '?newrun=1' };
  sandbox.__halcyonBootErrors = [];
  sandbox.__halcyonFileError = (file, e) => { throw new Error('load ' + file + ': ' + (e && e.stack || e)); };
  const store = new Map();
  sandbox.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  sandbox.__stubs = { makeStub };
  vm.createContext(sandbox);
  vm.runInContext('let ' + nativeNames.map((n) => n + '=globalThis.' + n).join(',') + ';', sandbox);
  vm.runInContext('const H = (self.H = self.H || {}); function __halcyonFileErrorX(){}', sandbox);
  // Note: options.patch = [[file, from, to]] edits the source text in the vm copy only (mutant probes); the anchor must occur exactly once.
  const patched = (name, text) => { for (const [f, from, to] of options.patch || []) if (f === name) { if (text.split(from).length !== 2) throw new Error('patch ' + f + ': anchor not found exactly once: ' + from); text = text.replace(from, () => to); } return text; };
  const run = (name) => vm.runInContext(patched(name, fs.readFileSync(path.join(DIR, name), 'utf8')), sandbox, { filename: path.join(DIR, name), timeout: 120000 });
  const loaded = [];
  const L = (name) => { run(name); loaded.push(name); };
  // Note: real foundation first (namespace, math, physics), then the worker files in manifest order (the ops plant), then inert drawing stubs, then the geometry modules.
  L('00-namespace.js'); L('01-math.js');
  // Note: only the pure H.geo helper block of 04-material.js is run (the rest needs WebGL).
  { const src = fs.readFileSync(path.join(DIR, '04-material.js'), 'utf8'), a = src.indexOf('H.geo = (() => {'), b = src.indexOf('H.mat = (() => {');
    if (a < 0 || b < a) throw new Error('04-material.js: H.geo block not found');
    vm.runInContext(src.slice(a, b), sandbox, { filename: '04-material.js(geo)' }); }
  vm.runInContext('H.input = { move: [0, 0], sprint: false, run: false, jumpQueued: false, pushQueued: false, look: [0, 0] }; H.time = __stubs.makeStub("H.time"); H.time.real = 0; H.camera = { pos: [0, 0, 0], mode: "walk" };', sandbox);
  vm.runInContext('H.status = __stubs.makeStub("H.status"); H.status.gateStates = [];', sandbox);
  vm.runInContext('H.env = { eclipsePrep: 0, lampLevel: 1, sunFrac: 1 };', sandbox);
  const stubNames = JSON.stringify(STUB_NAMES.filter((n) => !['input', 'time', 'camera', 'status', 'env'].includes(n)));
  vm.runInContext(`for (const n of ${stubNames}) if (!H[n]) H[n] = __stubs.makeStub('H.' + n);`, sandbox);
  // Note: options.sprintSpeed (m/s) patches ONLY the sprint constant in the vm copy of 08-physics (informational speed baselines, e.g. 22 m/s); the file on disk is untouched.
  if (options.sprintSpeed) { const src = fs.readFileSync(path.join(DIR, '08-physics.js'), 'utf8'), pat = 'inp.sprint ? 14 :'; if (!src.includes(pat)) throw new Error('08-physics.js: sprint constant not found'); vm.runInContext(src.replace(pat, 'inp.sprint ? ' + Number(options.sprintSpeed) + ' :'), sandbox, { filename: path.join(DIR, '08-physics.js'), timeout: 120000 }); loaded.push('08-physics.js(sprint ' + options.sprintSpeed + ')'); } else L('08-physics.js');
  const manifest = fs.readFileSync(path.join(DIR, 'worker-manifest.js'), 'utf8');
  const workerFiles = JSON.parse(/__HALCYON_WORKER_FILES\s*=\s*(\[[^;]*\]);/.exec(manifest)[1]).filter((n) => n !== '00-namespace.js' && n !== '01-math.js');
  for (const n of workerFiles) L(n);
  // Note: kit modules are real so the ring places the same props and colliders as in the app.
  for (const n of ['35-props.js', '36-screens.js', '20-structure.js', '30-ring.js']) L(n);
  // Note: options.extra lists more render-side files run after the ring (e.g. '61-level-lifts.js' for the level lift checks); their modules init in boot like the rest.
  for (const n of options.extra || []) L(n);
  // Note: the level lift cabs, doors and colliders (main thread only) are real too, so the Home Core lift can be ridden headlessly; absent on trees without 61-level-lifts.js.
  if (!(options.extra || []).includes('61-level-lifts.js') && options.levelLifts !== false && fs.existsSync(path.join(DIR, '61-level-lifts.js'))) L('61-level-lifts.js');
  // Note: the belt drive provider (62-belt-drive.js, floor-drive channel of 08-physics) is real in every headless world; its mirror stays empty (belts stopped) until a check feeds H.beltDrive.set.
  if (options.beltDrive !== false && fs.existsSync(path.join(DIR, '62-belt-drive.js'))) L('62-belt-drive.js');
  return { sandbox, H: sandbox.H, run, loaded, messages, DIR, evalIn: (src) => vm.runInContext(src, sandbox), makeStub };
}

module.exports = { load, makeStub, DIR };
