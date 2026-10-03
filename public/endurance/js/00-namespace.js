'use strict';
/* ==== 00-namespace.js ==== */
window.__halcyonFile = "00-namespace.js";
{ try {
// Note: H is declared by the build preamble; this file fills in constants, registries and events.
H.VERSION = '1.1.0';

H.C = (() => {
  const G0 = 9.81, R_FLOOR = 1675, DEG = Math.PI / 180;
  const C = {
    G0,
    R_OUTER: 1750,
    R_TUBE: 1695,
    TUBE_R: 55,
    R_FLOOR,
    CEIL_RHO: 1640,
    DECK_HALF_W: 51.2,
    WALK_HALF_W: 48.5,
    OMEGA: Math.sqrt(G0 / R_FLOOR),
    N_SPOKES: 6,
    SPOKE_R: 14,
    N_CORRIDORS: 6,
    CORRIDOR_R: 4,
    N_RIBS: 864,
    N_CHUNKS: 96,
    SPHERE_OUTER: 360,
    SPHERE_INNER: 352,
    GARDEN_RHO0: 346,
    POLAR_CAP_Y: 250,
    SUNLINE_R: 2.5,
    CAB_R: 4,
    CAB_H: 3.6,
    CLIFT_OFFSET: 16,
    CLIFT_MID_AZ: 120 * DEG,
    CLIFT_R: 6,
    CLIFT_NODE_R: 10,
    CLIFT_RIDE: { vmax: 8, accel: 0.8, crawl: 1.5, crawlHalf: 40 },
    SPOKE_LIFT: { vmax: 20, accel: 1.0, jerk: 0.5 },
    CREW: 30,
    TOWER_R: 7,
    SUN_ELEV_RING: 38 * DEG,
    SUN_BETA: 15 * DEG,
    PLANET_R: 6.0e6,
    PLANET_DIST: 1.75e7,
    T_ORBIT: 1200,
    MOON_R: 1.1e6,
    MOON_DIST: 6.0e7,
    T_MOON: 12000,
    MOON_INCL: 6 * DEG,
    SHIP_DAY_S: 1440,
    SHIP_HOUR0: 10,
    // Note: E-004: the run epoch D214 10:04:59 lies 299 s after the former 10:00 epoch; world-t keyed motion (orbit, relay, gateway, moons) is rebased by this much.
    RUN_EPOCH_SHIFT_S: 299,
    GATE_CHUNKS: [4, 12, 20, 28, 36, 44, 52, 60, 68, 76, 84, 92],
    HOME_CORE: { chunks: [6, 10], floorRho: R_FLOOR + 10.5, height: 3.0, yHalf: 15, portal: { chunk: 8, y: -20 } },
    POLAR_DISH_D: 430,
    RING_MIRROR: { y: [-135, -85], rho: [1585, 1600] },
    LOUVER: { pitch: 1.0, depth: 1.2 },
    ATMO: { deckKPa: 88, o2: 0.24, gardenKPa: 80, gardenPpO2: 19, deckRH: [40, 45], gardenRH: [65, 75] },
  };
  C.TAU = Math.PI * 2;
  C.DEG = DEG;
  C.SPIN_PERIOD = C.TAU / C.OMEGA;
  C.CHUNK_DTHETA = C.TAU / C.N_CHUNKS;
  C.RIB_DTHETA = C.TAU / C.N_RIBS;
  C.SPOKE_LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];
  C.SPOKE_THETA = [0, 1, 2, 3, 4, 5].map((k) => k * Math.PI / 3);
  C.CORRIDOR_THETA = [0, 1, 2, 3, 4, 5].map((k) => k * Math.PI / 3 + Math.PI / 6);
  C.GATE_THETA = C.GATE_CHUNKS.map((i) => i * C.CHUNK_DTHETA);
  // Note: gate signage names (20-structure.js buildGate): spoke letter of the chunk's segment + 1 (chunk % 16 = 4) or 2 (chunk % 16 = 12); ops IDs use the lower-case tag.
  C.GATE_NAMES = C.GATE_CHUNKS.map((i) => C.SPOKE_LABELS[Math.floor(i / 16)] + (i % 16 === 4 ? '1' : '2'));
  C.GATE_TAGS = C.GATE_NAMES.map((n) => n.toLowerCase());
  C.SEGMENT_PROGRAMS = ['Crew & Operations', 'Labs & Observatory', 'Hydroponics & Stores', 'Power & Machinery', 'Life Support', 'Fabrication & Cargo'];
  C.HOME_CORE.theta = [C.HOME_CORE.chunks[0] * C.CHUNK_DTHETA - C.CHUNK_DTHETA / 2, C.HOME_CORE.chunks[1] * C.CHUNK_DTHETA + C.CHUNK_DTHETA / 2];
  C.HOME_CORE.ceilingRho = C.HOME_CORE.floorRho - C.HOME_CORE.height;
  C.HOME_CORE.portal.theta = C.HOME_CORE.portal.chunk * C.CHUNK_DTHETA;
  // Note: below-deck level lifts (C-033): one lift machine per row (transport.level_<id>); ringKey names the 30-ring portal; levelArea overrides the level landing's area (default ring.s<sector+1>).
  C.LEVEL_LIFTS = [
    { id: 'core', ringKey: 'core', name: 'Home Core lift', room: 'Home Core · Haven A', sector: 0, levelArea: 'core' },
    { id: 'medical', ringKey: 'medical', name: 'Medical Centre lift', room: 'Home Core · Medical Centre', sector: 0 },
    { id: 'containment', ringKey: 'containment', name: 'Containment Suite lift', room: 'Containment Suite · Deck -2', sector: 1 },
    { id: 'haven_d', ringKey: 'havenD', name: 'Haven D lift', room: 'Haven D · Alt Ops', sector: 3 },
    { id: 'spares', ringKey: 'spares', name: 'Spares Vault lift', room: 'Spares Vault · Deck -2', sector: 5 },
  ];
  // Note: the painted middle lane (30-ring pattern 40): halves[i].dir is the travel direction (+1 = +s) of the half at y = halves[i].y; plate names the floor label of that half.
  C.LANE = {
    half: 3.0, edge: [3.0, 3.2], passage: 3.9,
    halves: [{ y: -1.5, dir: 1, plate: 'floor+' }, { y: 1.5, dir: -1, plate: 'floor-' }],
    // Note: E-037: two 0.22 m route lines per side between the shifted lamp dashes and the gate jamb.
    bundle: { inner: 3.38, slot: 0.22, gap: 0.04, outer: 3.86 },
    spokeClear: 10,
  };
  // Note: provisional belt defaults (tunable at the H12 playtest, E-022); stop distances: service v^2/(2 brake).
  C.BELT = {
    speed: 8, accelUp: 0.8, brakeService: 1.0, brakeFailSafe: 1.5, brakeEstop: 2.5, driftEase: 6, exitFriction: 18, exitMargin: 1.0,
    estopSpacing: 250, kWperM: 0.06, idleFraction: 0.4, priority: 4, idleStop: 90, detectLead: 60, gateLeaf: 1,
    speedSteps: [0.25, 0.5, 0.75, 1],
  };
  // Note: C.BELTS is derived: per spoke-to-spoke span k, the free runs of the lane between spoke clearances and gate planes (lobby_a | sector | lobby_b), times the two lane halves; adding a comparable unit needs data only.
  C.BELTS = (() => {
    const rows = [], L = C.SPOKE_LABELS, R = C.R_FLOOR, B = C.BELT;
    const clear = C.LANE.spokeClear + (B.speed * B.speed) / (2 * B.exitFriction) + B.exitMargin;
    const parts = [
      { key: 'lobby_a', gate: [null, 0] }, { key: 'sector', gate: [0, 1] }, { key: 'lobby_b', gate: [1, null] },
    ];
    const dirName = ['fwd', 'back'];
    for (let k = 0; k < C.N_SPOKES; k++) {
      const sP = [C.SPOKE_THETA[k] * R, (k + 1) * (C.TAU / C.N_SPOKES) * R];
      const g = [C.GATE_THETA[2 * k] * R, C.GATE_THETA[2 * k + 1] * R];
      const spokeA = L[k], spokeB = L[(k + 1) % C.N_SPOKES];
      const gTag = [C.GATE_TAGS[2 * k], C.GATE_TAGS[2 * k + 1]];
      parts.forEach((pt, pi) => {
        const s0 = pi === 0 ? sP[0] + clear : g[pt.gate[0]], s1 = pi === 2 ? sP[1] - clear : g[pt.gate[1]];
        // Note: lobby halves ride the bus of the spoke they border; the sector unit the bus of its own sector.
        const busN = pi === 2 ? (k + 1) % C.N_SPOKES + 1 : k + 1;
        C.LANE.halves.forEach((h, hi) => {
          const lo = pt.gate[0] === null ? null : 'bnd.gate_' + gTag[pt.gate[0]] + '_door_' + B.gateLeaf;
          const hiG = pt.gate[1] === null ? null : 'bnd.gate_' + gTag[pt.gate[1]] + '_door_' + B.gateLeaf;
          const place = pi === 0 ? 'Spoke ' + spokeA + ' lobby' : pi === 2 ? 'Spoke ' + spokeB + ' lobby' : 'sector hall';
          rows.push({
            id: 'transport.belt_s' + (k + 1) + '_' + pt.key + '_' + dirName[hi], n: rows.length,
            label: 'Belt ' + spokeA + '-' + spokeB + ' ' + place + ' to Spoke ' + (h.dir > 0 ? spokeB : spokeA),
            span: k, part: pt.key, half: hi, dir: h.dir, y: h.y, s0, s1, mid: (s0 + s1) / 2, len: s1 - s0, sector: k,
            bus: 'power.bus.s' + busN, gateDown: h.dir > 0 ? hiG : lo, gateUp: h.dir > 0 ? lo : hiG,
            spokeEnd: [pi === 0, pi === 2],
          });
        });
      });
    }
    return rows;
  })();
  // Note: every level ride is the depth from the ring deck to the level floor.
  C.LEVEL_RIDE_D = C.HOME_CORE.floorRho - C.R_FLOOR;
  // Note: central lift chord p(s) = CLIFT_MID + s * CLIFT_DIR in the plane y = 0, s in [-CLIFT_HALF, CLIFT_HALF].
  C.CLIFT_HALF = Math.sqrt(C.GARDEN_RHO0 * C.GARDEN_RHO0 - C.CLIFT_OFFSET * C.CLIFT_OFFSET);
  C.CLIFT_MID = [C.CLIFT_OFFSET * Math.cos(C.CLIFT_MID_AZ), 0, C.CLIFT_OFFSET * Math.sin(C.CLIFT_MID_AZ)];
  C.CLIFT_DIR = [-Math.sin(C.CLIFT_MID_AZ), 0, Math.cos(C.CLIFT_MID_AZ)];
  const halfAng = Math.atan2(C.CLIFT_HALF, C.CLIFT_OFFSET);
  C.CLIFT_END_THETA = [C.CLIFT_MID_AZ - halfAng, C.CLIFT_MID_AZ + halfAng];
  C.PLANET_ANG = Math.asin(C.PLANET_R / C.PLANET_DIST);
  C.MOON_ANG = Math.asin(C.MOON_R / C.MOON_DIST);
  C.SUN_ANG = 0.0047;
  C.CAM_NEAR = 0.05;
  C.PLAYER_RADIUS = 0.35;
  C.PLAYER_HEIGHT = 1.75;
  C.EYE_HEIGHT = 1.65;
  C.STEP_UP = 0.45;
  C.MAX_SLOPE = 40 * DEG;
  C.ZONE_EXTERIOR = 0;
  C.ZONE_RING = 1;
  C.ZONE_GARDEN = 2;
  C.ZONE_SPOKE = 3;
  const deepFreeze = (o) => { for (const k of Object.keys(o)) if (o[k] && typeof o[k] === 'object') deepFreeze(o[k]); return Object.freeze(o); };
  return deepFreeze(C);
})();

H.url = (() => {
  let params;
  try { params = new URLSearchParams(window.__HALCYON_BOOT && window.__HALCYON_BOOT.search !== undefined ? window.__HALCYON_BOOT.search : location.search); } catch (e) { params = new URLSearchParams(''); }
  return {
    params,
    get: (k, d = null) => (params.has(k) ? params.get(k) : d),
    has: (k) => params.has(k),
    num: (k, d) => { const v = parseFloat(params.get(k)); return Number.isFinite(v) ? v : d; },
    flag: (k) => params.has(k) && params.get(k) !== '0' && params.get(k) !== 'false',
  };
})();

H.QUALITY_PRESETS = {
  low: {
    name: 'low', renderScale: 0.8, shadowSize: 1024, cascades: 1, shadowRadii: [60, 160], volSteps: 8, bloomLevels: 3,
    grassRange: 18, grassDensity: 0.3, vegLod: [60, 260], terrainRes: { theta: 512, y: 96 }, fxaa: false, particles: 0.3, maxDpr: 1,
  },
  medium: {
    name: 'medium', renderScale: 1.0, shadowSize: 2048, cascades: 2, shadowRadii: [45, 260], volSteps: 16, bloomLevels: 5,
    grassRange: 36, grassDensity: 0.6, vegLod: [120, 520], terrainRes: { theta: 1024, y: 160 }, fxaa: true, particles: 0.6, maxDpr: 1.5,
  },
  high: {
    name: 'high', renderScale: 1.0, shadowSize: 2048, cascades: 2, shadowRadii: [45, 260], volSteps: 24, bloomLevels: 6,
    grassRange: 55, grassDensity: 0.85, vegLod: [180, 800], terrainRes: { theta: 1536, y: 224 }, fxaa: true, particles: 0.85, maxDpr: 2,
  },
  ultra: {
    name: 'ultra', renderScale: 1.0, shadowSize: 4096, cascades: 2, shadowRadii: [50, 300], volSteps: 32, bloomLevels: 7,
    grassRange: 75, grassDensity: 1.0, vegLod: [260, 1200], terrainRes: { theta: 2048, y: 320 }, fxaa: true, particles: 1.0, maxDpr: 2,
  },
};
// Note: H.Q is one live object; H.setQuality mutates it in place so references stay valid.
H.Q = {};
H.applyQualityPreset = (name) => {
  const p = H.QUALITY_PRESETS[name] || H.QUALITY_PRESETS.medium;
  const copy = JSON.parse(JSON.stringify(p));
  for (const k of Object.keys(H.Q)) delete H.Q[k];
  Object.assign(H.Q, copy);
  return H.Q;
};
H.applyQualityPreset(H.url.get('quality', 'medium'));

// Note: errors collected here are exposed as window.__halcyon.errors and must stay empty in tests.
H.errors = [];
H.warnings = [];
H.errorsDropped = 0;
H._errorSeen = new Map();
H.error = (msg, err) => {
  const text = String(msg) + (err && err.message && !String(msg).includes(err.message) ? ': ' + err.message : '');
  const n = (H._errorSeen.get(text) || 0) + 1;
  if (H._errorSeen.size < 1000 || n > 1) H._errorSeen.set(text, n);
  if (n > 1) return;
  if (H.errors.length < 200) H.errors.push(text);
  else H.errorsDropped++;
  console.error('[halcyon] ' + text, err && err.stack ? err.stack : '');
};
H.warn = (msg) => {
  if (H.warnings.length < 200) H.warnings.push(String(msg));
  console.warn('[halcyon] ' + msg);
};
H.sourceOf = (line, filename) => {
  if (filename) return String(filename) + ':' + (line || 0);
  return 'line ' + (line || 0);
};
if (window.__halcyonBootErrors) for (const m of window.__halcyonBootErrors) H.error('boot ' + m);
window.addEventListener('error', (ev) => {
  if (!ev || !ev.message) return;
  H.error('uncaught ' + ev.message + ' @ ' + H.sourceOf(ev.lineno || 0, ev.filename));
});
window.addEventListener('unhandledrejection', (ev) => {
  const r = ev && ev.reason;
  H.error('unhandled rejection ' + (r && r.message ? r.message : String(r)), r);
});

H.events = (() => {
  const map = new Map();
  const api = {
    on(name, fn) {
      if (!map.has(name)) map.set(name, []);
      map.get(name).push(fn);
      return () => api.off(name, fn);
    },
    once(name, fn) {
      const off = api.on(name, (d) => { off(); fn(d); });
      return off;
    },
    off(name, fn) {
      const l = map.get(name);
      if (!l) return;
      const i = l.indexOf(fn);
      if (i >= 0) l.splice(i, 1);
    },
    emit(name, data) {
      const l = map.get(name);
      if (!l || !l.length) return;
      for (const fn of l.slice()) {
        try { fn(data); } catch (e) { H.error(`event handler "${name}"`, e); }
      }
    },
  };
  return api;
})();

H.modules = [];
H.addModule = (def) => {
  if (!def || !def.name) { H.error('addModule: missing name'); return null; }
  if (H.modules.some((m) => m.name === def.name)) H.warn('addModule: replacing module ' + def.name);
  H.modules = H.modules.filter((m) => m.name !== def.name);
  const m = Object.assign({ order: 50, transparentOrder: 50 }, def);
  H.modules.push(m);
  H.modules.sort((a, b) => a.order - b.order);
  return m;
};
H.module = (name) => H.modules.find((m) => m.name === name) || null;

H.places = (() => {
  const list = [];
  return {
    add(p) {
      if (!p || !p.id || !p.pos) { H.error('places.add: needs id and pos'); return null; }
      const e = { id: p.id, label: p.label || p.id, pos: [p.pos[0], p.pos[1], p.pos[2]], look: p.look ? [p.look[0], p.look[1], p.look[2]] : null, zone: p.zone || null };
      const i = list.findIndex((q) => q.id === p.id);
      if (i >= 0) list[i] = e; else list.push(e);
      return e;
    },
    get: (id) => list.find((q) => q.id === id) || null,
    remove(id) { const i = list.findIndex((q) => q.id === id); if (i >= 0) list.splice(i, 1); },
    list: () => list.slice(),
  };
})();

H.emitters = (() => {
  const list = [];
  let nextId = 1;
  return {
    list,
    add(e) {
      const o = Object.assign({ type: 'water', pos: [0, 0, 0], radius: 20, gain: 1, id: nextId++ }, e);
      list.push(o);
      H.events.emit('emitter', o);
      return o;
    },
    remove(o) { const i = list.indexOf(o); if (i >= 0) list.splice(i, 1); },
  };
})();

H.interact = (() => {
  const list = [];
  return {
    list,
    current: null,
    add(def) {
      if (!def || !def.id || typeof def.test !== 'function') { H.error('interact.add: needs id and test'); return null; }
      const i = list.findIndex((d) => d.id === def.id);
      if (i >= 0) list[i] = def; else list.push(def);
      return def;
    },
    remove(id) { const i = list.findIndex((d) => d.id === id); if (i >= 0) list.splice(i, 1); },
    // Note: V-007/V-060: true when point p lies inside the forward cone (cosine >= min) of look direction f from eye; one rule for every prompt that has a target point.
    faces(eye, f, p, min = 0.3) {
      const x = p[0] - eye[0], y = p[1] - eye[1], z = p[2] - eye[2], l = Math.sqrt(x * x + y * y + z * z);
      return l < 1e-6 || (x * f[0] + y * f[1] + z * f[2]) / l >= min;
    },
  };
})();

H.zone = (() => {
  const C = H.C;
  const NAMES = ['exterior', 'ring', 'garden', 'spoke'];
  const IDS = { exterior: 0, ring: 1, garden: 2, spoke: 3 };
  const labelers = [];
  function nearestSpoke(theta) {
    const k = Math.round(theta / (Math.PI / 3));
    return ((k % 6) + 6) % 6;
  }
  function at(p) {
    const x = p[0], y = p[1], z = p[2];
    const rho = Math.hypot(x, z);
    if (rho > 1600) {
      const d = rho - C.R_TUBE;
      return d * d + y * y < (C.TUBE_R + 0.5) * (C.TUBE_R + 0.5) ? 'ring' : 'exterior';
    }
    if (rho <= C.SPHERE_INNER && Math.abs(y) < 300 && rho * rho + y * y < C.SPHERE_INNER * C.SPHERE_INNER) return 'garden';
    if (rho > C.SPHERE_INNER - 1 && rho <= C.CEIL_RHO + 2) {
      let th = Math.atan2(z, x);
      if (th < 0) th += C.TAU;
      const k = nearestSpoke(th);
      let dth = th - C.SPOKE_THETA[k];
      if (dth > Math.PI) dth -= C.TAU;
      if (dth < -Math.PI) dth += C.TAU;
      const lat = rho * Math.sin(dth);
      if (lat * lat + y * y < (C.SPOKE_R + 0.5) * (C.SPOKE_R + 0.5) && Math.cos(dth) > 0) return 'spoke';
    }
    return 'exterior';
  }
  function defaultLabel(p, zone) {
    let th = Math.atan2(p[2], p[0]);
    if (th < 0) th += C.TAU;
    const k = nearestSpoke(th);
    const letter = C.SPOKE_LABELS[k];
    if (zone === 'ring') {
      const chunk = Math.floor((th + C.CHUNK_DTHETA / 2) / C.CHUNK_DTHETA) % C.N_CHUNKS;
      if (Math.hypot(p[0], p[2]) > C.R_FLOOR + 1) {
        const hc = C.HOME_CORE;
        return th >= hc.theta[0] && th <= hc.theta[1] ? 'Home Core' : 'Ring · Lower Level';
      }
      if (chunk % 16 === 0) return `Spoke ${letter} Lobby`;
      const seg = Math.floor(chunk / 16);
      return `Sector ${seg + 1} · ${C.SEGMENT_PROGRAMS[seg]}`;
    }
    if (zone === 'garden') return 'Hub Garden';
    if (zone === 'spoke') return `Spoke ${letter}`;
    return 'Outside';
  }
  return {
    NAMES, IDS,
    at,
    id: (p) => IDS[at(p)],
    nearestSpoke,
    addLabeler(fn) { labelers.push(fn); return fn; },
    label(p, zone) {
      const z = zone || at(p);
      for (let i = labelers.length - 1; i >= 0; i--) {
        try { const s = labelers[i](p, z); if (s) return s; } catch (e) { H.error('zone labeler', e); }
      }
      return defaultLabel(p, z);
    },
  };
})();

H.app = { started: false, paused: false, ready: false, manual: false };
} catch (e) { __halcyonFileError("00-namespace.js", e); } }
