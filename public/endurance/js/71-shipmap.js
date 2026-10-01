'use strict';
/* ==== 71-shipmap.js ==== */
window.__halcyonFile = "71-shipmap.js";
{ try {
// Note: SHIP MAP v2: a conceptual (not to scale) schematic in the right half of the pause menu; curated spawn points travel on click or Enter.
// Note: it draws one 2D canvas only while the menu is open; spawn points are real <button>s laid over the canvas (Tab, Enter, touch).
(() => {
  const C = H.C, TAU = C.TAU, DEG = C.DEG, L6 = C.SPOKE_LABELS;
  const DEV = H.url.flag('dev');
  const R = C.R_FLOOR, R0 = C.GARDEN_RHO0, FR = C.HOME_CORE.floorRho;
  const gOf = (rho) => (rho * C.OMEGA * C.OMEGA) / C.G0;
  const gTxt = (rho) => gOf(rho).toFixed(2) + ' g';
  const wrapT = (t) => ((t % TAU) + TAU) % TAU;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const SANS = '"Inter", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
  const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
  const COL = {
    ink: '#1b2127', dim: '#69737c', faint: 'rgba(27,33,39,0.34)', rule: 'rgba(27,33,39,0.16)', acc: '#ff7a1a', accT: 'rgba(255,122,26,0.16)',
    band: '#e4e7ea', bandLine: 'rgba(27,33,39,0.55)', garden: '#e2eadf', gardenLine: 'rgba(60,86,56,0.5)', blue: '#3f6e9a', white: '#ffffff',
  };
  const SHORT = ['Crew & Ops', 'Labs', 'Hydroponics', 'Power', 'Life Support', 'Fabrication'];
  const segName = (k) => L6[k] + '→' + L6[(k + 1) % 6];
  const segOf = (th) => Math.floor(wrapT(th) / (TAU / 6)) % 6;

  // Note: curated spawn points: [place id, map label, kind, what is there]; unknown ids are skipped.
  const SPAWNS = [
    ['plaza-A', 'A', 'lobby'], ['plaza-B', 'B', 'lobby'], ['plaza-C', 'C', 'lobby'], ['plaza-D', 'D', 'lobby'], ['plaza-E', 'E', 'lobby'], ['plaza-F', 'F', 'lobby'],
    ['ops', 'Ops', 'deck', 'Operations centre · consoles and ship status wall'],
    ['glasswalk', 'Glass walk', 'deck', 'Glass-side walkway · open view of space and the planet'],
    ['labs', 'Labs', 'deck', 'Science wing · laboratories'],
    ['observatory', 'Observatory', 'deck', 'Observatory · instruments facing the planet'],
    ['hydroponics', 'Grow hall', 'deck', 'Hydroponic grow hall'],
    ['crop-bays', 'Crop bays', 'deck', 'Crop bays and stores'],
    ['engineering', 'Power', 'deck', 'Power conditioning and machine halls'],
    ['life-support', 'Life support', 'deck', 'Air revitalization and water recovery'],
    ['fabrication', 'Fabrication', 'deck', 'Fabrication hall · printers and assembly'],
    ['home-core', 'Core', 'below', 'Shielded home core · crew havens'],
    ['clinic', 'Med', 'below', 'Medical centre in the shielded core'],
    ['containment', 'Cont', 'below', 'Containment suite · deck −2'],
    ['garden-A', 'Kiosk A', 'garden', 'Garden kiosk A · arrival from spoke A'],
    ['great-fountain', 'Fountain', 'garden', 'The Great Fountain among the groves'],
    ['waterfall', 'Waterfall', 'garden', 'Waterfall cliffs at the terraced end'],
    ['wetland', 'Wetland', 'garden', 'Reed-bed wetland'],
    ['specimen-domes', 'Domes', 'garden', 'Specimen domes in the meadows'],
    ['memorial-grove', 'Grove', 'garden', 'Memorial grove on the terraces'],
    ['central-lift', 'Central lift', 'garden', 'Central lift station A · ride to the zero-g node'],
    ['central-lift-node', 'Node', 'axis', 'Zero-g node on the spin axis'],
    ['spindle-cupola', 'Cupola', 'axis', 'Traffic cupola on the despun spindle'],
  ];
  // Note: below-deck levels (H.ring.levels key, badge text, spawn id or null, what is there).
  const LEVELS = [
    ['core', 'Core', 'home-core'], ['medical', 'Med', 'clinic'], ['containment', 'Cont', 'containment'],
    ['havenD', 'Haven D', null, 'Alternate operations haven · stairs down from the deck'], ['spares', 'Vault', null, 'Spares vault · stairs down from the deck'],
  ];

  const S = { built: false, W: 0, Hc: 0, dpr: 1, L: null, spawns: [], badges: [], hover: null, focus: null, ro: null, dirty: true, raf: 0, here: null };
  let root, stage, cv, ctx, hits, infoName, infoMeta, infoAct;

  const CSS = `
#shipmap { display: flex; flex-direction: column; min-width: 0; }
#shipmap .sm-stage { position: relative; flex: 1 1 auto; min-height: 0; border-top: 1px solid var(--rule); }
#shipmap canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; display: block; touch-action: manipulation; }
#shipmap .sm-hits { position: absolute; inset: 0; pointer-events: none; }
#shipmap .sm-spawn { position: absolute; pointer-events: auto; padding: 0; margin: 0; border: 0; border-radius: 50%; background: transparent; box-shadow: none; cursor: pointer; }
#shipmap .sm-spawn:hover, #shipmap .sm-spawn:focus, #shipmap .sm-spawn:focus-visible { border: 0; box-shadow: none; outline: none; background: transparent; }
#shipmap .sm-info { flex: 0 0 auto; display: grid; grid-template-columns: 1fr auto; column-gap: 12px; padding: 7px 2px 0; border-top: 1px solid var(--rule); min-height: 3.2em; }
#shipmap .sm-name { font-size: 10.5px; font-weight: 500; letter-spacing: 0.16em; text-transform: uppercase; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#shipmap .sm-meta { grid-column: 1 / 3; margin-top: 3px; font: 10.5px/1.35 var(--mono); letter-spacing: 0.02em; color: var(--ink-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#shipmap .sm-act { font-size: 9px; font-weight: 500; letter-spacing: 0.18em; text-transform: uppercase; color: var(--accent); white-space: nowrap; align-self: center; }
`;

  function buildDom() {
    if (S.built) return true;
    root = document.getElementById('shipmap');
    if (!root) return false;
    S.built = true;
    const st = document.createElement('style');
    st.id = 'shipmap-style';
    st.textContent = CSS;
    document.head.appendChild(st);
    root.innerHTML = '<div class="sm-stage"><canvas aria-hidden="true"></canvas><div class="sm-hits" role="group" aria-label="Spawn points"></div></div>' +
      '<div class="sm-info" aria-live="polite"><div class="sm-name"></div><div class="sm-act"></div><div class="sm-meta"></div></div>';
    stage = root.querySelector('.sm-stage');
    cv = root.querySelector('canvas');
    ctx = cv.getContext('2d');
    hits = root.querySelector('.sm-hits');
    infoName = root.querySelector('.sm-name');
    infoMeta = root.querySelector('.sm-meta');
    infoAct = root.querySelector('.sm-act');
    buildSpawns();
    cv.addEventListener('pointermove', (e) => setHover(hitTest(e)));
    cv.addEventListener('pointerdown', (e) => { e.stopPropagation(); setHover(hitTest(e)); });
    cv.addEventListener('pointerleave', () => setHover(null));
    S.ro = new ResizeObserver(() => { if (H.app.paused) { S.dirty = true; request(); } });
    S.ro.observe(stage);
    return true;
  }

  // ------------------------------------------------------------------ data
  function buildSpawns() {
    const levels = (H.ring && H.ring.levels) || {};
    S.badges = [];
    for (const [key, text, spawn, blurb] of LEVELS) {
      const lv = levels[key];
      if (!lv) continue;
      S.badges.push({ key, text, spawn, blurb, th: (lv.sP + (lv.u0 + lv.u1) / 2) / R, label: lv.label || text, x: 0, y: 0, w: 0, h: 0 });
    }
    S.spawns = [];
    for (const [id, short, kind, blurb] of SPAWNS) {
      const p = H.places.get(id);
      if (!p) continue;
      const [x, y, z] = p.pos;
      const sp = { id, short, kind, blurb, place: p, th: wrapT(Math.atan2(z, x)), y, rho: Math.hypot(x, z), x: 0, y2: 0, btn: null };
      if (kind === 'lobby') { const k = L6.indexOf(id.slice(-1)); sp.th = k * TAU / 6; sp.blurb = 'Spoke ' + L6[k] + ' lobby · lift up to the hub garden · gates to sectors ' + ((k + 5) % 6 + 1) + ' and ' + (k + 1); }
      if (kind === 'below') sp.badge = S.badges.find((b) => b.spawn === id) || null;
      S.spawns.push(sp);
    }
    hits.textContent = '';
    for (const sp of S.spawns) {
      const b = document.createElement('button');
      b.className = 'sm-spawn';
      b.dataset.spawn = sp.id;
      b.setAttribute('aria-label', (DEV ? 'Travel to ' : 'Place: ') + sp.place.label);
      b.addEventListener('click', (e) => { e.stopPropagation(); travel(sp.id); });
      b.addEventListener('pointerenter', () => setHover({ t: 'spawn', sp }));
      b.addEventListener('pointerleave', () => { if (S.hover && S.hover.sp === sp) setHover(null); });
      b.addEventListener('focus', () => { S.focus = sp; request(); showInfo(); });
      b.addEventListener('blur', () => { if (S.focus === sp) { S.focus = null; request(); showInfo(); } });
      b.addEventListener('keydown', (e) => onSpawnKey(e, sp));
      sp.btn = b;
      hits.appendChild(b);
    }
  }

  // ------------------------------------------------------------------ layout (conceptual: angle = θ, the band = deck width, outward = below deck)
  function layout() {
    const W = S.W, Hc = S.Hc;
    const u = clamp(Math.min(W, Hc * 1.35) / 520, 0.85, 1.5);
    const side = 70 * u;
    const Ro = Math.max(60, Math.min((Hc - 2 * 30 * u) / 2 - 8 * u, (W - 2 * side) / 2));
    // Note: text never shrinks below its base size (legibility at 960x540).
    const L = { u, fs: clamp(u, 1.05, 1.4), cx: W / 2, cy: Hc / 2, Ro, Ri: Ro * 0.78, Rg: Ro * 0.48 };
    L.Rm = (L.Ro + L.Ri) / 2;
    L.Rb = L.Ro + 9 * u;
    L.Rl = L.Ro + 34 * u;
    S.L = L;
    // Note: below-deck badges sit just outside the band and are spread apart where levels are close (home core and medical).
    ctx.font = font(7.5, 600, true);
    for (const b of S.badges) { b.w = ctx.measureText(b.text.toUpperCase()).width + 8 * u + (b.text.length * 0.6 * u); b.h = 13 * u; b.a = b.th; }
    spread(S.badges, (b) => (b.w + 4 * u) / L.Rb);
    for (const b of S.badges) { const q = pt(b.a, L.Rb + 2 * u); b.x = q[0]; b.y = q[1]; }
    const fixed = [];
    for (let k = 0; k < 6; k++) { const q = pt(k * TAU / 6, L.Rm); fixed.push({ x: q[0], y: q[1], r: 11 * u }); }
    fixed.push({ x: L.cx, y: L.cy, r: 8 * u });
    const movers = [];
    for (const sp of S.spawns) {
      let q;
      if (sp.kind === 'lobby') q = pt(sp.th, L.Rm);
      else if (sp.kind === 'deck') q = pt(sp.th, L.Rm + clamp(sp.y / 50, -1, 1) * (L.Ro - L.Ri) * 0.3);
      else if (sp.kind === 'below') q = sp.badge ? [sp.badge.x, sp.badge.y] : pt(sp.th, L.Rb);
      else if (sp.kind === 'garden') q = pt(sp.th, gardenR(sp.y));
      else if (sp.id === 'central-lift-node') q = [L.cx, L.cy];
      else q = [L.cx - L.Rg * 0.3, L.cy + L.Rg * 0.3];
      sp.x = q[0]; sp.y2 = q[1];
      if (sp.kind === 'deck' || sp.kind === 'garden' || sp.id === 'spindle-cupola') movers.push(sp);
    }
    const hs = Math.max(24, 22 * u);
    // Note: spawn buttons are hs wide, so points must end at least hs apart or one button covers the other.
    relax(movers, fixed, Math.max(15 * u, hs + 1));
    for (const sp of S.spawns) {
      const w = sp.kind === 'below' && sp.badge ? Math.max(hs, sp.badge.w + 6) : sp.kind === 'lobby' ? Math.max(hs, 26 * u) : hs;
      const h = sp.kind === 'below' ? Math.max(hs * 0.8, sp.badge ? sp.badge.h + 6 : hs) : sp.kind === 'lobby' ? Math.max(hs, 26 * u) : hs;
      Object.assign(sp.btn.style, { left: (sp.x - w / 2) + 'px', top: (sp.y2 - h / 2) + 'px', width: w + 'px', height: h + 'px', borderRadius: sp.kind === 'deck' || sp.kind === 'garden' || sp.kind === 'axis' ? '50%' : '3px' });
    }
  }
  const pt = (th, r) => { const L = S.L, a = th - Math.PI / 2; return [L.cx + r * Math.cos(a), L.cy + r * Math.sin(a)]; };
  // Note: garden disc: y = 0 (kiosks, river) near the rim, the end caps (|y| 250 m) toward the centre.
  const gardenR = (y) => S.L.Rg * (0.86 - 0.52 * Math.min(Math.abs(y), 250) / 250);
  function spread(list, need) {
    const s = list.slice().sort((a, b) => a.a - b.a);
    for (let it = 0; it < 20; it++) {
      for (let i = 0; i + 1 < s.length; i++) {
        const a = s[i], b = s[i + 1], d = b.a - a.a, n = (need(a) + need(b)) / 2;
        if (d < n) { a.a -= (n - d) / 2; b.a += (n - d) / 2; }
      }
    }
  }
  function relax(movers, fixed, minD) {
    for (let it = 0; it < 40; it++) {
      for (let i = 0; i < movers.length; i++) {
        const a = movers[i];
        const push = (bx, by, d0) => {
          let dx = a.x - bx, dy = a.y2 - by, d = Math.hypot(dx, dy);
          if (d >= d0) return;
          if (d < 1e-3) { dx = 1; dy = 0; d = 1; }
          // Note: push along the local tangent so points keep their radius (their y reading).
          const cx = a.x - S.L.cx, cy = a.y2 - S.L.cy, cr = Math.hypot(cx, cy) || 1, tx = -cy / cr, ty = cx / cr;
          const s = Math.sign(dx * tx + dy * ty) || 1, m = (d0 - d) * 0.5 * s;
          a.x += tx * m; a.y2 += ty * m;
          const nr = Math.hypot(a.x - S.L.cx, a.y2 - S.L.cy) || 1;
          a.x = S.L.cx + (a.x - S.L.cx) * cr / nr; a.y2 = S.L.cy + (a.y2 - S.L.cy) * cr / nr;
        };
        for (const f of fixed) push(f.x, f.y, f.r + minD * 0.5);
        for (let j = 0; j < movers.length; j++) if (j !== i) push(movers[j].x, movers[j].y2, minD);
      }
    }
  }

  // ------------------------------------------------------------------ you are here
  function herePoint() {
    const P = H.player, L = S.L;
    if (!P || !P.pos) return null;
    const [x, y, z] = P.pos, rho = Math.hypot(x, z), th = wrapT(Math.atan2(z, x)), zone = P.zone || H.zone.at(P.pos);
    if (zone === 'exterior') { const c = S.spawns.find((s) => s.id === 'spindle-cupola'); return c ? [c.x, c.y2] : null; }
    if (rho < 40) return [L.cx, L.cy];
    if (rho < R0 + 25) return pt(th, gardenR(y));
    if (rho < R - 25) return pt(th, L.Rg + (L.Ri - L.Rg) * clamp((rho - R0) / (R - R0), 0, 1));
    if (rho > R + 3) return pt(th, L.Rb + 2 * L.u);
    return pt(th, L.Rm + clamp(y / 50, -1, 1) * (L.Ro - L.Ri) * 0.3);
  }

  // ------------------------------------------------------------------ hit test (spawn buttons take their own pointer events)
  function hitTest(e) {
    const r = cv.getBoundingClientRect(), L = S.L;
    if (!L) return null;
    const x = e.clientX - r.left, y = e.clientY - r.top;
    for (const b of S.badges) if (!b.spawn && Math.abs(x - b.x) <= b.w / 2 + 3 && Math.abs(y - b.y) <= b.h / 2 + 3) return { t: 'badge', b };
    const dx = x - L.cx, dy = y - L.cy, rr = Math.hypot(dx, dy), th = wrapT(Math.atan2(dy, dx) + Math.PI / 2);
    const angPx = (a) => { const d = Math.abs(((th - a + Math.PI) % TAU + TAU) % TAU - Math.PI); return d * rr; };
    if (rr >= L.Ri - 2 && rr <= L.Ro + 3) {
      for (let i = 0; i < C.GATE_THETA.length; i++) if (angPx(C.GATE_THETA[i]) < 4 * L.u) return { t: 'gate', i };
      return { t: 'seg', k: segOf(th) };
    }
    if (rr > L.Rg && rr < L.Ri) for (let k = 0; k < 6; k++) if (angPx(k * TAU / 6) < 7 * L.u) return { t: 'spoke', k };
    if (rr <= L.Rg) return { t: 'garden' };
    return null;
  }
  const sameHover = (a, b) => (!a && !b) || (a && b && a.t === b.t && a.sp === b.sp && a.b === b.b && a.k === b.k && a.i === b.i);
  function setHover(h) {
    if (sameHover(h, S.hover)) return;
    S.hover = h;
    cv.style.cursor = h ? 'help' : 'default';
    request();
    showInfo();
  }

  // ------------------------------------------------------------------ info line
  function spawnSector(sp) {
    if (sp.kind === 'garden') return 'Hub garden';
    if (sp.id === 'central-lift-node') return 'Spin axis';
    if (sp.id === 'spindle-cupola') return 'Despun spindle';
    const k = segOf(sp.place.pos ? Math.atan2(sp.place.pos[2], sp.place.pos[0]) : sp.th);
    return (sp.kind === 'below' ? 'Below deck · ' : '') + 'Sector ' + (k + 1) + ' · ' + segName(k);
  }
  function segContents(k) {
    const out = [];
    for (const p of H.places.list()) {
      if (/^(cab-|plaza-|gate-)|-cab$/.test(p.id) || (p.zone || H.zone.at(p.pos)) !== 'ring') continue;
      if (segOf(Math.atan2(p.pos[2], p.pos[0])) !== k) continue;
      const n = String(p.label || p.id).split(' · ')[0];
      if (!out.includes(n)) out.push(n);
    }
    return out;
  }
  function info(h) {
    if (!h) return null;
    if (h.t === 'spawn') {
      const sp = h.sp, rho = sp.kind === 'axis' ? Math.max(0, sp.rho) : sp.rho;
      return { name: sp.place.label, meta: spawnSector(sp) + ' · ' + (sp.id === 'spindle-cupola' ? '0.00 g' : gTxt(rho)) + ' · ' + (sp.blurb || ''), act: DEV ? 'Travel · click / Enter' : '' };
    }
    if (h.t === 'seg') {
      const list = segContents(h.k);
      return { name: 'Sector ' + (h.k + 1) + ' · ' + segName(h.k) + ' · ' + C.SEGMENT_PROGRAMS[h.k], meta: 'Ring deck · ' + gTxt(R) + (list.length ? ' · ' + list.join(', ') : '') };
    }
    if (h.t === 'gate') {
      const k = Math.floor(h.i / 2), nm = 'Gate ' + L6[k] + (h.i % 2 + 1);
      return { name: nm, meta: 'Sector ' + (k + 1) + ' · ' + segName(k) + ' · ' + gTxt(R) + ' · pressure bulkhead across the ring, ' + (H.status && H.status.gateState ? H.status.gateState(h.i) : 'open') + ' (recorded)' };
    }
    if (h.t === 'spoke') return { name: 'Spoke ' + L6[h.k], meta: 'Lift shaft · ' + gTxt(R) + ' at lobby ' + L6[h.k] + ' → ' + gTxt(R0) + ' at the garden · ride the cab from the lobby' };
    if (h.t === 'garden') return { name: 'Hub Garden', meta: 'Inside the hub · ' + gTxt(R0) + ' · groves, meadows, river, terraces, waterfall, wetland · centre: zero-g node' };
    if (h.t === 'badge') {
      const b = h.b, k = segOf(b.th);
      return { name: b.label, meta: 'Below deck · Sector ' + (k + 1) + ' · ' + segName(k) + ' · ' + gTxt(FR) + ' · ' + (b.blurb || '') };
    }
    return null;
  }
  function showInfo() {
    if (!infoName) return;
    let d = info(S.hover) || (S.focus ? info({ t: 'spawn', sp: S.focus }) : null);
    if (!d) {
      const P = H.player, lab = P && P.pos ? H.zone.label(P.pos, P.zone) : 'Ship';
      d = { name: 'You are here · ' + lab.replace(/ · [0-9.]+ g$/, ''), meta: DEV ? 'Hover to inspect · click an orange spawn point, or Tab / arrows + Enter' : 'Hover or Tab / arrows to inspect · walk and ride the lifts to get there' };
    }
    infoName.textContent = d.name;
    infoMeta.textContent = d.meta;
    infoAct.textContent = d.act || '';
  }

  // ------------------------------------------------------------------ drawing
  const font = (px, w = 500, mono = false) => w + ' ' + (px * (S.L ? S.L.fs : 1)).toFixed(1) + 'px ' + (mono ? MONO : SANS);
  function track(px) { if ('letterSpacing' in ctx) ctx.letterSpacing = px.toFixed(2) + 'px'; }
  function text(s, x, y, align = 'left', base = 'middle', halo = true) {
    ctx.textAlign = align; ctx.textBaseline = base;
    if (halo) { ctx.save(); ctx.strokeStyle = 'rgba(247,248,249,0.92)'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.strokeText(s, x, y); ctx.restore(); }
    ctx.fillText(s, x, y);
  }
  function arcBand(r0, r1, a0, a1) {
    ctx.beginPath();
    ctx.arc(S.L.cx, S.L.cy, r1, a0 - Math.PI / 2, a1 - Math.PI / 2);
    ctx.arc(S.L.cx, S.L.cy, r0, a1 - Math.PI / 2, a0 - Math.PI / 2, true);
    ctx.closePath();
  }
  function rrect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }
  const isHot = (sp) => (S.hover && S.hover.sp === sp) || S.focus === sp;

  function draw() {
    S.raf = 0;
    if (!S.built || !H.app.paused) return;
    const r = stage.getBoundingClientRect();
    const W = Math.round(r.width), Hc = Math.round(r.height);
    if (W < 40 || Hc < 40) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (W !== S.W || Hc !== S.Hc || dpr !== S.dpr || S.dirty) {
      S.W = W; S.Hc = Hc; S.dpr = dpr; S.dirty = false;
      cv.width = Math.round(W * dpr); cv.height = Math.round(Hc * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      layout();
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, Hc);
    const L = S.L, u = L.u, hv = S.hover || {};
    track(0);

    // Note: corner notes.
    ctx.fillStyle = COL.dim; ctx.font = font(8, 500); track(1.6 * u);
    text('CONCEPTUAL · NOT TO SCALE', 2, 10 * u, 'left', 'middle', false);
    legend(u, Hc);

    // Note: spokes (double hairlines) from the garden rim to the band.
    for (let k = 0; k < 6; k++) {
      const hot = hv.t === 'spoke' && hv.k === k, a = k * TAU / 6 - Math.PI / 2, nx = -Math.sin(a), ny = Math.cos(a), o = 2.6 * u;
      ctx.strokeStyle = hot ? COL.acc : COL.faint; ctx.lineWidth = hot ? 1.6 : 1;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(L.cx + Math.cos(a) * L.Rg + nx * o * s, L.cy + Math.sin(a) * L.Rg + ny * o * s);
        ctx.lineTo(L.cx + Math.cos(a) * L.Ri + nx * o * s, L.cy + Math.sin(a) * L.Ri + ny * o * s);
        ctx.stroke();
      }
    }

    // Note: hub garden disc, central lift line, node.
    ctx.beginPath(); ctx.arc(L.cx, L.cy, L.Rg, 0, TAU);
    ctx.fillStyle = hv.t === 'garden' ? '#f3e2d3' : COL.garden; ctx.fill();
    ctx.strokeStyle = hv.t === 'garden' ? COL.acc : COL.gardenLine; ctx.lineWidth = hv.t === 'garden' ? 1.6 : 1; ctx.stroke();
    ctx.beginPath(); ctx.arc(L.cx, L.cy, L.Rg * 0.34, 0, TAU); ctx.strokeStyle = 'rgba(60,86,56,0.22)'; ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.stroke();
    const cl = S.spawns.find((s) => s.id === 'central-lift');
    if (cl) {
      const a = cl.th, p0 = pt(a, L.Rg), p1 = pt(a + Math.PI, L.Rg);
      ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.strokeStyle = COL.faint; ctx.setLineDash([3, 3]); ctx.stroke();
    }
    ctx.setLineDash([]);
    // Note: garden name sits in the free gap between the garden rim and the ring (between spokes D and E).
    const gl = pt(210 * DEG, (L.Rg + L.Ri) / 2 + 2 * u);
    ctx.fillStyle = 'rgba(60,86,56,0.9)'; ctx.font = font(7.5, 600); track(1.6 * u);
    text('HUB', gl[0], gl[1] - 9 * u, 'center');
    text('GARDEN', gl[0], gl[1], 'center');
    ctx.font = font(7.5, 400, true); track(0.3);
    text(gTxt(R0), gl[0], gl[1] + 9 * u, 'center');

    // Note: ring band with six segments, hover fill, gates.
    arcBand(L.Ri, L.Ro, 0, TAU); ctx.fillStyle = COL.band; ctx.fill();
    if (hv.t === 'seg') { arcBand(L.Ri, L.Ro, hv.k * TAU / 6, (hv.k + 1) * TAU / 6); ctx.fillStyle = COL.accT; ctx.fill(); }
    ctx.strokeStyle = COL.bandLine; ctx.lineWidth = 1;
    for (const rr of [L.Ri, L.Ro]) { ctx.beginPath(); ctx.arc(L.cx, L.cy, rr, 0, TAU); ctx.stroke(); }
    // Note: glass-side edge hint (+y is drawn outward): a thin inner rule.
    ctx.beginPath(); ctx.arc(L.cx, L.cy, L.Ro - (L.Ro - L.Ri) * 0.12, 0, TAU); ctx.strokeStyle = 'rgba(63,110,154,0.3)'; ctx.stroke();
    if (hv.t === 'seg') { arcBand(L.Ri, L.Ro, hv.k * TAU / 6, (hv.k + 1) * TAU / 6); ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.6; ctx.stroke(); }
    for (let i = 0; i < C.GATE_THETA.length; i++) {
      const a = C.GATE_THETA[i], p0 = pt(a, L.Ri), p1 = pt(a, L.Ro), hot = hv.t === 'gate' && hv.i === i;
      ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]);
      ctx.strokeStyle = hot ? COL.acc : COL.ink; ctx.lineWidth = (hot ? 3.2 : 2) * u; ctx.stroke();
    }

    // Note: segment labels outside the ring.
    for (let k = 0; k < 6; k++) {
      const a = (k + 0.5) * TAU / 6, q = pt(a, L.Rl), c = Math.cos(a - Math.PI / 2), hot = hv.t === 'seg' && hv.k === k;
      const al = c > 0.35 ? 'left' : c < -0.35 ? 'right' : 'center';
      const x = clamp(q[0], 4, S.W - 4), y = clamp(q[1], 12 * u, Hc - 16 * u);
      ctx.fillStyle = hot ? COL.acc : COL.ink; ctx.font = font(10, 600, true); track(0.5);
      text(segName(k), x, y - 5 * u, al);
      ctx.fillStyle = hot ? COL.acc : COL.dim; ctx.font = font(7.5, 500); track(1.5 * u);
      text(SHORT[k].toUpperCase(), x, y + 6 * u, al);
    }

    // Note: below-deck badges (blue); spawn badges get an orange rim.
    for (const b of S.badges) {
      const sp = b.spawn ? S.spawns.find((s) => s.id === b.spawn) : null, hot = sp ? isHot(sp) : hv.t === 'badge' && hv.b === b;
      const p0 = pt(b.th, L.Ro), p1 = [b.x, b.y];
      ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.strokeStyle = 'rgba(63,110,154,0.6)'; ctx.lineWidth = 1; ctx.stroke();
      rrect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 2 * u);
      ctx.fillStyle = hot ? COL.acc : COL.blue; ctx.fill();
      if (sp && !hot) { ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.6; ctx.stroke(); }
      ctx.fillStyle = COL.white; ctx.font = font(7.5, 600, true); track(0.6 * u);
      text(b.text.toUpperCase(), b.x, b.y + 0.5, 'center', 'middle', false);
    }

    // Note: lobbies (squares with the spoke letter).
    for (const sp of S.spawns) {
      if (sp.kind !== 'lobby') continue;
      const hot = isHot(sp), s = 17 * u;
      ctx.save(); ctx.translate(sp.x, sp.y2); ctx.rotate(sp.th);
      rrect(-s / 2, -s / 2, s, s, 2 * u);
      ctx.fillStyle = hot ? COL.acc : COL.white; ctx.fill();
      ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.restore();
      ctx.fillStyle = hot ? COL.white : COL.ink; ctx.font = font(9.5, 700, true); track(0);
      text(sp.short, sp.x, sp.y2 + 0.5, 'center', 'middle', false);
    }

    // Note: deck, garden and axis spawn points with greedy, collision-checked labels.
    const boxes = [];
    for (const sp of S.spawns) boxes.push([sp.x - 6 * u, sp.y2 - 6 * u, sp.x + 6 * u, sp.y2 + 6 * u]);
    for (const b of S.badges) boxes.push([b.x - b.w / 2, b.y - b.h / 2, b.x + b.w / 2, b.y + b.h / 2]);
    for (const sp of S.spawns) {
      if (sp.kind === 'lobby' || sp.kind === 'below') continue;
      const hot = isHot(sp), rad = (sp.kind === 'axis' ? 4.6 : 4) * u;
      ctx.beginPath();
      if (sp.id === 'spindle-cupola') ctx.rect(sp.x - rad, sp.y2 - rad, rad * 2, rad * 2); else ctx.arc(sp.x, sp.y2, rad, 0, TAU);
      ctx.fillStyle = hot ? COL.acc : COL.white; ctx.fill();
      ctx.strokeStyle = COL.acc; ctx.lineWidth = 2; ctx.stroke();
      if (hot) { ctx.beginPath(); ctx.arc(sp.x, sp.y2, rad + 4 * u, 0, TAU); ctx.strokeStyle = 'rgba(255,122,26,0.55)'; ctx.lineWidth = 1.2; ctx.stroke(); }
    }
    ctx.font = font(7.5, 500); track(1.1 * u);
    const lh = 9 * u;
    const order = S.spawns.filter((s) => s.kind === 'deck' || s.kind === 'garden' || s.kind === 'axis');
    for (const sp of order) {
      // Note: a deck spawn named like its sector (Labs, Power, Life support, Fabrication) is already labelled by the sector caption.
      if (sp.kind === 'deck' && sp.short.toLowerCase() === SHORT[segOf(sp.th)].toLowerCase()) continue;
      const t = sp.short.toUpperCase(), w = ctx.measureText(t).width, hot = isHot(sp);
      const dxr = sp.x - L.cx, dyr = sp.y2 - L.cy, dr = Math.hypot(dxr, dyr) || 1;
      const out = sp.kind === 'deck' ? 1 : -1;
      // Note: candidates: radial outward/inward first, then left/right/above/below.
      const g = 8 * u, rx = sp.x + (dxr / dr) * g * out, ry = sp.y2 + (dyr / dr) * g * out;
      const cands = [];
      const radialAlign = (dxr * out) / dr > 0.35 ? 'left' : (dxr * out) / dr < -0.35 ? 'right' : 'center';
      // Note: the node sits at the centre, where 'radial' has no direction.
      if (sp.kind !== 'axis') cands.push([rx, ry + ((dyr * out) / dr > 0 ? 4 * u : (dyr * out) / dr < -0.35 ? -4 * u : 0), radialAlign]);
      cands.push([sp.x + g, sp.y2, 'left'], [sp.x - g, sp.y2, 'right'], [sp.x, sp.y2 - g - 2 * u, 'center'], [sp.x, sp.y2 + g + 2 * u, 'center']);
      for (const [x, y, al] of cands) {
        const x0 = al === 'left' ? x : al === 'right' ? x - w : x - w / 2, bx = [x0 - 1, y - lh / 2, x0 + w + 1, y + lh / 2];
        if (bx[0] < 2 || bx[2] > S.W - 2 || bx[1] < 30 * u || bx[3] > Hc - 2) continue;
        if (boxes.some((o) => o !== bx && bx[0] < o[2] && bx[2] > o[0] && bx[1] < o[3] && bx[3] > o[1] && !(o[0] === sp.x - 6 * u && o[1] === sp.y2 - 6 * u))) continue;
        boxes.push(bx);
        ctx.fillStyle = hot ? COL.acc : COL.ink;
        text(t, x, y, al);
        break;
      }
    }

    // Note: you are here.
    const hp = herePoint();
    if (hp) {
      ctx.beginPath(); ctx.arc(hp[0], hp[1], 7 * u, 0, TAU); ctx.fillStyle = 'rgba(27,33,39,0.12)'; ctx.fill();
      ctx.beginPath(); ctx.arc(hp[0], hp[1], 3.4 * u, 0, TAU); ctx.fillStyle = COL.ink; ctx.fill();
      ctx.strokeStyle = COL.white; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.beginPath(); ctx.arc(hp[0], hp[1], 7 * u, 0, TAU); ctx.strokeStyle = COL.ink; ctx.lineWidth = 1; ctx.stroke();
    }
    S.here = hp;
  }
  function legend(u, Hc) {
    const x = 2, rows = [['spawn', 'SPAWN POINT'], ['below', 'BELOW DECK'], ['here', 'YOU ARE HERE']];
    let y = Hc - 8 * u - (rows.length - 1) * 13 * u;
    ctx.font = font(7.5, 500); track(1.3 * u);
    for (const [k, t] of rows) {
      const cx = x + 5 * u;
      ctx.beginPath();
      if (k === 'spawn') { ctx.arc(cx, y, 3.6 * u, 0, TAU); ctx.fillStyle = COL.white; ctx.fill(); ctx.strokeStyle = COL.acc; ctx.lineWidth = 2; ctx.stroke(); }
      if (k === 'below') { rrect(cx - 5 * u, y - 4 * u, 10 * u, 8 * u, 1.5 * u); ctx.fillStyle = COL.blue; ctx.fill(); }
      if (k === 'here') { ctx.arc(cx, y, 3.2 * u, 0, TAU); ctx.fillStyle = COL.ink; ctx.fill(); ctx.beginPath(); ctx.arc(cx, y, 6 * u, 0, TAU); ctx.strokeStyle = COL.ink; ctx.lineWidth = 1; ctx.stroke(); }
      ctx.fillStyle = COL.dim;
      text(t, x + 15 * u, y + 0.5, 'left', 'middle', false);
      y += 13 * u;
    }
  }
  function request() { if (!S.raf && S.built && H.app.paused) S.raf = requestAnimationFrame(draw); }

  // ------------------------------------------------------------------ keyboard: arrows move between spawn points, Enter/Space travel (native button click)
  function onSpawnKey(e, sp) {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.code];
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') { e.stopPropagation(); if (e.code !== 'Space') { e.preventDefault(); travel(sp.id); } return; }
    if (!dir) return;
    e.preventDefault(); e.stopPropagation();
    let best = null, bs = Infinity;
    for (const q of S.spawns) {
      if (q === sp) continue;
      const vx = q.x - sp.x, vy = q.y2 - sp.y2, along = vx * dir[0] + vy * dir[1];
      if (along <= 1) continue;
      const score = along + 2.2 * Math.abs(vx * dir[1] - vy * dir[0]);
      if (score < bs) { bs = score; best = q; }
    }
    if (best) best.btn.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ travel (same as the old quick travel: the place's pos/look, then resume)
  function travel(id) {
    // Note: map travel is a teleport, so normal play treats the map as a view only (?dev=1 keeps travel).
    if (!DEV) return false;
    const p = H.places.get(id);
    if (!p) return false;
    H.player.teleport(p.pos, p.look || null);
    if (H.camera.mode !== 'walk') H.camera.setMode('walk');
    H.camera.update(1);
    H.app.resume(true);
    H.events.emit('shipmap-travel', { id, pos: p.pos.slice() });
    return true;
  }

  // ------------------------------------------------------------------ module
  H.addModule({
    name: 'shipmap',
    order: 71,
    init() {
      H.events.on('pause', ({ paused }) => {
        if (!paused) { S.hover = null; return; }
        if (!buildDom()) return;
        S.dirty = true;
        showInfo();
        request();
      });
    },
  });

  // Note: test and integration hooks.
  H.shipmap = {
    travel,
    redraw: () => { S.dirty = true; if (S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; } draw(); },
    // Note: client-space centres of the spawn buttons.
    spawns: () => S.spawns.map((s) => { const r = s.btn.getBoundingClientRect(); return { id: s.id, kind: s.kind, x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; }),
    // Note: client-space point for a non-spawn target: 'seg' k, 'gate' i, 'spoke' k, 'garden', 'badge' key.
    point(t, a) {
      const L = S.L, r = cv.getBoundingClientRect();
      if (!L) return null;
      let q;
      if (t === 'seg') q = pt((a + 0.3) * TAU / 6, L.Ri + (L.Ro - L.Ri) * 0.15);
      else if (t === 'gate') q = pt(C.GATE_THETA[a], L.Rm);
      else if (t === 'spoke') q = pt(a * TAU / 6, (L.Rg + L.Ri) / 2);
      else if (t === 'garden') q = [L.cx + L.Rg * 0.2, L.cy - L.Rg * 0.12];
      else if (t === 'badge') { const b = S.badges.find((x) => x.key === a); q = b ? [b.x, b.y] : null; }
      return q ? { x: r.left + q[0], y: r.top + q[1] } : null;
    },
    info: () => ({ name: infoName ? infoName.textContent : '', meta: infoMeta ? infoMeta.textContent : '' }),
    get here() { return S.here; },
    get layout() { return S.L; },
  };
})();
} catch (e) { __halcyonFileError("71-shipmap.js", e); } }
