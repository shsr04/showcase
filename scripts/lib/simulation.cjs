// The Node transport executes the same classic worker files as the app.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const nativeNames = ['Math','JSON','Date','Map','Set','Symbol','Promise','Error','Number','String','Boolean','Array','Object','RegExp','isFinite','parseFloat','parseInt','Float32Array','Float64Array','Uint8Array','Uint16Array','Uint32Array','Int32Array','ArrayBuffer','WeakMap','Int8Array'];
function createSimulation(options = {}) {
  const directory = fs.realpathSync(options.directory || path.join(__dirname, '../../public/endurance/js'));
  const storage = structuredClone(options.storage || {}), messages = [], pending = new Map(), listeners = new Set();
  let sequence = 0, fatal = null, closed = false;
  const fail = (error) => { fatal = error instanceof Error ? error : new Error(String(error)); for (const p of pending.values()) { clearTimeout(p.timer); p.reject(fatal); } pending.clear(); };
  const sandbox = { console, URLSearchParams, TextEncoder, TextDecoder, setTimeout, clearTimeout, performance: { now: () => options.now === undefined ? performance.now() : options.now }, location: { search: '', href: 'http://offline/endurance/' },
    addEventListener(name, listener) { if (name === 'message') listeners.add(listener); },
    removeEventListener(name, listener) { if (name === 'message') listeners.delete(listener); },
    postMessage(message) {
      const m = structuredClone(message); messages.push(m);
      if (m.type === 'storage-write') { if (m.bytes) storage[m.key] = new TextDecoder().decode(m.bytes); else if (m.value === null) delete storage[m.key]; else storage[m.key] = m.value; }
      if (m.type === 'boot-error' || (m.type === 'error' && !m.requestId)) { fail(new Error(m.error || m.data?.stack || m.data?.message || 'worker boot failed')); return; }
      const p = pending.get(m.requestId);
      if (p) { pending.delete(m.requestId); clearTimeout(p.timer); if (m.type === 'error') p.reject(new Error(m.data?.stack || m.data?.message || 'worker request failed')); else p.resolve(m.data); }
    }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  // One global lexical binding set avoids VM proxy overhead while preserving classic-script scope.
  vm.runInContext('let ' + nativeNames.map(n => n + '=globalThis.' + n).join(',') + ';', sandbox);
  const loadedFiles = [];
  sandbox.importScripts = (...files) => {
    for (const name of files) {
      if (typeof name !== 'string' || /[?#]/.test(name)) throw new Error('invalid worker import ' + name);
      const file = fs.realpathSync(path.resolve(directory, name));
      if (!file.startsWith(directory + path.sep) || path.extname(file) !== '.js') throw new Error('worker import escapes JS directory: ' + name);
      loadedFiles.push(file);
      vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file, timeout: options.executionTimeoutMs || 120000 });
    }
  };
  const dispatch = (message) => { if (closed) throw new Error('simulation closed'); if (fatal) throw fatal; for (const listener of [...listeners]) listener({ data: structuredClone(message) }); };
  try { sandbox.importScripts(options.worker || 'sim-worker.js'); dispatch({ type: 'boot', seed: options.seed ?? 731, storage, search: options.search ?? '?newrun=1' }); } catch (error) { fail(error); throw fatal; }
  function send(type, data = {}) {
    if (fatal) return Promise.reject(fatal);
    if (closed) return Promise.reject(new Error('simulation closed'));
    const requestId = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('worker request timed out: ' + type)); }, options.requestTimeoutMs || 120000);
      pending.set(requestId, { resolve, reject, timer });
      try { dispatch({ ...data, type, requestId }); } catch (error) { pending.delete(requestId); clearTimeout(timer); reject(error); }
    });
  }
  return { sandbox, loadedFiles, messages, send, init: (data) => send('init', data), jump: seconds => send('jump', { seconds }), serialize: async () => (await send('serialize')).value, command: async (path, args = []) => (await send('command', { path, args })).value, read: async (path, args = []) => (await send('read', { path, args })).value, storage: () => structuredClone(storage), close() { closed = true; fail(new Error('simulation closed')); listeners.clear(); } };
}
module.exports = { createSimulation, loadSimulation: createSimulation };
