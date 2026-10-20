'use strict';
/* ==== sim-worker-runtime.js ==== */
(() => {
  const boot = self.__HALCYON_BOOT || {};
  const O = H.ops;
  const forwarded = new Set(['ops-ev', 'ops-event', 'ops-op', 'ops-run', 'ops-diag', 'ops-control', 'ops-save', 'ops-save-compat', 'ops-fire', 'ops-damage', 'ops-injury', 'ops-cw', 'ops-stores', 'ops-record-lost', 'door-cue', 'lift-cue', 'impact']);
  let initialized = false;
  let inbox = Promise.resolve();
  let bulk = false;
  const watches = new Map();
  // Note: watches keyed by the player's exact position change every frame; they live in their own small table so they can never evict the stable views (gate leaves) the world still reads.
  const volatileWatches = new Map();
  // Note: F-ops-2: watches the table dropped at its cap; reported once so the host forgets their cached views.
  const evicted = [];
  // Note: machine channels (H.machineChannels, registered by 89-ops-bind lifts and 89a-ops-belts): per channel the changed field values since the last push; same 4 Hz snapshot, no extra messages (E-020).
  const lastMachine = new Map();
  function machineDelta() {
    const out = {};
    for (const ch of H.machineChannels || []) {
      const last = lastMachine.get(ch.key) || [];
      lastMachine.set(ch.key, last);
      const indices = [], values = [];
      for (let i = 0; i < ch.rows.length; i++) {
        for (let j = 0; j < ch.fields.length; j++) {
          const v = +ch.rows[i].m[ch.fields[j]] || 0;
          const k = i * ch.fields.length + j;
          if (last[k] !== v) { indices.push(k); values.push(v); last[k] = v; }
        }
      }
      out[ch.key] = { indices: new Uint16Array(indices), values: new Float64Array(values), extra: ch.pack ? ch.pack() : null };
    }
    return out;
  }

  function state() {
    const c = O.clock, r = O.run;
    const views = [];
    for (const table of [watches, volatileWatches]) {
      for (const [key, w] of table) {
        // Note: watches are re-read at most that often (seconds of world time).
        if (w.every && w.at !== undefined && c.t - w.at < w.every) continue;
        try {
          if (w.every) w.at = c.t;
          const value = JSON.parse(JSON.stringify(read(w.path, w.args)));
          const serial = JSON.stringify(value);
          if (serial !== w.last) { views.push({ key, value }); w.last = serial; }
        } catch (error) { table.delete(key); }
      }
    }
    return {
      clock: { t: c.t, acc: c.acc, tick: c.tick, DT: c.DT, epochHour: c.epochHour, epochDay: c.epochDay },
      run: { id: r.id, status: r.status, outcome: r.outcome, cause: r.cause, endedAt: r.endedAt },
      suspended: !!O.suspended,
      worldRunning: !!O.worldRunning(),
      save: O.save ? Object.assign({}, O.save.status) : null,
      machines: machineDelta(),
      evicted: evicted.splice(0),
      views,
      physiology: O.player ? Object.fromEntries(['health', 'dose', 'alive', 'cause', 'radiation', 'mask', 'carry', 'cohb', 'extinguisher'].map((key) => [key, O.player[key]])) : null,
    };
  }

  function c0() { return O.clock.t; }

  function send(type, data, requestId) {
    const transfer = [];
    const ms = data && data.machines ? data.machines : data && data.state && data.state.machines ? data.state.machines : null;
    if (ms) for (const d of Object.values(ms)) transfer.push(d.indices.buffer, d.values.buffer);
    self.postMessage({ type, data, requestId: requestId || null }, transfer);
  }

  function replyError(requestId, error) {
    send('error', { message: String(error && error.message || error), stack: String(error && error.stack || '') }, requestId);
  }

  async function initialize(m) {
    if (initialized) { send('ready', state(), m.requestId); return; }
    H.app.started = true;
    H.app.ready = true;
    H.app.paused = false;
    const mods = H.modules.filter((x) => x.headless).sort((a, b) => a.order - b.order);
    const ctx = { gl: null, Q: H.Q, progress() {}, headless: true };
    // Note: RC17-boot-2: attached before init so events raised while restoring (ops-save-compat) reach the host.
    for (const name of forwarded) H.events.on(name, (payload) => { if (!bulk) send('event', { name, payload }); });
    for (const mod of mods) if (mod.init) await mod.init(ctx);
    for (const mod of mods) if (mod.lateInit) await mod.lateInit(ctx);
    H.events.on('ops-tick', () => { if (!bulk) send('snapshot', state()); });
    initialized = true;
    send('ready', state(), m.requestId);
  }

  // Note: read allowlist (method names); the host view table in 96-ops-sim-host.js must agree, see guided-worker-views-check --engine-views.
  const READABLE = ['list', 'get', 'observe', 'status', 'summary', 'reading', 'gate', 'gateRelease', 'lighting', 'lamp', 'misting', 'fountain', 'trace', 'docIndex', 'catalogue', 'sources', 'draft', 'meta', 'snapshot', 'line', 'active', 'history', 'state', 'stateOf', 'condition', 'exposure', 'compartmentAt', 'boundary', 'areaPowered', 'hum', 'pumpRpm', 'springFlow', 'streamFlow', 'fallFlow', 'riverSpeed', 'irrigation', 'waterDesign', 'flux', 'orbitPhase', 'eclipse', 'sunFrac', 'windows', 'link', 'targets', 'at', 'risk', 'mistZones', 'detections', 'marks', 'glass', 'damage', 'breach', 'doseRate', 'pressure', 'item', 'jobs', 'search', 'record', 'readable', 'controlRecord', 'guardOpen', 'power', 'lastChange', 'chain', 'chainLines', 'alarm', 'docking', 'health', 'mask', 'carry', 'source', 'solar', 'zones', 'bus', 'breaker', 'circuit', 'load', 'pipes', 'vessels', 'revInfo', 'library', 'receiver', 'packages', 'alarms', 'view', 'gather', 'offers', 'dataset', 'datasets', 'manifest', 'text', 'received', 'resolve', 'match', 'stale', 'forProgram', 'queue', 'progress', 'pending', 'config', 'profiles', 'profile', 'evaluate', 'results', 'thresholds', 'conclusions', 'returnWalk', 'outcomeModel', 'display', 'runEnd', 'labels', 'claims', 'rows', 'schedule', 'installed', 'reception', 'comparisons', 'maneuvers', 'holdMargin', 'compareManeuver', 'pendingPlans', 'gateEmergency', 'geo', 'pipeGeo', 'pipeState', 'log'];

  function read(path, args) {
    const [root, method] = String(path || '').split('.');
    const api = O[root];
    if (!api || typeof api[method] !== 'function') throw new Error('unknown simulation view ' + path);
    if (!READABLE.includes(method)) throw new Error('simulation view is not readable: ' + path);
    return api[method](...(args || []));
  }

  function command(path, args) {
    const [root, method] = String(path || '').split('.');
    const api = O[root];
    if (!api || typeof api[method] !== 'function') throw new Error('unknown simulation command ' + path);
    if (!['press', 'release', 'set', 'toggle', 'select', 'operate', 'save', 'saveDraft', 'create', 'discardDraft', 'acknowledge', 'debugFire', 'debugVessel', 'debugSetPhase', 'call', 'write', 'presence', 'extinguish', 'patch', 'wearMask', 'removeMask', 'take', 'now', 'request', 'retry', 'debugIgnite', 'debugExposure', 'debugPlayerPos', 'inject', 'setState', 'acknowledgeView', 'saveVia', 'draftVia', 'createVia', 'retireVia'].includes(method)) throw new Error('simulation command is not writable: ' + path);
    return api[method](...(args || []));
  }

  async function receive(m) {
    if (!m || typeof m.type !== 'string') return;
    try {
      if (m.type === 'init') return await initialize(m);
      if (!initialized) throw new Error('simulation worker is not ready');
      if (m.type === 'advance') {
        const ticks = O.advance(m.dt, m.maxTicks || 16);
        if (m.requestId) send('advanced', { ticks, state: state() }, m.requestId);
      } else if (m.type === 'frame-advance') {
        const ticks = H.app.paused ? 0 : O.advance(m.dt, m.maxTicks || 16);
        send('frame-done', { ticks });
      } else if (m.type === 'pause') {
        H.app.paused = !!m.paused;
        if (m.requestId) send('state', state(), m.requestId);
      } else if (m.type === 'jump') {
        bulk = true;
        if (O.save) O.save.hold = true;
        let ticks;
        try { ticks = O.advance(m.seconds, Math.ceil(m.seconds / O.clock.DT) + 2); }
        finally { bulk = false; if (O.save) { O.save.hold = false; O.save.now('worker jump'); } }
        send('advanced', { ticks, state: state() }, m.requestId);
      } else if (m.type === 'watch') {
        const value = JSON.parse(JSON.stringify(read(m.path, m.args)));
        const table = m.volatile ? volatileWatches : watches, cap = m.volatile ? 256 : 2048;
        if (table.size >= cap && !table.has(m.key)) { const old = table.keys().next().value; table.delete(old); evicted.push(old); }
        table.delete(m.key);
        table.set(m.key, { path: m.path, args: m.args, last: JSON.stringify(value), every: Number.isFinite(Number(m.every)) && Number(m.every) >= 0 ? Number(m.every) : 0.5, at: c0() });
        send('response', { key: m.key, value }, m.requestId);
      } else if (m.type === 'read') send('response', { value: read(m.path, m.args), sampledAt: O.clock.t }, m.requestId);
      else if (m.type === 'command') send('response', { value: command(m.path, m.args) }, m.requestId);
      else if (m.type === 'serialize') send('response', { value: O.persist.snapshot() }, m.requestId);
      else if (m.type === 'touch') {
        // Note: LRU: a watch the main thread still reads moves to the young end of its table.
        for (const k of m.keys || []) for (const table of [watches, volatileWatches]) { const w = table.get(k); if (w) { table.delete(k); table.set(k, w); } }
        if (m.requestId) send('state', state(), m.requestId);
      } else if (m.type === 'sense') {
        if (H.opsBind && H.opsBind.lift) H.opsBind.lift.sense(m.key, m.value);
      } else if (m.type === 'storage-failure') {
        if (O.save) { O.save.status.ok = false; O.save.status.error = m.error || 'storage write failed'; }
        O.suspended = true;
        H.events.emit('ops-save', { ok: false, error: m.error || 'storage write failed' });
      } else if (m.type === 'player') {
        H.player = Object.assign(H.player || {}, m.value || {});
        H.camera = H.camera || { mode: 'walk' };
        if (m.value && m.value.view) H.app.viewState = () => m.value.view;
        if (m.value && m.value.playerState) H.app.playerState = () => m.value.playerState;
        if (m.requestId) send('state', state(), m.requestId);
      } else if (m.type === 'event') {
        H.events.emit(m.name, m.payload);
        if (m.requestId) send('state', state(), m.requestId);
      }
    } catch (error) { replyError(m.requestId, error); }
  }

  self.addEventListener('message', (event) => {
    inbox = inbox.then(() => receive(event.data)).catch((error) => replyError(event.data && event.data.requestId, error));
  });
  if (boot.autoStart) initialize({ requestId: null }).catch((error) => replyError(null, error));
})();

