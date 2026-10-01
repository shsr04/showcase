'use strict';
/* ==== 88-ops-save.js ==== */
window.__halcyonFile = "88-ops-save.js";
{ try {
// Note: current-run persistence (spec §8): one versioned browser-local save of H.ops.persist.snapshot() at simulation boundaries, restore at boot, new attempts, storage failure and compatibility states. Headless: no DOM here (screens live in 70-ui.js).
(() => {
  const O = H.ops;
  const KEY = 'endurance.run.v1';
  const SEED_KEY = 'endurance.run.nextSeed';
  const FORMAT = 'endurance.run';
  const FORMAT_V = 1;
  const PERIOD_S = 15;
  // Note: minimum world-time gap between event-triggered writes (run outcomes bypass it).
  const MIN_GAP_S = 0.5;

  const store = () => { try { return (typeof window !== 'undefined' && window.localStorage) || (typeof localStorage !== 'undefined' ? localStorage : null); } catch (e) { return null; } };
  const lsGet = (k) => { const s = store(); if (!s) throw new Error('browser storage is unavailable'); return s.getItem(k); };
  const lsSet = (k, v) => { const s = store(); if (!s) throw new Error('browser storage is unavailable'); s.setItem(k, v); };
  const lsDel = (k) => { const s = store(); if (!s) throw new Error('browser storage is unavailable'); s.removeItem(k); };

  // ------------------------------------------------------------ seed of a new run (file load, before any subsystem init draws from the rng)
  let seed = null;
  if (window.__HALCYON_BOOT && Number.isFinite(window.__HALCYON_BOOT.seed)) seed = (window.__HALCYON_BOOT.seed >>> 0) || 1;
  else if (H.url.has('opsSeed')) seed = (H.url.num('opsSeed', 1) >>> 0) || 1;
  else {
    try { const v = parseInt(lsGet(SEED_KEY), 10); if (Number.isFinite(v) && v > 0) seed = v >>> 0; } catch (e) { /* Note: storage problems surface at the first save. */ }
  }
  // Note: the seed itself is the one non-rng random draw; everything after it is reproducible from the saved rng state.
  if (!seed) seed = ((Math.random() * 4294967296) >>> 0) || 1;
  O.rng.seed(seed);
  const runInfo = { seed, created: Date.now() };

  // ------------------------------------------------------------ state
  const S = { ok: true, lastSaved: null, lastSavedT: null, error: null, writes: 0, bytes: 0, reason: null };
  let pending = null, urgent = false, suspendedBySave = false, lastView = null, lastPlayer = null, restoredRec = null;
  const applied = new Set();
  const handlers = new Map();
  const reportedNonFinite = new Set();

  // Note: late registrations (modules after ops-save) receive their saved part as soon as they register.
  const reg0 = O.persist.register;
  O.persist.register = (k, h) => {
    handlers.set(k, h);
    reg0(k, h);
    if (restoredRec && !applied.has(k) && restoredRec.ops.parts && restoredRec.ops.parts[k] !== undefined) {
      applied.add(k);
      try { h.load(restoredRec.ops.parts[k]); } catch (e) { H.error('ops load ' + k, e); setCompat('restore', 'part ' + k + ': ' + e.message); }
    }
  };
  O.persist.register('run', {
    save: () => ({ seed: runInfo.seed, created: runInfo.created }),
    load(d) { if (d) { runInfo.seed = d.seed; runInfo.created = d.created; } },
  });

  // Note: HOTFIX: restore is all-or-nothing: a part that throws rolls every part, the clock and the run back to the state before the call (no half-loaded world keeps ticking).
  const restore0 = O.persist.restore;
  O.persist.restore = (s) => {
    let before = null;
    try { before = JSON.parse(JSON.stringify(O.persist.snapshot())); } catch (e) { H.warn('restore: no rollback snapshot (' + e.message + ')'); }
    try { restore0(s); } catch (e) {
      if (before) { try { restore0(before); } catch (e2) { H.error('ops restore rollback failed', e2); } }
      throw e;
    }
    clockGuard('restore');
  };
  // Note: HOTFIX: calendar fields must stay finite (a debug setShipHour(NaN) or a null from an old save would make every ship-hour dependent model NaN); the last finite values are kept.
  let okHour = O.clock.epochHour, okDay = O.clock.epochDay;
  const fnum = (v) => typeof v === 'number' && Number.isFinite(v);
  function clockGuard(where) {
    const c = O.clock;
    const bad = ['epochHour', 'epochDay', 't', 'acc', 'tick'].filter((k) => !fnum(c[k]));
    if (!bad.length) { okHour = c.epochHour; okDay = c.epochDay; return true; }
    H.error('ops clock not finite at ' + where + ': ' + bad.map((k) => k + '=' + c[k]).join(', ') + ' (reset to the last finite calendar)');
    if (bad.includes('epochHour')) c.epochHour = okHour;
    if (bad.includes('epochDay')) c.epochDay = okDay;
    if (bad.includes('acc')) c.acc = 0;
    return false;
  }
  O.onTick('control', () => { const c = O.clock; if (fnum(c.epochHour) && fnum(c.epochDay)) { okHour = c.epochHour; okDay = c.epochDay; } else clockGuard('tick'); }, -1000, 'save-clock-guard');
  O.native && O.native.declare && O.native.declare('control:save-clock-guard', 'runtime', 'Keeps the last finite ship clock for the save record; no station decisions.', 'save');

  function emit(name, d) { try { H.events.emit(name, d); } catch (e) { /* Note: handlers report their own errors. */ } }
  function fail(msg) {
    S.ok = false;
    S.error = msg;
    O.suspended = true;
    suspendedBySave = true;
    H.warn('run save failed: ' + msg);
    emit('ops-save', { ok: false, error: msg });
  }
  function setCompat(problem, detail) {
    save.compat = { problem, detail: String(detail || '') };
    O.suspended = true;
    emit('ops-save-compat', save.compat);
  }
  function shortLabel(label) {
    const parts = String(label || '').split(' · ').filter((x) => x && !/^Sector \d/.test(x) && !/^[\d.]+ g$/.test(x));
    return parts.length ? parts[parts.length - 1] : 'Ship';
  }
  // Note: the player's view and state come from the app shell when it is live; otherwise the restored ones are kept.
  function currentView() {
    try {
      if (H.app && H.app.started && H.app.viewState && H.camera && H.camera.mode === 'walk' && H.player && H.player.pos) {
        const v = H.app.viewState();
        if (v && Array.isArray(v.pos) && v.pos.every(Number.isFinite)) lastView = { pos: v.pos, yaw: v.yaw, pitch: v.pitch, label: v.label };
        // Note: FIX-F6: the gameplay player state (exact pose, lift attachment, float) is kept apart from the safe view.
        const pl = H.app.playerState ? H.app.playerState() : null;
        if (pl && Array.isArray(pl.pos) && pl.pos.every(Number.isFinite)) lastPlayer = pl;
      }
    } catch (e) { /* Note: keep the last view. */ }
    return lastView;
  }
  function build(reason) {
    const snap = O.persist.snapshot();
    const view = currentView();
    return { format: FORMAT, v: FORMAT_V, app: H.VERSION, schema: O.SCHEMA, savedAt: Date.now(), reason: reason || null, view, player: lastPlayer, ops: snap };
  }

  // ------------------------------------------------------------ RENUMBER save migration (schema 1 → 2, user decision Q6:A, 2026-09-26)
  // Note: schema 1 saves name ring sectors 0-based (net.sector.0, power.cb.s3.hull, 'SECTOR 3') and gates by index (bnd.gate_6); schema 2 uses the signage numbering (sector k → k + 1, GATE D1).
  // Note: the rule tables are generated from scripts/renumber-rules.mjs (tests/renumber-migrate.mjs compares both on real saves).
  const MIG = (() => {
    const GATE_LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];
    // Note: gate i sits at chunk 4 + 8i; signage (20-structure.js buildGate) names it spoke letter of floor(chunk/16) + 1 (chunk % 16 = 4) or 2 (chunk % 16 = 12).
    const gateTag = (i) => GATE_LETTERS[Math.floor(i / 2)] + ((i % 2) + 1);
    const inc = (d) => String(+d + 1);

    // Note: ID families: [regex source with exactly the groups used by fn, fn(groups) → replacement].
    const ID = [
      // Note: ranges written with the family prefix once: "ring.s0..s5", "structure.monitor_s0 … s5", "net.sector.0..5".
      ['((?:(?:ext|atm|hull)\\.)?ring\\.s|power\\.bus\\.s|rad\\.mon\\.s|structure\\.monitor_s|lighting\\.ring_s|optics\\.shutters_s|net\\.sector\\.)([0-5])(\\s*(?:\\.\\.|…)\\s*)(s?)([0-5])', (g) => g[1] + inc(g[2]) + g[3] + g[4] + inc(g[5])],
      ['((?:ext|atm|hull)\\.)?ring\\.s([0-5])', (g) => (g[1] || '') + 'ring.s' + inc(g[2])],
      ['net\\.sector\\.([0-5])', (g) => 'net.sector.' + inc(g[1])],
      ['power\\.(bus|pv|cable|circuit|cb)\\.s([0-5])', (g) => 'power.' + g[1] + '.s' + inc(g[2])],
      ['plant\\.aux\\.s([0-5])', (g) => 'plant.aux.s' + inc(g[1])],
      ['rad\\.mon\\.s([0-5])', (g) => 'rad.mon.s' + inc(g[1])],
      ['structure\\.(monitor|gantry)_s([0-5])', (g) => 'structure.' + g[1] + '_s' + inc(g[2])],
      ['optics\\.shutters_s([0-5])', (g) => 'optics.shutters_s' + inc(g[1])],
      ['lighting\\.ring_s([0-5])', (g) => 'lighting.ring_s' + inc(g[1])],
      ['glass\\.vault\\.s([0-5])', (g) => 'glass.vault.s' + inc(g[1])],
      ['pipe\\.([a-z0-9]+)\\.([a-z0-9]+(?:_[a-z0-9]+)*?)_s([0-5])', (g) => 'pipe.' + g[1] + '.' + g[2] + '_s' + inc(g[3])],
      ['site\\.service_conduit_s([0-5])', (g) => 'site.service_conduit_s' + inc(g[1])],
      ['feed_hull_s([0-5])_from_s([0-5])', (g) => 'feed_hull_s' + inc(g[1]) + '_from_s' + inc(g[2])],
      ['(hull_survey|reclose_hull|isolate|ring)_s([0-5])', (g) => g[1] + '_s' + inc(g[2])],
      ['evt\\.debris_s([0-5])', (g) => 'evt.debris_s' + inc(g[1])],
      ['DWG-([A-Z0-9-]*?)-S([0-5])', (g) => 'DWG-' + g[1] + '-S' + inc(g[2])],
      ['(bnd\\.hull_door_|atm\\.lock\\.hull_)([0-5])', (g) => g[1] + inc(g[2])],
      ['trk\\.hull([0-5])', (g) => 'trk.hull' + inc(g[1])],
      ['RP-([0-5])', (g) => 'RP-' + inc(g[1])],
      ['(bnd\\.gate_|lane\\.gate_)(1[01]|[0-9])(?![0-9])', (g) => g[1] + gateTag(+g[2])],
    ];

    // Note: free-text rules (manuals, records, labels, comments, test messages); applied only to ops sources, the contract and ops tests.
    const NUM = '[0-5](?!\\w|\\.\\d)';
    const GN = '(?:1[01]|[0-9])(?![\\w])';
    const TEXT = [
      // Note: "sector 3", "sectors 3 and 5", "sector 3/4 boundary", "SECTOR 3".
      [`(sectors?|Sectors?|SECTORS?)(\\s+)(${NUM}(?:\\s*(?:\\/|,|–|&|\\band\\b|\\bor\\b|\\bto\\b)\\s*${NUM})*)`, (g) => g[1] + g[2] + g[3].replace(/[0-5]/g, inc)],
      // Note: ENUM sector arguments in program text and tests: "sector = s3", "{ sector: 's3' }".
      ['(\\bsector\\s*[:=]\\s*[\'"]?)s([0-5])(?!\\w)', (g) => g[1] + 's' + inc(g[2])],
      // Note: ranges "s0..s5", "s0 … s5".
      ['\\bs([0-5])(\\s*(?:\\.\\.|…|–)\\s*)s([0-5])(?!\\w)', (g) => 's' + inc(g[1]) + g[2] + 's' + inc(g[3])],
      // Note: bus shorthands "s3/hull", "bus s0".
      ['\\bs([0-5])\\/(hull|main|tie|aux|control|thermal|eclss|boundaries|water|lighting|habitat|garden|fire|flight|science|propulsion|trim)\\b', (g) => 's' + inc(g[1]) + '/' + g[2]],
      ['(\\bbus(?:es)?\\s+)s([0-5])(?!\\w)', (g) => g[1] + 's' + inc(g[2])],
      // Note: "isolate_sector s3", "INTO s3" (sample variable named after the sector).
      ['(\\b(?:isolate_sector|restore_sector|INTO)\\s+)s([0-5])(?!\\w)', (g) => g[1] + 's' + inc(g[2])],
      // Note: numbered hull doors and locks carry the sector number: "Hull service door 3", "Hull access 5", "hull door 3".
      ['(\\b(?:[Hh]ull (?:service |access )?(?:door|lock)|HULL SERVICE DOOR|[Hh]ull access) )([0-5])(?!\\w)', (g) => g[1] + inc(g[2])],
      // Note: "Gate 3", "gates 10, 9, 8", "gate 8, 9 or 10" → signage names.
      [`(\\b(?:Gate|GATE|gate)(?:s|S)?\\s+)(${GN}(?:(?:\\s*,\\s*|\\s+or\\s+|\\s+and\\s+)${GN})*)`, (g) => g[1] + g[2].replace(/1[01]|[0-9]/g, (n) => gateTag(+n).toUpperCase())],
    ];

    function compile(rules) {
      const parts = rules.map(([src]) => '(?:' + src + ')');
      const all = new RegExp('(?:(?<![\\w.])|(?<=\\\\[nt]))(?:' + parts.join('|') + ')(?![\\w])', 'g');
      // Warning: no dollar-quote pairs in this code: build.mjs splices the bundle with String.replace, which expands them (the anchor is written \x24).
      const each = rules.map(([src, fn]) => [new RegExp('^(?:' + src + ')\x24'), fn]);
      return { all, each };
    }
    const CID = compile(ID);
    const CTX = compile(TEXT);

    // Note: ID tokens may follow a dot (panel.power.cb.s3.hull, records.x.ring_s3); the lookbehind above blocks letters/dots, so IDs use their own boundary.
    const CID_LOOSE = (() => {
      const parts = ID.map(([src]) => '(?:' + src + ')');
      // Note: a JS/JSON escape (\\n, \\t) before a token counts as a boundary.
      return new RegExp('(?:(?<![\\w-])|(?<=\\\\[nt]))(?:' + parts.join('|') + ')(?![A-Za-z0-9])', 'g');
    })();

    function applyCompiled(str, re, each, log) {
      return str.replace(re, (m, ...rest) => {
        for (const [rx, fn] of each) {
          const g = rx.exec(m);
          if (g) { const r = fn(g); if (log && r !== m) log.push([m, r]); return r; }
        }
        return m;
      });
    }
    const renameIds = (s) => applyCompiled(s, CID_LOOSE, CID.each);
    // Note: world labeler text ("Sector 4 · Machine Hall 1") is already 1-based and is masked from the text rules.
    const renameText = (s) => { const keep = []; const masked = s.replace(/\bSector \d · /g, (m) => { keep.push(m); return '\u0001' + (keep.length - 1) + '\u0002'; }); return applyCompiled(masked, CTX.all, CTX.each).replace(/\u0001(\d+)\u0002/g, (m, i) => keep[+i]); };
    const renameAll = (s) => renameText(renameIds(s));
    const renameBus = (s) => (/^s[0-5]$/.test(s) ? 's' + inc(s[1]) : s);
    const BUS_KEYS = new Set(['bus', 'source', 'sector']);
    const FAM = '(?:(?:ext\\.|atm\\.|hull\\.)?ring\\.s|net\\.sector\\.|power\\.(?:bus|pv|cable|circuit|cb)\\.s|rad\\.mon\\.s|structure\\.(?:monitor|gantry)_s|optics\\.shutters_s|lighting\\.ring_s|glass\\.vault\\.s)';
    const OLD_OOR = new RegExp(FAM + '[6-9](?![0-9])|(?:bnd|lane)\\.gate_[a-f]\\d');
    const NEW_ZERO = new RegExp(FAM + '0(?![0-9])|(?:bnd|lane)\\.gate_\\d');
    // Note: rewrites keys and strings of one saved part; bare bus keys ('s0'…'s5') only as plant bus-table keys and as bus/source/sector values.
    function part(x, busTable) {
      if (typeof x === 'string') return renameAll(x);
      if (!x || typeof x !== 'object') return x;
      if (Array.isArray(x)) return x.map((v) => part(v, false));
      const out = {};
      for (const [k, v] of Object.entries(x)) {
        const nk = busTable ? renameBus(renameIds(k)) : renameIds(k);
        if (Object.prototype.hasOwnProperty.call(out, nk)) throw new Error('key collision ' + k + ' → ' + nk);
        out[nk] = typeof v === 'string' && BUS_KEYS.has(k) && /^s[0-5]$/.test(v) ? renameBus(v) : part(v, false);
      }
      return out;
    }
    // Note: returns a migrated copy of rec.ops or throws the reason (the caller then shows the incompatible-save screen).
    function run(ops) {
      const before = JSON.stringify(ops);
      if (OLD_OOR.test(before)) throw new Error('schema-1 save already holds signage-numbered ids (' + OLD_OOR.exec(before)[0] + ')');
      const out = {};
      for (const [k, v] of Object.entries(ops)) {
        if (k !== 'parts') { out[k] = v; continue; }
        out.parts = {};
        for (const [pk, pv] of Object.entries(v || {})) {
          try {
            const m = part(pv, false);
            if (pk === 'plant' && pv && pv.power && pv.power.bus && typeof pv.power.bus === 'object') m.power.bus = part(pv.power.bus, true);
            out.parts[pk] = m;
          } catch (e) { throw new Error('part ' + pk + ': ' + e.message); }
        }
      }
      const after = JSON.stringify(out);
      if (NEW_ZERO.test(after)) throw new Error('0-based id left after migration (' + NEW_ZERO.exec(after)[0] + ')');
      out.schema = 2;
      return out;
    }
    return { run, renameIds, renameText, renameAll, renameBus };
  })();

  // ------------------------------------------------------------ public API
  const save = {
    KEY,
    FORMAT_V,
    status: S,
    compat: null,
    // Note: RENUMBER: set when the restored record was migrated from schema 1.
    migrated: null,
    migrate: MIG,
    restored: null,
    fresh: false,
    disabled: false,
    // Note: true during a development bulk advance; the caller saves once afterwards.
    hold: false,
    get seed() { return runInfo.seed; },
    get pending() { return pending; },
    // Note: writes the current run now; returns true on success. Failure suspends the world (H.ops.suspended) until a retry succeeds.
    now(reason) {
      if (save.disabled || save.compat) return false;
      let txt;
      // Note: HOTFIX: JSON silently turns NaN into null, which a later restore reads as 0 (e.g. 0 K air); non-finite numbers are reported once per field so the upstream fault is visible.
      const nonFinite = [];
      try { txt = JSON.stringify(build(reason), (k, v) => { if (typeof v === 'number' && !Number.isFinite(v) && nonFinite.length < 8) nonFinite.push(k); return v; }); } catch (e) { fail('snapshot: ' + e.message); return false; }
      for (const k of nonFinite) if (!reportedNonFinite.has(k)) { reportedNonFinite.add(k); H.error('run save: non-finite number in field "' + k + '" (written as null)'); }
      try { lsSet(KEY, txt); } catch (e) { fail((e && e.name === 'QuotaExceededError' ? 'storage full: ' : '') + (e && e.message ? e.message : String(e))); return false; }
      S.ok = true; S.error = null; S.lastSaved = Date.now(); S.lastSavedT = O.clock.t; S.writes++; S.bytes = txt.length; S.reason = reason || null;
      pending = null; urgent = false;
      if (suspendedBySave) { suspendedBySave = false; O.suspended = false; }
      try { lsDel(SEED_KEY); } catch (e) { /* Note: harmless. */ }
      emit('ops-save', { ok: true, reason: reason || null });
      return true;
    },
    // Note: marks a consequential change; the write happens at the next tick boundary (or next frame while the world is stopped).
    request(reason, isUrgent) { if (!pending) pending = reason || 'change'; if (isUrgent) urgent = true; },
    retry() { return save.now('retry'); },
    // Note: raw read of the stored record: {rec} | {none: true} | {error}.
    read() {
      let raw;
      try { raw = lsGet(KEY); } catch (e) { return { error: 'storage unreadable: ' + e.message, storage: true }; }
      if (raw === null || raw === undefined) return { none: true };
      let rec;
      try { rec = JSON.parse(raw); } catch (e) { return { error: 'save data is not readable (' + e.message + ')' }; }
      if (!rec || rec.format !== FORMAT) return { error: 'save data has an unknown format' };
      // Note: RENUMBER: a schema-1 run is rewritten to schema 2 in memory; on any doubt the record stays untouched and the incompatible-save screen explains why.
      if (rec.v === FORMAT_V && rec.ops && rec.ops.schema === 1 && O.SCHEMA === 2) {
        try { rec.ops = MIG.run(rec.ops); rec.schema = 2; save.migrated = { from: 1, to: 2, app: rec.app || null }; } catch (e) { return { error: 'saved run uses schema 1 and could not be migrated to schema 2 (' + e.message + '; saved by version ' + (rec.app || '?') + ')', rec }; }
      }
      if (rec.v !== FORMAT_V || !rec.ops || rec.ops.schema !== O.SCHEMA) return { error: `saved run uses format ${rec.v} / schema ${rec.ops ? rec.ops.schema : '?'} (this build reads format ${FORMAT_V} / schema ${O.SCHEMA}; saved by version ${rec.app || '?'})`, rec };
      return { rec };
    },
    // Note: title line data for a restored run.
    meta() {
      const r = save.restored;
      if (!r) return null;
      const t = O.clock.t;
      return { place: shortLabel((r.player && r.player.label) || (r.view && r.view.label)), day: 'D' + O.clock.dayIndex(), hm: O.clock.fmt(t).split(' ')[1].slice(0, 5), clock: O.clock.fmt(t), status: O.run.status, outcome: O.run.outcome };
    },
    view: () => lastView,
    player: () => lastPlayer,
    load() { return restore(); },
    clear() { try { lsDel(KEY); return true; } catch (e) { return false; } },
    // Note: resets page-local persistence metadata after a new worker has installed its fresh simulation snapshot.
    resetAttempt(seed) {
      if (Number.isFinite(seed)) runInfo.seed = seed >>> 0;
      runInfo.created = Date.now();
      pending = null; urgent = false; suspendedBySave = false;
      lastView = null; lastPlayer = null; restoredRec = null; applied.clear();
      save.compat = null; save.migrated = null; save.restored = null; save.fresh = true;
      save.disabled = false; save.hold = false;
      Object.assign(S, { ok: true, lastSaved: null, lastSavedT: null, error: null, writes: 0, bytes: 0, reason: null });
      O.suspended = false;
      return true;
    },
  };
  O.save = save;

  // Note: starts a new world without reloading the already-built WebGL scene; reload remains the fallback if worker restart is unavailable.
  O.newAttempt = async (opts) => {
    if (H.app && H.app.newAttemptBusy) return { seed: save.seed, cleared: false, inPlace: true, pending: true };
    save.disabled = true;
    const next = opts && Number.isFinite(opts.seed) ? opts.seed >>> 0 : ((Math.random() * 4294967296) >>> 0) || 1;
    const clearForFreshRun = () => {
      try { lsDel(KEY); lsSet(SEED_KEY, String(next)); return true; }
      catch (e) { return false; }
    };
    if (opts && opts.reload === false) {
      const cleared = clearForFreshRun();
      emit('ops-new-attempt', { seed: next, cleared });
      return { seed: next, cleared };
    }
    if (H.simThread && H.simThread.mode === 'worker' && H.simThread.restart && H.app && H.app.newAttemptInPlace) {
      try {
        const result = await H.app.newAttemptInPlace({ seed: next, prepareStorage: clearForFreshRun });
        const cleared = !!(result && result.cleared);
        emit('ops-new-attempt', { seed: next, cleared, inPlace: true });
        return { seed: next, cleared, inPlace: true };
      } catch (e) { H.warn('newAttempt in-place restart: ' + e.message); }
    }
    const cleared = clearForFreshRun();
    emit('ops-new-attempt', { seed: next, cleared, inPlace: false });
    try {
      if (typeof location !== 'undefined' && location.href) {
        const target = new URL(location.href);
        for (const key of ['newrun', 'pos', 'look', 'hour', 'phase', 'place']) target.searchParams.delete(key);
        if (!cleared) target.searchParams.set('newrun', '1');
        location.href = target.href;
      }
    } catch (e) { H.warn('newAttempt reload: ' + e.message); }
    return { seed: next, cleared, inPlace: false };
  };

  // ------------------------------------------------------------ restore (lateInit: every subsystem has registered its persistence in init)
  function freshRun() {
    save.fresh = true;
    // Note: development links (?hour=, ?phase=) set the calendar and trajectory of a fresh run only.
    if (H.url.has('hour')) O.clock.epochHour = ((H.url.num('hour', 10 + H.C.RUN_EPOCH_SHIFT_S / 3600) % 24) + 24) % 24;
    if (H.url.has('phase') && O.flight && typeof O.flight.debugSetPhase === 'function') { try { O.flight.debugSetPhase(H.url.num('phase', O.flight.P.PHASE0_DEG)); } catch (e) { H.warn('phase link: ' + e.message); } }
    emit('ops-save-fresh', { seed: runInfo.seed });
  }
  function restore() {
    if (H.url.flag('newrun')) { freshRun(); return 'fresh'; }
    const r = save.read();
    if (r.none) { freshRun(); return 'fresh'; }
    if (r.storage) { freshRun(); fail(r.error); return 'storage'; }
    if (r.error) { setCompat(r.rec ? 'incompatible' : 'unreadable', r.error); return 'compat'; }
    const rec = r.rec;
    restoredRec = rec;
    try {
      for (const k of O.persist.keys()) applied.add(k);
      O.persist.restore(rec.ops);
    } catch (e) {
      setCompat('restore', e.message);
      return 'compat';
    }
    lastView = rec.view && Array.isArray(rec.view.pos) ? rec.view : null;
    lastPlayer = rec.player && Array.isArray(rec.player.pos) ? rec.player : null;
    save.restored = { savedAt: rec.savedAt, view: lastView, player: lastPlayer, app: rec.app, reason: rec.reason };
    S.lastSavedT = O.clock.t;
    S.lastSaved = rec.savedAt;
    emit('ops-save-restored', save.restored);
    return 'restored';
  }

  // ------------------------------------------------------------ triggers
  const opStatus = new Map();
  H.events.on('ops-op', (o) => {
    if (!o || !o.id) return;
    const prev = opStatus.get(o.id);
    if (prev === o.status) return;
    if (O.op.finished(o)) opStatus.delete(o.id); else opStatus.set(o.id, o.status);
    save.request('op ' + o.id + ' ' + o.status);
  });
  H.events.on('ops-run', () => save.request('run outcome', true));
  H.events.on('ops-event', () => save.request('event', true));
  H.events.on('ops-tick', (clock) => {
    if (!S.ok || save.compat || save.hold) return;
    const since = S.lastSavedT === null ? Infinity : clock.t - S.lastSavedT;
    if (pending && (urgent || since >= MIN_GAP_S)) save.now(pending);
    else if (since >= PERIOD_S) save.now('periodic');
  });
  H.events.on('pause', (d) => { if (d && d.paused && S.ok) save.now('pause'); });
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pagehide', () => { if (S.ok) save.now('pagehide'); });
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', () => { if (document.hidden && S.ok) save.now('hidden'); });

  H.addModule({
    name: 'ops-save',
    order: 96,
    headless: true,
    label: 'Reading the station log',
    lateInit() { restore(); },
    // Note: while the world is stopped (paused, ended, suspended) pending changes are written on the next frame.
    update() {
      if (pending && S.ok && !save.compat && !O.worldRunning()) save.now(pending);
    },
  });
})();
} catch (e) { __halcyonFileError("88-ops-save.js", e); } }
