'use strict';
/* ==== 70-ui.js ==== */
window.__halcyonFile = "70-ui.js";
{ try {
// Note: UI module: title, loading, HUD, pause menu with bookmarks (ship map in 71-shipmap.js), help, intro cinematic, observe orbit, touch buttons; no captions or toasts.
H.ui = H.ui || {};

(() => {
  const C = H.C, geo = H.geo, v3 = H.v3, M = H.M;
  const $ = (id) => document.getElementById(id);
  const body = document.body;
  // Note: ?dev=1 keeps the development facilities (clock/orbit sliders, bookmarks travel, ship-map travel).
  const DEV = H.url.flag('dev');
  const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const store = {
    get(k) { try { return window.localStorage.getItem('endurance.' + k); } catch (e) { return null; } },
    set(k, v) { try { window.localStorage.setItem('endurance.' + k, v); } catch (e) { /* Note: storage may be blocked. */ } },
  };
  {
    // Note: the saved preset is applied before boot so loading never rebuilds GPU resources twice.
    const q = store.get('quality');
    if (q && !H.url.has('quality') && H.QUALITY_PRESETS[q] && q !== H.Q.name) H.applyQualityPreset(q);
  }

  // ------------------------------------------------------------ intro (SPEC §5)
  const intro = {
    t: 0, dur: reduced ? 24 : 20, spin0: 0, keysI: null, keysS: null,
    override: { pos: [0, 0, 0], forward: [0, 0, 1], up: [0, 1, 0], fovY: 40 * C.DEG },
    end: [0, 0, 0], look: [0, 0, 1],
  };
  const tA = [0, 0, 0], tB = [0, 0, 0], tC = [0, 0, 0], tD = [0, 0, 0];
  const pts = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];

  function catmull(o, p0, p1, p2, p3, u) {
    const u2 = u * u, u3 = u2 * u;
    for (let i = 0; i < 3; i++) {
      o[i] = 0.5 * ((2 * p1[i]) + (-p0[i] + p2[i]) * u + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * u2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * u3);
    }
    return o;
  }

  // Note: early keys live in the inertial frame (converted with RotY(-spin) each frame); the last two are station-fixed above and at the start place.
  function setupIntro() {
    const P = H.player;
    P.eyeInterpolated(1, intro.end);
    v3.copy(intro.look, P.forward);
    intro.t = 0; intro.info = null;
    intro.spin0 = H.time.spin;
    const spinEnd = intro.spin0 + C.OMEGA * intro.dur;
    const cy = geo.toCyl(intro.end);
    const endI = v3.rotateY([0, 0, 0], intro.end, spinEnd);
    const thI = Math.atan2(endI[2], endI[0]);
    const ph = H.time.orbitPhase;
    const pd = [Math.cos(ph), Math.sin(ph), 0];
    const k0 = v3.scale([0, 0, 0], pd, -8200);
    k0[0] += Math.cos(thI - 0.5) * 2600; k0[2] += Math.sin(thI - 0.5) * 2600; k0[1] += 900;
    const k1 = [Math.cos(thI - 0.16) * 2500, 520, Math.sin(thI - 0.16) * 2500];
    const k2 = [Math.cos(thI - 0.05) * 1880, 190, Math.sin(thI - 0.05) * 1880];
    intro.keysI = [v3.addScaled([0, 0, 0], k0, v3.normalize([0, 0, 0], k0), 3000), k0, k1, k2];
    const above = geo.cyl(cy.theta - 12 / C.R_FLOOR, Math.max(cy.y, 0) + 70, C.R_TUBE - 20);
    intro.keysS = [above, intro.end.slice(), v3.addScaled([0, 0, 0], intro.end, intro.look, 2)];
  }

  function introPose(s, o) {
    const spin = H.time.spin;
    const kI = intro.keysI, kS = intro.keysS;
    // Note: control points: phantom, k0, k1, k2 (inertial), above the vault, start eye, phantom (station-fixed).
    for (let i = 0; i < 4; i++) v3.rotateY(pts[i], kI[i], -spin);
    const all = [pts[0], pts[1], pts[2], pts[3], kS[0], kS[1], kS[2]];
    // Note: segment timing (k0->k1 long glide, then faster push past the spoke, then a slow descent).
    const seg = [0.36, 0.22, 0.17, 0.25], nSeg = seg.length;
    const e = reduced ? M.smoothstep(0, 1, s) : s < 0.5 ? 2 * s * s : 1 - Math.pow(-2 * s + 2, 2) / 2;
    const w = 0.35 * e + 0.65 * s;
    let acc = 0, i = 0;
    while (i < nSeg - 1 && w > acc + seg[i]) { acc += seg[i]; i++; }
    const u = M.clamp((w - acc) / seg[i], 0, 1);
    const ue = i === nSeg - 1 ? M.smoothstep(0, 1, u) * 0.4 + u * 0.6 : u;
    catmull(o.pos, all[i], all[i + 1], all[i + 2], all[i + 3], ue);

    const tgtFar = tA; v3.set(tgtFar, 0, 0, 0);
    v3.lerp(tgtFar, tgtFar, intro.end, M.smoothstep(0.25, 0.6, s) * 0.85);
    const tgtNear = v3.addScaled(tB, intro.end, intro.look, 80);
    const tgt = v3.lerp(tC, tgtFar, tgtNear, M.smoothstep(0.55, 0.97, s));
    v3.normalize(o.forward, v3.sub(tD, tgt, o.pos));
    const upEnd = geo.up(intro.end, tB);
    v3.normalize(o.up, v3.lerp(tA, [0, 1, 0], upEnd, M.smoothstep(0.45, 0.9, s)));
    const side = v3.cross(tC, o.forward, o.up);
    if (v3.len(side) < 1e-4) v3.copy(o.up, upEnd);
    o.fovY = (s < 0.62 ? M.lerp(34, 44, s / 0.62) : M.lerp(44, 62, M.smoothstep(0.62, 1, s))) * C.DEG;
    return o;
  }

  // Note: G22.1 intro place from the registries (zone labeler, places, level-lift rooms, sector table) at the pose the run really starts at; no place literal lives in this file.
  function introPlaceOf(feet) {
    const zone = H.zone.at(feet), room = H.zone.label(feet, zone);
    const here = H.places.list().find((q) => v3.distSq(q.pos, feet) < 0.25) || null;
    const th = geo.theta(feet), chunk = Math.floor((th + C.CHUNK_DTHETA / 2) / C.CHUNK_DTHETA) % C.N_CHUNKS;
    const lift = C.LEVEL_LIFTS.find((l) => l.room === room);
    const sector = lift ? lift.sector : Math.floor(chunk / (C.N_CHUNKS / C.N_SPOKES));
    return { place: here ? here.label : room, room, zone, sector, sectorName: C.SEGMENT_PROGRAMS[sector], placeId: here ? here.id : null };
  }
  let introCap = null;
  // Note: the caption names the real start place during the descent; it is a DOM line under the letterbox, not a toast.
  function introCaption(s) {
    if (!introCap) {
      if (typeof document.createElement !== 'function') return;
      introCap = document.createElement('div');
      introCap.id = 'intro-place';
      introCap.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(7vh + 34px);z-index:10;text-align:center;color:rgba(255,255,255,0.88);font-size:13px;letter-spacing:0.18em;text-transform:uppercase;line-height:1.7;pointer-events:none;transition:opacity 1.2s ease;opacity:0;text-shadow:0 1px 6px rgba(0,0,0,0.7)';
      document.body.appendChild(introCap);
    }
    if (!intro.info) { intro.info = introPlaceOf(H.player.pos); introCap.textContent = ''; const a = document.createElement('div'), b = document.createElement('div'); a.textContent = intro.info.place; b.style.cssText = 'font-size:10px;opacity:0.7'; b.textContent = intro.info.room + ' · Sector ' + (intro.info.sector + 1) + ' · ' + intro.info.sectorName + ' · SHIP ' + H.time.clock(); introCap.appendChild(a); introCap.appendChild(b); }
    introCap.style.opacity = s > 0.5 && s < 0.97 ? '1' : '0';
  }
  // Note: test seam: place strings for a feet pose and the sampled flight (eye positions at progress fractions, station-fixed frame at the end) for the pose the player stands at now.
  H.ui.introPlace = introPlaceOf;
  H.ui.introFlight = (n = 24) => {
    const saved = intro.keysI; intro.keysI = null; setupIntro();
    const o = { pos: [0, 0, 0], forward: [0, 0, 1], up: [0, 1, 0], fovY: 0 }, eyes = [];
    for (let i = 0; i <= n; i++) { introPose(i / n, o); eyes.push(o.pos.slice()); }
    const out = { end: intro.end.slice(), above: intro.keysS[0].slice(), eyes, info: introPlaceOf(H.player.pos) };
    intro.keysI = saved; intro.info = null;
    return out;
  };

  function endIntro() {
    if (introCap) introCap.style.opacity = '0';
    if (H.camera.mode !== 'intro') return;
    H.camera.setMode('walk');
    if (!H.input.touchActive) H.input.requestLock();
  }

  // ------------------------------------------------------------ observe orbit
  const obs = {
    az: 0, el: 0.3, dist: 6200, init: false, drag: null, idle: 99,
    override: { pos: [0, 0, 0], forward: [0, 0, 1], up: [0, 1, 0], fovY: 40 * C.DEG },
  };
  function initObserve() {
    const d = H.camera.defaultObserve({ pos: [0, 0, 0], forward: [0, 0, 0], up: [0, 1, 0], fovY: 0 });
    const inert = v3.rotateY([0, 0, 0], d.pos, H.time.spin);
    const n = v3.normalize(inert, inert);
    obs.az = Math.atan2(n[2], n[0]);
    obs.el = Math.asin(M.clamp(n[1], -1, 1));
    obs.dist = H.camera.observeDist || 6200;
    obs.init = true;
  }
  function observePose(dt) {
    if (!obs.init) initObserve();
    obs.idle += dt;
    if (!obs.drag) obs.az += dt * (H.app.started ? 0.018 : 0.03) * M.smoothstep(1.5, 4, obs.idle);
    const ce = Math.cos(obs.el);
    v3.set(tA, ce * Math.cos(obs.az) * obs.dist, Math.sin(obs.el) * obs.dist, ce * Math.sin(obs.az) * obs.dist);
    const o = obs.override;
    v3.rotateY(o.pos, tA, -H.time.spin);
    v3.normalize(o.forward, v3.negate(tB, o.pos));
    v3.set(o.up, 0, 1, 0);
    o.fovY = 40 * C.DEG;
    return o;
  }
  function exitObserve() {
    if (H.camera.mode !== 'observe' || !H.app.started) return;
    H.camera.setMode('walk');
    H.input.requestLock();
  }

  // ------------------------------------------------------------ pause menu
  // Note: the quick-travel list is gone; curated spawn points live on the ship map (71-shipmap.js), bookmarks stay here.
  function buildTravel() {
    const el = $('bookmarks');
    if (!el) return;
    el.textContent = '';
    buildBookmarks(el);
  }
  let lastFocus = null;
  function syncPause() {
    const loc = $('pause-location');
    if (loc) loc.textContent = H.zone.label(H.player.pos, H.player.zone) + ' · Ship time ' + H.time.dayClock() + ' · station paused';
    const st = $('rng-shiptime'), so = $('out-shiptime'), ob = $('rng-orbit'), oo = $('out-orbit');
    if (st) st.value = H.time.shipHour.toFixed(2);
    if (so) so.textContent = H.time.clock();
    const deg = ((Math.round(H.time.orbitPhase / C.DEG) % 360) + 360) % 360;
    if (ob) ob.value = String(deg);
    if (oo) oo.textContent = String(deg).padStart(3, '0') + '°';
    syncSound();
    const sel = $('sel-quality');
    if (sel) sel.value = H.Q.name;
  }
  function syncSound() {
    const muted = !!(H.audio && H.audio.muted);
    const txt = 'Sound · ' + (muted ? 'Off' : 'On');
    for (const id of ['btn-mute', 'title-mute']) { const b = $(id); if (b) b.textContent = txt; }
    const rv = $('rng-volume'), ov = $('out-volume');
    const vol = H.audio && typeof H.audio.volume === 'number' ? H.audio.volume : null;
    if (rv && vol !== null) rv.value = String(Math.round(vol * 100));
    if (ov && rv) ov.textContent = muted ? 'Off' : rv.value;
  }
  function setVolume(v) {
    store.set('volume', String(v));
    if (H.audio && H.audio.setVolume) H.audio.setVolume(v);
    if (H.audio && H.audio.setMuted) H.audio.setMuted(v <= 0);
    syncSound();
  }
  function setQuality(name) {
    if (!H.QUALITY_PRESETS[name]) return;
    store.set('quality', name);
    for (const id of ['sel-quality', 'title-quality']) { const s = $(id); if (s) { s.value = name; s.disabled = true; } }
    body.classList.add('applying-quality');
    // Note: two frames let the "applying" state paint before the synchronous GPU reallocation.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (H.Q.name !== name) H.setQuality(name);
      for (const id of ['sel-quality', 'title-quality']) { const s = $(id); if (s) s.disabled = false; }
      body.classList.remove('applying-quality');
    }));
  }
  function onPause(paused) {
    const el = $('pause');
    body.classList.toggle('paused', paused);
    if (!el) return;
    el.classList.toggle('hidden', !paused);
    if (paused) {
      syncPause();
      lastFocus = document.activeElement;
      const r = $('btn-resume');
      if (r) setTimeout(() => r.focus({ preventScroll: true }), 0);
    } else {
      const hp = $('help');
      if (hp && helpFromMenu) { hp.classList.add('hidden'); helpFromMenu = false; }
      if (document.activeElement && el.contains(document.activeElement)) document.activeElement.blur();
      if (lastFocus && lastFocus.focus && lastFocus !== body) { try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* Note: ignore. */ } }
    }
  }
  let helpFromMenu = false;

  // ------------------------------------------------------------ resume state, view link, bookmarks (X54)
  const readJSON = (k) => { try { const v = JSON.parse(store.get(k) || 'null'); return v && typeof v === 'object' ? v : null; } catch (e) { return null; } };
  const validView = (v) => !!(v && Array.isArray(v.pos) && v.pos.length === 3 && v.pos.every(Number.isFinite));
  // Note: short place name from a zone label, e.g. "Sector 2 · Science Wing" -> "Science Wing", "Hub Garden · Terraces · 0.2 g" -> "Terraces".
  function shortLabel(label) {
    const parts = String(label || '').split(' · ').filter((x) => x && !/^Sector \d/.test(x) && !/^[\d.]+ g$/.test(x));
    return parts.length ? parts[parts.length - 1] : 'Ship';
  }
  // Note: the player's view is part of the current-run save (88-ops-save.js); this writes the run now.
  function saveResume() {
    if (!H.app.started || !H.ops || !H.ops.save || !H.ops.save.status.ok) return false;
    return H.ops.save.now('view');
  }
  // Note: title button: "Begin" for a new world, "Resume run · <place> · D<day> HH:MM" for the saved current run.
  function syncBoard() {
    const board = $('board');
    if (!board) return;
    const m = H.ops && H.ops.save && H.ops.save.meta ? H.ops.save.meta() : null;
    const active = !!(m && m.status === 'active');
    if (active) {
      board.textContent = 'Resume run · ' + m.place + ' · ' + m.day + ' ' + m.hm;
      board.setAttribute('aria-label', 'Resume the current run at ' + m.place + ', ship time ' + m.day + ' ' + m.hm);
    } else {
      board.textContent = 'Begin';
      board.setAttribute('aria-label', 'Begin a new run');
    }
    // Note: a saved active run can be abandoned from the title; the old world is never revived (spec §8 new attempt).
    const nw = $('title-new');
    if (nw) nw.classList.toggle('hidden', !active || H.app.started);
  }
  H.ui.syncBoard = syncBoard;
  function confirmNewAttempt(show) {
    const c = $('title-confirm'), nw = $('title-new');
    if (!c) return;
    c.classList.toggle('hidden', !show);
    const f = show ? $('title-confirm-no') : nw;
    if (f) f.focus({ preventScroll: true });
  }
  // ------------------------------------------------------------ application states (outside the fiction): run ended, unreadable save, storage failure
  let screenKind = null;
  function showRunScreen(kind) {
    const el = $('run-screen');
    if (!el) return;
    const O = H.ops || {};
    const set = (id, t) => { const x = $(id); if (x) x.textContent = t; };
    const vis = (id, on) => { const x = $(id); if (x) x.classList.toggle('hidden', !on); };
    screenKind = kind;
    vis('run-screen-outcome', false);
    if (!kind) { el.classList.add('hidden'); body.classList.remove('run-blocked'); return; }
    if (kind === 'ended') {
      const why = O.run && O.run.outcome === 'ship-loss' ? 'The ship could not be kept viable.' : 'You did not survive.';
      set('run-screen-title', 'ATTEMPT ENDED');
      set('run-screen-msg', why + ' This run is over and stays over; a new attempt begins a new world.');
      set('run-screen-detail', (O.run && O.run.cause ? 'Cause: ' + O.run.cause + ' · ' : '') + (O.run && O.clock && Number.isFinite(O.run.endedAt) ? 'Ended ' + O.clock.fmt(O.run.endedAt) : ''));
      vis('run-retry', false); vis('run-new', true);
      renderOutcome();
    } else if (kind === 'compat') {
      const c = (O.save && O.save.compat) || {};
      set('run-screen-title', 'SAVED RUN UNREADABLE');
      set('run-screen-msg', 'The saved run in this browser cannot be read by this version. It has not been changed or replaced.');
      set('run-screen-detail', (c.problem ? c.problem + ': ' : '') + (c.detail || ''));
      vis('run-retry', false); vis('run-new', true);
    } else if (kind === 'savefail') {
      const st = (O.save && O.save.status) || {};
      set('run-screen-title', 'SAVE FAILED');
      set('run-screen-msg', 'The browser refused to store the current run. The station is paused until a save succeeds.');
      set('run-screen-detail', st.error || 'unknown storage error');
      vis('run-retry', true); vis('run-new', false);
    }
    el.classList.remove('hidden');
    body.classList.add('run-blocked');
    H.input.clear();
    H.input.exitLock();
    const b = kind === 'savefail' ? $('run-retry') : $('run-new');
    if (b) setTimeout(() => b.focus({ preventScroll: true }), 0);
  }
  // Note: C-020 outcome display: read-only from O.evidence.outcomeModel through the view bridge; no flag, title or save field is consulted.
  function renderOutcome() {
    const box = $('run-screen-outcome'), E = H.ops && H.ops.evidence;
    if (!box || !E || !E.outcomeModel || !E.outcomeLines) return;
    const m = E.outcomeModel();
    if (!m) return;
    box.textContent = '';
    for (const l of E.outcomeLines(m)) {
      const n = document.createElement(l.kind === 'head' ? 'h3' : 'p');
      if (l.kind === 'reason') n.className = 'reason';
      n.textContent = l.text;
      box.appendChild(n);
    }
    box.classList.remove('hidden');
  }
  H.ui.renderOutcome = renderOutcome;
  // Note: the most severe outstanding state wins: compat > ended > save failure.
  function syncRunScreen() {
    const O = H.ops;
    if (!O || !O.save) return;
    const kind = O.save.compat ? 'compat' : O.run.status === 'ended' ? 'ended' : !O.save.status.ok ? 'savefail' : null;
    if (kind !== screenKind) showRunScreen(kind);
  }
  function setupRunScreens() {
    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', (e) => { e.stopPropagation(); fn(e); }); };
    on('run-new', () => { if (H.ops && H.ops.newAttempt) H.ops.newAttempt(); });
    on('run-retry', () => { if (H.ops && H.ops.save) H.ops.save.retry(); syncRunScreen(); });
    const rs = $('run-screen');
    if (rs) rs.addEventListener('keydown', (e) => e.stopPropagation());
    H.events.on('ops-save', syncRunScreen);
    H.events.on('ops-save-compat', syncRunScreen);
    H.events.on('ops-run', () => { setTimeout(syncRunScreen, 1500); });
  }
  H.ui.syncRunScreen = syncRunScreen;
  H.ui.runScreen = () => screenKind;
  function copyViewLink() {
    const link = H.app.viewLink();
    const field = $('view-link'), btn = $('btn-link');
    if (field) { field.value = link; field.classList.remove('hidden'); }
    const done = (ok) => {
      if (btn) { btn.textContent = ok ? 'Link copied' : 'Copy the link below'; setTimeout(() => { btn.textContent = 'Copy view link'; }, 2200); }
      if (field && !ok) { field.focus({ preventScroll: true }); field.select(); }
    };
    // Note: clipboard access can be missing or refused (insecure origin, permissions); the selected field is the fallback.
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(() => done(true), () => done(false));
      else done(false);
    } catch (e) { done(false); }
    return link;
  }
  const BM_MAX = 12;
  const bookmarks = () => { const l = readJSON('bookmarks'); return Array.isArray(l) ? l.filter(validView) : []; };
  function addBookmark() {
    const list = bookmarks();
    if (list.length >= BM_MAX) return null;
    const v = H.app.viewState();
    if (!validView(v)) return null;
    let name = shortLabel(v.label), n = 1;
    while (list.some((b) => b.name === (n > 1 ? name + ' ' + n : name))) n++;
    const bm = { name: n > 1 ? name + ' ' + n : name, label: v.label, pos: v.pos.map((x) => Math.round(x * 100) / 100), yaw: Math.round(v.yaw * 10) / 10, pitch: Math.round(v.pitch * 10) / 10, t: Date.now() };
    list.push(bm);
    store.set('bookmarks', JSON.stringify(list));
    buildTravel();
    return bm;
  }
  function removeBookmark(i) {
    const list = bookmarks();
    if (i < 0 || i >= list.length) return;
    list.splice(i, 1);
    store.set('bookmarks', JSON.stringify(list));
    buildTravel();
  }
  function travelTo(v) {
    // Note: bookmark travel is a teleport, so it is a development facility only.
    if (!DEV) return false;
    if (!H.app.applyView(v)) return false;
    if (H.camera.mode !== 'walk') H.camera.setMode('walk');
    H.camera.update(1);
    H.app.resume(true);
    return true;
  }
  function buildBookmarks(el) {
    const list = bookmarks();
    const g = document.createElement('div');
    g.className = 'grid';
    const add = document.createElement('button');
    add.id = 'btn-bookmark';
    add.textContent = '+ Bookmark here';
    add.disabled = list.length >= BM_MAX;
    add.title = list.length >= BM_MAX ? 'Twelve bookmarks at most; remove one first' : 'Save this spot and view';
    add.addEventListener('click', (e) => { e.stopPropagation(); addBookmark(); const nb = $('btn-bookmark'); if (nb) nb.focus({ preventScroll: true }); });
    g.appendChild(add);
    list.forEach((bm, i) => {
      const cell = document.createElement('div');
      cell.className = 'bm';
      const b = document.createElement('button');
      b.textContent = bm.name || shortLabel(bm.label);
      b.title = bm.label || bm.name;
      b.dataset.bookmark = String(i);
      b.addEventListener('click', (e) => { e.stopPropagation(); travelTo(bm); });
      const x = document.createElement('button');
      x.className = 'x';
      x.textContent = '×';
      x.title = 'Remove bookmark';
      x.setAttribute('aria-label', 'Remove bookmark ' + b.textContent);
      x.addEventListener('click', (e) => { e.stopPropagation(); removeBookmark(i); const nb = $('btn-bookmark'); if (nb) nb.focus({ preventScroll: true }); });
      cell.appendChild(b); cell.appendChild(x);
      g.appendChild(cell);
    });
    el.appendChild(g);
  }
  function setupViewControls() {
    const st = document.createElement('style');
    st.textContent = '#title-resume { margin-left: 10px; font-size: 12px; padding: 0.8em 1.6em; }' +
      '#view-link { width: 100%; margin: 2px 0 8px; font: 10.5px var(--mono); padding: 0.5em 0.6em; border: 1px solid var(--rule); border-radius: 2px; color: var(--ink); background: #fff; user-select: text; -webkit-user-select: text; }' +
      '#bookmarks .bm { display: flex; gap: 2px; min-width: 0; } #bookmarks .bm button:first-child { flex: 1 1 auto; min-width: 0; } #bookmarks .bm .x { flex: 0 0 auto; padding: 0.3em 0.55em; text-align: center; }' +
      '@media (max-width: 520px) { #title-resume { margin: 8px 0 0; } }';
    document.head.appendChild(st);
    const obs = $('btn-observe');
    const row = obs && obs.parentElement;
    if (row) {
      const r2 = document.createElement('div');
      r2.className = 'row';
      const b = document.createElement('button');
      b.id = 'btn-link';
      b.textContent = 'Copy view link';
      b.addEventListener('click', (e) => { e.stopPropagation(); copyViewLink(); });
      r2.appendChild(b);
      const f = document.createElement('input');
      f.id = 'view-link'; f.type = 'text'; f.readOnly = true; f.className = 'hidden';
      f.setAttribute('aria-label', 'View link');
      f.addEventListener('focus', () => f.select());
      row.insertAdjacentElement('afterend', r2);
      r2.insertAdjacentElement('afterend', f);
    }
    setupRunScreens();
  }
  H.ui.saveResume = saveResume;
  H.ui.copyViewLink = copyViewLink;
  H.ui.addBookmark = addBookmark;
  H.ui.removeBookmark = removeBookmark;
  H.ui.bookmarks = bookmarks;

  // Note: console command-mode keys (87-ops-ui) in the help panel; the full per-view map is the console's own '?' overlay.
  function helpConsoleKeys() {
    const hp = $('help');
    if (!hp || hp.querySelector('[data-cmdkeys]')) return;
    const row = (k, v) => { const d = document.createElement('div'); d.setAttribute('data-cmdkeys', ''); const b = document.createElement('b'); b.textContent = k; d.append(b, v); return d; };
    const esc = [...hp.children].find((d) => d.firstElementChild && d.firstElementChild.textContent === 'Esc');
    if (esc) esc.lastChild.textContent = 'menu (pauses the station) · at a terminal: typing → command mode, then leave';
    const ops = [...hp.children].find((d) => d.classList.contains('tracked') && d.textContent === 'Operations');
    const rows = [row('Terminal keys', 'command mode: 1–9 views · letters = soft keys along the bottom'), row('S', 'programming terminal: Save a procedure or automatic program (checks and installs; nothing runs); binding edits are on the Ops tablet (Q)'), row('↑↓ ⏎ ⌫ [ ]', 'select · open · back · previous / next item'), row('/ ?', 'search or lookup · key map'), row('×2', 'panel controls arm first: press again to operate')];
    if (ops) { let at = ops; for (const r of rows) { at.insertAdjacentElement('afterend', r); at = r; } }
  }

  // ------------------------------------------------------------ module
  H.addModule({
    name: 'ui',
    order: 70,
    label: 'Lighting the panels',
    init() {
      body.classList.add('mode-' + H.camera.mode);
      for (const id of ['sel-quality', 'title-quality']) {
        const s = $(id);
        if (!s) continue;
        s.value = H.Q.name;
        s.addEventListener('click', (e) => e.stopPropagation());
        s.addEventListener('change', () => setQuality(s.value));
      }
      const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', (e) => { e.stopPropagation(); fn(e); }); };
      on('btn-resume', () => H.app.resume(true));
      on('btn-observe', () => { H.app.setPaused(false); H.camera.setMode('observe'); });
      on('btn-observe-exit', exitObserve);
      on('btn-mute', () => H.events.emit('mute', {}));
      on('title-mute', () => H.events.emit('mute', {}));
      on('title-new', () => confirmNewAttempt(true));
      on('title-confirm-no', () => confirmNewAttempt(false));
      on('title-confirm-yes', () => { if (H.ops && H.ops.newAttempt) H.ops.newAttempt(); });
      const tc = $('title-confirm');
      // Note: Esc inside the confirmation keeps the run; keys never reach the game from here.
      if (tc) tc.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); confirmNewAttempt(false); } });
      on('btn-help', () => { const hp = $('help'); if (hp) { hp.classList.toggle('hidden'); helpFromMenu = !hp.classList.contains('hidden'); } });
      on('touch-menu', () => H.app.setPaused(!H.app.paused));
      on('t-jump', () => H.input.press('jump'));
      on('t-use', () => H.input.press('interact'));
      on('t-tablet', () => H.input.press('tablet'));
      on('t-run', (e) => { H.input.virtualRun = !H.input.virtualRun; e.currentTarget.classList.toggle('on', H.input.virtualRun); });
      for (const id of ['t-jump', 't-use', 't-tablet', 't-run', 'touch-menu']) {
        const el = $(id);
        if (el) el.addEventListener('touchstart', (e) => { e.stopPropagation(); }, { passive: true });
      }

      const st = $('rng-shiptime'), ob = $('rng-orbit'), rv = $('rng-volume');
      if (st) st.addEventListener('input', () => { H.time.setShipHour(parseFloat(st.value)); syncPause(); });
      if (ob) ob.addEventListener('input', () => { H.time.setPhase(parseFloat(ob.value)); syncPause(); });
      const sv = parseFloat(store.get('volume'));
      if (rv && !isNaN(sv)) { rv.value = String(sv * 100); if (H.audio && H.audio.setVolume) H.audio.setVolume(sv); }
      if (rv) rv.addEventListener('input', () => setVolume(parseFloat(rv.value) / 100));

      setupViewControls();
      helpConsoleKeys();
      if (DEV) { for (const id of ['dev-env', 'dev-bookmarks']) { const el = $(id); if (el) el.classList.remove('hidden'); } }
      H.events.on('pause', ({ paused }) => { onPause(paused); if (!paused) { const f = $('view-link'); if (f) f.classList.add('hidden'); } });
      // Note: hiding the app is an away pause: returning shows the pause screen at the same world instant (88-ops-save writes the run).
      document.addEventListener('visibilitychange', () => { if (document.hidden && H.app.started && !H.app.paused) H.app.setPaused(true); });
      H.events.on('help', () => { const el = $('help'); if (el) el.classList.toggle('hidden'); });
      H.events.on('mute', () => setTimeout(syncSound, 0));
      H.events.on('camera-mode', ({ mode, prev }) => {
        body.classList.remove('mode-' + prev);
        body.classList.add('mode-' + mode);
        if (mode === 'intro') setupIntro();
        if (mode === 'observe' && prev !== 'observe') { obs.init = false; obs.idle = 99; }
      });
      H.events.on('start', () => { buildTravel(); syncSound(); });
      H.events.on('ready', () => { buildTravel(); syncSound(); syncBoard(); syncRunScreen(); const b = $('board'); if (b && !H.app.started) b.focus({ preventScroll: true }); });
      window.addEventListener('touchstart', () => body.classList.add('touch'), { passive: true, once: true });

      // Note: capture-phase key handling runs before core input, so Esc/Space skip the intro and Esc leaves observe mode.
      window.addEventListener('keydown', (e) => {
        if (H.camera.mode === 'intro' && H.app.started && (e.code === 'Escape' || e.code === 'Space' || e.code === 'Enter')) {
          e.preventDefault(); e.stopImmediatePropagation(); endIntro(); return;
        }
        if (H.camera.mode === 'observe' && H.app.started && !H.app.paused && e.code === 'Escape') {
          e.preventDefault(); e.stopImmediatePropagation(); exitObserve(); return;
        }
        if (e.code === 'Escape' && H.app.paused) {
          const hp = $('help');
          if (hp && !hp.classList.contains('hidden') && helpFromMenu) { e.stopImmediatePropagation(); hp.classList.add('hidden'); helpFromMenu = false; return; }
          const t = e.target;
          if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT')) { e.stopImmediatePropagation(); H.app.resume(false); return; }
        }
        if (e.code === 'Tab' && H.app.paused) {
          const f = [...document.querySelectorAll('#pause button, #pause select, #pause input')].filter((x) => x.offsetParent !== null);
          if (!f.length) return;
          const i = f.indexOf(document.activeElement);
          const n = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i < 0 || i === f.length - 1 ? 0 : i + 1);
          e.preventDefault(); f[n].focus();
        }
      }, true);

      const canvas = H.gl.canvas;
      // Note: in observe mode the canvas drag orbits instead of taking pointer lock, so core mousedown is shielded.
      window.addEventListener('pointerdown', (e) => {
        if (e.target !== canvas) return;
        if (H.camera.mode === 'intro' && H.app.started) { e.stopImmediatePropagation(); endIntro(); return; }
        if (H.camera.mode !== 'observe' || !H.app.started || H.app.paused) return;
        obs.drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
        obs.idle = 0;
      }, true);
      window.addEventListener('mousedown', (e) => {
        if (e.target === canvas && H.app.started && (H.camera.mode === 'observe' || H.camera.mode === 'intro')) e.stopImmediatePropagation();
      }, true);
      window.addEventListener('pointermove', (e) => {
        if (!obs.drag || obs.drag.id !== e.pointerId) return;
        obs.az += (e.clientX - obs.drag.x) * 0.005;
        obs.el = M.clamp(obs.el + (e.clientY - obs.drag.y) * 0.004, -1.35, 1.35);
        obs.drag.x = e.clientX; obs.drag.y = e.clientY;
        obs.idle = 0;
      });
      window.addEventListener('pointerup', () => { obs.drag = null; });
      window.addEventListener('pointercancel', () => { obs.drag = null; });
      canvas.addEventListener('wheel', (e) => {
        if (H.camera.mode !== 'observe') return;
        e.preventDefault();
        obs.dist = M.clamp(obs.dist * Math.exp(e.deltaY * 0.0012), 1500, 12000);
        obs.idle = 0;
      }, { passive: false });
    },
    update(dt) {
      const mode = H.camera.mode;
      if (mode === 'intro') {
        if (!intro.keysI) setupIntro();
        intro.t += dt;
        H.camera.override = introPose(M.clamp(intro.t / intro.dur, 0, 1), intro.override);
        introCaption(intro.t / intro.dur);
        if (intro.t >= intro.dur) endIntro();
      } else if (mode === 'observe') {
        H.camera.override = observePose(dt);
        const d = $('observe-dist');
        if (d) d.textContent = (obs.dist / 1000).toFixed(1) + ' km';
      }
      body.classList.toggle('console', !!H.app.console);
    },
  });
})();
} catch (e) { __halcyonFileError("70-ui.js", e); } }
