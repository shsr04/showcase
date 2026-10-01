'use strict';
/* ==== 93-ops-dmgfx.js ==== */
window.__halcyonFile = "93-ops-dmgfx.js";
{ try {
// Note: OPS-DMGFX (DMG-FX agent): graphical, audible and collision display of mechanical damage, driven only by the shared damage model (H.ops.damage, H.ops.world.damage/glass/leaks/debris).
(() => {
  const C = H.C, v3 = H.v3;
  const TAU = Math.PI * 2, OM = C.OMEGA;
  const has = (o, k) => !!(o && typeof o[k] === 'function');
  const num = (x, d) => (Number.isFinite(x) ? x : d);
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const isVec = (p) => Array.isArray(p) || (p && typeof p.length === 'number' && p.length >= 3);
  const vecOk = (p) => isVec(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);
  // Note: stateless hash for visual jitter only; the simulation rng (H.ops.rng) is never consumed by display code.
  const hstr = (s) => { let h = 2166136261 >>> 0; s = String(s); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; };
  const hf = (a, b) => { let t = (Math.imul(a >>> 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x7f4a7c15, 0x85ebca6b)) >>> 0; t ^= t >>> 15; t = Math.imul(t, 0x2c1b3c6d) >>> 0; t ^= t >>> 12; return (t >>> 0) / 4294967296; };

  // ------------------------------------------------------------ constants
  const KIND = { crack: 0, dent: 1, hole: 2, scorch: 3, frost: 4, spill: 5, gcrack: 6, ghole: 7, rupture: 8, pit: 9, debris: 10 };
  const PK = { shard: 0, frag: 1, spark: 2, puff: 3, drop: 4, glint: 5, dust: 6 };
  const MEDIUM = { air: 0, water: 1, coolant: 2, nh3: 3, lox: 4, lh2: 5, oil: 6, ln2: 7, co2: 8 };
  const isCryo = (m) => m === MEDIUM.lox || m === MEDIUM.lh2 || m === MEDIUM.nh3 || m === MEDIUM.ln2 || m === MEDIUM.co2;
  // Note: medium of a vessel/pipe from its id when the row does not carry one (92 ids name the fluid).
  const medOfId = (id) => { const m = /(lox|ln2|lh2|co2|nh3|water|coolant|thermal)/.exec(String(id || '')); return m ? (m[1] === 'thermal' ? 'coolant' : m[1]) : null; };
  const RADIUS = { ring: 150, garden: 220, spoke: 90, exterior: 9000 };
  const POLL_S = 0.25;
  const MAX_MARKS = 768, MAX_GLASS = 256, MAX_PARTS = 4096, MAX_DEBRIS = 2048;
  const DEC_F = 16, PART_F = 12, DEC_TH = 0.45;

  // ------------------------------------------------------------ geometry helpers
  // Note: outward tube normal of the ring hull/vault surface through p (null away from the tube).
  function tubeNormal(p, out) {
    const rho = Math.hypot(p[0], p[2]);
    if (rho < 1500) return null;
    const cx = p[0] / rho, cz = p[2] / rho, d = rho - C.R_TUBE, y = p[1], l = Math.hypot(d, y) || 1;
    out = out || [0, 0, 0];
    out[0] = cx * d / l; out[1] = y / l; out[2] = cz * d / l;
    return out;
  }
  // Note: outward (toward space) unit normal of a glass/hull cell whatever sign the row uses: tube cells by the tube normal, caps and spokes point away from the origin.
  function outwardOf(n, p) {
    if (!n) { const tn = tubeNormal(p); return tn || norm3(p); }
    const tn = tubeNormal(p);
    const s = tn ? n[0] * tn[0] + n[1] * tn[1] + n[2] * tn[2] : n[0] * p[0] + n[1] * p[1] + n[2] * p[2];
    return s < 0 ? [-n[0], -n[1], -n[2]] : n;
  }
  // Note: point and outward normal of the lower hull at FLIGHT's exposure position [thetaDeg, yM].
  function hullPoint(thDeg, y, off = 0) {
    const th = thDeg * Math.PI / 180, yy = clamp(y, -C.TUBE_R + 0.01, C.TUBE_R - 0.01), phi = Math.asin(yy / C.TUBE_R), r = C.TUBE_R + off;
    const cp = Math.cos(phi), rho = C.R_TUBE + r * cp;
    return { pos: [Math.cos(th) * rho, r * Math.sin(phi), Math.sin(th) * rho], normal: [Math.cos(th) * cp, Math.sin(phi), Math.sin(th) * cp], t: [-Math.sin(th), 0, Math.cos(th)] };
  }
  const upOf = (p, out) => { const r = Math.hypot(p[0], p[2]) || 1; out = out || [0, 0, 0]; out[0] = -p[0] / r; out[1] = 0; out[2] = -p[2] / r; return out; };
  const tanOf = (p, out) => { const r = Math.hypot(p[0], p[2]) || 1; out = out || [0, 0, 0]; out[0] = -p[2] / r; out[1] = 0; out[2] = p[0] / r; return out; };
  function norm3(a) { const l = Math.hypot(a[0], a[1], a[2]); if (!(l > 1e-9)) return null; return [a[0] / l, a[1] / l, a[2] / l]; }
  // Note: any unit tangent perpendicular to n, preferring the ring direction t.
  function tangentFor(n, p, pref) {
    let t = pref && vecOk(pref) ? pref.slice(0, 3) : tanOf(p);
    const d = t[0] * n[0] + t[1] * n[1] + t[2] * n[2];
    t = [t[0] - n[0] * d, t[1] - n[1] * d, t[2] - n[2] * d];
    let l = Math.hypot(t[0], t[1], t[2]);
    if (l < 0.2) { t = [0 - n[0] * n[1], 1 - n[1] * n[1], 0 - n[2] * n[1]]; l = Math.hypot(t[0], t[1], t[2]) || 1; }
    return [t[0] / l, t[1] / l, t[2] / l];
  }
  function zoneOf(p) { try { return H.zone && H.zone.id ? H.zone.id(p) : 1; } catch (e) { return 1; } }
  function zoneName(p) { try { return H.zone && H.zone.at ? H.zone.at(p) : 'ring'; } catch (e) { return 'ring'; } }

  // ------------------------------------------------------------ model access (defensive)
  const W = () => (H.ops && H.ops.world) || null;
  const D = () => (H.ops && H.ops.damage) || null;
  function safe(fn, dflt) { try { const r = fn(); return r === undefined ? dflt : r; } catch (e) { noteErr(e); return dflt; } }
  let errOnce = 0;
  function noteErr(e) { if (errOnce++ < 3) H.warn('ops-dmgfx: model read failed: ' + (e && e.message ? e.message : e)); }
  // Note: queries an area by {pos, r}; falls back to area ids when the model only takes ids.
  function query(name, area, ids) {
    const w = W();
    if (!w || !has(w, name)) return [];
    let r = safe(() => w[name](area), null);
    if (Array.isArray(r)) return r;
    const out = [];
    for (const id of ids) { const x = safe(() => w[name](id), null); if (Array.isArray(x)) for (const e of x) out.push(e); }
    return out;
  }
  function areaIds(p, zn) {
    let th = Math.atan2(p[2], p[0]); if (th < 0) th += TAU;
    const chunk = Math.floor((th + C.CHUNK_DTHETA / 2) / C.CHUNK_DTHETA) % C.N_CHUNKS, k = Math.floor(chunk / 16);
    if (zn === 'ring') return ['ring.s' + (k + 1), 'ring.s' + (((k + 1) % 6) + 1), 'ring.s' + (((k + 5) % 6) + 1)];
    if (zn === 'garden') return ['garden'];
    if (zn === 'spoke') return ['spoke.' + 'abcdef'[H.zone.nearestSpoke ? H.zone.nearestSpoke(th) : 0]];
    return ['ext.ring.s1', 'ext.ring.s2', 'ext.ring.s3', 'ext.ring.s4', 'ext.ring.s5', 'ext.ring.s6'];
  }

  // ------------------------------------------------------------ target geometry cache
  const tgt = new Map();
  let tgtAt = -1e9;
  function refreshTargets(force) {
    const d = D();
    const now = H.time ? H.time.real : 0;
    if (!d || !has(d, 'targets')) return;
    if (!force && now - tgtAt < 5) return;
    tgtAt = now;
    const rows = safe(() => d.targets(), null);
    if (!Array.isArray(rows)) return;
    tgt.clear();
    for (const r of rows) if (r && r.id) tgt.set(r.id, r);
  }
  function targetOf(id) {
    let r = tgt.get(id);
    if (!r && id && D() && has(D(), 'stateOf')) { const s = safe(() => D().stateOf(id), null); if (s && (s.pos || s.kind)) { r = Object.assign({ id }, s); tgt.set(id, r); } }
    return r || null;
  }
  const isGlassT = (t, id) => !!((t && (t.kind === 'glass' || t.kind === 'pane' || t.plies)) || /(^|\.)(glass|pane|glazing)/.test(String(id || '')));

  // ------------------------------------------------------------ display state
  const S = {
    marks: [], glass: [], leaks: [], debris: [], sparkers: [],
    decN: 0, glassN: 0, debrisSig: '', obstSig: '', markSig: '', glassSig: '',
    lastPoll: -1e9, active: false, events: 0, parts: 0, errors: 0, pollMs: 0, polls: 0,
    cam: [0, 0, 0], zone: 'ring',
  };

  // Note: marks without a surface normal (92 owner/pipe marks sit at equipment reference points) go to the floor below, or are dropped when no floor is near.
  function floorOf(p) {
    const zn = zoneName(p);
    if (zn === 'exterior') return null;
    const g = safe(() => (H.phys && H.phys.groundBelow ? H.phys.groundBelow(p) : null), null);
    if (!g || !Number.isFinite(g.rho)) return null;
    const rho = Math.hypot(p[0], p[2]) || 1;
    if (g.rho - rho > 4) return null;
    const f = g.rho / rho;
    return { pos: [p[0] * f, p[1], p[2] * f], normal: vecOk(g.normal) ? norm3(g.normal) || upOf(p) : upOf(p) };
  }
  function normMark(m, i) {
    if (!m || !vecOk(m.pos)) return null;
    const t = targetOf(m.target || m.id);
    let pos = m.pos;
    let n = vecOk(m.normal) ? norm3(m.normal) : t && vecOk(t.normal) ? norm3(t.normal) : null;
    const glass = isGlassT(t, m.id) || m.kind === 'glass';
    const ext = zoneName(pos) === 'exterior';
    if (!n && !glass) {
      if (ext) n = tubeNormal(pos) || upOf(pos);
      else {
        // Note: pipe holes have no drawable wall here (the jet and puddle show them); other free-floating marks drop onto the floor.
        // Note: only floor-borne marks (spill, frost, soot) move to the floor; dents/holes/cracks of equipment without a published surface are not drawn.
        if (m.kind !== 'spill' && m.kind !== 'frost' && m.kind !== 'scorch') return null;
        const f = floorOf(pos);
        if (!f) return null;
        pos = f.pos; n = f.normal;
      }
    }
    if (!n) n = tubeNormal(pos) || upOf(pos);
    // Note: glass decals face the interior; hull marks face space.
    if (glass) { const o = outwardOf(n, pos); n = [-o[0], -o[1], -o[2]]; } else if (ext && /^hull\./.test(String(m.target || m.id))) n = outwardOf(n, pos);
    // Note: VAL-HULL: hull rows carry the physical bumper hole / crater diameter; the hole decal's void spans 0.32 of its size and the pit's dark crater ≈ 0.2, so the drawn opening matches the model.
    const hullRow = /^(hull\.|thermal\.radiator_)/.test(String(m.target || m.id));
    const size = clamp(num(m.size, num(m.r, 0.1) * 2) * (hullRow ? (m.kind === 'pit' ? 3.5 : 1 / 0.32) : 1), 0.005, 60);
    let kind = KIND[m.kind] !== undefined ? KIND[m.kind] : KIND.crack;
    const st = m.state || (t && t.state) || '';
    if (glass) kind = kind === KIND.hole || st === 'shattered' ? KIND.ghole : KIND.gcrack;
    else if (st === 'ruptured' && (m.kind === 'hole' || m.kind === 'crack')) kind = KIND.rupture;
    else if (st === 'scratched' && m.kind !== 'scorch' && !hullRow) kind = KIND.pit;
    const axis = vecOk(m.axis) ? m.axis : t && vecOk(t.axis) ? t.axis : null;
    const tn = tangentFor(n, pos, axis);
    // Note: 92 pool rows carry the medium in `state`.
    const mname = m.medium || (t && t.medium) || (m.kind === 'spill' && MEDIUM[st] !== undefined ? st : null) || medOfId(m.target || m.id);
    const med = MEDIUM[mname];
    // Note: pools grow with their volume (level 0.2..1 from litres); other marks take the target's damage level.
    // Note: VAL-FLUIDS: 92 pools publish their true spread footprint, so spills draw at full level (edge noise averages to the model radius).
    const lvl0 = m.kind === 'spill' && Number.isFinite(m.volumeL) ? 1 : num(m.level, t ? num(t.level, 0.6) : 0.6);
    // Note: PENETRATE: residual-path marks carry model sizes: hole void = size·0.32, pit crater ≈ 0.6·size, a spray field packs its crater count in aux (+100 when the grains went through) and crater/field diameter in level.
    if (m.pen) {
      const field = num(m.craters, 1) > 1.5, sz = field ? num(m.size, 0.1) : m.kind === 'hole' ? num(m.size, 0.02) / 0.32 : m.kind === 'pit' ? num(m.size, 0.01) / 0.6 : num(m.size, 0.1);
      return { key: String(m.key !== undefined ? m.key : m.id), id: m.id, kind, pos, normal: n, t: tn, size: clamp(sz, 0.002, 60), aspect: 1, level: field ? clamp(num(m.craterD, 0.01) / Math.max(1e-4, sz), 1e-4, 1) : m.kind === 'hole' ? 0.8 : 0.7, age: 0, aux: field ? clamp(num(m.craters, 1), 1, 64) + (m.thru ? 100 : 0) + (m.mat === 'soil' ? 200 : 0) : kind === KIND.pit && m.mat === 'soil' ? -2 : kind === KIND.pit && m.mat === 'wood' ? -3 : kind === KIND.dent ? num(m.depth, 0) : kind === KIND.hole && !m.hv ? -1 : 0, glass: false, zone: zoneOf(pos), state: st, mech: '' };
    }
    return {
      key: m.key !== undefined ? String(m.key) : m.id + ':' + (m.kind || '') + ':' + i, id: m.id, kind, pos, normal: n, t: tn,
      size: m.kind === 'spill' ? size * 2.2 : size, aspect: kind === KIND.rupture ? clamp(num(m.aspect, 5), 1, 12) : clamp(num(m.aspect, 1), 0.2, 8), level: clamp(lvl0, 0, 1),
      age: Math.max(0, num(H.ops && H.ops.clock ? H.ops.clock.t - num(m.t, H.ops.clock.t) : 0, 0)), aux: kind === KIND.scorch ? (/heat|fire|thermal/.test(m.mechanism || '') ? 1 : 0) : kind === KIND.dent && num(m.depth, 0) > 0 ? num(m.depth, 0) : med !== undefined ? med : 0, glass, zone: zoneOf(pos), state: st, mech: m.mechanism || '',
    };
  }

  // Note: per-ply glass look: ply 0 is the outer debris pane; each ply's cracks sit at its own depth in the stack.
  const PLY_OFF4 = [0.30, 0.15, 0.05, 0.0];
  function plyOffset(k, n) { if (n <= 1) return 0; if (n === 4) return PLY_OFF4[k]; return 0.3 * (1 - k / (n - 1)); }
  const cellSide = new Map();
  function cellSideOf(target, fallback) {
    if (cellSide.has(target)) return cellSide.get(target);
    const g = D() && has(D(), 'geo') ? safe(() => D().geo(target), null) : null;
    const v = g && Number.isFinite(g.cellArea) ? Math.sqrt(g.cellArea) : fallback;
    cellSide.set(target, v);
    return v;
  }
  // Note: glass cell row (92: id = cell, target = pane group, outward normal): per-ply decals from H.ops.world.glass(cell); ply 0 is the outer debris pane.
  // Note: aux codes of the open-cell decal: 1 open rectangle (scene through), 2 round hole (scene through), 3 gantry cap plate, 4 patch-kit disc.
  function paneDecals(row, out, seen) {
    const id = row.id;
    if (seen.has(id)) return;
    seen.add(id);
    const w = W();
    const g = w && has(w, 'glass') ? safe(() => w.glass(id), null) : null;
    const pos = row.pos;
    const nOut = outwardOf(vecOk(row.normal) ? norm3(row.normal) : null, pos);
    const n = [-nOut[0], -nOut[1], -nOut[2]];
    const side = g && Array.isArray(g.size) ? Math.max(num(g.size[0], 2), num(g.size[1], 2)) : cellSideOf(row.target || id, 2);
    const plies = g && Array.isArray(g.plies) ? g.plies : [];
    const np = Math.max(1, plies.length || 4);
    const tn = tangentFor(n, pos, g && vecOk(g.axis) ? g.axis : null);
    // Note: VAL-GLASS: cracks arrest at the muntins: a web decal carries its distances to the four cell edges (5 bits each, in R/31, packed into the unused age slot) and the shader clips there.
    const bn = [n[1] * tn[2] - n[2] * tn[1], n[2] * tn[0] - n[0] * tn[2], n[0] * tn[1] - n[1] * tn[0]];
    const hU = g && Array.isArray(g.size) ? num(g.size[0], side) / 2 : side / 2, hV = g && Array.isArray(g.size) ? num(g.size[1], side) / 2 : side / 2;
    const clipOf = (p, sz) => { const d = [p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]], du = d[0] * tn[0] + d[1] * tn[1] + d[2] * tn[2], dv = d[0] * bn[0] + d[1] * bn[1] + d[2] * bn[2], R = Math.max(1e-3, sz / 2); const e = [hU - du, hU + du, hV - dv, hV + dv].map((x) => clamp(Math.round((31 * x) / R), 0, 31)); return 1048576 + ((e[0] * 32 + e[1]) * 32 + e[2]) * 32 + e[3]; };
    const zone = zoneOf(pos);
    const base = hstr(id);
    const add = (p, kind, sz, level, aux, seed, clip) => {
      if (out.length >= MAX_GLASS) return;
      out.push({ key: id + ':' + kind + ':' + aux + ':' + out.length, id, kind, pos: p, normal: n, t: tn, size: sz, aspect: 1, level, age: clip ? clipOf(p, sz) : 0, aux, glass: true, zone, seed });
    };
    const at = (p, k) => { const o = plyOffset(k, np); return [p[0] + nOut[0] * o, p[1] + nOut[1] * o, p[2] + nOut[2] * o]; };
    const st = (g && g.state) || row.state || 'cracked';
    if (row.capped) { add(pos.slice(0, 3), KIND.ghole, side, 1, 3, hf(base, 2)); return; }
    // Note: VAL-GLASS: the cell is open only after the laminate tore out of its frame (92 `open`); a fully fractured stack stays in the frame, crazed.
    const isOpen = g ? !!g.open : st === 'shattered';
    if (isOpen) {
      add(pos.slice(0, 3), KIND.ghole, side, 1, 1, hf(base, 1));
      if (row.patched) add(at(pos, np - 1), KIND.ghole, side * 0.9, 1, 4, hf(base, 3));
      return;
    }
    // Note: VAL-GLASS: impacts at their own points in the cell (92 `impacts`, largest first); per-ply crack radius from `plyCracks` around the largest one.
    const imps = g && Array.isArray(g.impacts) && g.impacts.length ? g.impacts.filter((x) => vecOk(x.pos)) : [];
    const mp = imps.length ? imps[0].pos : pos;
    // Note: cracks without a recorded impact (blast, pressure load) start near the pane centre (peak bending stress), offset per cell so a field of cells is not a grid of identical webs.
    const jit = [0, 1, 2].map((i) => pos[i] + (tn[i] * (hf(base, 7) - 0.5) * hU + bn[i] * (hf(base, 8) - 0.5) * hV) * 0.5);
    const pc = g && Array.isArray(g.plyCracks) ? g.plyCracks : [];
    const cracks = g && Array.isArray(g.cracks) && g.cracks.length ? g.cracks : [{ pos, size: row.size }];
    const holeD = st === 'punctured' ? clamp(num(g && g.holeM, num(row.size, 0.02)), 0.004, side) : 0;
    for (let k = 0; k < np; k++) {
      const ps = plies[k] || (st === 'cracked' ? 'cracked' : 'intact');
      if (ps === 'intact') continue;
      // Note: VAL-THERMAL: a ply damaged by heat or chill (92 `thermal` per ply) shows crazing (polymer), edge-born cracks (hot glass) or a quench network (chilled glass) over the cell, not an impact web.
      const thm = g && g.thermal ? g.thermal[k] : null;
      if (thm && ps !== 'shattered') {
        // Note: the decal covers exactly the pane (along × across), so edge-born cracks start at the frame.
        const cs = g && Array.isArray(g.size) ? g.size : [side, side], cu = num(cs[0], side), cv = num(cs[1], side);
        if (out.length < MAX_GLASS) out.push({ key: id + ':thm:' + k, id, kind: KIND.gcrack, pos: at(pos, k), normal: n, t: tn, size: Math.sqrt(cu * cv), aspect: cu / Math.max(0.1, cv), level: clamp(num(thm.s, 0.3), 0.1, 1), age: 0, aux: thm.m === 'craze' ? 2 : thm.m === 'cold' ? 4 : 3, glass: true, zone, seed: hf(base, 40 + k) });
        continue;
      }
      const aK = num(pc[k], 0);
      if (ps === 'shattered') {
        // Note: a fully fractured ply hangs crazed in its frame (laminates on their interlayer, the debris pane on its seat in spin gravity), dense web at the impact.
        add(at(pos, k), KIND.gcrack, side * 1.05, 1, 1, hf(base, 20 + k));
        add(at(mp, k), KIND.gcrack, clamp(2 * Math.max(aK, 0.3), 0.3, side * 1.4), 0.95, 0, hf(base, 60 + k), true);
        continue;
      }
      if (ps === 'chipped') {
        // Note: a pitted pressure-ply skin (debris cloud behind a perforated debris pane) is a frosted spot of the cloud's footprint (~0.28 m at a 20 cm gap).
        if (k > 0) add(at(mp, k), KIND.gcrack, 0.28, 0.12, -1, hf(base, 80 + k), true);
        continue;
      }
      if (aK > 0) { add(at(imps.length ? mp : jit, k), KIND.gcrack, clamp(2 * aK, 0.02, side * 1.4), clamp(0.35 + 0.4 * (k === 0 ? 1 : 0.6) + (ps === 'punctured' ? 0.15 : 0), 0, 0.95), 0, hf(base, 100 + k * 17), true); continue; }
      for (let j = 0; j < cracks.length; j++) {
        const c = cracks[j];
        if (!vecOk(c.pos)) continue;
        const sz = clamp(num(c.size, 0.5) * (1 + 0.12 * k), 0.02, side * 1.2);
        add(at(c.pos, k), KIND.gcrack, sz, clamp(0.35 + 0.4 * (k === 0 ? 1 : 0.6) + 0.2 * j / Math.max(1, cracks.length), 0, 0.95), 0, hf(base, 100 + k * 17 + j));
      }
    }
    // Note: VAL-GLASS: every recorded impact leaves its front spall crater on the outer pane (Cour-Palais ≈ 10 × pit depth) with short radial cracks; through-holes are round.
    for (let j = 0; j < imps.length; j++) {
      const x = imps[j];
      if (num(x.crater, 0) > 0) add(at(x.pos, 0), KIND.gcrack, Math.max(0.004, 1.6 * x.crater), 0.3, -1, hf(base, 200 + j), true);
      if (num(x.hole, 0) > 0) add(x.pos.slice(0, 3), KIND.ghole, Math.max(0.02, x.hole * 1.33), 1, 2, hf(base, 300 + j));
    }
    if (holeD > 0 && !imps.some((x) => num(x.hole, 0) > 0)) add(mp.slice(0, 3), KIND.ghole, Math.max(0.03, holeD * 1.33), 1, 2, hf(base, 5));
    if (row.patched) add(at(pos, np - 1), KIND.ghole, Math.max(0.3, holeD * 6), 1, 4, hf(base, 3));
  }

  // Note: leak rows without a jet direction (92 pipes, reliefs) get a stable one: sideways-down across the pipe, reliefs up the vent stack.
  function leakRow(l) {
    // Note: a breach of glass or hull always vents toward space, whatever sign the row's normal has.
    if ((l.medium || 'air') === 'air' && /^(glass|hull)\./.test(String(l.id || ''))) return Object.assign({}, l, { dir: outwardOf(vecOk(l.dir) ? norm3(l.dir) : null, l.pos), breach: true });
    if (vecOk(l.dir) && norm3(l.dir)) return l;
    // HACK: 92 keeps the pipe jet direction in its state but publishes dir [0,0,0]; read it until the row carries it (requested).
    const pr = safe(() => D().pipeState(l.id), null);
    if (pr && vecOk(pr.dir) && norm3(pr.dir)) { const d = norm3(pr.dir), r = pipeSeg.has(l.id) ? pipeSeg.get(l.id).r : 0.06; return Object.assign({}, l, { dir: d, pos0: l.pos, pos: [l.pos[0] + d[0] * r, l.pos[1] + d[1] * r, l.pos[2] + d[2] * r] }); }
    const up = upOf(l.pos), tn = tanOf(l.pos), a = hf(hstr(l.id || ''), 3) * TAU;
    const side = [tn[0] * Math.cos(a), Math.sin(a), tn[2] * Math.cos(a)];
    const dir = l.venting ? up : norm3([side[0] - up[0] * 0.5, side[1], side[2] - up[2] * 0.5]);
    return Object.assign({}, l, { dir, rate: l.venting && !(num(l.rate, 0) > 0) ? 0.3 : l.rate });
  }
  const normCache = new WeakMap();
  function poll(force) {
    const now = H.time ? H.time.real : 0;
    if (!force && now - S.lastPoll < POLL_S) return false;
    S.lastPoll = now;
    const d = D();
    if (!d && !W()) { S.active = S.parts > 0; return false; }
    const t0 = performance.now();
    const ov = H.camera && H.camera.override;
    const cam = ov && vecOk(ov.pos) ? ov.pos : H.camera && H.camera.pos ? H.camera.pos : S.cam;
    v3.copy(S.cam, cam);
    const zn = zoneName(cam);
    S.zone = zn;
    const r = RADIUS[zn] || 150;
    const area = { pos: [cam[0], cam[1], cam[2]], r, radius: r };
    const ids = areaIds(cam, zn);
    refreshTargets(false);
    const raw = query('damage', area, ids);
    const marks = [], glass = [], seen = new Set();
    for (let i = 0; i < raw.length; i++) {
      // Note: 92 reuses its row objects until the model changes, so normalised marks are cached per row (age refreshed).
      const row = raw[i];
      let m = row && typeof row === 'object' ? normCache.get(row) : undefined;
      if (m === undefined) { m = normMark(row, i); if (row && typeof row === 'object') normCache.set(row, m); }
      if (!m) continue;
      if (Number.isFinite(row.t) && H.ops && H.ops.clock) m.age = Math.max(0, H.ops.clock.t - row.t);
      const dist = Math.hypot(m.pos[0] - cam[0], m.pos[1] - cam[1], m.pos[2] - cam[2]);
      // Note: skip marks far below a pixel (pixel angle ~1.1 mrad at the default view).
      if (m.size / Math.max(1, dist) < 2.5e-4 && !(m.glass && m.kind === KIND.ghole)) continue;
      if (m.glass) {
        if (/:\d+$/.test(String(m.id)) && W() && has(W(), 'glass')) { paneDecals(raw[i], glass, seen); continue; }
        if (glass.length < MAX_GLASS) glass.push(m);
      } else if (marks.length < MAX_MARKS) marks.push(m);
    }
    S.marks = marks; S.glass = glass;
    // Note: a lifting relief valve publishes rate 0 with `venting`: it still shows a (nominal) plume.
    S.leaks = query('leaks', area, ids).filter((l) => l && vecOk(l.pos) && (num(l.rate, 0) > 0 || l.venting || l.fog)).map(leakRow);
    S.debris = query('debris', area, ids).filter((x) => x && vecOk(x.pos));
    // Note: VAL-DECOMP: cabin density at each breach (sink flow) and condensation fog in the camera's compartment, from the plant's fog view.
    const Wv = W(), fogFn = Wv && typeof Wv.fog === 'function' ? Wv.fog : null;
    S.fog = null;
    if (fogFn) {
      for (const l of S.leaks) if (l.breach) { const f = safe(() => fogFn(l.pos), null); if (f && Number.isFinite(f.densityKgM3)) l.rho = f.densityKgM3; }
      const f = safe(() => fogFn(cam), null);
      if (f && f.extinction > 0.004) S.fog = f;
    }
    // Note: debris lower than ~0.3 m is drawn as projected pieces on the visible floor; taller pieces also get meshes (rebuildDebris).
    const DM = { glass: 0, metal: 1, composite: 2, insulation: 3, shell: 1 };
    for (const x of S.debris) {
      if (marks.length >= MAX_MARKS) break;
      const k = debKind(x.form || x.kind), sz = num(x.size, 0.2);
      const dist = Math.hypot(x.pos[0] - cam[0], x.pos[1] - cam[1], x.pos[2] - cam[2]);
      if (dist > 70) continue;
      const nrm = upOf(x.pos), key = 'deb:' + (x.key !== undefined ? x.key : x.id);
      marks.push({ key, id: x.id, kind: KIND.debris, pos: x.pos, normal: nrm, t: tangentFor(nrm, x.pos, null), size: k === 'glass' ? Math.max(0.6, sz * 3) : k === 'insulation' ? sz * 2 : sz * 1.7, aspect: 1, level: 1, age: 0, aux: DM[k], glass: false, zone: zoneOf(x.pos), seed: hf(hstr(key), 3) });
    }
    updatePipes(raw);
    updateVessels();
    S.sparkers = [];
    if (d && has(d, 'list')) {
      // Note: sparks: destroyed or punctured owner equipment whose supply is still live (92 shadow state + PLANT load); no separate arcing flag is simulated.
      const act = safe(() => d.list({ cls: 'owner' }), []);
      if (Array.isArray(act)) for (const row of act) {
        if (!row || !(row.state === 'destroyed' || row.state === 'punctured' || row.arcing)) continue;
        const ld = H.ops && H.ops.power && H.ops.power.load ? H.ops.power.load(row.id) : null;
        if (!row.arcing && !(ld && ld.powered)) continue;
        let p = vecOk(row.pos) ? row.pos : null;
        if (!p) { const mk = raw.find((m) => m && m.id === row.id && vecOk(m.pos)); p = mk ? mk.pos : null; }
        if (vecOk(p) && Math.hypot(p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]) < r) S.sparkers.push({ id: row.id, pos: p });
      }
    }
    S.active = marks.length + glass.length + S.leaks.length + S.debris.length + S.sparkers.length > 0 || S.parts > 0 || !!S.fog;
    S.pollMs = performance.now() - t0; S.polls++;
    return true;
  }

  // ------------------------------------------------------------ instance packing
  function packDecals(list, arr) {
    let n = 0;
    for (const m of list) {
      if (n * DEC_F + DEC_F > arr.length) break;
      const o = n * DEC_F;
      arr[o] = m.pos[0]; arr[o + 1] = m.pos[1]; arr[o + 2] = m.pos[2]; arr[o + 3] = m.size;
      arr[o + 4] = m.normal[0]; arr[o + 5] = m.normal[1]; arr[o + 6] = m.normal[2]; arr[o + 7] = m.kind;
      const a = m.aspect || 1;
      arr[o + 8] = m.t[0] * a; arr[o + 9] = m.t[1] * a; arr[o + 10] = m.t[2] * a; arr[o + 11] = m.seed !== undefined ? m.seed : hf(hstr(m.key), 7);
      arr[o + 12] = m.level; arr[o + 13] = m.age; arr[o + 14] = m.aux; arr[o + 15] = m.zone;
      n++;
    }
    return n;
  }
  const sigOf = (list) => { let h = list.length; for (const m of list) h = (Math.imul(h, 31) + hstr(m.key + '|' + m.kind + '|' + (m.level * 20 | 0) + '|' + (m.size * 50 | 0) + '|' + (m.age / 5 | 0) + '|' + Math.round(m.pos[0] * 100) + ',' + Math.round(m.pos[1] * 100) + ',' + Math.round(m.pos[2] * 100))) | 0; return h; };

  // ------------------------------------------------------------ particles (CPU, rotating station frame)
  // Note: layout per particle: 0-2 pos, 3-5 vel, 6 age, 7 life, 8 size, 9 kind, 10 groundRho, 11 seed, 12 rot, 13 rotRate, 14 alpha, 15 grow, 16 drag, 17 landed, 18 zone, 19 flowX.. (reserved).
  const PS = 20;
  const P = new Float32Array(MAX_PARTS * PS);
  const pFlow = new Float32Array(MAX_PARTS * 3);
  let nP = 0;
  let landSounds = 0;
  function spawn(kind, pos, vel, life, size, o) {
    if (nP >= MAX_PARTS) return -1;
    const i = nP++, b = i * PS;
    P[b] = pos[0]; P[b + 1] = pos[1]; P[b + 2] = pos[2];
    P[b + 3] = vel[0]; P[b + 4] = vel[1]; P[b + 5] = vel[2];
    P[b + 6] = 0; P[b + 7] = life; P[b + 8] = size; P[b + 9] = kind;
    P[b + 10] = o && o.ground !== undefined ? o.ground : 1e9;
    P[b + 11] = o && o.seed !== undefined ? o.seed : Math.random();
    P[b + 12] = (o && o.rot) || 0; P[b + 13] = (o && o.spin) || 0;
    P[b + 14] = o && o.alpha !== undefined ? o.alpha : 1; P[b + 15] = (o && o.grow) || 0; P[b + 16] = (o && o.drag) || 0;
    P[b + 17] = 0; P[b + 18] = o && o.zone !== undefined ? o.zone : 1;
    const f = o && o.flow;
    pFlow[i * 3] = f ? f[0] : 0; pFlow[i * 3 + 1] = f ? f[1] : 0; pFlow[i * 3 + 2] = f ? f[2] : 0;
    return i;
  }
  function kill(i) {
    nP--;
    if (i !== nP) { P.copyWithin(i * PS, nP * PS, nP * PS + PS); pFlow.copyWithin(i * 3, nP * 3, nP * 3 + 3); }
  }
  function groundRhoAt(p) {
    if (zoneName(p) === 'exterior') return 1e9;
    try { const g = H.phys && H.phys.groundBelow ? H.phys.groundBelow(p) : null; if (g && Number.isFinite(g.rho)) return g.rho; } catch (e) { /* Note: no ground → free flight. */ }
    return Math.hypot(p[0], p[2]) > 1600 ? C.R_FLOOR : 1e9;
  }
  function stepParticles(dt) {
    if (!nP) return;
    dt = Math.min(dt, 0.05);
    const w2 = OM * OM;
    for (let i = nP - 1; i >= 0; i--) {
      const b = i * PS;
      P[b + 6] += dt;
      if (P[b + 6] >= P[b + 7]) { kill(i); continue; }
      const kind = P[b + 9];
      if (P[b + 17] > 0.5) continue;
      let x = P[b], y = P[b + 1], z = P[b + 2], vx = P[b + 3], vy = P[b + 4], vz = P[b + 5];
      if (kind === PK.puff || kind === PK.dust || kind === PK.glint) {
        // Note: gas parcels co-rotate with the air: no centrifugal or Coriolis term, only drag toward the local flow.
        const k = 1 - Math.exp(-P[b + 16] * dt);
        vx += (pFlow[i * 3] - vx) * k; vy += (pFlow[i * 3 + 1] - vy) * k; vz += (pFlow[i * 3 + 2] - vz) * k;
      } else {
        // Note: free flight in the rotating frame: a = Omega^2 (x, 0, z) - 2 Omega x v with Omega = +OM·y (as 08-physics / 55-water).
        const cx = -2 * OM * vz, cz = 2 * OM * vx;
        vx += (w2 * x + cx) * dt;
        vz += (w2 * z + cz) * dt;
        // Note: VAL-FLUIDS: jet drops carry the model's quadratic drag kq (a = −kq·|v|·v, exact per step); other kinds a linear drag rate.
        if (P[b + 16] > 0) { const k = kind === PK.drop ? 1 / (1 + P[b + 16] * Math.hypot(vx, vy, vz) * dt) : Math.exp(-P[b + 16] * dt); vx *= k; vy *= k; vz *= k; }
      }
      x += vx * dt; y += vy * dt; z += vz * dt;
      const rho = Math.hypot(x, z), gr = P[b + 10];
      if (rho >= gr) {
        const s = gr / rho; x *= s; z *= s;
        if (kind === PK.spark && P[b + 15] < 1) {
          const ux = x / gr, uz = z / gr, vr = vx * ux + vz * uz;
          vx = (vx - ux * vr * 1.35) * 0.45; vz = (vz - uz * vr * 1.35) * 0.45; vy *= 0.45; P[b + 15] = 1;
        } else if (kind === PK.drop) { kill(i); continue; }
        else {
          vx = vy = vz = 0; P[b + 17] = 1; P[b + 13] = 0;
          if (kind === PK.shard && landSounds < 6) { landSounds++; audio.tinkle([x, y, z]); }
          if (kind === PK.frag && landSounds < 6) { landSounds++; audio.clink([x, y, z]); }
        }
      }
      P[b] = x; P[b + 1] = y; P[b + 2] = z; P[b + 3] = vx; P[b + 4] = vy; P[b + 5] = vz;
      P[b + 12] += P[b + 13] * dt;
    }
  }
  const partArr = new Float32Array(MAX_PARTS * PART_F);
  function packParticles() {
    let n = 0;
    for (let i = 0; i < nP; i++) {
      const b = i * PS, o = n * PART_F;
      const age = P[b + 6], life = P[b + 7], kind = P[b + 9];
      const f = age / life;
      let a = P[b + 14];
      if (kind === PK.puff || kind === PK.dust) a *= Math.min(1, age * 6) * (1 - f) * (1 - f);
      else if (kind === PK.spark) a *= 1 - f * f;
      else a *= f > 0.8 ? (1 - f) / 0.2 : 1;
      if (!(a > 0.003)) continue;
      partArr[o] = P[b]; partArr[o + 1] = P[b + 1]; partArr[o + 2] = P[b + 2];
      partArr[o + 3] = P[b + 8] * (1 + P[b + 15] * age * (kind === PK.spark ? 0 : 1));
      partArr[o + 4] = P[b + 3]; partArr[o + 5] = P[b + 4]; partArr[o + 6] = P[b + 5]; partArr[o + 7] = kind;
      partArr[o + 8] = a; partArr[o + 9] = P[b + 12]; partArr[o + 10] = P[b + 11]; partArr[o + 11] = P[b + 18] + (P[b + 17] > 0.5 ? 8 : 0);
      n++;
    }
    return n;
  }
  const pq = () => (H.Q && Number.isFinite(H.Q.particles) ? clamp(H.Q.particles, 0.15, 1) : 0.6);

  // ------------------------------------------------------------ emitters
  const tmp3 = [0, 0, 0];
  function jitterDir(d, spread, s1, s2, out) {
    const t = tangentFor(d, [1, 0, 0], null), b = [d[1] * t[2] - d[2] * t[1], d[2] * t[0] - d[0] * t[2], d[0] * t[1] - d[1] * t[0]];
    const a = s1 * TAU, r = spread * Math.sqrt(s2);
    out = out || [0, 0, 0];
    out[0] = d[0] + (t[0] * Math.cos(a) + b[0] * Math.sin(a)) * r;
    out[1] = d[1] + (t[1] * Math.cos(a) + b[1] * Math.sin(a)) * r;
    out[2] = d[2] + (t[2] * Math.cos(a) + b[2] * Math.sin(a)) * r;
    const l = Math.hypot(out[0], out[1], out[2]) || 1; out[0] /= l; out[1] /= l; out[2] /= l;
    return out;
  }
  // Note: one-off burst at a damage event; counts scale with energy and the particle quality preset.
  function burst(ev) {
    const pos = ev.pos;
    if (!vecOk(pos)) return;
    if (ev.pen) { penFx(ev); return; }
    const cam = S.cam, dist = Math.hypot(pos[0] - cam[0], pos[1] - cam[1], pos[2] - cam[2]);
    const zn = zoneName(pos), ext = zn === 'exterior';
    if (dist > (ext ? 2500 : 220)) return;
    const t = targetOf(ev.id) || {};
    let n = vecOk(ev.normal) ? norm3(ev.normal) : vecOk(t.normal) ? norm3(t.normal) : null;
    const glass0 = isGlassT(t, ev.id);
    // Note: glass bursts use the inward face (inner plies fall to the deck, outer fragments leave with the gas).
    if (glass0) { const o = outwardOf(n, pos); n = [-o[0], -o[1], -o[2]]; }
    if (!n) n = ext ? tubeNormal(pos) || upOf(pos) : upOf(pos);
    const E = Math.max(1, num(ev.energyJ, 2000));
    const q = pq(), seed = hstr(ev.id + ':' + num(ev.t, 0) + ':' + ev.state);
    const gr = groundRhoAt(pos), zid = zoneOf(pos);
    const glass = isGlassT(t, ev.id);
    const st = ev.state, mech = ev.mechanism || '';
    const R = (k) => hf(seed, k);
    const dir = vecOk(ev.dir) ? norm3(ev.dir) : null;
    let shards = 0, frags = 0, sparks = 0, puffs = 0, flash = 0, drops = 0;
    let outFrac = 0.35;
    if (glass) {
      // Note: VAL-GLASS: pressure glazing (vault, caps, spokes) is laminated: only a holed inner ply sheds spall into the room; a tear-out blows the whole laminate out with the air.
      const pg = /^glass\.(vault|cap|spoke)\./.test(String(ev.id));
      const gv = pg && W() && has(W(), 'glass') ? safe(() => W().glass(ev.id), null) : null;
      const inner = gv && Array.isArray(gv.plies) && gv.plies.length ? gv.plies[gv.plies.length - 1] : null;
      if (pg && (ev.tearOut || ev.open)) { shards = 260; puffs = 40; outFrac = 1; }
      else if (pg) { shards = inner === 'punctured' || inner === 'shattered' ? 30 : 0; puffs = inner === 'punctured' ? 8 : 0; outFrac = 0; }
      else if (st === 'shattered') { shards = 260; puffs = 30; }
      else if (st === 'cracked') shards = /thermal/.test(mech) ? 0 : 10; // Note: VAL-THERMAL: heat crazing and thermal cracks release no shards.
      else if (st === 'punctured') { shards = 50; puffs = 8; }
    } else if (st === 'burst') {
      // Note: a physical vessel burst gives no light (no combustion): the model's fragments, and a cold vapour/fog cloud sized by the airborne mass.
      const air = num(ev.airKg, 0);
      frags = Array.isArray(ev.frags) ? 0 : 50 + Math.min(120, Math.sqrt(E) * 0.08);
      puffs = air > 0 ? clamp(30 * Math.cbrt(air), 40, 220) : 60;
    }
    else if (st === 'punctured' || mech === 'hypervelocity') { frags = 24; sparks = 40; flash = 1; }
    else if (st === 'ruptured') { frags = 10; puffs = 30; drops = 30; }
    // Note: low-speed blunt strikes and jams throw no sparks (steel on steel at a few m/s); only heavy blows shed paint flakes.
    else if (st === 'dented' || mech === 'blunt') { frags = E >= 5e3 ? 3 : 0; }
    else if (st === 'destroyed') { sparks = 70; frags = 12; puffs = 10; flash = 1; }
    else if (st === 'jammed' || st === 'seized') { frags = mech === 'jam' || mech === 'seize' ? 0 : 3; }
    else if (st === 'cracked') frags = 6;
    const mname = t.medium || medOfId(ev.id), med = MEDIUM[mname] !== undefined ? MEDIUM[mname] : null;
    const scale = clamp(Math.log10(E) / 5, 0.4, 1.6);
    // Note: shards: inner plies fall to the deck in spin gravity; outer fragments leave with the escaping gas.
    for (let i = 0; i < shards * q * scale; i++) {
      const out = R(10 + i * 7) < outFrac;
      const sp = out ? 6 + 14 * R(11 + i * 7) : 0.3 + 1.6 * R(11 + i * 7);
      const dd = out ? [-n[0], -n[1], -n[2]] : n;
      const d2 = jitterDir(dd, 0.9, R(12 + i * 7), R(13 + i * 7), tmp3);
      const size = glass && st === 'shattered' ? 0.012 + 0.07 * Math.pow(R(14 + i * 7), 2.2) : 0.008 + 0.02 * R(14 + i * 7);
      const o = [pos[0] + (R(15 + i * 7) - 0.5) * 1.6 * (t.size ? 1 : 0.3), pos[1] + (R(16 + i * 7) - 0.5) * 1.6 * (t.size ? 1 : 0.3), pos[2] + (R(17 + i * 7) - 0.5) * 1.6 * (t.size ? 1 : 0.3)];
      spawn(PK.shard, o, [d2[0] * sp, d2[1] * sp, d2[2] * sp], out ? 6 : 16 + 10 * R(18 + i * 7), size, { ground: out ? 1e9 : gr, seed: R(19 + i * 7), rot: R(20 + i * 7) * TAU, spin: (R(21 + i * 7) - 0.5) * 30, zone: zid, alpha: 0.9 });
    }
    // Note: model fragments fly along their own direction and speed and vanish where 92 puts them to rest (their debris row takes over).
    if (st === 'burst' && Array.isArray(ev.frags)) for (let i = 0; i < ev.frags.length; i++) {
      const f = ev.frags[i], d = vecOk(f.dir) ? norm3(f.dir) : null, sp = num(f.v, 100);
      if (!d) continue;
      spawn(PK.frag, pos, [d[0] * sp, d[1] * sp, d[2] * sp], clamp(num(f.L, 10) / sp, 0.03, 2), clamp(num(f.size, 0.3), 0.1, 2.5), { ground: gr, seed: R(310 + i * 5), rot: R(311 + i * 5) * TAU, spin: (R(312 + i * 5) - 0.5) * 40, zone: zid, drag: 0 });
    }
    for (let i = 0; i < frags * q; i++) {
      const d2 = jitterDir(dir || n, 1.1, R(300 + i * 5), R(301 + i * 5), tmp3);
      const sp = (st === 'burst' ? 8 + 30 * R(302 + i * 5) : 2 + 6 * R(302 + i * 5)) * scale;
      spawn(PK.frag, pos, [d2[0] * sp, d2[1] * sp, d2[2] * sp], 25, 0.02 + (st === 'burst' ? 0.18 : 0.04) * Math.pow(R(303 + i * 5), 2), { ground: gr, seed: R(304 + i * 5), rot: R(305 + i * 5) * TAU, spin: (R(306 + i * 5) - 0.5) * 25, zone: zid, drag: ext ? 0 : 0.05 });
    }
    for (let i = 0; i < sparks * q; i++) {
      const d2 = jitterDir(dir || n, 1.3, R(600 + i * 3), R(601 + i * 3), tmp3);
      const sp = 3 + 9 * R(602 + i * 3);
      spawn(PK.spark, pos, [d2[0] * sp, d2[1] * sp, d2[2] * sp], 0.4 + 0.9 * R(603 + i * 3), 0.012 + 0.012 * R(604 + i * 3), { ground: gr, seed: R(605 + i * 3), zone: zid, drag: 0.4 });
    }
    for (let i = 0; i < drops * q; i++) {
      const d2 = jitterDir(dir || n, 0.6, R(800 + i * 3), R(801 + i * 3), tmp3);
      const sp = 3 + 6 * R(802 + i * 3);
      spawn(PK.drop, pos, [d2[0] * sp, d2[1] * sp, d2[2] * sp], 4, 0.01 + 0.012 * R(803 + i * 3), { ground: gr, seed: R(804 + i * 3), zone: zid });
    }
    const pc = isCryo(med) ? 1.8 : 1;
    // Note: a cryogenic burst cloud (flash vapour + fogged humid air) expands near sonic speed, stops within ~10 m, stays low (cold O2/N2 is 3–4× denser than air) and lingers tens of seconds; other puffs are short.
    const coldBurst = st === 'burst' && isCryo(med) && med !== MEDIUM.lh2 && !ext;
    const cUp = upOf(pos), cT = tanOf(pos);
    for (let i = 0; i < puffs * q * pc; i++) {
      let d2 = jitterDir(dir || n, 1.4, R(900 + i * 3), R(901 + i * 3), tmp3), sp = (st === 'burst' ? 4 + 10 * R(902 + i * 3) : 1 + 3 * R(902 + i * 3)) * scale;
      if (coldBurst) { const a = R(900 + i * 3) * TAU, e = 0.1 + 0.45 * R(901 + i * 3) * R(901 + i * 3); d2 = norm3([cT[0] * Math.cos(a) + cUp[0] * e, Math.sin(a) + cUp[1] * e, cT[2] * Math.cos(a) + cUp[2] * e]); sp = 25 + 60 * R(902 + i * 3); }
      spawn(PK.puff, pos, [d2[0] * sp, d2[1] * sp, d2[2] * sp], coldBurst ? 10 + 20 * R(903 + i * 3) : 3 + 5 * R(903 + i * 3), 0.25 + 0.5 * R(904 + i * 3) * scale, { seed: R(905 + i * 3), rot: R(906 + i * 3) * TAU, grow: coldBurst ? 0.15 + 0.25 * R(907 + i * 3) : 0.5 + 0.8 * R(907 + i * 3), drag: ext ? 0 : coldBurst ? 6 : 1.2, zone: zid, alpha: glass ? 0.25 : isCryo(med) && med !== MEDIUM.lh2 ? 0.7 : 0.4 });
    }
    if (flash) spawn(PK.spark, pos, [0, 0, 0], 0.12, 0.6 * scale, { ground: 1e9, seed: 0.5, zone: zid, alpha: 1.5 });
    S.active = true;
  }

  // Note: PENETRATE: one residual-path record: incandescent streaks only for a molten cloud (normal speed ≥ 5.6 km/s at the perforation), impact flashes only at strikes ≥ 5.6 km/s, crater ejecta by the crater volume, pieces as fragments along their traced start direction for their flight time.
  function penFx(ev) {
    const pn = ev.pen, cam = S.cam, q = pq();
    if (!pn || !Array.isArray(pn.paths)) return;
    const seed = hstr(pn.id || ev.id), R = (k) => hf(seed, k), far = (p, r) => Math.hypot(p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]) > r;
    for (let i = 0; i < pn.paths.length; i++) {
      const pa = pn.paths[i], pts = pa.pts;
      if (!Array.isArray(pts) || pts.length < 2 || !vecOk(pts[0]) || far(pts[0], 600)) continue;
      const a = pts[0], d = norm3([pts[1][0] - a[0], pts[1][1] - a[1], pts[1][2] - a[2]]);
      if (!d) continue;
      const v = Math.max(1, num(pa.v0, 100)), life = clamp(num(pa.tf, num(pa.L, 1) / v), 0.005, 20), zid = zoneOf(a);
      if (pa.hot) {
        const nS = pa.n > 1.5 ? Math.min(24, Math.round(Math.sqrt(pa.n))) : 1;
        for (let k = 0; k < Math.max(1, nS * q); k++) { const d2 = nS > 1 ? jitterDir(d, 0.25, R(i * 97 + k * 3), R(i * 97 + k * 3 + 1), [0, 0, 0]) : d; spawn(PK.spark, a, [d2[0] * v, d2[1] * v, d2[2] * v], life, 0.012, { ground: 1e9, seed: R(i * 97 + k * 3 + 2), zone: zid, alpha: 1.2 }); }
      } else if (pa.n <= 1.5 && num(pa.m, 0) >= 0.002) spawn(PK.frag, a, [d[0] * v, d[1] * v, d[2] * v], life, clamp(Math.cbrt(num(pa.m, 0.01) / 7800) * 1.6, 0.008, 2.5), { ground: groundRhoAt(a), seed: R(i * 13 + 5), rot: R(i * 13 + 6) * TAU, spin: (R(i * 13 + 7) - 0.5) * 30, zone: zid, drag: 0 });
    }
    const hits = Array.isArray(pn.hits) ? pn.hits : [];
    for (let j = 0; j < hits.length; j++) {
      const h = hits[j];
      if (!vecOk(h.pos) || far(h.pos, 250)) continue;
      const zid = zoneOf(h.pos), n = vecOk(h.nrm) ? norm3(h.nrm) : upOf(h.pos);
      if (num(h.v, 0) >= 5600) spawn(PK.spark, h.pos, [0, 0, 0], 0.12, clamp(0.1 * Math.cbrt(num(h.E, 1e3) / 1e6), 0.05, 1.5), { ground: 1e9, seed: R(500 + j), zone: zid, alpha: 1.5 });
      // Note: PENETRATE: water-entry splash from the model's water crater: drops launched from x = 0.3…1 R at v = vRim·(x/R)^(−1/μ) (Housen & Holsapple 2011), 45° off the surface, count ∝ ∛(splash mass).
      if (h.kind === 'water' && h.splash && num(h.splash.R, 0) > 0) {
        const sp = h.splash, Rc = num(sp.R, 0.1), vR = num(sp.vRim, 0.5), mu = num(sp.mu, 0.55), gS = OM * OM * Math.max(1, Math.hypot(h.pos[0], h.pos[2]));
        const e1 = norm3(Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [1, 0, 0]) || [1, 0, 0], e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
        // Note: each drawn parcel carries its share of the splash mass (a cluster of drops of that total volume).
        const nd = Math.max(1, Math.min(90, Math.round(18 * Math.cbrt(num(sp.kg, 1)))) * q), dP = clamp(2 * Math.cbrt((3 * num(sp.kg, 1)) / nd / (4 * Math.PI * 1000)), 0.005, 1.5);
        for (let k = 0; k < nd; k++) {
          const x = Rc * Math.max(0.3, Math.sqrt(R(700 + j * 53 + k))), a = TAU * R(701 + j * 53 + k), v = vR * Math.pow(x / Rc, -1 / mu), ca = Math.cos(a), sa = Math.sin(a);
          const rd = [e1[0] * ca + e2[0] * sa, e1[1] * ca + e2[1] * sa, e1[2] * ca + e2[2] * sa], p0 = [h.pos[0] + rd[0] * x, h.pos[1] + rd[1] * x, h.pos[2] + rd[2] * x], dd = norm3([n[0] + rd[0], n[1] + rd[1], n[2] + rd[2]]);
          spawn(PK.drop, p0, [dd[0] * v, dd[1] * v, dd[2] * v], Math.min(12, (1.414 * v) / gS + 0.5), dP * (0.7 + 0.6 * R(702 + j * 53 + k)), { ground: groundRhoAt(p0), seed: R(703 + j * 53 + k), zone: zid, drag: 0.05 });
        }
      }
      if (h.mk === 'pit' || h.mk === 'hole') {
        // Note: ejecta pieces ~ crater volume (π/6·D²·depth per crater) in 0.2 cm³ lumps, thrown back along the face normal.
        const vol = (Math.PI / 6) * num(h.size, 0) ** 2 * num(h.depth, 0) * Math.max(1, num(h.n, 1));
        const ne = Math.min(24, Math.round(vol / 2e-7)) * q;
        for (let k = 0; k < ne; k++) { const d2 = jitterDir(n, 1.0, R(600 + j * 31 + k), R(601 + j * 31 + k), [0, 0, 0]), sp = 5 + 35 * R(602 + j * 31 + k); spawn(PK.frag, h.pos, [d2[0] * sp, d2[1] * sp, d2[2] * sp], 6, 0.004 + 0.01 * R(603 + j * 31 + k), { ground: groundRhoAt(h.pos), seed: R(604 + j * 31 + k), rot: R(605 + j * 31 + k) * TAU, spin: 20, zone: zid, drag: 0.05 }); }
      }
    }
    S.active = true;
  }

  // Note: continuous jets and plumes from model leaks (rate kg/s); breach air vents from the hole, liquids arc in spin gravity.
  const leakAcc = new Map();
  function emitLeaks(dt) {
    if (!S.leaks.length) return;
    const q = pq(), cam = S.cam;
    for (let li = 0; li < S.leaks.length; li++) {
      const L = S.leaks[li];
      const key = L.key !== undefined ? String(L.key) : (L.id || '') + ':' + li;
      const pos = L.pos;
      const dist = Math.hypot(pos[0] - cam[0], pos[1] - cam[1], pos[2] - cam[2]);
      const ext = zoneName(pos) === 'exterior';
      if (dist > (ext ? 3000 : 180)) continue;
      const rate = Math.max(0, num(L.rate, 0));
      const med = MEDIUM[L.medium] !== undefined ? MEDIUM[L.medium] : MEDIUM.air;
      let dir = vecOk(L.dir) ? norm3(L.dir) : null;
      if (!dir) dir = ext ? tubeNormal(pos) || upOf(pos) : upOf(pos);
      const liquid = med === MEDIUM.water || med === MEDIUM.coolant || med === MEDIUM.oil;
      const cryo = isCryo(med);
      // Note: emission per second grows with the square root of the mass rate (jet width ~ sqrt(rate)).
      // Note: VAL-FLUIDS: fog layers keep about one 1 m puff per 2 m³ of model fog volume alive (puff life ~8 s).
      const perS = L.fog ? clamp(num(L.volumeM3, 0) / 2, 0, 350) * q / 8 : clamp((liquid || (L.liquid && cryo) ? 60 : 40) * Math.sqrt(rate) * q, 2, liquid || L.liquid ? 700 : 260) * (dist > 60 ? 0.5 : 1);
      let acc = (leakAcc.get(key) || 0) + perS * dt;
      const zid = zoneOf(pos);
      const seed = hstr(key);
      let k = 0;
      while (acc >= 1) {
        acc -= 1;
        const j = (H.time ? H.time.frame : 0) * 131 + k++;
        const s1 = hf(seed, j * 3), s2 = hf(seed, j * 3 + 1), s3 = hf(seed, j * 3 + 2);
        if (L.fog) {
          // Note: VAL-FLUIDS: cold-vapour ground fog over the model footprint (a along axis, c across, mean depth h), deepest at the centre, creeping outward.
          const ax = vecOk(L.axis) ? L.axis : tanOf(pos, [0, 0, 0]), up = upOf(pos, [0, 0, 0]);
          const cr = [up[1] * ax[2] - up[2] * ax[1], up[2] * ax[0] - up[0] * ax[2], up[0] * ax[1] - up[1] * ax[0]];
          const rn = Math.sqrt(s1), an = s2 * TAU, ca = Math.cos(an), sa = Math.sin(an), fa = num(L.a, 2) * rn, fc = num(L.c, 2) * rn;
          const hh = Math.max(0.15, num(L.h, 0.5) * 2 * (1 - rn * rn) * (0.2 + 0.8 * s3));
          const pr = 0.5 + 0.7 * s3;
          const p0 = [pos[0] + ax[0] * fa * ca + cr[0] * fc * sa + up[0] * hh * 0.6, pos[1] + ax[1] * fa * ca + cr[1] * fc * sa + up[1] * hh * 0.6, pos[2] + ax[2] * fa * ca + cr[2] * fc * sa + up[2] * hh * 0.6];
          const vo = 0.15 + 0.3 * rn;
          const fl = [(ax[0] * ca + cr[0] * sa) * vo, (ax[1] * ca + cr[1] * sa) * vo, (ax[2] * ca + cr[2] * sa) * vo];
          spawn(PK.puff, p0, fl, 6 + 4 * s2, Math.min(pr, hh), { seed: s3, rot: s1 * TAU, grow: 0.08, drag: 0.5, zone: zid, alpha: 0.32, flow: fl });
          continue;
        }
        if (liquid || (L.liquid && cryo)) {
          // Note: VAL-FLUIDS: exit speed v = Cv·√(2ΔP/ρ), drop drag kq and spray cone from the model's orifice jet; drops end where the model's path meets a wall/ceiling and run down from there; splashes where it lands.
          const v = num(L.v, clamp(4 + 6 * Math.sqrt(rate), 3, 25)), kq = Math.max(0, num(L.kq, 0)), spr = num(L.spread, 0.08);
          const d2 = jitterDir(dir, spr, s1, s2, tmp3);
          const r0 = pipeSeg.has(L.id) ? pipeSeg.get(L.id).r : 0.05, p0 = [pos[0] + dir[0] * r0, pos[1] + dir[1] * r0, pos[2] + dir[2] * r0];
          const dj = Math.sqrt((4 * 0.64 * Math.max(1e-6, num(L.open, 2e-5))) / Math.PI);
          // Note: stream width from the vena contracta; below a pixel it is drawn one pixel wide with its true coverage as alpha (no visibility boost).
          const w0 = clamp(dj, 0.002, 0.06) * (0.7 + 0.6 * s3), wpx = 1.2e-3 * dist, sz = Math.max(w0, wpx), al = (cryo ? 0.55 : med === MEDIUM.oil ? 0.9 : 0.7) * Math.min(1, w0 / sz);
          const wallHit = L.hit === 'wall' || L.hit === 'ceiling';
          const life = wallHit && Number.isFinite(L.tHit) ? L.tHit * (0.92 + 0.16 * s3) : 6;
          // Note: fast turbulent jets entrain air and turn white (≳ 12 m/s); impact sheets and run-off are aerated too.
          const aer = cryo ? 0.3 : clamp((v - 12) / 20, 0, 0.8);
          spawn(PK.drop, p0, [d2[0] * v, d2[1] * v, d2[2] * v], life, sz, { ground: groundRhoAt(p0), seed: s3, zone: zid, alpha: al, drag: kq, rot: aer });
          const hp = vecOk(L.hitPos) ? L.hitPos : null;
          if (hp && wallHit) {
            // Note: a jet meeting a wall/ceiling sheets over it and all of its flow falls from there (spread over ~0.5 m), with some spray thrown back.
            // Note: run-off moves along the ring (parallel to the band walls) and down, so it stays inside the room the model traced.
            const dp = vecOk(L.drip) ? L.drip : hp, up0 = upOf(dp, [0, 0, 0]), tg = tanOf(dp, [0, 0, 0]), st = (s2 - 0.5) * 2, vs = 0.1 * v * s1;
            const q0 = [dp[0] + tg[0] * 0.3 * st, dp[1], dp[2] + tg[2] * 0.3 * st];
            const vr = [tg[0] * vs * st - up0[0] * vs * 0.5, 0, tg[2] * vs * st - up0[2] * vs * 0.5];
            const zr = Math.max(wpx, w0 * 0.5);
            spawn(PK.drop, q0, vr, 4, zr, { ground: groundRhoAt(q0), seed: s2, zone: zid, alpha: al * Math.min(1, (w0 * 0.5) / zr), drag: Math.max(0.1, kq), rot: Math.max(aer, 0.5) });
          } else if (hp && s1 < 0.3) {
            // Note: floor impact: droplets thrown back at ~0.3 of the jet speed plus a spray mist.
            const vs = 0.3 * v * (0.5 + s2), dd = jitterDir(upOf(hp, [0, 0, 0]), 1.4, s2, s3, [0, 0, 0]);
            spawn(PK.drop, hp, [dd[0] * vs, dd[1] * vs, dd[2] * vs], 3, Math.max(0.004, wpx), { ground: groundRhoAt(hp), seed: s2, zone: zid, alpha: 0.6 * Math.min(1, 0.004 / Math.max(0.004, wpx)), drag: 0.25 });
          }
          // Note: impact spray mist grows with the impact speed (atomisation above ~10 m/s).
          if (hp && s1 > 0.85) { const im = clamp((v - 8) / 20, 0, 1); spawn(PK.puff, hp, [0, 0, 0], 1.6 + 1.2 * im, 0.15 + (0.2 + 0.3 * im) * s2, { seed: s1, grow: 0.5 + 0.5 * im, drag: 2, zone: zid, alpha: cryo ? 0.4 : 0.06 + 0.1 * im }); }
          if (cryo && s3 < 0.6) spawn(PK.puff, p0, [d2[0] * v * 0.4, d2[1] * v * 0.4, d2[2] * v * 0.4], 1.8, 0.1 + 0.1 * s2, { seed: s1, rot: s2 * TAU, grow: 1.1, drag: 1.6, zone: zid, alpha: 0.45 });
          else if (s3 < 0.2) spawn(PK.puff, p0, [d2[0] * v * 0.3, d2[1] * v * 0.3, d2[2] * v * 0.3], 1.5, 0.08, { seed: s1, grow: 0.4, drag: 2, zone: zid, alpha: 0.15 });
        } else {
          // Note: boiling cryogenic pool: the cold vapour is denser than air, so the fog rises only knee-high and creeps outward over the floor.
          if (L.pool && cryo) {
            const rr = num(L.size, 1) * Math.sqrt(s1), a2 = s2 * TAU, tg = tanOf(pos, [0, 0, 0]), ax = [0, 1, 0];
            const off = [tg[0] * Math.cos(a2) + ax[0] * Math.sin(a2), tg[1] * Math.cos(a2) + ax[1] * Math.sin(a2), tg[2] * Math.cos(a2) + ax[2] * Math.sin(a2)];
            const h = 0.1 + 0.3 * s3, p0 = [pos[0] + off[0] * rr + dir[0] * h, pos[1] + off[1] * rr + dir[1] * h, pos[2] + off[2] * rr + dir[2] * h], vo = 0.3 + 0.6 * s3;
            spawn(PK.puff, p0, [off[0] * vo + dir[0] * 0.15, off[1] * vo + dir[1] * 0.15, off[2] * vo + dir[2] * 0.15], 5 + 5 * s1, 0.3 + 0.3 * s2, { seed: s3, rot: s1 * TAU, grow: 0.25 + 0.2 * s2, drag: 0.4, zone: zid, alpha: med === MEDIUM.lh2 ? 0.12 : 0.45 });
            continue;
          }
          // Note: gas jets: condensation fog where air expands at the hole; cryogens add a heavy white plume and frost glints.
          if (L.breach) {
            // Note: VAL-DECOMP: breach plume opacity from the model's mass rate: ice condensate (~0.8 % water vapour) at ~700 m/s over the plume width (k ≈ 1600 m²/kg for ~1 µm crystals); a 1 cm² hole shows nothing, a 2 × 2 m cell a dense white plume.
            // Note: the real jet leaves at ~300–700 m/s; puffs move at a slow pattern speed so the steady plume reads as one continuous cone (~30° half-angle), and the opacity keeps the real column density (it scales with vo).
            const vo = clamp(8 + 4 * Math.sqrt(rate / 100), 8, 20), d2 = jitterDir(dir, 0.5, s1, s2, tmp3), o = 0.1 + 0.2 * s3;
            const r0 = clamp(0.3 * Math.sqrt(num(L.open, 0.05)), 0.05, 0.8) * (0.8 + 0.4 * s3), gr = (vo * 0.55) / r0, rm = r0 * (1 + gr * 0.8);
            const aPl = Math.min(0.85, (0.0536 * rate * vo) / (Math.max(1, perS) * rm * rm));
            // Note: the plume is outside the pane: lit by the exterior (sun, planet, spill light), dark in eclipse.
            const pp0 = [pos[0] + dir[0] * o, pos[1] + dir[1] * o, pos[2] + dir[2] * o];
            if (aPl > 0.004) spawn(PK.puff, pp0, [d2[0] * vo, d2[1] * vo, d2[2] * vo], 2, r0, { seed: s3, rot: s1 * TAU, grow: gr, drag: 0, zone: zoneOf(pp0), alpha: aPl });
            if (ext) continue;
            // Note: VAL-DECOMP: inside, lint and dust follow the hemispherical sink flow v = Q/(2πr²) (Q = mass rate / cabin density); only where it moves faster than 0.3 m/s.
            const Q = rate / Math.max(0.02, num(L.rho, 1.05)), rMax = Math.min(20, Math.sqrt(Q / (TAU * 0.3)));
            if (rMax < 0.3) continue;
            const rr = 0.2 + (rMax - 0.2) * Math.sqrt(s2), d3 = jitterDir([-dir[0], -dir[1], -dir[2]], 1.2, s1, s3, [0, 0, 0]);
            const p0 = [pos[0] + d3[0] * rr, pos[1] + d3[1] * rr, pos[2] + d3[2] * rr];
            const vin = Math.min(60, Q / (TAU * rr * rr));
            spawn(PK.dust, p0, [-d3[0] * vin, -d3[1] * vin, -d3[2] * vin], Math.min(6, rr / vin), 0.004 + 0.008 * s1, { seed: s2, drag: 0, zone: zid, alpha: 0.4, flow: [-d3[0] * vin, -d3[1] * vin, -d3[2] * vin] });
            continue;
          }
          const v = ext ? clamp(30 + 40 * Math.sqrt(rate), 20, 300) : clamp(6 + 12 * Math.sqrt(rate), 4, 40);
          const d2 = jitterDir(dir, ext ? 0.45 : 0.25, s1, s2, tmp3);
          const a = med === MEDIUM.lh2 ? 0.12 : cryo ? 0.55 : ext ? 0.35 : 0.22;
          spawn(PK.puff, pos, [d2[0] * v, d2[1] * v, d2[2] * v], ext ? 3.5 : 2.2, (ext ? 0.8 : 0.12) + 0.15 * s3, { seed: s3, rot: s1 * TAU, grow: ext ? 6 + 10 * s3 : 0.9 + 1.4 * s3, drag: ext ? 0 : 0.9, zone: zid, alpha: a });
          if (cryo && s3 < 0.4) spawn(PK.glint, pos, [d2[0] * v * 0.6, d2[1] * v * 0.6, d2[2] * v * 0.6], 2.5, 0.01, { seed: s2, drag: 0.6, zone: zid });
          // Note: inside, air converges on the breach from all around (sink flow) before leaving through it.
          if (!ext && med === MEDIUM.air && s3 < 0.6) {
            const rr = 0.6 + 2.8 * s2;
            const d3 = jitterDir([-dir[0], -dir[1], -dir[2]], 1.6, s1, s3, [0, 0, 0]);
            const p0 = [pos[0] + d3[0] * rr, pos[1] + d3[1] * rr, pos[2] + d3[2] * rr];
            const vin = clamp(1.5 + 6 * Math.sqrt(rate) / (rr * rr), 1, 30);
            spawn(PK.puff, p0, [-d3[0] * vin, -d3[1] * vin, -d3[2] * vin], rr / vin, 0.05 + 0.06 * s1, { seed: s2, grow: -0.02, drag: 0, zone: zid, alpha: 0.14, flow: [-d3[0] * vin, -d3[1] * vin, -d3[2] * vin] });
          }
        }
      }
      leakAcc.set(key, acc);
    }
    S.active = true;
  }
  // Note: VAL-DECOMP: condensation fog in the camera's compartment (plant extinction β): puffs of radius 0.15·R fill a slab (radius R = 2.5/β, ±2.5 m about the eye) so a sight line collects optical depth ≈ β·L (time and disc profile average 1/9 each puff's alpha).
  let fogAcc = 0, fogLive = 0;
  function emitFog(dt) {
    const f = S.fog;
    if (!f) { fogAcc = 0; fogLive = Math.max(0, fogLive - dt * 100); return; }
    const beta = f.extinction, R = clamp(2.5 / beta, 4, 16), HZ = 2.5, N = Math.round(900 * Math.max(0.5, pq())), life = 6, r = clamp(0.15 * R, 0.5, 2);
    const alpha = Math.min(0.9, (18 * beta * R * R * HZ) / (N * r * r));
    const cam = S.cam, A = H.ops && H.ops.atmo, up = upOf(cam), tn = tanOf(cam), ax = [0, 1, 0];
    // Note: a new fog fills its volume at once (the model's condensation is near-instant), then renews at N/life.
    fogAcc = Math.min(N, fogAcc + (fogLive < N * 0.5 ? N * 0.6 - fogLive : (N / life) * dt));
    let k = 0;
    while (fogAcc >= 1 && k < 150) {
      fogAcc -= 1;
      const j = (H.time ? H.time.frame : 0) * 419 + k++;
      const u = hf(9001, j * 4), a1 = hf(9002, j * 4 + 1) * TAU, h1 = (2 * hf(9003, j * 4 + 2) - 1) * HZ, rad = R * Math.sqrt(u);
      const cx = rad * Math.cos(a1), cy = rad * Math.sin(a1);
      // Note: no puff around the eye itself (a billboard enclosing the camera would fill the screen).
      if (cx * cx + cy * cy + h1 * h1 < r * r) continue;
      const p = [cam[0] + tn[0] * cx + ax[0] * cy + up[0] * h1, cam[1] + tn[1] * cx + ax[1] * cy + up[1] * h1, cam[2] + tn[2] * cx + ax[2] * cy + up[2] * h1];
      if (A && typeof A.compartmentAt === 'function' && safe(() => A.compartmentAt(p), f.compartment) !== f.compartment) continue;
      const s3 = hf(9004, j * 4 + 3);
      if (spawn(PK.puff, p, [(s3 - 0.5) * 0.3, (u - 0.5) * 0.2, (h1 / HZ) * 0.05], life * (0.6 + 0.4 * s3), r * (0.8 + 0.4 * s3), { seed: s3, rot: a1, grow: 0, drag: 0.3, zone: zoneOf(p), alpha }) >= 0) fogLive++;
    }
    fogLive = Math.max(0, fogLive - (N / life) * dt);
    S.active = true;
  }
  // Note: arcing equipment throws short bursts of sparks (deterministic timing hash of the frame clock).
  function emitSparkers(dt) {
    if (!S.sparkers.length) return;
    const q = pq(), tt = H.time ? H.time.real : 0;
    for (const s of S.sparkers) {
      const seed = hstr(s.id), slot = Math.floor(tt * 7);
      if (hf(seed, slot) > 0.18 * Math.min(1, dt * 60)) continue;
      const n = Math.ceil(10 * q), gr = groundRhoAt(s.pos), zid = zoneOf(s.pos), up = upOf(s.pos);
      for (let i = 0; i < n; i++) {
        const d2 = jitterDir(up, 1.4, hf(seed, slot * 50 + i), hf(seed, slot * 50 + i + 25), tmp3);
        const sp = 1.5 + 5 * hf(seed ^ 77, slot * 50 + i);
        spawn(PK.spark, s.pos, [d2[0] * sp, d2[1] * sp, d2[2] * sp], 0.3 + 0.6 * hf(seed ^ 99, slot + i), 0.01, { ground: gr, seed: hf(seed, i), zone: zid, drag: 0.4 });
      }
      audio.crackle(s.pos);
    }
  }

  // ------------------------------------------------------------ audio (one-shots and loops on H.audio.engine)
  const audio = (() => {
    const A = {};
    let voices = 0, vent = null, liquid = null, lastT = {};
    const eng = () => { const a = H.audio; return a && a.engine && a.ctx && !a.muted && a.ctx.state === 'running' ? a.engine : null; };
    // Note: listener-relative gain, pan and air absorption; sources in vacuum are silent, hull-borne only as a low thud.
    function place(p) {
      const cam = H.camera ? H.camera.pos : S.cam, right = H.camera && H.camera.right ? H.camera.right : [1, 0, 0];
      if (!vecOk(p)) return { g: 0.6, pan: 0, lp: 12000, vac: false };
      const dx = p[0] - cam[0], dy = p[1] - cam[1], dz = p[2] - cam[2], d = Math.hypot(dx, dy, dz) || 1e-3;
      const srcExt = zoneName(p) === 'exterior', camExt = zoneName(cam) === 'exterior';
      if (camExt) return { g: 0, pan: 0, lp: 200, vac: true };
      const g = 1 / Math.pow(1 + d / 8, 1.25);
      return { g: srcExt ? g * 0.35 : g, pan: clamp((dx * right[0] + dy * right[1] + dz * right[2]) / d, -1, 1) * 0.8, lp: srcExt ? 220 : clamp(16000 / (1 + d / 25), 600, 16000), vac: srcExt };
    }
    function chain(e, pl, gain) {
      const c = e.ctx, g = c.createGain(), pan = c.createStereoPanner ? c.createStereoPanner() : null, lp = c.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = pl.lp; lp.Q.value = 0.5;
      g.gain.value = gain * pl.g;
      lp.connect(g);
      if (pan) { pan.pan.value = pl.pan; g.connect(pan); pan.connect(e.sfx); } else g.connect(e.sfx);
      return { input: lp, out: g };
    }
    function noiseHit(e, dst, t, kind, dur, f, q, amp, type = 'bandpass', offset = 0) {
      const c = e.ctx, s = c.createBufferSource(); s.buffer = e.noise[kind];
      const bp = c.createBiquadFilter(); bp.type = type; bp.frequency.value = f; bp.Q.value = q;
      const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      s.connect(bp); bp.connect(g); g.connect(dst);
      s.start(t, offset % 2); s.stop(t + dur + 0.05);
    }
    function thump(e, dst, t, f0, f1, dur, amp) {
      const c = e.ctx, o = c.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      o.connect(g); g.connect(dst); o.start(t); o.stop(t + dur + 0.05);
    }
    function wet(e, src, amt) { const g = e.ctx.createGain(); g.gain.value = amt; src.connect(g); g.connect(e.sfxWet || e.sfx); }
    function gate(name, minGap) { const now = H.time ? H.time.real : 0; if (now - (lastT[name] || -1e9) < minGap) return false; lastT[name] = now; return true; }
    function voice(p, gain, build, wetAmt = 0.15, e0 = null) {
      const e = e0 || eng();
      if (!e || voices > 24) return false;
      const pl = place(p);
      if (pl.g < 0.004) return false;
      const ch = chain(e, pl, gain);
      if (wetAmt > 0) wet(e, ch.out, wetAmt);
      voices++;
      const t = e.ctx.currentTime + 0.01;
      const dur = build(e, ch.input, t, pl) || 1;
      setTimeout(() => { voices = Math.max(0, voices - 1); try { ch.out.disconnect(); } catch (er) { /* Note: already gone. */ } }, (dur + 0.5) * 1000);
      return true;
    }
    // Note: glass crack: a dry snap (band-limited noise click) over a short low knock; no pure tones.
    A.crack = (p, e0) => voice(p, 2.4, (e, dst, t, pl) => {
      for (let i = 0; i < 3; i++) noiseHit(e, dst, t + i * 0.018 + 0.01 * Math.random(), 'white', 0.012 + 0.01 * i, 1800 + 900 * Math.random(), 0.9, 0.5 - i * 0.12);
      if (!pl.vac) noiseHit(e, dst, t, 'pink', 0.09, 420, 0.8, 0.35);
      return 0.3;
    }, 0.2, e0);
    // Note: shatter: noisy crash, then a falling cascade of short resonant noise grains (landing shards add their own tinkles).
    A.shatter = (p, e0) => voice(p, 1.0, (e, dst, t, pl) => {
      noiseHit(e, dst, t, 'pink', 0.55, 1600, 0.6, 0.8);
      noiseHit(e, dst, t, 'brown', 0.35, 220, 0.7, 0.6, 'lowpass');
      const n = pl.vac ? 0 : 42;
      for (let i = 0; i < n; i++) { const tt = t + 0.03 + Math.pow(Math.random(), 1.8) * 1.4; noiseHit(e, dst, tt, 'white', 0.01 + 0.03 * Math.random(), 1400 + 3000 * Math.random(), 2.5 + 2 * Math.random(), 0.22 * Math.random() + 0.05, 'bandpass', Math.random() * 2); }
      return 1.8;
    }, 0.3, e0);
    A.tinkle = (p) => { if (!gate('tinkle', 0.05)) return; voice(p, 0.35, (e, dst, t) => { noiseHit(e, dst, t, 'white', 0.02 + 0.03 * Math.random(), 1500 + 2500 * Math.random(), 3, 0.3, 'bandpass', Math.random() * 2); return 0.2; }, 0.1); };
    A.clink = (p) => { if (!gate('clink', 0.08)) return; voice(p, 0.45, (e, dst, t) => { noiseHit(e, dst, t, 'white', 0.08, 700 + 500 * Math.random(), 6, 0.35, 'bandpass', Math.random() * 2); noiseHit(e, dst, t, 'brown', 0.06, 180, 0.8, 0.25, 'lowpass'); return 0.3; }, 0.12); };
    // Note: blunt impact on metal: inharmonic noise-excited modes (ratios 1 : 2.76 : 5.4) over a low thud.
    A.clank = (p, E, e0) => voice(p, clamp(0.5 + Math.log10(Math.max(10, E || 1000)) * 0.12, 0.4, 1.2), (e, dst, t, pl) => {
      thump(e, dst, t, 110, 48, 0.3, 0.7);
      noiseHit(e, dst, t, 'brown', 0.18, 260, 0.7, 0.5, 'lowpass');
      if (!pl.vac) { const f0 = 190 + 80 * Math.random(); [[1, 0.9, 0.35], [2.76, 0.55, 0.3], [5.4, 0.35, 0.18]].forEach(([r, d, a]) => noiseHit(e, dst, t, 'white', d, f0 * r, 14, a)); }
      return 1.2;
    }, 0.25, e0);
    A.thud = (p, e0) => voice(p, 0.8, (e, dst, t) => { thump(e, dst, t, 85, 40, 0.28, 0.8); noiseHit(e, dst, t, 'brown', 0.22, 200, 0.7, 0.5, 'lowpass'); return 0.5; }, 0.2, e0);
    // Note: burst: brown-noise blast with a falling lowpass, a sub thump and a long reverb tail (tasteful level, the master limiter catches peaks).
    A.bang = (p, E, e0) => voice(p, clamp(0.35 + Math.log10(Math.max(10, E || 1e4)) * 0.07, 0.35, 0.8), (e, dst, t0) => {
      // Note: the blast wave arrives d/343 s after the fragments and cloud appear (0.23 s at 80 m).
      const cam = H.camera ? H.camera.pos : S.cam, t = t0 + (vecOk(p) && vecOk(cam) ? Math.min(1.5, Math.hypot(p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]) / 343) : 0);
      const c = e.ctx, s = c.createBufferSource(); s.buffer = e.noise.brown;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.6; lp.frequency.setValueAtTime(3200, t); lp.frequency.exponentialRampToValueAtTime(160, t + 0.9);
      const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0005, t + 1.2);
      s.connect(lp); lp.connect(g); g.connect(dst); s.start(t); s.stop(t + 1.3);
      thump(e, dst, t, 70, 30, 0.6, 0.9);
      noiseHit(e, dst, t, 'pink', 0.25, 900, 0.5, 0.4);
      return 1.5 + (t - t0);
    }, 0.45, e0);
    A.pop = (p, e0) => voice(p, 1.6, (e, dst, t) => { noiseHit(e, dst, t, 'white', 0.03, 2400, 0.8, 0.6); noiseHit(e, dst, t + 0.01, 'pink', 0.25, 600, 0.9, 0.3); return 0.4; }, 0.15, e0);
    A.crackle = (p) => { if (!gate('crackle', 0.06)) return; voice(p, 0.4, (e, dst, t) => { for (let i = 0; i < 5; i++) noiseHit(e, dst, t + Math.random() * 0.12, 'white', 0.006, 2600 + 2000 * Math.random(), 0.8, 0.35); return 0.3; }, 0.05); };
    A.grind = (p, e0) => voice(p, 0.6, (e, dst, t) => {
      const c = e.ctx, s = c.createBufferSource(); s.buffer = e.noise.brown;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 380; bp.Q.value = 1.4;
      const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.7, t + 0.05); g.gain.linearRampToValueAtTime(0.5, t + 0.5); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.9);
      const am = c.createOscillator(); am.frequency.value = 23; const amg = c.createGain(); amg.gain.value = 0.35; am.connect(amg); amg.connect(g.gain);
      s.connect(bp); bp.connect(g); g.connect(dst); s.start(t); s.stop(t + 1); am.start(t); am.stop(t + 1);
      thump(e, dst, t + 0.85, 90, 45, 0.2, 0.5);
      return 1.2;
    }, 0.2, e0);
    // Note: continuous vent roar/hiss (air, cryogens) and liquid splash from the nearest leaks, level by rate and distance.
    function loop(e, kind) {
      const c = e.ctx, s = c.createBufferSource(); s.buffer = e.noise[kind === 'liquid' ? 'pink' : 'pink']; s.loop = true;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600; lp.Q.value = 0.5;
      const hs = c.createBufferSource(); hs.buffer = e.noise.white; hs.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = kind === 'liquid' ? 900 : 2600; bp.Q.value = kind === 'liquid' ? 0.8 : 0.9;
      const gRoar = c.createGain(), gHiss = c.createGain(), out = c.createGain(); gRoar.gain.value = 0; gHiss.gain.value = 0; out.gain.value = 0;
      const pan = c.createStereoPanner ? c.createStereoPanner() : null;
      s.connect(lp); lp.connect(gRoar); gRoar.connect(out); hs.connect(bp); bp.connect(gHiss); gHiss.connect(out);
      if (pan) { out.connect(pan); pan.connect(e.sfx); } else out.connect(e.sfx);
      wet(e, out, 0.2);
      s.start(); hs.start(0, 0.7);
      return { e, s, hs, lp, bp, gRoar, gHiss, out, pan };
    }
    function setLoop(L, g, roar, hiss, lp, pan) {
      const t = L.e.ctx.currentTime;
      L.out.gain.setTargetAtTime(g, t, 0.25); L.gRoar.gain.setTargetAtTime(roar, t, 0.25); L.gHiss.gain.setTargetAtTime(hiss, t, 0.25);
      L.lp.frequency.setTargetAtTime(lp, t, 0.3); if (L.pan) L.pan.pan.setTargetAtTime(pan, t, 0.2);
    }
    A.update = () => {
      const e = eng();
      if (!e) { if (vent) { try { vent.out.disconnect(); vent.s.stop(); vent.hs.stop(); } catch (er) { /* Note: context closed. */ } vent = null; } if (liquid) { try { liquid.out.disconnect(); liquid.s.stop(); liquid.hs.stop(); } catch (er) { /* Note: context closed. */ } liquid = null; } return; }
      let gv = 0, rateV = 0, panV = 0, gl = 0, panL = 0;
      for (const L of S.leaks) {
        const pl = place(L.pos);
        if (pl.g < 0.002) continue;
        const med = MEDIUM[L.medium] !== undefined ? MEDIUM[L.medium] : 0, rate = num(L.rate, 0);
        const lvl = pl.g * clamp(0.25 + 0.2 * Math.log10(1 + rate * 100), 0, 1.2);
        if (med === MEDIUM.water || med === MEDIUM.coolant || med === MEDIUM.oil) { if (lvl > gl) { gl = lvl; panL = pl.pan; } }
        else if (lvl > gv) { gv = lvl; rateV = rate; panV = pl.pan; }
      }
      if (gv > 0.003 || vent) {
        if (!vent) vent = loop(e, 'vent');
        // Note: small breaches hiss (high band), large ones roar (low band opens up with the rate).
        const big = clamp(Math.log10(1 + rateV * 10) / 2, 0, 1);
        setLoop(vent, gv * 0.9, 0.3 + 0.9 * big, 0.6 * (1 - big) + 0.15, 300 + 1600 * big, panV);
      }
      if (gl > 0.003 || liquid) { if (!liquid) liquid = loop(e, 'liquid'); setLoop(liquid, gl * 0.6, 0.35, 0.45, 700, panL); }
    };
    // Note: PENETRATE: strikes on steel (deck, skins, props) ring as clanks, each heard after its sound travel time from the camera; glass, hull and equipment strikes have their own events.
    A.pen = (ev) => {
      const cam = H.camera ? H.camera.pos : S.cam, hs = (ev.pen && ev.pen.hits || []).filter((h) => h.mk && vecOk(h.pos)).sort((a, b) => Math.hypot(a.pos[0] - cam[0], a.pos[1] - cam[1], a.pos[2] - cam[2]) - Math.hypot(b.pos[0] - cam[0], b.pos[1] - cam[1], b.pos[2] - cam[2])).slice(0, 6);
      for (const h of hs) { const dd = Math.hypot(h.pos[0] - cam[0], h.pos[1] - cam[1], h.pos[2] - cam[2]); setTimeout(() => { try { A.clank(h.pos, num(h.E, 1e3)); } catch (e) { /* Note: audio context gone. */ } }, Math.min(1500, (dd / 343) * 1000)); }
      return hs.length > 0;
    };
    A.event = (ev) => {
      if (ev.pen) return A.pen(ev);
      const p = ev.pos, st = ev.state, mech = ev.mechanism || '', t = targetOf(ev.id) || {}, E = num(ev.energyJ, 0);
      const glass = isGlassT(t, ev.id);
      if (glass && st === 'shattered') return A.shatter(p);
      if (glass && mech === 'thermal-craze') return false; // Note: VAL-THERMAL: crazing of a softened polymer ply is silent.
      if (glass && (st === 'cracked' || st === 'punctured')) return A.crack(p);
      if (st === 'burst') return A.bang(p, E);
      if (st === 'ruptured') return A.pop(p) && A.clank(p, E);
      if (st === 'jammed' || st === 'seized') return A.grind(p);
      if (st === 'destroyed') return A.pop(p);
      if (mech === 'blunt' || st === 'dented') return (t.kind === 'equipment' || t.kind === 'door' || t.kind === 'tank' || t.kind === 'pipe' || !t.kind) ? A.clank(p, E) : A.thud(p);
      if (st === 'punctured' || mech === 'hypervelocity') return A.crack(p) && A.thud(p);
      if (st === 'cracked') return A.crack(p);
      return false;
    };
    A.stats = () => ({ voices, vent: !!vent, liquid: !!liquid });
    // Note: test facility: renders one recipe into an OfflineAudioContext and returns the buffer (no live context needed).
    A.renderOffline = async (name, seconds = 2, opts = {}) => {
      if (typeof OfflineAudioContext === 'undefined') return null;
      const sr = 44100, c = new OfflineAudioContext(2, Math.ceil(sr * seconds), sr);
      const mk = (k) => { const b = c.createBuffer(1, sr * 2, sr), d = b.getChannelData(0); let l = 0, p0 = 0, p1 = 0, p2 = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; if (k === 'white') d[i] = w * 0.5; else if (k === 'brown') { l = (l + 0.02 * w) / 1.02; d[i] = l * 3.5; } else { p0 = 0.997 * p0 + 0.029 * w; p1 = 0.985 * p1 + 0.032 * w; p2 = 0.95 * p2 + 0.048 * w; d[i] = (p0 + p1 + p2 + w * 0.02) * 0.9; } } return b; };
      const out = c.createGain(); out.connect(c.destination);
      const fake = { ctx: c, sfx: out, sfxWet: out, noise: { white: mk('white'), pink: mk('pink'), brown: mk('brown') } };
      const cam = H.camera ? H.camera.pos : [0, 0, 0];
      const p = opts.pos || [cam[0] + 3, cam[1], cam[2]];
      if (name === 'vent' || name === 'liquid') {
        const L = loop(fake, name);
        setLoop(L, 0.8, 0.8, 0.4, 900, 0);
      } else if (name === 'clank' || name === 'bang') A[name](p, opts.E || 1e4, fake);
      else if (A[name]) A[name](p, fake);
      return c.startRendering();
    };
    return A;
  })();

  // ------------------------------------------------------------ events
  const pendingEv = [];
  function onDamage(ev) {
    if (!ev || !ev.id) return;
    S.events++;
    if (!vecOk(ev.pos)) { const t = targetOf(ev.id); if (t && vecOk(t.pos)) ev = Object.assign({}, ev, { pos: t.pos }); else return; }
    pendingEv.push(ev);
    S.lastPoll = -1e9;
    if (ev.state && ev.state !== 'intact') tgtAt = -1e9;
  }

  // ------------------------------------------------------------ GPU side
  let gl = null, decProgs = null, partProg = null, quadVbo = null, quad3Vbo = null, cubeVbo = null, decVao = null, decBuf = null, gdecVao = null, gdecBuf = null, partVao = null, partBuf = null;
  const decArr = new Float32Array(MAX_MARKS * DEC_F), gdecArr = new Float32Array(MAX_GLASS * DEC_F);
  let decN = 0, gdecN = 0, partN = 0;

  // Note: surface marks are deferred box decals: the box (hs x hs x DEC_TH along the normal) is rasterised back faces only and each pixel re-projects the visible surface from the scene depth, so marks sit on the real (faceted) floor, wall or hull; glass marks stay flat quads (glass is not in the depth buffer).
  const DEC_VS = `
#include DEPTH_VS
// Note: SHADER-FIX: one program per decal pass (DMG_PASS 0 multiply, 1 lit, 2 glass), so pass and path are compile-time constants.
const int uDeferred = DMG_PASS < 2 ? 1 : 0;
layout(location = 0) in vec3 aCorner;
layout(location = 8) in vec4 aPS;
layout(location = 9) in vec4 aNK;
layout(location = 10) in vec4 aTS;
layout(location = 11) in vec4 aLV;
out vec2 vQ;
out vec3 vWorld;
flat out vec3 vN;
flat out vec3 vT;
flat out vec3 vC;
flat out vec4 vLV;
flat out vec4 vKH;
void main() {
  vec3 n = normalize(aNK.xyz);
  float asp = max(length(aTS.xyz), 1e-3);
  vec3 t = aTS.xyz / asp;
  t = normalize(t - n * dot(t, n) + vec3(1e-6, 0.0, 0.0));
  vec3 b = cross(n, t);
  float R = aPS.w * 0.5;
  vec2 hs = vec2(R * sqrt(asp), R / sqrt(asp));
  vQ = aCorner.xy * hs;
  vec3 wp = aPS.xyz + t * vQ.x + b * vQ.y + n * (uDeferred == 1 ? aCorner.z * ${DEC_TH.toFixed(2)} : 0.003);
  vWorld = wp;
  vN = n; vT = t; vC = aPS.xyz;
  vLV = aLV;
  vKH = vec4(aNK.w, aTS.w, hs.x, hs.y);
  vec3 rel = wp - uCamPos.xyz;
  if (uDeferred == 0) {
    // Note: glass quads: depth bias along the view ray (screen position unchanged).
    float dl = max(length(rel), 1e-3);
    rel *= max(0.2, 1.0 - (0.035 + dl * 0.002) / dl);
  }
  gl_Position = toClip(rel);
}`;
  const DEC_FS = `
#include DEPTH_FS
#include LIGHTING
const int uPass = DMG_PASS;
const int uDeferred = DMG_PASS < 2 ? 1 : 0;
uniform sampler2D uSceneColor;
uniform sampler2D uSceneDepth;
in vec2 vQ;
in vec3 vWorld;
flat in vec3 vN;
flat in vec3 vT;
flat in vec3 vC;
flat in vec4 vLV;
flat in vec4 vKH;
out vec4 outColor;
// Note: Voronoi edge distance (m) for cracks and crazing; cell size c.
float dmg_vedge(vec2 p, float c, float seed) {
  vec2 q = p / c, i = floor(q), f = fract(q);
  float d1 = 8.0, d2 = 8.0;
  for (int y = LOOP_ZERO - 1; y <= 1; y++) for (int x = LOOP_ZERO - 1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = hash22(i + g + seed * 17.0);
    float d = length(g + o - f);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return (d2 - d1) * 0.5 * c;
}
// Note: radial-concentric impact web (distance in m to the nearest crack line), radius R, density 0..1.
float dmg_web(vec2 q, float R, float seed, float dens) {
  float r = length(q);
  float a = atan(q.y, q.x);
  float N = floor(7.0 + 11.0 * dens);
  float wig = snoise2(vec2(r / R * 6.0, seed * 13.0)) * 0.22;
  float s = (a / TAU + 0.5) * N + wig;
  float ci = floor(s), f = fract(s);
  float off = 0.5 + 0.5 * (hash12(vec2(ci, seed * 31.0)) - 0.5);
  float len = R * (0.45 + 0.55 * hash12(vec2(ci + 13.0, seed * 7.0)));
  float dr = r < len ? abs(f - off) * TAU / N * r : 1e3;
  float K = 2.0 + 5.0 * dens;
  float rr = pow(r / R, 0.8) * K + 0.35 * hash12(vec2(ci, seed * 3.0 + 1.0));
  float ki = floor(rr + 0.5);
  float present = step(0.3, hash12(vec2(ci * 7.0 + ki, seed * 11.0))) * step(ki, K - 0.5) * step(0.5, ki);
  float dring = present > 0.5 ? abs(rr - ki) / K * R * 1.25 : 1e3;
  return min(dr, dring);
}
float dmg_line(float d, float w, float fw) { float cw = max(w, fw); return (1.0 - smoothstep(0.5 * cw, 0.5 * cw + fw, d)) * min(1.0, w / fw + 0.12); }
void main() {
  int kind = int(vKH.x + 0.5);
  float seed = vKH.y;
  vec2 hs = vKH.zw;
  float R = max(hs.x, hs.y);
  float level = vLV.x, age = vLV.y, aux = vLV.z;
  int zone = int(vLV.w + 0.5);
  vec3 n = vN, t = vT, b = cross(n, t);
  vec2 q = vQ;
  vec3 wpos = vWorld;
  if (uDeferred == 1) {
    // Note: re-project the visible surface; keep only points inside the box on surfaces facing along the mark normal.
    vec2 suv = gl_FragCoord.xy * uResolution.zw;
    // Note: SHADER-FIX: textureLod (the scene copies have one level and equal filters, so the result is the same) keeps gradients out of flow control.
    vec3 rel = viewRay(suv) * depthToViewZ(textureLod(uSceneDepth, suv, 0.0).r);
    wpos = uCamPos.xyz + rel;
    vec3 d = wpos - vC;
    q = vec2(dot(d, t), dot(d, b));
    if (abs(q.x) > hs.x || abs(q.y) > hs.y || abs(dot(d, n)) > ${DEC_TH.toFixed(2)}) discard;
    vec3 sn = cross(dFdx(rel), dFdy(rel));
    if (dot(sn, sn) > 1e-20 && abs(dot(normalize(sn), n)) < 0.6) discard;
  }
  vec2 fwq = fwidth(q);
  float fw = max(max(fwq.x, fwq.y), 1e-5);
  float r = length(q / hs) ;
  float rm = length(q);
  vec3 V = normalize(uCamPos.xyz - wpos);
  // Note: thin parts (door leaves, panels) show a mark from either side; the relief then faces the viewer.
  if (dot(n, V) < 0.0 && kind != 6 && kind != 7) { if (uDeferred == 1) { n = -n; b = cross(n, t); } else discard; }
  vec3 L = normalize(zoneLightDir(zone, wpos) + upAt(wpos) * 0.9);
  float amb = 0.55;
  vec4 res = uPass == 0 ? vec4(1.0) : vec4(0.0);
  bool keep = false;
  // Note: SHADER-FIX: branches only fill one Surface; shade() is inlined once: res = ((shade + sAdd) * sMul * sMul2 [fogged if sFog], sA).
  bool sOn = false, sFog = false;
  Surface sS = surfaceDefault();
  vec3 sAdd = vec3(0.0);
  float sMul = 1.0, sMul2 = 1.0, sA = 0.0;
  if (kind == 0) {
    // Note: surface crack network (composite, concrete, coatings): dark lines, denser toward the impact.
    float ang = atan(q.y, q.x);
    float d = min(dmg_web(q, R, seed, level * 0.6), dmg_vedge(q, R * 0.35, seed) + R * 0.02 * r);
    float cov = dmg_line(d, 0.0015 + 0.002 * level, fw) * (1.0 - smoothstep(0.7, 1.0, r));
    if (uPass == 0) { res.rgb = vec3(1.0 - 0.8 * cov); keep = cov > 0.003; }
  } else if (kind == 1) {
    // Note: dent: relief from the bowl profile (irradiance ratio), creases when deep, scraped paint at the centre.
    float u = clamp(r, 0.0, 1.0);
    // Note: aux = modelled dent depth (m, 92 plate model); relief shading is then not exaggerated.
    float Dp = aux > 0.0 ? aux : R * (0.15 + 0.35 * level), gain = aux > 0.0 ? 1.0 : 1.8;
    float dzdr = 4.0 * Dp * u * (1.0 - u * u) / R;
    // Note: the mark normal faces the struck side: a depression there, a bulge on the far face (radial direction from the unflipped basis).
    float sd = dot(vN, V) >= 0.0 ? 1.0 : -1.0;
    vec3 rd = normalize(t * q.x + cross(vN, t) * q.y + 1e-5);
    vec3 np = normalize(n - sd * rd * dzdr * step(u, 0.999));
    // Note: ceiling-lit ambient: faces tilted up receive more than faces tilted down.
    vec3 U = upAt(wpos);
    float f0 = amb * (0.75 + 0.25 * dot(n, U)) + max(dot(n, L), 0.0), f1 = amb * (0.75 + 0.25 * dot(np, U)) + max(dot(np, L), 0.0);
    float ck = aux > 0.0 ? clamp((Dp / R - 0.12) * 8.0, 0.0, 1.0) : (level - 0.5) * 2.0;
    float crease = ck > 0.0 ? dmg_line(dmg_vedge(q, R * 0.45, seed), 0.003, fw) * (1.0 - u) * ck : 0.0;
    if (uPass == 0) { float rel = clamp(1.0 + (f1 / f0 - 1.0) * gain, 0.35, 1.6); float scuff = (1.0 - smoothstep(0.3, 0.75, u)) * dmg_line(abs(fract(dot(q, vec2(0.8, 0.6)) * 38.0 + vnoise2(q * 9.0 + seed) * 2.0) - 0.5) * 0.026, 0.002, fw) * 0.5 * level; res.rgb = vec3(mix(rel, 1.0, smoothstep(0.85, 1.0, u)) * (1.0 - 0.5 * crease) * (1.0 - scuff)); keep = u < 1.0; }
    else {
      float scr = (1.0 - smoothstep(0.15, 0.4, u)) * smoothstep(0.35, 0.9, vnoise2(q * 40.0 + seed * 9.0)) * level;
      Surface s = surfaceDefault(); s.albedo = vec3(0.62, 0.63, 0.64); s.normal = np; s.rough = 0.35; s.metal = 1.0;
      if (scr > 0.01) { sS = s; sOn = true; sMul = scr; sA = scr; }
    }
  } else if (kind == 2 || kind == 8) {
    // Note: puncture / rupture: dark void, torn metal petals bent along the jet, soot and heat tint around.
    vec2 qq = kind == 8 ? vec2(q.x / hs.x, q.y / (hs.y + 1e-4)) : q / R;
    float ang = atan(qq.y, qq.x);
    float jag = 0.18 * snoise2(vec2(ang * 3.0, seed * 5.0)) + 0.08 * snoise2(vec2(ang * 11.0, seed * 9.0));
    float rh = kind == 8 ? abs(qq.y) / max(0.05, 0.28 * (1.0 - qq.x * qq.x)) : length(qq) / 0.32;
    rh += jag;
    float petals = 0.5 + 0.5 * sin(ang * (kind == 8 ? 3.0 : 7.0) + seed * 20.0 + snoise2(vec2(ang * 2.0, seed)) * 2.0);
    float lip = (1.0 - smoothstep(1.0, 1.0 + 0.9 * petals + 0.15, rh)) * step(1.0, rh);
    // Note: PENETRATE: aux −1 = a cold mechanical tear (no vapour, no combustion): no soot.
    float soot = aux < -0.5 ? 0.0 : (1.0 - smoothstep(0.5, 1.0, length(qq) + 0.25 * fbm2(qq * 4.0 + seed, 3))) * 0.8;
    if (uPass == 0) { res.rgb = vec3(1.0 - soot * (1.0 - lip)); keep = soot > 0.01; }
    else {
      if (rh < 1.0) { res = vec4(vec3(0.004), 1.0); keep = true; }
      else if (lip > 0.01) {
        vec3 rd = normalize(t * qq.x + b * qq.y + 1e-5);
        Surface s = surfaceDefault(); s.albedo = vec3(0.55, 0.56, 0.58); s.normal = normalize(n * 0.4 + rd * (petals - 0.3)); s.rough = 0.3; s.metal = 1.0;
        float edge = 1.0 - smoothstep(0.0, 0.15, rh - 1.0);
        sS = s; sOn = true; sAdd = vec3(0.9, 0.8, 0.7) * edge * 0.25 * (ambientHemi(zone, n, wpos) + zoneLightColor(zone) * 0.2); sMul = lip; sA = lip;
      }
    }
  } else if (kind == 3) {
    // Note: scorch: soot deposit (multiplicative), temper tint ring on metal for heat marks.
    float sn = fbm2(q / R * 3.0 + seed * 7.0, 4);
    float soot = (1.0 - smoothstep(0.35, 1.0, r + 0.35 * sn)) * (0.55 + 0.4 * level);
    if (uPass == 0) { res.rgb = vec3(1.0 - soot); keep = soot > 0.01; }
    else {
      float ring = smoothstep(0.6, 0.8, r + 0.2 * sn) * (1.0 - smoothstep(0.8, 1.0, r + 0.2 * sn)) * aux;
      if (ring > 0.01) { vec3 tc = mix(vec3(0.75, 0.55, 0.2), vec3(0.2, 0.3, 0.7), smoothstep(0.65, 0.85, r)); res = vec4(tc * ambientHemi(zone, n, wpos) * ring * 0.25, ring * 0.15); keep = true; }
    }
  } else if (kind == 4) {
    // Note: frost: crystalline rime growing outward from the cold source, sparkling in light.
    float sn = fbm2(q / R * 4.0 + seed * 3.0, 4);
    float grow = clamp(level, 0.05, 1.0);
    float cov = 1.0 - smoothstep(grow * 0.75, grow, r + 0.25 * sn);
    float feather = smoothstep(0.2, 0.6, vnoise2(q * 60.0 + seed));
    cov *= mix(0.65, 1.0, feather);
    if (uPass == 1 && cov > 0.01) {
      Surface s = surfaceDefault(); s.albedo = vec3(0.86, 0.9, 0.95); s.normal = normalize(n + 0.15 * vec3(hash22(floor(q * 300.0)) - 0.5, 0.0)); s.rough = 0.55;
      float sp = step(0.985, hash12(floor(q * 400.0))) * max(dot(reflect(-V, n), L), 0.0);
      sS = s; sOn = true; sAdd = sp * (zoneLightColor(zone) + lampColor() * lampLevel()) * 2.0; sMul = cov; sA = cov;
    }
  } else if (kind == 5) {
    // Note: spill: wet darkening under a glossy film that reflects the surroundings; tint by medium.
    float sn = fbm2(q / R * 2.5 + seed * 5.0, 3);
    float cov = 1.0 - smoothstep(0.6 * max(level, 0.2), 0.95 * max(level, 0.2) + 0.05, r + 0.3 * sn);
    float edge = smoothstep(0.0, 0.08, (0.95 * max(level, 0.2) - r - 0.3 * sn));
    vec3 tint = aux > 5.5 && aux < 6.5 ? vec3(0.12, 0.1, 0.06) : aux > 1.5 && aux < 2.5 ? vec3(0.75, 0.95, 0.8) : aux > 3.5 && aux < 4.5 ? vec3(0.8, 0.88, 1.0) : vec3(0.95, 0.97, 1.0);
    if (uPass == 0) { res.rgb = mix(vec3(1.0), vec3(0.55) * tint, cov); keep = cov > 0.01; }
    else if (cov > 0.01) {
      float ndv = max(dot(n, V), 0.0);
      float fr = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
      vec3 rf = envRadiance(reflect(-V, n), wpos, 0.04, zone);
      float gi = interiorMask(wpos, zone);
      rf = mix(rf, ambientHemi(zone, reflect(-V, n), wpos), gi * 0.7) + lampColor() * lampLevel() * 0.3 * gi;
      // Note: VAL-FLUIDS: a liquid film is a mirror: short screen-space march along the reflected ray picks up lamps, walls and equipment (env/ambient where it leaves the screen).
      vec3 rd = reflect(-V, n), camF = -vec3(uView[0][2], uView[1][2], uView[2][2]);
      float tt = 0.3;
      for (int i = LOOP_ZERO; i < 8; i++) {
        vec3 pr = wpos + rd * tt;
        vec4 cl = uViewProj * vec4(pr - uCamPos.xyz, 1.0);
        if (cl.w <= 0.0) break;
        vec2 uv = cl.xy / cl.w * 0.5 + 0.5;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
        float sz = depthToViewZ(textureLod(uSceneDepth, uv, 0.0).r), rz = dot(pr - uCamPos.xyz, camF);
        if (rz > sz + 0.02 && rz < sz + tt * 0.7 + 0.3) {
          float ew = 1.0 - smoothstep(0.75, 1.0, max(abs(uv.x * 2.0 - 1.0), abs(uv.y * 2.0 - 1.0)));
          rf = mix(rf, textureLod(uSceneColor, uv, 0.0).rgb, ew);
          break;
        }
        tt *= 1.8;
      }
      float a = cov * edge * clamp(fr * 1.4, 0.0, 1.0);
      res = vec4(rf * tint * a, a * 0.6); keep = true;
    }
  } else if (kind == 9 && aux > 0.5) {
    // Note: PENETRATE: crater field of aux spray impacts (crater diameter level·2R) scattered with the spray's Gaussian (σ = R/3, the 0.3 % beyond R left out); dark crushed centres, bright bare-metal rims; aux > 100: holes through the sheet (black voids).
    // Note: PENETRATE: aux > 200 = craters in garden soil (dark disturbed loam, no metal).
    bool soilF = aux > 199.5;
    float axF = soilF ? aux - 200.0 : aux;
    bool thru = axF > 99.5;
    float cr = max(level * R, 1e-4), cov = 0.0, dk = 0.0;
    int nC = int(min(thru ? axF - 100.0 : axF, 64.0) + 0.5);
    for (int i = LOOP_ZERO; i < nC; i++) {
      vec2 h = hash22(vec2(float(i) * 1.37 + 0.5, seed * 29.0 + 3.0));
      float rr = R / 3.0 * sqrt(-2.0 * log(max(h.x, 1e-4))), aa = h.y * TAU;
      if (rr > R) continue;
      float d = length(q - vec2(cos(aa), sin(aa)) * rr);
      cov = max(cov, 1.0 - smoothstep(cr * 0.85, cr, d));
      dk = max(dk, 1.0 - smoothstep(0.0, cr * 0.55, d));
    }
    if (thru) dk = cov;
    if (uPass == 0) { res.rgb = vec3(1.0 - (thru ? 1.0 : 0.55) * dk * cov); keep = cov > 0.01; }
    else if (thru) { if (cov > 0.01) { res = vec4(vec3(0.004), cov); keep = true; } }
    else { float rim = cov * (1.0 - dk); if (rim > 0.01) { Surface s = surfaceDefault(); s.albedo = soilF ? vec3(0.2, 0.15, 0.11) : vec3(0.78); s.rough = soilF ? 0.95 : 0.35; s.metal = soilF ? 0.0 : 0.8; s.normal = n; sS = s; sOn = true; sMul = rim; sMul2 = 0.7; sA = rim * 0.7; } }
  } else if (kind == 9 && aux < -1.5) {
    // Note: PENETRATE: crater in garden soil (aux −2: dark bowl in the inner 0.6, turned-out loam blanket to the edge) or a pit in a trunk (aux −3: pale fresh wood around a dark hole).
    bool wood = aux < -2.5;
    float edge = r + 0.05 * snoise2(vec2(atan(q.y, q.x) * 1.5, seed * 7.0));
    float bowl = 1.0 - smoothstep(0.5, 0.62, edge), blanket = (1.0 - smoothstep(0.62, 1.0, edge)) * (1.0 - bowl);
    if (uPass == 0) { res.rgb = vec3(1.0 - (wood ? 0.7 : 0.55) * bowl * (1.0 - 0.6 * r)); keep = bowl > 0.01; }
    else if (blanket > 0.01 || (!wood && bowl > 0.01)) { Surface s = surfaceDefault(); s.albedo = wood ? vec3(0.62, 0.5, 0.34) : mix(vec3(0.24, 0.18, 0.13), vec3(0.1, 0.075, 0.06), bowl) * (0.8 + 0.4 * vnoise2(q * 12.0 + seed)); s.rough = 0.95; s.metal = 0.0; s.normal = n; float a = wood ? blanket * 0.8 : max(blanket * 0.75, bowl * 0.9); sS = s; sOn = true; sMul = a; sA = a; }
  } else if (kind == 9) {
    // Note: pit/chip: small star of bare material with a dark centre.
    float ang = atan(q.y, q.x);
    float star = 0.45 + 0.35 * abs(sin(ang * 3.0 + seed * 9.0)) * hash12(vec2(floor((ang + 3.2) * 1.9), seed));
    float cov = 1.0 - smoothstep(star * 0.8, star, r);
    if (uPass == 0) { res.rgb = vec3(1.0 - 0.5 * (1.0 - smoothstep(0.0, 0.2, r)) * cov); keep = cov > 0.01; }
    else if (cov > 0.01) { Surface s = surfaceDefault(); s.albedo = vec3(0.8); s.rough = 0.4; s.metal = 0.5; s.normal = n; sS = s; sOn = true; sMul = cov; sMul2 = 0.6; sA = cov * 0.6; }
  } else if (kind == 10) {
    // Note: floor debris as projected pieces on the visible floor (robust to deck faceting): aux 0 glass crumbs, 1 metal fragment, 2 composite, 3 insulation; per-piece tilt, contact shadow.
    int mat = int(aux + 0.5);
    float pc = 0.0, edge = 0.0; vec2 pid = vec2(0.0);
    if (mat == 0 || mat == 3) {
      float cell = mat == 0 ? max(0.012, R * 0.16) : max(0.03, R * 0.3);
      vec2 g = q / cell, gi = floor(g), gf = fract(g);
      float d1 = 8.0, d2 = 8.0;
      for (int y = LOOP_ZERO - 1; y <= 1; y++) for (int x = LOOP_ZERO - 1; x <= 1; x++) {
        vec2 o = vec2(float(x), float(y)), h = hash22(gi + o + seed * 17.0);
        float d = length(o + h - gf);
        if (d < d1) { d2 = d1; d1 = d; pid = gi + o; } else if (d < d2) d2 = d;
      }
      edge = (d2 - d1) * 0.5 * cell;
      float dens = mat == 0 ? 0.6 : 0.4;
      float keep = step(hash12(pid + seed * 3.1), dens * (1.0 - smoothstep(0.35, 1.0, length((pid + 0.5) * cell / R))));
      pc = keep * smoothstep(cell * 0.1, cell * 0.1 + fw, edge);
    } else {
      float ang = atan(q.y, q.x);
      float rr = 0.62 + 0.22 * snoise2(vec2(ang * 1.6, seed * 9.0)) + 0.1 * snoise2(vec2(ang * 5.0, seed * 3.0));
      edge = (rr - r) * R;
      pc = smoothstep(0.0, fw, edge);
      pid = vec2(seed * 7.0, 1.0);
    }
    vec2 tl = hash22(pid * 1.37 + seed * 5.0) - 0.5;
    vec3 pn = normalize(n + (t * tl.x + b * tl.y) * (mat == 1 ? 0.9 : 0.7));
    if (uPass == 0) {
      // Note: contact shadow just outside each piece.
      float sh = (1.0 - pc) * (1.0 - smoothstep(0.0, (mat == 1 ? 0.03 : 0.006), -edge)) * step(-0.05, -edge) * (mat == 0 && edge < 0.0 ? 0.0 : 1.0);
      if (mat != 0 && sh > 0.01) { res.rgb = vec3(1.0 - 0.45 * sh); keep = true; }
    } else if (pc > 0.01) {
      vec3 Lz = zoneLightDir(zone, wpos);
      if (mat == 0) {
        float fr = 0.04 + 0.96 * pow(1.0 - max(dot(pn, V), 0.0), 5.0);
        float gl = pow(max(dot(reflect(-V, pn), Lz), 0.0), 60.0);
        vec3 c = envRadiance(reflect(-V, pn), wpos, 0.05, zone) * fr + zoneLightColor(zone) * gl * 4.0 + (ambientHemi(zone, pn, wpos) * 0.5 + lampColor() * lampLevel() * 0.4) * vec3(0.75, 0.88, 0.86) * (0.35 + 0.65 * smoothstep(0.0, 0.004, edge));
        float a = pc * clamp(0.35 + fr + gl, 0.0, 1.0);
        res = vec4(c * a, a); keep = true;
      } else {
        Surface s = surfaceDefault();
        s.albedo = mat == 1 ? vec3(0.5 + 0.12 * tl.x, 0.51, 0.53) : mat == 2 ? vec3(0.34, 0.36, 0.38) : vec3(0.8, 0.64, 0.32);
        s.normal = pn; s.rough = mat == 1 ? 0.35 : 0.8; s.metal = mat == 1 ? 0.9 : 0.0;
        // Note: bright torn rim on metal pieces.
        sS = s; sOn = true; sAdd = mat == 1 ? vec3(0.6) * (1.0 - smoothstep(0.0, 0.006, edge)) * (ambientHemi(zone, n, wpos) * 0.5 + lampColor() * lampLevel() * 0.3) : vec3(0.0); sMul = pc; sA = pc;
      }
    }
  } else if (kind == 6 && uPass == 2 && aux > 1.5) {
    // Note: VAL-THERMAL: aux 2 thermal crazing of a polymer ply (fine network, bright mainly toward the specular direction), aux 3 cracks born at the cold frame edge (hot centre), aux 4 quench network of a chilled spot.
    int ga = int(aux + 0.5);
    vec2 qn = q / hs;
    float edgeFade = 1.0 - smoothstep(0.97, 1.0, max(abs(qn.x), abs(qn.y)));
    float spec = pow(max(dot(reflect(-V, n), zoneLightDir(zone, wpos)), 0.0), 4.0);
    float a = 0.0;
    if (ga == 2) {
      float d = min(dmg_vedge(q, 0.011, seed), dmg_vedge(q + 0.37, 0.027, seed + 3.0));
      float pmask = smoothstep(0.25, 0.75, vnoise2(q * 1.1 + seed * 5.0) * 0.7 + 0.3 + 0.4 * level - 0.2);
      // Note: crazed PMMA scatters light (haze ≈ 5–17 % by ASTM D1003 for heavy crazing); the network glints toward the specular direction.
      // Note: the pane edge in its frame stays cooler, so crazing fades out before the frame (irregular boundary).
      float vig = 1.0 - smoothstep(0.6, 0.95, max(abs(qn.x), abs(qn.y)) + 0.15 * (vnoise2(q * 2.3 + seed * 3.0) - 0.5));
      a = max(dmg_line(d, 0.0004, fw) * (0.35 + 0.65 * level) * pmask * (0.4 + 1.2 * spec), (0.05 + 0.12 * level) * (0.6 + 0.4 * pmask)) * vig;
    } else if (ga == 3) {
      float dmin = 1e3;
      for (int i = LOOP_ZERO; i < 3; i++) {
        float fi = float(i);
        float h1 = hash12(vec2(fi + 1.0, seed * 9.1)), h2 = hash12(vec2(fi + 5.0, seed * 3.7));
        float sd = floor(h1 * 4.0);
        vec2 p = sd < 0.5 ? qn : sd < 1.5 ? vec2(-qn.x, qn.y) : sd < 2.5 ? vec2(qn.y, qn.x) : vec2(-qn.y, qn.x);
        float u = (p.x + 1.0) * 0.5;
        float len = (0.3 + 0.5 * h2) * (0.6 + 0.8 * level);
        float cv = (h2 - 0.5) * 1.1 + 0.5 * u * u * (h1 - 0.5) + (0.03 * snoise2(vec2(u * 3.0, fi * 3.1 + seed * 11.0)) + 0.01 * snoise2(vec2(u * 14.0, fi * 5.3 + seed * 7.0))) * smoothstep(0.0, 0.12, u);
        float on = step(fi, 0.5 + 2.0 * level) * step(u, len);
        dmin = on > 0.5 ? min(dmin, abs(p.y - cv) * (sd < 1.5 ? hs.y : hs.x)) : dmin;
      }
      a = dmg_line(dmin, 0.0012, fw) * edgeFade * 0.85;
    } else {
      float d = dmg_vedge(q, 0.05 + 0.04 * seed, seed);
      a = dmg_line(d, 0.0011, fw) * (1.0 - smoothstep(0.45, 0.9, length(qn) + 0.25 * vnoise2(q * 3.0 + seed))) * 0.8;
    }
    if (a > 0.004) {
      vec3 lit = ambientHemi(zone, n, wpos) * 1.1 + zoneLightColor(zone) * (0.35 + 0.8 * spec * spec) + lampColor() * lampLevel() * 0.5;
      vec3 c = applyFog(lit * vec3(0.92, 0.97, 1.0), wpos, zone);
      a = min(a, 0.9);
      res = vec4(c * a, a); keep = true;
    }
  } else if (kind == 6 && uPass == 2) {
    // Note: glass crack: impact web (aux 0) or fully crazed laminate (aux 1); fractures scatter light, so lines stay at least ~1 px wide and bright (crushed white core at the impact).
    // Note: VAL-GLASS: aux −1 = hypervelocity chip: conchoidal spall disc (~0.6 R, rippled, frosted) around a crushed pit, short radial cracks to R.
    bool chip = aux < -0.5;
    float d = chip ? dmg_web(q, R, seed, 0.15) : aux > 0.5 ? dmg_vedge(q, 0.035 + 0.02 * seed, seed) : dmg_web(q, R, seed, level);
    float w = aux > 0.5 && !chip ? 0.0012 : 0.0016 + 0.0012 * level;
    float cov = max(dmg_line(d, w, fw), 0.55 * (1.0 - smoothstep(0.5 * fw, 1.5 * fw, d)));
    float fade = chip ? 1.0 - smoothstep(0.75, 1.0, r) : aux > 0.5 ? 1.0 - smoothstep(0.96, 1.0, max(abs(q.x / hs.x), abs(q.y / hs.y))) : 1.0 - smoothstep(0.8, 1.0, r);
    float core = aux > 0.5 && !chip ? 0.0 : (1.0 - smoothstep(chip ? 0.08 : 0.03, chip ? 0.16 : 0.09, rm / R)) * (0.6 + 0.35 * vnoise2(q * 90.0 + seed * 7.0));
    float haze = chip ? 0.0 : aux > 0.5 ? 0.12 : 0.18 * (1.0 - smoothstep(0.0, 0.35, rm / R));
    if (chip) {
      float ang = atan(q.y, q.x);
      float edge = 0.58 + 0.1 * snoise2(vec2(ang * 3.0, seed * 9.0)) + 0.05 * snoise2(vec2(ang * 9.0, seed * 4.0));
      float disc = (1.0 - smoothstep(edge - max(0.05, fw / R), edge, rm / R)) * (0.3 + 0.2 * sin(rm / R * 38.0 + seed * 6.0));
      haze = max(disc, 0.9 * (1.0 - smoothstep(edge - 0.02, edge + max(0.02, fw / R), rm / R)) * smoothstep(edge - 0.08, edge - 0.02, rm / R));
    }
    cov = max(max(cov * fade, core), haze);
    // Note: VAL-GLASS: age ≥ 2^20 packs the distances to the cell edges (+t, −t, +b, −b in R/31): cracks stop at the muntins.
    if (age > 1048575.5) {
      float e = age - 1048576.0;
      float eb1 = mod(e, 32.0); e = floor(e / 32.0);
      float eb0 = mod(e, 32.0); e = floor(e / 32.0);
      float et1 = mod(e, 32.0); float et0 = floor(e / 32.0);
      vec2 qe = q / R * 31.0;
      if (qe.x > et0 || -qe.x > et1 || qe.y > eb0 || -qe.y > eb1) cov = 0.0;
    }
    if (cov > 0.004) {
      vec3 lit = ambientHemi(zone, n, wpos) * 1.1 + zoneLightColor(zone) * (0.35 + 0.8 * pow(max(dot(reflect(-V, n), zoneLightDir(zone, wpos)), 0.0), 8.0)) + lampColor() * lampLevel() * 0.5;
      vec3 c = lit * vec3(0.92, 0.97, 1.0);
      float a = cov * (aux > 0.5 ? 0.6 : 0.9);
      c = applyFog(c, wpos, zone);
      res = vec4(c * a, a); keep = true;
    }
  } else if (kind == 7 && uPass == 2) {
    // Note: open glass cell (aux 1 rect, 2 round): the scene behind shows through (scene copy has no glass); crazed remnants cling to the rim. Aux 3 = gantry cap plate, 4 = patch-kit film.
    vec2 qn = q / hs;
    int ak = int(aux + 0.5);
    vec2 e = abs(qn) - vec2(1.0 - 0.06);
    float sdr = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0);
    if (ak == 3) {
      if (sdr < 0.02) {
        vec2 bp = fract(qn * 3.0 + 0.5) - 0.5;
        float bolt = step(0.8, max(abs(qn.x), abs(qn.y))) * (1.0 - smoothstep(0.08, 0.12, length(bp)));
        Surface s = surfaceDefault(); s.albedo = vec3(0.5, 0.52, 0.54) * (0.9 + 0.1 * vnoise2(q * 3.0 + seed * 5.0)) * (1.0 - 0.35 * bolt); s.normal = n; s.rough = 0.45; s.metal = 0.7;
        sS = s; sOn = true; sAdd = lampColor() * lampLevel() * 0.08; sFog = true; sA = 1.0;
      }
    } else if (ak == 4) {
      float rr = length(qn);
      if (rr < 0.95) {
        float edge = smoothstep(0.8, 0.95, rr);
        vec3 lit = ambientHemi(zone, n, wpos) * 0.7 + zoneLightColor(zone) * 0.3 + lampColor() * lampLevel() * 0.3;
        float a = 0.45 + 0.4 * edge;
        res = vec4(applyFog(lit * mix(vec3(0.95, 0.75, 0.35), vec3(0.35, 0.3, 0.25), edge), wpos, zone) * a, a); keep = true;
      }
    } else {
      float sd = ak == 1 ? sdr : length(qn) - 0.9;
      float ang = atan(qn.y, qn.x);
      float jag = 0.07 + 0.09 * (0.5 + 0.5 * snoise2(vec2(ang * 4.0, seed * 5.0))) + 0.05 * snoise2(vec2(ang * 17.0, seed * 3.0));
      float rim = sd + jag;
      if (rim < 0.0) {
        if (ak >= 1) { res = vec4(textureLod(uSceneColor, gl_FragCoord.xy * uResolution.zw, 0.0).rgb, 1.0); keep = true; }
      } else if (sd < 0.02) {
        float d = dmg_vedge(q, ak == 2 ? max(0.004, R * 0.15) : 0.03, seed);
        float cov = 0.5 + 0.5 * dmg_line(d, 0.0012, fw);
        vec3 lit = ambientHemi(zone, n, wpos) * 0.8 + zoneLightColor(zone) * 0.25 + lampColor() * lampLevel() * 0.3;
        float a = cov * 0.7;
        res = vec4(applyFog(lit * vec3(0.9, 0.96, 1.0), wpos, zone) * a, a); keep = true;
      }
    }
  }
  if (sOn) {
    vec3 c = shade(sS, wpos, V, zone) + sAdd;
    if (sFog) c = applyFog(c, wpos, zone);
    res = vec4(c * sMul * sMul2, sA); keep = true;
  }
  if (!keep) discard;
  if (uPass == 1) res.rgb = applyFog(res.rgb / max(res.a, 1e-4), wpos, zone) * res.a;
  if (uPass == 0) {
    // Note: multiplicative pass fades with fog so distant marks do not punch dark holes into the haze.
    float fogK = length(wpos - uCamPos.xyz) * uFog.w;
    res.rgb = mix(res.rgb, vec3(1.0), clamp(1.0 - exp(-fogK), 0.0, 1.0));
  }
  outColor = res;
  writeDepth();
}`;

  const PART_VS = `
#include DEPTH_VS
layout(location = 0) in vec2 aCorner;
layout(location = 8) in vec4 aPS;
layout(location = 9) in vec4 aVK;
layout(location = 10) in vec4 aAR;
out vec2 vC;
out vec3 vWorld;
out float vViewZ;
flat out vec4 vK;
flat out vec3 vNrm;
void main() {
  int kind = int(aVK.w + 0.5);
  vec3 camR = vec3(uView[0][0], uView[1][0], uView[2][0]);
  vec3 camU = vec3(uView[0][1], uView[1][1], uView[2][1]);
  vec3 camF = -vec3(uView[0][2], uView[1][2], uView[2][2]);
  float size = aPS.w;
  vec3 c = aPS.xyz;
  vec3 u, v;
  vec3 nrm = -camF;
  float spd = length(aVK.xyz);
  if ((kind == 2 || kind == 4) && spd > 0.3) {
    vec3 dir = aVK.xyz / spd;
    vec3 side = normalize(cross(dir, normalize(uCamPos.xyz - c)) + 1e-5);
    float len = size + spd * (kind == 2 ? 0.025 : 0.012);
    u = side * size; v = dir * len;
    c -= dir * len * 0.5;
  } else if (kind == 0 || kind == 1) {
    float s = aAR.z * TAU, rt = aAR.y;
    nrm = normalize(vec3(sin(rt) * cos(s), cos(rt), sin(rt) * sin(s)));
    if (aAR.w > 7.5) nrm = normalize(mix(upAt(c), nrm, 0.25));
    vec3 a = abs(nrm.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    u = normalize(cross(nrm, a)) * size; v = cross(nrm, u);
  } else {
    float rt = aAR.y + aAR.z * 6.0;
    float cs = cos(rt), sn = sin(rt);
    u = (camR * cs + camU * sn) * size; v = (-camR * sn + camU * cs) * size;
  }
  // Note: VAL-FLUIDS: drops carry their aeration (0 clear … 1 white water) in the rotation slot; the FS reads it from vNrm.x.
  if (kind == 4) nrm = vec3(aAR.y, 0.0, 0.0);
  vec3 wp = c + u * aCorner.x + v * aCorner.y;
  vWorld = wp;
  vC = aCorner;
  vK = vec4(aVK.w, aAR.x, aAR.z, mod(aAR.w, 8.0));
  vNrm = nrm;
  vViewZ = dot(wp - uCamPos.xyz, camF);
  gl_Position = toClip(wp - uCamPos.xyz);
}`;
  const PART_FS = `
#include DEPTH_FS
#include LIGHTING
uniform sampler2D uSceneDepth;
in vec2 vC;
in vec3 vWorld;
in float vViewZ;
flat in vec4 vK;
flat in vec3 vNrm;
out vec4 outColor;
void main() {
  int kind = int(vK.x + 0.5);
  float alpha = vK.y, seed = vK.z;
  int zone = int(vK.w + 0.5);
  vec2 c = vC;
  vec3 V = normalize(uCamPos.xyz - vWorld);
  vec4 res = vec4(0.0);
  if (kind == 0) {
    // Note: glass shard: irregular triangle, mostly clear, bright glint when it catches a light.
    vec2 p0 = vec2(-1.0, -0.8 + 0.4 * seed), p1 = vec2(1.0, -1.0 + 0.6 * fract(seed * 7.0)), p2 = vec2(-0.2 + 0.8 * fract(seed * 13.0), 1.0);
    vec3 e = vec3((p1.x - p0.x) * (c.y - p0.y) - (p1.y - p0.y) * (c.x - p0.x), (p2.x - p1.x) * (c.y - p1.y) - (p2.y - p1.y) * (c.x - p1.x), (p0.x - p2.x) * (c.y - p2.y) - (p0.y - p2.y) * (c.x - p2.x));
    if (!(all(greaterThanEqual(e, vec3(0.0))) || all(lessThanEqual(e, vec3(0.0))))) discard;
    vec3 n = dot(vNrm, V) < 0.0 ? -vNrm : vNrm;
    vec3 L = zoneLightDir(zone, vWorld);
    float gl = pow(max(dot(reflect(-V, n), L), 0.0), 40.0);
    float fr = 0.04 + 0.96 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
    vec3 col = envRadiance(reflect(-V, n), vWorld, 0.05, zone) * fr + zoneLightColor(zone) * gl * 3.0 + ambientHemi(zone, n, vWorld) * 0.12 + lampColor() * lampLevel() * gl;
    float a = clamp(0.18 + fr + gl, 0.0, 1.0) * alpha;
    res = vec4(col * alpha, a);
  } else if (kind == 1) {
    // Note: metal fragment: jagged dark plate lit by the zone light.
    float ang = atan(c.y, c.x);
    float rr = 0.65 + 0.3 * hash12(vec2(floor((ang + 3.2) * 1.3), seed * 50.0));
    if (length(c) > rr) discard;
    vec3 n = dot(vNrm, V) < 0.0 ? -vNrm : vNrm;
    Surface s = surfaceDefault(); s.albedo = vec3(0.35 + 0.3 * seed); s.normal = n; s.rough = 0.45; s.metal = 0.8;
    res = vec4(shade(s, vWorld, V, zone) * alpha, alpha);
  } else if (kind == 2) {
    // Note: spark: incandescent streak (additive: alpha 0).
    float r2 = c.x * c.x;
    float a = (1.0 - r2) * (1.0 - smoothstep(0.6, 1.0, abs(c.y)));
    if (a <= 0.0) discard;
    vec3 hot = mix(vec3(6.0, 2.6, 0.7), vec3(8.0, 6.5, 4.0), smoothstep(0.7, 1.4, alpha));
    res = vec4(hot * a * min(alpha, 1.5), 0.0);
  } else if (kind == 3 || kind == 6) {
    // Note: vapour/fog puff: soft disc lit by ambient and zone light, faded against scene depth.
    float r2 = dot(c, c);
    if (r2 >= 1.0) discard;
    float a = alpha * (1.0 - r2) * (1.0 - r2) * (0.75 + 0.25 * vnoise2(c * 2.5 + seed * 30.0));
    float sceneZ = depthToViewZ(textureLod(uSceneDepth, gl_FragCoord.xy * uResolution.zw, 0.0).r);
    a *= clamp((sceneZ - vViewZ) / 0.6, 0.0, 1.0);
    if (a < 0.002) discard;
    vec3 lit = ambientHemi(zone, V, vWorld) * 0.9 + zoneLightColor(zone) * 0.35 + lampColor() * lampLevel() * 0.35;
    vec3 col = lit * (kind == 6 ? vec3(0.7, 0.66, 0.6) : vec3(0.93, 0.96, 1.0));
    res = vec4(applyFog(col, vWorld, zone) * a, a);
  } else if (kind == 4) {
    // Note: liquid drop / jet segment (VAL-FLUIDS): clear liquid seen by its specular highlight line and a faint body, soft at both ends.
    float ax = abs(c.x), ay = abs(c.y);
    if (ax >= 1.0 || ay >= 1.0) discard;
    float body = (1.0 - ax * ax) * (1.0 - ay * ay * ay * ay);
    float hl = exp(-(c.x - 0.35) * (c.x - 0.35) * 25.0);
    vec3 amb = ambientHemi(zone, V, vWorld);
    vec3 col = amb * 0.22 + zoneLightColor(zone) * 0.1 + lampColor() * lampLevel() * 0.12 + (amb * 0.5 + zoneLightColor(zone) * 0.45 + lampColor() * lampLevel() * 0.4) * hl;
    float aer = clamp(vNrm.x, 0.0, 1.0);
    col = mix(col, amb * 0.75 + zoneLightColor(zone) * 0.3 + lampColor() * lampLevel() * 0.35 + col * 0.3 * hl, aer);
    float a = alpha * body * mix(0.3 + 0.45 * hl, 0.8, aer);
    res = vec4(col * a, a);
  } else {
    // Note: ice crystal glint.
    float r2 = dot(c, c);
    if (r2 >= 1.0) discard;
    float tw = 0.5 + 0.5 * sin(timeSec() * 25.0 + seed * 60.0);
    vec3 col = (zoneLightColor(zone) + ambientHemi(zone, V, vWorld) + lampColor() * lampLevel()) * tw * (1.0 - r2);
    res = vec4(col, 0.0);
  }
  outColor = res;
  writeDepth();
}`;

  function makeInstVao(buf, floats, vbo = quadVbo, comps = 2) {
    return H.gl.vao((g) => {
      g.bindBuffer(g.ARRAY_BUFFER, vbo);
      g.enableVertexAttribArray(0); g.vertexAttribPointer(0, comps, g.FLOAT, false, comps * 4, 0);
      g.bindBuffer(g.ARRAY_BUFFER, buf);
      const n = floats / 4;
      for (let k = 0; k < n; k++) { g.enableVertexAttribArray(8 + k); g.vertexAttribPointer(8 + k, 4, g.FLOAT, false, floats * 4, k * 16); g.vertexAttribDivisor(8 + k, 1); }
    });
  }
  function initGL() {
    gl = H.gl.ctx;
    // Note: SHADER-FIX: one decal program per pass, all submitted after the first frame; draws wait for .ready and never block a frame.
    decProgs = ['mul', 'lit', 'glass'].map((k, pass) => H.gl.lateProgram('ops-dmgfx-decal-' + k, DEC_VS, DEC_FS, { DMG_PASS: pass }));
    partProg = H.gl.lateProgram('ops-dmgfx-part', PART_VS, PART_FS);
    quadVbo = H.gl.buffer(new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]));
    quad3Vbo = H.gl.buffer(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]));
    // Note: unit cube, outward counter-clockwise faces (the deferred pass culls front faces).
    const cv = [], F = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]]];
    for (const [N, u, v] of F) { const c = (a, b) => [N[0] + u[0] * a + v[0] * b, N[1] + u[1] * a + v[1] * b, N[2] + u[2] * a + v[2] * b]; for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) cv.push(...c(a, b)); }
    cubeVbo = H.gl.buffer(new Float32Array(cv));
    decBuf = H.gl.buffer(decArr.byteLength, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
    gdecBuf = H.gl.buffer(gdecArr.byteLength, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
    partBuf = H.gl.buffer(partArr.byteLength, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
    decVao = makeInstVao(decBuf, DEC_F, cubeVbo, 3);
    gdecVao = makeInstVao(gdecBuf, DEC_F, quad3Vbo, 3);
    partVao = makeInstVao(partBuf, PART_F);
  }
  function uploadDecals() {
    const s1 = sigOf(S.marks), s2 = sigOf(S.glass);
    if (s1 !== S.markSig) { S.markSig = s1; decN = packDecals(S.marks, decArr); if (decN) H.gl.updateBuffer(decBuf, decArr.subarray(0, decN * DEC_F)); }
    if (s2 !== S.glassSig) { S.glassSig = s2; gdecN = packDecals(S.glass, gdecArr); if (gdecN) H.gl.updateBuffer(gdecBuf, gdecArr.subarray(0, gdecN * DEC_F)); }
  }

  // ------------------------------------------------------------ floor debris (instanced standard meshes) and collision
  const DEB_KINDS = ['glass', 'metal', 'composite', 'insulation', 'shell'];
  const debMesh = {}, debItem = {}, debData = {}, debN = {};
  function buildDebrisBase(kind, zone) {
    const mb = new H.MeshBuilder(512);
    mb.setZone(zone);
    const R = (i) => hf(hstr(kind), i);
    if (kind === 'glass') {
      // Note: a scatter of flat irregular crumbs (unit radius ~0.5); laminate and tempered glass break into small pieces.
      mb.setColor([0.78, 0.86, 0.85], 0.06).setMat(0, 0, 0, zone);
      for (let i = 0; i < 14; i++) {
        const cx = (R(i * 5) - 0.5) * 0.9, cz = (R(i * 5 + 1) - 0.5) * 0.9, s = 0.04 + 0.1 * R(i * 5 + 2), a = R(i * 5 + 3) * TAU, h = 0.004 + 0.01 * R(i * 5 + 4);
        const p = (k) => [cx + Math.cos(a + k * 2.2) * s * (0.7 + 0.5 * R(i * 9 + k)), h, cz + Math.sin(a + k * 2.2) * s * (0.7 + 0.5 * R(i * 11 + k))];
        const A = p(0), B = p(1), Cc = p(2);
        mb.tri(A, Cc, B);
      }
    } else if (kind === 'metal') {
      mb.setColor([0.52, 0.54, 0.56], 0.4).setMat(0.85, 0, 2, zone);
      const pts = [];
      for (let k = 0; k < 7; k++) { const a = k / 7 * TAU, r = 0.3 + 0.2 * R(k); pts.push([Math.cos(a) * r, 0.03 + 0.05 * Math.sin(a * 2 + 1) * R(k + 20), Math.sin(a) * r * 0.6]); }
      for (let k = 0; k < 7; k++) { mb.tri([0, 0.08, 0], pts[(k + 1) % 7], pts[k]); mb.tri([0, 0.07, 0], pts[k], pts[(k + 1) % 7]); }
    } else if (kind === 'shell') {
      // Note: VAL-BLAST: torn vessel shell piece: a curled stainless plate (unit ~1 m across) lying on its edge, bright where the jacket paint is gone.
      mb.setColor([0.74, 0.75, 0.77], 0.35).setMat(0.6, 0, 2, zone);
      const n = 8, arc = 1.9, rc = 0.55, H0 = 0.38;
      for (let k = 0; k < n; k++) {
        const a0 = -arc / 2 + (k / n) * arc, a1 = -arc / 2 + ((k + 1) / n) * arc;
        const e0 = H0 * (0.55 + 0.45 * R(k)), e1 = H0 * (0.55 + 0.45 * R(k + 1));
        const P = (a, y, r) => [Math.sin(a) * r, y, Math.cos(a) * r - rc * 0.6];
        const b0 = P(a0, 0.01, rc), b1 = P(a1, 0.01, rc), t0 = P(a0, e0, rc * 0.92), t1 = P(a1, e1, rc * 0.92);
        mb.tri(b0, b1, t1); mb.tri(b0, t1, t0); mb.tri(b0, t1, b1); mb.tri(b0, t0, t1);
      }
    } else if (kind === 'insulation') {
      mb.setColor([0.78, 0.62, 0.3], 0.3).setMat(0.9, 0, 0, zone);
      for (let i = 0; i < 6; i++) { const cx = (R(i * 3) - 0.5) * 0.6, cz = (R(i * 3 + 1) - 0.5) * 0.6, s = 0.08 + 0.1 * R(i * 3 + 2); mb.tri([cx - s, 0.02, cz], [cx, 0.06 + s * 0.5, cz - s], [cx + s, 0.01, cz + s * 0.3]); mb.tri([cx - s, 0.02, cz], [cx + s, 0.01, cz + s * 0.3], [cx, 0.06 + s * 0.5, cz - s]); }
    } else {
      mb.setColor([0.36, 0.38, 0.4], 0.8).setMat(0.1, 0, 0, zone);
      mb.box([0, 0.12, 0], [0.32, 0.12, 0.2]);
    }
    return mb.upload();
  }
  // Note: 92 debris kinds glass-shard / glass-dice / metal-fragment map onto the four crumb meshes.
  function debKind(k) { k = String(k || ''); if (DEB_KINDS.includes(k)) return k; if (/glass/.test(k)) return 'glass'; if (/shell/.test(k)) return 'shell'; if (/metal|frag|shrap/.test(k)) return 'metal'; if (/insul|foam|mli/.test(k)) return 'insulation'; return 'composite'; }
  function inRoom(p) { const A = H.ops && H.ops.atmo; if (!A || typeof A.compartmentAt !== 'function') return false; const c = safe(() => A.compartmentAt(p), null); return typeof c === 'string' && c.indexOf('atm.room.') === 0; }
  function debrisKey(kind, zone) { return kind + ':' + zone; }
  function ensureDebris(kind, zone) {
    const key = debrisKey(kind, zone);
    if (debMesh[key]) return key;
    const base = buildDebrisBase(kind, zone);
    debData[key] = new Float32Array(MAX_DEBRIS * 7);
    debMesh[key] = H.mat.instanced(base, debData[key], 0);
    debN[key] = 0;
    const ref = { key };
    debItem[key] = H.render.addDynamic({ mesh: debMesh[key], castShadow: kind !== 'glass', getModel: () => (debN[ref.key] > 0 ? H.gl.IDENTITY : null) });
    return key;
  }
  // Note: instances per debris row; a glass row becomes a scatter of crumb clusters, other kinds one scaled piece each (n pieces when given).
  function rebuildDebris() {
    const sig = S.debris.map((d) => (d.key !== undefined ? d.key : d.id) + ':' + (num(d.size, 0.2) * 100 | 0) + ':' + (d.kind || '')).join('|');
    if (sig === S.debrisSig) return false;
    S.debrisSig = sig;
    for (const k in debN) debN[k] = 0;
    for (let i = 0; i < S.debris.length; i++) {
      const d = S.debris[i];
      const kind = debKind(d.form || d.kind);
      if (num(d.h, num(d.size, 0.2) * 0.45) < 0.3 || kind === 'glass') continue;
      const zone = zoneOf(d.pos);
      const key = ensureDebris(kind, zone);
      const arr = debData[key];
      const size = clamp(num(d.size, 0.2), 0.02, 4);
      const seed = hstr(d.key !== undefined ? d.key : (d.id || '') + ':' + i);
      const pieces = kind === 'glass' ? clamp(Math.round(size * size * 30), 1, 24) : clamp(num(d.n, 1), 1, 16);
      const spread = kind === 'glass' ? size * 0.8 : pieces > 1 ? size : 0;
      const up = upOf(d.pos), tt = tanOf(d.pos);
      for (let k = 0; k < pieces; k++) {
        if (debN[key] >= MAX_DEBRIS) break;
        const a = hf(seed, k * 4) * TAU, rr = spread * Math.sqrt(hf(seed, k * 4 + 1));
        const o = debN[key]++ * 7;
        const ds = Math.cos(a) * rr, dy = Math.sin(a) * rr;
        const p = [d.pos[0] + tt[0] * ds, d.pos[1] + dy, d.pos[2] + tt[2] * ds];
        // Note: pieces sit on the floor below their model position.
        const gr = zoneName(p) === 'exterior' ? null : groundRhoAt([p[0] - up[0] * 0.5, p[1], p[2] - up[2] * 0.5]);
        // Note: deck buildings stand on 0.02 m floor pads (30-ring) that the ground provider does not report.
        const pad = inRoom(p) ? 0.022 : 0;
        if (gr && gr < 1e8) { const rho = Math.hypot(p[0], p[2]) || 1; const s2 = (gr - 0.004 - pad) / rho; p[0] *= s2; p[2] *= s2; }
        arr[o] = p[0]; arr[o + 1] = p[1]; arr[o + 2] = p[2];
        arr[o + 3] = hf(seed, k * 4 + 2) * TAU;
        arr[o + 4] = kind === 'glass' ? clamp(size * 0.6, 0.1, 1.2) * (0.6 + 0.6 * hf(seed, k * 4 + 3)) : size * (pieces > 1 ? 0.5 + 0.5 * hf(seed, k * 4 + 3) : 1);
        arr[o + 5] = hf(seed, k * 4 + 3); arr[o + 6] = 0;
      }
    }
    for (const key in debMesh) { H.mat.updateInstances(debMesh[key], debData[key], debN[key]); if (debItem[key]) debItem[key].bounds = debMesh[key].bounds; }
    rebuildObstacles();
    return true;
  }
  // Note: debris pieces tall enough to trip on block the player (circle obstacles); glass crumbs and flat plates stay walkable (step over).
  let obstCount = 0;
  function rebuildObstacles() {
    if (!H.phys || !H.phys.addObstacles) return;
    const items = [];
    for (let i = 0; i < S.debris.length; i++) {
      const d = S.debris[i];
      const size = num(d.size, 0.2), h = num(d.h, debKind(d.kind) === 'glass' ? 0.03 : size * 0.45);
      if (h < 0.45) continue;
      const zn = zoneName(d.pos);
      if (zn !== 'ring' && zn !== 'garden') continue;
      let th = Math.atan2(d.pos[2], d.pos[0]); if (th < 0) th += TAU;
      const R0 = zn === 'ring' ? C.R_FLOOR : C.GARDEN_RHO0;
      const rho = Math.hypot(d.pos[0], d.pos[2]);
      items.push({ type: 'circle', s: th * R0, y: d.pos[1], r: Math.max(0.1, size * 0.5), hMax: h, rho0: zn === 'ring' ? Math.max(rho, C.R_FLOOR - 40) : undefined, tag: 'ops-dmgfx', zone: zn });
    }
    // Note: deck vessels block as circles (intact dewar full height, burst stub knee-high).
    for (const [, r] of VES) { let th = Math.atan2(r.base[2], r.base[0]); if (th < 0) th += TAU; items.push({ type: 'circle', s: th * C.R_FLOOR, y: r.base[1], r: r.rj, hMax: r.burst ? 0.9 : r.hj + 0.15, rho0: Math.max(Math.hypot(r.base[0], r.base[2]), C.R_FLOOR - 40), tag: 'ops-dmgfx', zone: 'ring' }); }
    const sig = items.map((o) => o.s.toFixed(2) + ',' + o.y.toFixed(2) + ',' + o.r.toFixed(2) + ',' + o.hMax.toFixed(2)).join('|');
    if (sig === S.obstSig) return;
    S.obstSig = sig;
    try { H.phys.removeObstacles('ring', 'ops-dmgfx'); H.phys.removeObstacles('garden', 'ops-dmgfx'); } catch (e) { /* Note: nothing registered yet. */ }
    obstCount = 0;
    const ring = items.filter((o) => o.zone === 'ring'), gard = items.filter((o) => o.zone === 'garden');
    if (ring.length) obstCount += H.phys.addObstacles('ring', ring) || 0;
    if (gard.length) obstCount += H.phys.addObstacles('garden', gard) || 0;
  }

  // ------------------------------------------------------------ damaged pipe runs
  // Note: 92 pipes have a model position (overhead run in their room) but no mesh; while a pipe shows damage its run is drawn there so the jet has a source (all pipes once 92 publishes pipe geometry).
  const pipeSeg = new Map(), pipeOn = new Set();
  function pipeGeoOf(id, pos) {
    const g = D() && has(D(), 'pipeGeo') ? safe(() => D().pipeGeo(id), null) : null;
    return { pos: g && vecOk(g.pos) ? g.pos : pos, axis: g && vecOk(g.axis) ? norm3(g.axis) : null, r: g && Number.isFinite(g.dMm) ? g.dMm / 2000 + 0.01 : 0.06, len: g && Number.isFinite(g.lenM) ? clamp(g.lenM, 2, 20) : 7 };
  }
  function ensurePipe(id, pos) {
    if (pipeSeg.has(id) || !H.MeshBuilder || !H.render || !frameOK) return;
    const G = pipeGeoOf(id, pos);
    const up = upOf(G.pos), t = G.axis || tanOf(G.pos), z = [up[1] * t[2] - up[2] * t[1], up[2] * t[0] - up[0] * t[2], up[0] * t[1] - up[1] * t[0]];
    const M = H.m4.fromBasis(H.m4.create(), up, t, z, G.pos);
    const mb = new H.MeshBuilder(512), zone = zoneOf(G.pos);
    mb.setZone(zone);
    mb.setColor([0.72, 0.74, 0.76], 0.45).setMat(0.7, 0, 2, zone);
    mb.cylinder(G.r, G.len, 14, { y0: -G.len / 2 });
    mb.setColor([0.3, 0.32, 0.34], 0.5).setMat(0.6, 0, 2, zone);
    for (const y of [-G.len * 0.35, G.len * 0.35]) { mb.box([G.r + 0.35, y, 0], [0.35, 0.015, 0.015]); mb.box([0, y, 0], [G.r + 0.012, 0.03, G.r + 0.012]); }
    const mesh = mb.upload();
    pipeSeg.set(id, { r: G.r, item: H.render.addDynamic({ mesh, castShadow: true, getModel: () => (pipeOn.has(id) ? M : null) }) });
  }
  // ------------------------------------------------------------ deck pressure vessels (VAL-BLAST)
  // Note: 92's deck vessels (ECLSS day tanks, CO2 bank) had no mesh: drawn here as vacuum-jacketed vertical dewars on legs, replaced by the torn base stub once 92 reports 'burst'.
  const VES = new Map();
  function vesDims(row) { const V = (4 / 3) * Math.PI * Math.pow(num(row.r, 0.8), 3), rj = 0.55 * Math.cbrt(V) + 0.12; return { rj, hj: V / (Math.PI * (rj - 0.12) * (rj - 0.12)) + 0.6 }; }
  function ensureVessel(row) {
    if (VES.has(row.id) || !H.MeshBuilder || !H.render || !frameOK || !vecOk(row.pos) || zoneName(row.pos) !== 'ring') return;
    const up = upOf(row.pos), t = tanOf(row.pos), z = [t[1] * up[2] - t[2] * up[1], t[2] * up[0] - t[0] * up[2], t[0] * up[1] - t[1] * up[0]];
    const rho = Math.hypot(row.pos[0], row.pos[2]), f = (C.R_FLOOR - 0.02) / rho, base = [row.pos[0] * f, row.pos[1], row.pos[2] * f];
    const M = H.m4.fromBasis(H.m4.create(), t, up, z, base), zone = zoneOf(base), { rj, hj } = vesDims(row);
    const legs = (m, hl) => { for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + 0.785; m.box([Math.cos(a) * rj * 0.8, hl / 2, Math.sin(a) * rj * 0.8], [0.05, hl / 2, 0.05]); } };
    const mk = new H.MeshBuilder(1024);
    mk.setZone(zone);
    mk.setColor([0.86, 0.87, 0.88], 0.35).setMat(0.55, 0, 2, zone);
    mk.cylinder(rj, hj - 0.35, 24, { y0: 0.35 });
    mk.cylinder(rj, 0.14, 24, { y0: hj, rTop: rj * 0.55 });
    mk.setColor([0.35, 0.37, 0.4], 0.5).setMat(0.6, 0, 2, zone);
    legs(mk, 0.36);
    mk.cylinder(0.035, 0.9, 8, { y0: hj + 0.1 });
    mk.box([rj + 0.12, hj * 0.55, 0], [0.12, 0.25, 0.1]);
    const intact = mk.upload();
    // Note: burst: legs, bottom head and a ragged shell ring remain (the shell pieces are 92 debris).
    const ms = new H.MeshBuilder(1024);
    ms.setZone(zone);
    ms.setColor([0.35, 0.37, 0.4], 0.5).setMat(0.6, 0, 2, zone);
    legs(ms, 0.36);
    ms.setColor([0.7, 0.71, 0.72], 0.45).setMat(0.6, 0, 2, zone);
    ms.cylinder(rj * 0.97, 0.06, 20, { y0: 0.34 });
    const seed = hstr(row.id);
    for (let k = 0; k < 20; k++) {
      const a0 = (k / 20) * TAU, a1 = ((k + 1) / 20) * TAU, h0 = 0.4 + 0.5 * hf(seed, k), h1 = 0.4 + 0.5 * hf(seed, (k + 1) % 20);
      const p0 = [Math.cos(a0) * rj * 0.97, 0.4, -Math.sin(a0) * rj * 0.97], p1 = [Math.cos(a1) * rj * 0.97, 0.4, -Math.sin(a1) * rj * 0.97];
      const q0 = [p0[0] * (1 + 0.15 * hf(seed, k + 40)), h0, p0[2] * (1 + 0.15 * hf(seed, k + 40))], q1 = [p1[0] * (1 + 0.15 * hf(seed, k + 41)), h1, p1[2] * (1 + 0.15 * hf(seed, k + 41))];
      ms.tri(p0, p1, q1); ms.tri(p0, q1, q0); ms.tri(p0, q1, p1); ms.tri(p0, q0, q1);
    }
    const stub = ms.upload();
    const rec = { burst: false, M, rj, hj, base };
    rec.items = [H.render.addDynamic({ mesh: intact, castShadow: true, getModel: () => (rec.burst ? null : M) }), H.render.addDynamic({ mesh: stub, castShadow: true, getModel: () => (rec.burst ? M : null) })];
    VES.set(row.id, rec);
  }
  function updateVessels() {
    let ch = false;
    for (const row of tgt.values()) {
      if (row.cls !== 'vessel' || !/^vessel\.lss\./.test(row.id)) continue;
      if (!VES.has(row.id)) { ensureVessel(row); if (VES.has(row.id)) ch = true; }
      const r = VES.get(row.id);
      if (!r) continue;
      const st = D() && has(D(), 'stateOf') ? safe(() => D().stateOf(row.id), null) : null;
      const b = !!(st && st.state === 'burst');
      if (b !== r.burst) { r.burst = b; ch = true; }
    }
    if (ch) rebuildObstacles();
  }
  function updatePipes(raw) {
    pipeOn.clear();
    const mark = (id, pos) => { if (!/^pipe\./.test(String(id || '')) || !vecOk(pos)) return; if (zoneName(pos) === 'exterior') return; ensurePipe(id, pos); if (pipeSeg.has(id)) pipeOn.add(id); };
    for (const m of raw) if (m) mark(m.target || m.id, m.pos);
    for (const L of S.leaks) mark(L.id, L.pos0 || L.pos);
  }

  // ------------------------------------------------------------ exterior incident site: service conduit s4 with its two link modules
  const SITE = { slots: [['comms.service_connection_b', 212.05, -46], ['comms.service_connection_b2', 212.05, -45]], conduit: [212.05, -45.5] };
  let siteMesh = { ok: null, wreck: null }, siteItems = [], siteM = [];
  function buildSite() {
    if (!H.MeshBuilder || !H.render || !H.render.addStatic) return;
    const hp = hullPoint(SITE.conduit[0], SITE.conduit[1], 0.05);
    const Y = [0, 1, 0];
    const n = hp.normal, t = hp.t, b = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
    // Note: local frame: x along the ring (t), y outward (hull normal), z across (b).
    const M = H.m4.fromBasis(H.m4.create(), t, n, b, hp.pos);
    const mb = new H.MeshBuilder(1024);
    mb.setZone(0);
    mb.pushTransform(M);
    mb.setColor([0.82, 0.83, 0.84], 0.55).setMat(0.3, 0, 0, 0);
    mb.box([0, 0.06, 0], [3.2, 0.06, 1.1]);
    mb.setColor([0.6, 0.62, 0.64], 0.4).setMat(0.7, 0, 2, 0);
    mb.box([-2.9, 0.35, 0], [0.12, 0.3, 1.05]); mb.box([2.9, 0.35, 0], [0.12, 0.3, 1.05]);
    mb.box([0, 0.2, 1.02], [3.0, 0.14, 0.05]); mb.box([0, 0.2, -1.02], [3.0, 0.14, 0.05]);
    mb.setColor([0.15, 0.16, 0.17], 0.7).setMat(0.2, 0, 0, 0);
    mb.box([0, 0.14, 0], [2.7, 0.03, 0.12]);
    mb.popTransform();
    H.render.addStatic({ mesh: mb.upload(), castShadow: true, maxDist: 900 });
    // Note: module bodies: intact (white housing, green status) and wrecked (blackened, torn); drawn per slot from SERVICES' slot/module state.
    const mod = (wreck) => {
      const m = new H.MeshBuilder(512);
      m.setZone(0);
      if (!wreck) {
        m.setColor([0.9, 0.9, 0.88], 0.5).setMat(0.1, 0, 0, 0); m.box([0, 0.22, 0], [0.34, 0.16, 0.22]);
        m.setColor([0.3, 0.32, 0.34], 0.5).setMat(0.6, 0, 2, 0); m.box([0, 0.4, 0], [0.3, 0.02, 0.18]);
        m.setColor([0.2, 0.9, 0.4], 0.4).setMat(0, 1.5, 0, 0); m.box([0.26, 0.3, 0.225], [0.02, 0.02, 0.005]);
      } else {
        m.setColor([0.12, 0.11, 0.1], 0.9).setMat(0.2, 0, 0, 0);
        m.box([-0.12, 0.12, 0.02], [0.2, 0.08, 0.2]);
        m.tri([0.1, 0.2, -0.2], [0.34, 0.08, -0.1], [0.2, 0.3, 0.15]);
        m.setColor([0.45, 0.4, 0.33], 0.5).setMat(0.8, 0, 2, 0);
        m.tri([-0.3, 0.2, 0.2], [-0.1, 0.32, 0.22], [-0.25, 0.1, 0.24]); m.tri([-0.3, 0.2, 0.2], [-0.25, 0.1, 0.24], [-0.1, 0.32, 0.22]);
      }
      return m.upload();
    };
    siteMesh.ok = mod(false); siteMesh.wreck = mod(true);
    for (let i = 0; i < SITE.slots.length; i++) {
      const [sid, th, y] = SITE.slots[i];
      const p = hullPoint(th, y, 0.17);
      const Mi = H.m4.fromBasis(H.m4.create(), p.t, p.normal, [p.normal[1] * p.t[2] - p.normal[2] * p.t[1], p.normal[2] * p.t[0] - p.normal[0] * p.t[2], p.normal[0] * p.t[1] - p.normal[1] * p.t[0]], [p.pos[0] + p.t[0] * (i ? 0.9 : -0.9), p.pos[1], p.pos[2] + p.t[2] * (i ? 0.9 : -0.9)]);
      siteM[i] = Mi;
      const st = { i, sid };
      siteItems.push(H.render.addDynamic({ mesh: siteMesh.ok, castShadow: true, getModel: () => (slotLook(st.sid) === 'ok' ? siteM[st.i] : null) }));
      siteItems.push(H.render.addDynamic({ mesh: siteMesh.wreck, castShadow: true, getModel: () => (slotLook(st.sid) === 'wreck' ? siteM[st.i] : null) }));
    }
  }
  const slotCache = { t: -1, v: {} };
  function slotLook(sid) {
    const now = H.time ? H.time.real : 0;
    if (now - slotCache.t > 0.5) {
      slotCache.t = now; slotCache.v = {};
      const Sv = H.ops && H.ops.services && has(H.ops.services, 'state') ? safe(() => H.ops.services.state(), null) : null;
      for (const [id] of SITE.slots) {
        let look = 'ok';
        if (Sv && Sv.slots && Sv.slots[id]) {
          const m = Sv.slots[id].installed;
          if (!m) look = 'empty';
          else { const st = Sv.modules && Sv.modules[m]; look = st && (st.integrity <= 0.2 || st.fault) ? 'wreck' : 'ok'; }
        }
        slotCache.v[id] = look;
      }
    }
    return slotCache.v[sid] || 'ok';
  }

  // ------------------------------------------------------------ module
  let offEv = null, frameOK = false, lastCam = [0, 0, 0];
  function update(dt) {
    landSounds = 0;
    const d = D();
    if (!d && !W() && !nP) return;
    const now = H.time ? H.time.real : 0;
    if (now - S.lastPoll >= POLL_S || pendingEv.length) {
      poll(pendingEv.length > 0);
      if (frameOK) { uploadDecals(); rebuildDebris(); }
    }
    while (pendingEv.length) { const ev = pendingEv.shift(); try { burst(ev); audio.event(ev); } catch (e) { H.error('ops-dmgfx burst', e); } }
    if (!S.active && !nP) return;
    emitLeaks(dt);
    emitFog(dt);
    emitSparkers(dt);
    stepParticles(dt);
    S.parts = nP;
    audio.update();
    v3.copy(lastCam, S.cam);
  }
  let drawnDec = 0;
  // Note: surface marks draw first in the transparent pass (scene depth copy available): pass 0 multiplies the surface (soot, wetness, relief), pass 1 lays lit material over it (rims, frost, film).
  function drawMarks() {
    if (!decN || !decProgs) return;
    const [pMul, pLit] = decProgs;
    if (!pMul.ready || !pLit.ready) { H.gl.lateWait(pMul.ready ? pLit : pMul, 'ops-dmgfx damage marks'); return; }
    drawnDec++;
    const g = gl;
    pMul.use();
    g.bindVertexArray(decVao);
    g.disable(g.DEPTH_TEST);
    g.enable(g.CULL_FACE); g.cullFace(g.FRONT);
    g.blendFunc(g.DST_COLOR, g.ZERO);
    g.drawArraysInstanced(g.TRIANGLES, 0, 36, decN);
    g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
    pLit.use();
    g.drawArraysInstanced(g.TRIANGLES, 0, 36, decN);
    g.cullFace(g.BACK); g.disable(g.CULL_FACE);
    g.enable(g.DEPTH_TEST);
    H.render.countDraw(24 * decN, 2);
    g.bindVertexArray(null);
  }
  function drawTransparent(f) {
    drawMarks();
    if (gdecN && decProgs && !decProgs[2].ready) H.gl.lateWait(decProgs[2], 'ops-dmgfx glass marks');
    else if (gdecN && decProgs) {
      decProgs[2].use();
      gl.bindVertexArray(gdecVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, gdecN);
      H.render.countDraw(2 * gdecN, 1);
    }
    if (nP && partProg && !partProg.ready) H.gl.lateWait(partProg, 'ops-dmgfx particles');
    else if (nP && partProg) {
      partN = packParticles();
      if (partN) {
        H.gl.updateBuffer(partBuf, partArr.subarray(0, partN * PART_F));
        partProg.use();
        gl.bindVertexArray(partVao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, partN);
        H.render.countDraw(2 * partN, 1);
      }
    }
    gl.bindVertexArray(null);
  }

  // Note: debug/test facade (no simulation state; everything shown derives from the damage model).
  H.ops = H.ops || {};
  H.ops.dmgfx = {
    stats: () => ({ marks: S.marks.length, glass: S.glass.length, decN, gdecN, leaks: S.leaks.length, debris: S.debris.length, debrisInst: Object.values(debN).reduce((a, b) => a + b, 0), obstacles: obstCount, particles: nP, active: S.active, events: S.events, polls: S.polls, pollMs: +S.pollMs.toFixed(3), sparkers: S.sparkers.length, audio: audio.stats(), zone: S.zone, fog: S.fog ? +S.fog.extinction.toFixed(4) : 0 }),
    poll: () => { poll(true); if (frameOK) { uploadDecals(); rebuildDebris(); } return H.ops.dmgfx.stats(); },
    burst: (ev) => onDamage(ev),
    audio,
    hullPoint, tubeNormal, slotLook,
    marks: () => S.marks.map((m) => ({ key: m.key, id: m.id, kind: m.kind, pos: m.pos.slice(0, 3), size: m.size, aux: m.aux, level: m.level })),
    glassDecals: () => S.glass.map((m) => ({ key: m.key, id: m.id, kind: m.kind, pos: m.pos.slice(0, 3), size: m.size, aux: m.aux })),
    particles: (kind) => { const out = []; for (let i = 0; i < nP; i++) { const b = i * PS; if (kind === undefined || P[b + 9] === kind) out.push({ pos: [P[b], P[b + 1], P[b + 2]], kind: P[b + 9], landed: P[b + 17] > 0.5, age: P[b + 6] }); } return out; },
    clearParticles: () => { nP = 0; S.parts = 0; },
    _deb: () => Object.keys(debMesh).map((k) => ({ k, n: debN[k], ic: debMesh[k].instanceCount, b: debMesh[k].bounds, ib: debItem[k] && debItem[k].bounds, first: Array.from(debData[k].slice(0, 7)) })),
    _dbg: () => ({ decN, drawnDec, sig: S.markSig, first: Array.from(decArr.slice(0, 16)), ok: !!decProgs && decProgs.every((p) => p.ok) }),
    KIND, PK,
  };

  H.addModule({
    name: 'ops-dmgfx',
    order: 99.7,
    transparentOrder: 31,
    init() {
      initGL();
      offEv = H.events.on('ops-damage', onDamage);
      H.events.on('quality', () => { S.lastPoll = -1e9; });
    },
    lateInit() {
      frameOK = true;
      try { buildSite(); } catch (e) { H.error('ops-dmgfx site', e); }
      refreshTargets(true);
      poll(true); uploadDecals(); rebuildDebris();
    },
    update(dt) { update(dt); },
    drawTransparent,
  });
  void offEv; void lastCam; void MEDIUM;
})();
} catch (e) { __halcyonFileError("93-ops-dmgfx.js", e); } }
