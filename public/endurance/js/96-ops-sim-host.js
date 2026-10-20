'use strict';
/* ==== 96-ops-sim-host.js ==== */
window.__halcyonFile = "96-ops-sim-host.js";
{ try {
// Note: the simulation host keeps the fixed tick clock in the worker when the browser supports it.
(() => {
  const O = H.ops;
  if (!O) return;
  const requested = H.url.get('simThread', 'worker') === 'main' ? 'main' : 'worker';
  const originalAdvance = O.advance;
  const canWorker = typeof Worker === 'function' && typeof URL === 'function' && Array.isArray(window.__HALCYON_WORKER_FILES) && window.__HALCYON_WORKER_FILES.length > 0;
  const S = H.simThread = {
    requested,
    mode: requested === 'worker' && canWorker ? 'worker' : 'main',
    fallback: requested === 'worker' && !canWorker ? 'worker-unavailable' : null,
    ready: requested === 'main' || !canWorker,
    restarting: false,
    generation: 0,
    worker: null,
    frameWork: [],
    messageWork: 0,
    messageTimes: {},
    mirrorTimes: [],
  };
  if (S.mode === 'main') {
    S.advance = (dt, maxTicks) => originalAdvance(dt, maxTicks);
    S.start = () => Promise.resolve(true);
    return;
  }

  let nextId = 1;
  const pending = new Map();
  const queued = [];
  const senseSent = new Map();
  const storagePending = new Map();
  const storageWaiters = [];
  let storageScheduled = false;
  const viewCache = new Map();
  // Note: F-ops-2: keys read since the last touch message; the worker keeps recently read watches (LRU) and reports evicted keys back so no stale cached view survives.
  const touched = new Set();
  let touchAt = 0;
  const viewPending = new Set();
  // Note: a view key that carries a coordinate with four or more decimals follows the player's position and is volatile (see the worker's volatileWatches).
  const VOLATILE_KEY = /\d\.\d{4,}/;
  // Note: every mirrored view is pushed at most every 0.5 s of world time (E-020, status refresh bound of 2 Hz).
  const VIEW_INTERVAL = 0.5;
  // Warning: door leaf positions drive main-thread collision every frame; they stay unthrottled (small payload, push only on change).
  const REALTIME_VIEW = new Set(['world.gate']);
  // Note: F-OPS-9: these views never fall back to the replica's value while the worker has not answered yet (the replica's event ids and plant are not the worker's); they read null until then.
  const WORKER_ONLY = new Set(['events.get']);
  const intervalOf = (path) => REALTIME_VIEW.has(path) ? 0 : VIEW_INTERVAL;
  const physiology = {};
  const restore = [];
  let mirrorInstalled = false;
  let frameDt = 0;
  let frameMaxTicks = 16;
  let frameQueued = false;
  let frameOutstanding = false;
  // Note: machine channels (H.machineChannels): the last pushed values per channel; rows are extrapolated each frame by the channel's own rule.
  const machineValues = new Map();
  const machineAt = new Map();
  const channels = () => H.machineChannels || [];
  const liftApi = H.opsBind && H.opsBind.lift;
  if (liftApi) {
    const sense0 = liftApi.sense;
    const useFrameClock0 = liftApi.useFrameClock;
    restore.push(() => { liftApi.sense = sense0; liftApi.useFrameClock = useFrameClock0; });
    liftApi.sense = (key, value) => {
      sense0(key, value);
      const now = performance.now();
      const signature = JSON.stringify(value);
      const last = senseSent.get(key);
      if (!last || last.signature !== signature || now - last.at >= 250) {
        senseSent.set(key, { signature, at: now });
        post({ type: 'sense', key, value, at: O.clock.t });
      }
    };
    liftApi.useFrameClock = () => {};
  }
  let bootPromise;
  let resolveBoot;
  let rejectBoot;
  function post(message) {
    if (!S.worker || !S.ready) { queued.push(message); return; }
    S.worker.postMessage(message);
  }
  function request(type, data, internal) {
    if (S.restarting && !internal) return Promise.resolve({ value: undefined });
    const requestId = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(requestId, { resolve, reject });
      post(Object.assign({ type, requestId, at: O.clock.t }, data || {}));
    });
  }
  function flush() {
    if (S.restarting || !S.ready || !S.worker) return;
    while (queued.length) S.worker.postMessage(queued.shift());
    sendFrame();
  }
  function sendFrame() {
    if (S.restarting || !S.ready || !S.worker || frameOutstanding || !(frameDt > 0)) return;
    const dt = frameDt;
    const maxTicks = frameMaxTicks;
    frameDt = 0;
    frameMaxTicks = 16;
    frameOutstanding = true;
    S.worker.postMessage({ type: 'frame-advance', dt, maxTicks, at: O.clock.t });
  }
  function fail(error) {
    H.error('simulation worker', error);
    if (rejectBoot) rejectBoot(error);
    for (const p of pending.values()) p.reject(error);
    pending.clear();
    if (!S.ready) {
      for (let i = restore.length - 1; i >= 0; i--) restore[i]();
      S.mode = 'main';
      S.fallback = 'worker-boot-failed';
      O.advance = originalAdvance;
    }
  }
  function writeStorage() {
    storageScheduled = false;
    for (const [key, value] of storagePending) {
      try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value instanceof ArrayBuffer ? new TextDecoder().decode(value) : value); }
      catch (error) { H.error('simulation save', error); post({ type: 'storage-failure', error: String(error && error.message || error), at: O.clock.t }); }
    }
    storagePending.clear();
    while (storageWaiters.length) storageWaiters.shift()();
  }
  S.storageIdle = () => storagePending.size ? new Promise((resolve) => storageWaiters.push(resolve)) : Promise.resolve();
  window.addEventListener('pagehide', writeStorage);
  function handleMessage(event) {
    const m = event.data || {};
    if (m.type === 'boot-error') { fail(new Error(m.file + ': ' + m.error)); return; }
    if (m.type === 'storage-write') {
      storagePending.set(m.key, m.bytes || m.value);
      if (!storageScheduled) {
        storageScheduled = true;
        if (typeof requestIdleCallback === 'function') requestIdleCallback(writeStorage, { timeout: 2000 });
        else setTimeout(writeStorage, 0);
      }
      return;
    }
    if (m.type === 'ready') {
      S.ready = true;
      applyState(m.data);
      installMirror();
      if (resolveBoot) resolveBoot(true);
      flush();
      return;
    }
    if (m.type === 'snapshot') { applyState(m.data); return; }
    if (m.type === 'frame-done') { frameOutstanding = false; sendFrame(); return; }
    if (m.type === 'advanced' || m.type === 'state') applyState(m.data && m.data.state || m.data);
    if (m.type === 'event' && m.data && m.data.name !== 'ops-tick') H.events.emit(m.data.name, m.data.payload);
    if (m.type === 'response' && m.data && m.data.key) viewCache.set(m.data.key, m.data.value);
    if (m.requestId && pending.has(m.requestId)) {
      const p = pending.get(m.requestId);
      pending.delete(m.requestId);
      if (m.type === 'error') p.reject(new Error(m.data && m.data.message || 'simulation worker error'));
      else p.resolve(m.data);
    }
  }
  function onMessage(event) {
    const t0 = performance.now();
    try { handleMessage(event); } finally {
      const dt = performance.now() - t0;
      S.messageWork += dt;
      const kind = event.data && event.data.type || 'unknown';
      const times = S.messageTimes[kind] || (S.messageTimes[kind] = []);
      times.push(dt);
      if (times.length > 512) times.shift();
    }
  }
  function applyState(state) {
    if (!state || !state.clock) return;
    const previousTick = S.generation;
    Object.assign(O.clock, state.clock);
    if (state.run) Object.assign(O.run, state.run);
    O.suspended = !!state.suspended;
    if (state.save && O.save) Object.assign(O.save.status, state.save);
    S.generation = O.clock.tick;
    if (state.views) for (const v of state.views) viewCache.set(v.key, v.value);
    if (state.evicted) for (const k of state.evicted) { viewCache.delete(k); viewPending.delete(k); }
    if (S.generation !== previousTick && H.opsBind && H.opsBind.sampleRobots) H.opsBind.sampleRobots();
    if (state.physiology) Object.assign(physiology, state.physiology);
    if (state.machines) {
      const now = performance.now();
      for (const ch of channels()) {
        const d = state.machines[ch.key];
        if (!d) continue;
        let vals = machineValues.get(ch.key);
        if (!vals) { vals = []; machineValues.set(ch.key, vals); }
        for (let i = 0; i < d.indices.length; i++) vals[d.indices[i]] = d.values[i];
        const nf = ch.fields.length;
        for (let i = 0; i < ch.rows.length; i++) {
          const row = ch.rows[i];
          for (let j = 0; j < nf; j++) {
            const v = vals[i * nf + j];
            if (v !== undefined) row.m[ch.fields[j]] = ch.bools && ch.bools.includes(ch.fields[j]) ? !!v : v;
          }
          if (ch.onApply) ch.onApply(row, now);
        }
        if (ch.unpack && d.extra) ch.unpack(d.extra);
        machineAt.set(ch.key, now);
      }
    }
  }
  function installMirror() {
    if (mirrorInstalled) return;
    mirrorInstalled = true;
    if (O.player) for (const key of ['health', 'dose', 'alive', 'cause', 'radiation', 'mask', 'carry', 'cohb', 'extinguisher']) {
      const descriptor = Object.getOwnPropertyDescriptor(O.player, key);
      if (descriptor && descriptor.get && descriptor.configurable) {
        restore.push(() => Object.defineProperty(O.player, key, descriptor));
        Object.defineProperty(O.player, key, { configurable: true, get: () => key in physiology ? physiology[key] : descriptor.get.call(O.player) });
      }
    }
    const views = {
      world: ['lighting', 'lamp', 'misting', 'fountain', 'irrigation', 'springFlow', 'streamFlow', 'fallFlow', 'riverSpeed', 'waterDesign', 'gate', 'gateRelease', 'areaPowered', 'hum', 'pumpRpm', 'damage', 'glass'],
      atmo: ['reading', 'boundary', 'compartmentAt', 'exposure', 'breach', 'doseRate'],
      flight: ['state', 'orbitPhase', 'eclipse', 'sunFrac', 'windows', 'link', 'targets', 'compareManeuver', 'pendingPlans'],
      fire: ['list', 'at', 'risk', 'detections', 'mistZones'],
      damage: ['list', 'stateOf', 'summary', 'alarms', 'pipes', 'vessels', 'geo', 'pipeGeo', 'pipeState'],
      cw: ['line', 'status', 'active', 'history', 'gateEmergency'],
      player: ['condition', 'exposure'],
      power: ['summary', 'bus', 'breaker', 'circuit', 'load'],
      thermview: ['summary', 'get'],
      env: ['flux', 'solar', 'zones'],
      robots: ['list', 'jobs'],
      services: ['state'],
      runs: ['list', 'summary', 'chain', 'chainLines', 'get'],
      op: ['list', 'get'],
      prog: ['list', 'get', 'sources', 'draft', 'revInfo'],
      records: ['list', 'get'],
      docs: ['list', 'get'],
      panelControls: ['lamp', 'record', 'guardOpen'],
      controls: ['state', 'record'],
      recordStores: ['list', 'record', 'readable'],
      stores: ['search', 'item', 'list', 'lastChange'],
      fab: ['jobs', 'library'],
      comms: ['receiver', 'packages'],
      content: ['docIndex'],
      // Note: T022 engine reads: sources/traffic/plans/analysis/evidence/science are worker state; a view whose provider is absent is skipped by the guard below.
      sources: ['list', 'datasets', 'dataset', 'offers', 'manifest', 'text', 'received'],
      provenance: ['view'],
      reception: ['status', 'gather'],
      plans: ['resolve', 'match', 'stale', 'list', 'get', 'forProgram'],
      traffic: ['progress', 'queue', 'offers', 'pending', 'config'],
      analysis: ['profiles', 'profile', 'evaluate', 'results', 'thresholds'],
      evidence: ['conclusions', 'view', 'returnWalk', 'outcomeModel', 'display', 'runEnd', 'labels', 'claims'],
      science: ['rows', 'schedule', 'installed', 'reception', 'comparisons', 'maneuvers', 'holdMargin'],
      // Note: the diagnostics log is read-only here and re-read by the worker at most twice a second (VIEW_INTERVAL).
      diag: ['log'],
      // Note: F-OPS-9: a control press runs on the replica too, so its event (leaf released, Battery depleted, kPa text) must come from the worker, the authority; see WORKER_ONLY.
      events: ['get'],
    };
    for (const [root, methods] of Object.entries(views)) {
      const api = O[root];
      if (!api) continue;
      for (const method of methods) {
        if (typeof api[method] !== 'function') continue;
        const original = api[method];
        const path = root + '.' + method;
        restore.push(() => { api[method] = original; });
        api[method] = function (...args) {
          let key;
          try { key = path + ':' + JSON.stringify(args); } catch (error) { return original.apply(this, args); }
          if (viewCache.has(key)) { touched.add(key); return viewCache.get(key); }
          const initial = WORKER_ONLY.has(path) ? null : original.apply(this, args);
          if (!viewPending.has(key)) {
            viewPending.add(key);
            request('watch', { key, path, args, volatile: VOLATILE_KEY.test(key), every: intervalOf(path) }).catch((error) => H.warn('simulation view ' + path + ': ' + error.message)).finally(() => viewPending.delete(key));
          }
          return initial;
        };
      }
    }
    const commands = {
      controls: ['press', 'release', 'set', 'toggle', 'select'],
      panelControls: ['operate', 'acknowledgeView'],
      // Note: C-034/E-044: tablet binding edits run in the worker too, which re-checks the authority rows; reach is checked on the main thread before the command.
      tablet: ['saveVia', 'draftVia', 'createVia', 'retireVia'],
      prog: ['save', 'saveDraft', 'create', 'discardDraft'],
      cw: ['acknowledge'],
      dispatch: ['call', 'set', 'write'],
      atmo: ['presence'],
      fire: ['extinguish', 'debugIgnite'],
      damage: ['patch', 'debugVessel', 'debugPlayerPos'],
      player: ['wearMask', 'removeMask', 'debugExposure'],
      flight: ['debugSetPhase'],
      save: ['now', 'request', 'retry'],
    };
    for (const [root, methods] of Object.entries(commands)) {
      const api = O[root];
      if (!api) continue;
      for (const method of methods) {
        if (typeof api[method] !== 'function') continue;
        const original = api[method];
        const path = root + '.' + method;
        restore.push(() => { api[method] = original; });
        api[method] = function (...args) {
          S.command(path, args).catch((error) => H.error('simulation command ' + path, error));
          return root === 'save' ? true : original.apply(this, args);
        };
      }
    }
    if (H.opsBind && H.opsBind.sampleRobots) H.opsBind.sampleRobots();
  }
  S.start = (seedOverride, options) => {
    if (bootPromise) return bootPromise;
    options = options || {};
    bootPromise = new Promise((resolve, reject) => { resolveBoot = resolve; rejectBoot = reject; });
    installMirror();
    try {
      const storage = {};
      for (const key of ['endurance.run.v1', 'endurance.run.nextSeed']) {
        try { const value = localStorage.getItem(key); if (value !== null) storage[key] = value; } catch (error) { H.warn('simulation storage unavailable: ' + error.message); }
      }
      const params = new URLSearchParams(location.search);
      if (options.forceFresh) {
        for (const key of ['newrun', 'pos', 'look', 'hour', 'phase', 'place']) params.delete(key);
        params.set('newrun', '1');
      }
      const seed = Number.isFinite(seedOverride) ? (seedOverride >>> 0) || 1 : O.save && O.save.seed;
      const search = params.toString();
      const url = new URL('js/sim-worker.js', document.baseURI);
      S.worker = new Worker(url);
      S.worker.addEventListener('message', onMessage);
      S.worker.addEventListener('error', (e) => fail(new Error(e.message || 'worker error')));
      S.worker.postMessage({ type: 'boot', seed, storage, search: search ? '?' + search : '' });
      S.worker.postMessage({ type: 'init', requestId: null });
    } catch (error) { fail(error); }
    return bootPromise;
  };
  S.restart = async (options) => {
    options = options || {};
    if (S.mode !== 'worker' || !canWorker) throw new Error('simulation worker restart is unavailable');
    if (S.restarting) throw new Error('simulation worker restart is already in progress');
    S.restarting = true;
    try {
      if (S.ready && S.worker) await request('pause', { paused: true }, true);
      await S.storageIdle();
      const cleared = options.prepareStorage ? !!(await options.prepareStorage()) : true;

      const previous = S.worker;
      S.ready = false;
      S.worker = null;
      if (previous) previous.terminate();
      for (const p of pending.values()) p.reject(new Error('simulation request superseded by a new attempt'));
      pending.clear();
      queued.length = 0;
      viewCache.clear();
      viewPending.clear();
      frameDt = 0; frameMaxTicks = 16; frameQueued = false; frameOutstanding = false;
      machineAt.clear(); machineValues.clear(); senseSent.clear();
      S.generation = 0;
      bootPromise = null; resolveBoot = null; rejectBoot = null;

      await S.start(options.seed, { forceFresh: true });
      const snapshot = await request('serialize', null, true);
      O.persist.restore(snapshot.value);
      if (O.save && O.save.resetAttempt) O.save.resetAttempt(options.seed);
      S.restarting = false;
      flush();
      return { cleared, snapshot: snapshot.value };
    } catch (error) {
      if (S.worker) S.worker.terminate();
      S.worker = null;
      S.ready = false;
      S.restarting = false;
      throw error;
    }
  };
  S.pause = (paused) => request('pause', { paused: !!paused });
  S.advance = (dt, maxTicks) => request('advance', { dt, maxTicks });
  S.jump = (seconds) => request('jump', { seconds });
  S.read = (path, args) => request('read', { path, args }).then((r) => r.value);
  S.readSnapshot = (path, args) => request('read', { path, args }).then((r) => ({ value: r.value, sampledAt: Number.isFinite(r.sampledAt) ? r.sampledAt : null }));
  S.command = (path, args) => { if (path === 'save.now') S.syncPlayer(true); return request('command', { path, args }).then((r) => r.value); };
  S.serialize = () => request('serialize').then((r) => r.value);
  S.input = (type, data) => { if (!S.restarting) post(Object.assign({ type, at: O.clock.t }, data || {})); };
  S.syncPlayer = (saveState = false) => {
    if (S.restarting) return;
    const p = H.player;
    if (!p || !p.pos) return;
    const value = { pos: p.pos.slice(), vel: p.vel && p.vel.slice(), zone: p.zone, grounded: !!p.grounded, eyeHeight: p.eyeHeight };
    if (saveState) {
      try { if (H.app.started && H.app.viewState) value.view = H.app.viewState(); } catch (error) { H.warn('player view: ' + error.message); }
      try { if (H.app.started && H.app.playerState) value.playerState = H.app.playerState(); } catch (error) { H.warn('player state: ' + error.message); }
    }
    post({ type: 'player', value, at: O.clock.t });
  };
  let saveStateScheduled = false;
  function scheduleSaveState() {
    if (saveStateScheduled) return;
    saveStateScheduled = true;
    const send = () => { saveStateScheduled = false; S.syncPlayer(true); };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(send, { timeout: 250 });
    else setTimeout(send, 0);
  }
  O.advance = (dt, maxTicks) => {
    if (S.restarting || !(dt > 0)) return 0;
    frameDt += dt;
    frameMaxTicks = Math.max(frameMaxTicks, maxTicks || 16);
    if (!frameQueued) {
      frameQueued = true;
      Promise.resolve().then(() => {
        frameQueued = false;
        sendFrame();
      });
    }
    return 0;
  };
  H.addModule({
    name: 'sim-mirror', order: 59,
    update() {
      if (!S.ready) return;
      const t0 = performance.now();
      if (touched.size && performance.now() - touchAt > 2000) { touchAt = performance.now(); post({ type: 'touch', keys: [...touched], at: O.clock.t }); touched.clear(); }
      for (const ch of channels()) {
        const vals = machineValues.get(ch.key);
        if (!vals || !ch.extrapolate) continue;
        const horizon = Math.min(0.25, Math.max(0, (performance.now() - (machineAt.get(ch.key) || 0)) / 1000)), nf = ch.fields.length;
        for (let i = 0; i < ch.rows.length; i++) {
          const base = {};
          for (let j = 0; j < nf; j++) base[ch.fields[j]] = vals[i * nf + j];
          ch.extrapolate(ch.rows[i], base, horizon);
        }
      }
      const p = H.player;
      if (p && p.pos && performance.now() - (S.lastPlayerAt || 0) > 220) {
        S.lastPlayerAt = performance.now();
        S.syncPlayer();
        scheduleSaveState();
      }
      const mirrorMs = performance.now() - t0;
      S.mirrorTimes.push(mirrorMs);
      if (S.mirrorTimes.length > 512) S.mirrorTimes.shift();
      S.frameWork.push(mirrorMs + S.messageWork);
      if (S.frameWork.length > 512) S.frameWork.shift();
      S.messageWork = 0;
    },
  });
  H.events.on('ready', () => { S.start().catch((error) => H.error('simulation worker start', error)); });
  H.events.on('pause', (e) => post({ type: 'pause', paused: !!(e && e.paused), at: O.clock.t }));
})();
} catch (e) { __halcyonFileError("96-ops-sim-host.js", e); } }
