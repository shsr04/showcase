#!/usr/bin/env node
'use strict';
// Note: V-056 / V-044 (Thread 020 world3/props): machines read as machines and ceiling gear ends on something; headless, evidence class Simulation verified (geometry).
// Note: P1 every fabricator body (navy hopper unit in the Fabrication Hall) carries a name plate, a status lamp and a door seam on its front; P2 every hanger rod that reaches the ceiling ends in a ceiling beam; P3 no flat black vent (dark, unpatterned, wide, high on a wall).
// Note: P4 (V-056) no plate names a lettered unit the ops model lacks: a sign part 'FABRICATOR B' needs an ops label 'Fabricator B' (lettered ops labels are read from the 8x-ops sources).
// Note: usage: node scripts/guided-prop-kit-check.cjs [--json] [--mutate=no-plate|no-lamp|no-seam|rods-off-beam|flat-vent|fab-b|__list__]; exit 0 PASS, 1 FAIL (or MUTANT-KILLED), 2 broken, 3 MUTANT-SURVIVED.
const fs = require('fs');
const path = require('path');
const { loadRing } = require('./lib/ring-headless.cjs');
const { replaceOnce, runMutant } = require('./lib/mutate.cjs');

const MUT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const KNOWN = ['no-plate', 'no-lamp', 'no-seam', 'rods-off-beam', 'flat-vent', 'fab-b'];
// Note: FAB_BODY = navy colour of the fabricator body; a rod is a 3 cm square box; a vent is dark (every channel < DARK) and unpatterned.
const FAB_BODY = 0x3f6e9a, ROD_HS = 0.015, CEIL_EPS = 0.02, DARK = 0x50, VENT_MIN_AREA = 0.1, VENT_MIN_H0 = 2.5, MIN_ROWS = 1500, SLAB_CEIL = 3.2, BEAM_HS = 0.14;

// Note: recorders: mt remembers the last toned colour, emissive and pattern; bx logs every box with that state, the room key and its ceiling.
const MT_HEAD = 'const mt = (mb, col, rough = 0.55, metal = 0, emis = 0, pat = 0, flags = 0) => mb.setColor(PAL ? tone(col, emis) : col, rough).setMat(metal, emis, pat, Z | flags);';
const MT_REC = 'const mt = (mb, col, rough = 0.55, metal = 0, emis = 0, pat = 0, flags = 0) => { globalThis.__mat = { col: PAL ? tone(col, emis) : col, emis, pat }; return mb.setColor(PAL ? tone(col, emis) : col, rough).setMat(metal, emis, pat, Z | flags); };';
const BX_HEAD = 'function bx(mb, s, y, hs, hy, h0, h1, base) {';
const BX_REC = BX_HEAD + '\n    if (CUR_CEIL > 0) (globalThis.__rows = globalThis.__rows || []).push({ room: WROOM, s, y, hs, hy, h0, h1, ceil: CUR_CEIL, mat: globalThis.__mat });';
const BEAM_HEAD = 'for (let s = s0 + 3; s < s1 - 1; s += 6) bx(mb, s,';
const BEAM_REC = 'for (let s = s0 + 3; s < s1 - 1; s += 6) (globalThis.__beams = globalThis.__beams || []).push({ s, y0: c0, y1: c1, h0: hh - 0.3, h1: hh }) && bx(mb, s,';
// Note: mutants: plate, lamp and seam builders switched off; rods moved back to the old s0 + 1 grid (off the beams); vent housing and slats back to flat black.
// Note: FAB_NAMES = the unit names of the two fabricator bodies; mutant fab-b restores the old 'FABRICATOR B' plate.
const FAB_NAMES = "['A', 'A · FEED'][k]";
const PLATE_ON = "sign(mb, s, yf, 1.4, rm.face, 'FABRICATOR ' + name,", PLATE_OFF = "void (mb, s, yf, 1.4, rm.face, 'FABRICATOR ' + name,";
function patch(f, src) {
  if (f !== '30-ring.js') return src;
  src = replaceOnce(src, MT_HEAD, MT_REC, f);
  src = replaceOnce(src, BX_HEAD, BX_REC, f);
  src = replaceOnce(src, BEAM_HEAD, BEAM_REC, f);
  if (MUT === 'no-plate') src = replaceOnce(src, PLATE_ON, PLATE_OFF, f);
  if (MUT === 'no-lamp') src = replaceOnce(src, 'mt(mb, 0x52d18c, 0.3, 0, 0.9);', 'mt(mb, 0x52d18c, 0.3, 0, 0);', f);
  if (MUT === 'no-seam') src = replaceOnce(src, 'bx(mb, s, yf - inw * 0.012, 0.012,', 'void (mb, s, yf - inw * 0.012, 0.012,', f);
  if (MUT === 'rods-off-beam') src = replaceOnce(src, 'const ss = beamGrid(rm, top);', 'const ss = beamGrid(rm, top).map((v) => v + 2);', f);
  if (MUT === 'fab-b') src = replaceOnce(src, FAB_NAMES, "'AB'[k]", f);
  if (MUT === 'flat-vent') src = replaceOnce(src, 'mt(mb, VENT_SLAT, 0.5, 0.5, 0, 42);', 'mt(mb, 0x1b1d20, 0.8, 0, 0, 0);', f);
  return src;
}

const lum = (c) => Math.max((c >> 16) & 255, (c >> 8) & 255, c & 255);
async function evaluate() {
  const { H, sandbox } = await loadRing({ patch, log: (m) => { if (process.env.PROP_VERBOSE) console.error('[headless] ' + m); } });
  const rows = sandbox.__rows || [];
  // Warning: a guard that saw nothing proves nothing.
  if (rows.length < MIN_ROWS) throw new Error('only ' + rows.length + ' room boxes recorded (< ' + MIN_ROWS + ')');
  const signs = H.ring.signs || [];
  // Note: P1 fabricators.
  const bodies = rows.filter((b) => b.room === 'fab/FABRICATION HALL' && b.mat && b.mat.col === FAB_BODY && b.hs >= 1.0 && b.h0 === 0);
  const plates = signs.filter((x) => x.wing === 'fab' && /^FABRICATOR [A-Z]( · [A-Z ]+)?$/.test(x.label));
  const fab = bodies.map((b, i) => {
    const near = (r) => r.room === b.room && Math.abs(r.s - b.s) <= b.hs + 0.01 && r.y > b.y - b.hy - 0.3 && r.y < b.y + b.hy + 0.3 && r.h1 <= b.h1 + 0.2 && r.h0 >= 0.05;
    const lamp = rows.filter((r) => near(r) && r.mat && r.mat.emis >= 0.5 && r.mat !== b.mat).length;
    // Note: seam = a thin dark vertical box in front of the body (hs <= 3 cm, at least 0.5 m tall).
    const seam = rows.filter((r) => near(r) && r.hs <= 0.03 && r.h1 - r.h0 >= 0.5 && r.mat && lum(r.mat.col) < DARK).length;
    return { i, s: +b.s.toFixed(2), y: +b.y.toFixed(2), lamp, seam };
  });
  const fabBad = [];
  if (fab.length < 2) fabBad.push('only ' + fab.length + ' fabricator bodies found');
  if (plates.length < fab.length) fabBad.push(plates.length + ' FABRICATOR plates for ' + fab.length + ' bodies');
  for (const f of fab) { if (!f.lamp) fabBad.push('body ' + f.i + ' (s ' + f.s + '): no status lamp'); if (!f.seam) fabBad.push('body ' + f.i + ' (s ' + f.s + '): no door seam'); }
  // Note: P2 hanger rods: every rod whose top reaches the ceiling must stand inside a beam box (same room, s and y inside, top within the beam height range).
  // Note: rooms with a ceiling up to SLAB_CEIL have no beams (the rod ends on the slab).
  const beams = sandbox.__beams || [];
  const rods = rows.filter((b) => b.hs === ROD_HS && b.hy === ROD_HS && b.h1 >= b.ceil - CEIL_EPS);
  const rodBad = rods.filter((r) => r.ceil > SLAB_CEIL && !beams.some((b) => Math.abs(b.s - r.s) <= BEAM_HS && r.y >= b.y0 && r.y <= b.y1 && r.h1 >= b.h0 && r.h1 <= b.h1 + CEIL_EPS));
  const rodRooms = [...new Set(rods.map((r) => r.room))];
  if (rods.length < 5) throw new Error('only ' + rods.length + ' ceiling hanger rods found');
  // Note: P3 vents.
  const vents = rows.filter((b) => b.mat && b.h0 >= VENT_MIN_H0 && b.h1 <= b.ceil && Math.max(b.hs * (b.h1 - b.h0), b.hy * (b.h1 - b.h0)) * 4 >= VENT_MIN_AREA && b.hy < 0.1 && b.mat.col !== undefined && (b.mat.col >> 16 & 255) < DARK && (b.mat.col >> 8 & 255) < DARK && (b.mat.col & 255) < DARK && !b.mat.emis && b.mat.pat === 0);
  const ventBad = [...new Set(vents.map((v) => v.room))];
  // Note: P4 lettered ops labels (e.g. 'Fabricator A', 'Data hall D (Haven D)') give base -> letters; every sign part that starts with an ops base and a letter must use a known letter.
  const opsDir = path.join(__dirname, '..', 'public', 'endurance', 'js');
  const units = {};
  for (const f of fs.readdirSync(opsDir).filter((x) => /^8\d.*-ops-.*\.js$/.test(x))) {
    for (const m of fs.readFileSync(path.join(opsDir, f), 'utf8').matchAll(/label: '([A-Z][A-Za-z-]*(?: [A-Za-z-]+)*) ([A-Z])(?: \([^']*\))?'/g)) (units[m[1].toUpperCase()] = units[m[1].toUpperCase()] || new Set()).add(m[2]);
  }
  if (!units.FABRICATOR || Object.keys(units).length < 5) throw new Error('ops lettered labels not found (' + Object.keys(units).join(', ') + ')');
  const nameBad = [], nameSeen = [];
  for (const sg of signs) for (const part of String(sg.label).split(' · ')) for (const base of Object.keys(units)) {
    const m = part.match(new RegExp('^' + base + ' ([A-Z])\\b'));
    if (!m) continue;
    nameSeen.push(part);
    if (!units[base].has(m[1])) nameBad.push(part + ' (' + (sg.wing || '?') + '; ops has ' + base + ' ' + [...units[base]].join('/') + ')');
  }
  return { rows: rows.length, bodies: bodies.length, plates: plates.map((p) => p.label), fab, fabBad, rods: rods.length, rodRooms, rodBad: rodBad.length, rodBadRooms: [...new Set(rodBad.map((r) => r.room))], beams: beams.length, vents: vents.length, ventBad, units: Object.fromEntries(Object.entries(units).map(([k, v]) => [k, [...v].join('')])), nameSeen: [...new Set(nameSeen)], nameBad: [...new Set(nameBad)], ventKinds: [...new Set(vents.map((v) => [v.room, v.hs, v.hy, v.h0.toFixed(2), v.h1.toFixed(2), v.mat.col.toString(16)].join(' ')))].slice(0, 12), beamN: beams.length };
}

function report(r) {
  const out = [];
  out.push('room boxes ' + r.rows + ', fabricator bodies ' + r.bodies + ', plates ' + JSON.stringify(r.plates) + ', rods ' + r.rods + ' in ' + JSON.stringify(r.rodRooms) + ', beams ' + r.beams);
  out.push((r.fabBad.length ? 'FAIL' : 'PASS') + ' P1 fabricator kit (plate, lamp, seam): ' + r.fabBad.length + ' missing');
  for (const b of r.fabBad) out.push('  ' + b);
  out.push((r.rodBad ? 'FAIL' : 'PASS') + ' P2 hanger rods end in a ceiling beam: ' + r.rodBad + ' of ' + r.rods + ' end free in ' + JSON.stringify(r.rodBadRooms));
  out.push((r.vents ? 'FAIL' : 'PASS') + ' P3 no flat black vent: ' + r.vents + ' dark unpatterned boxes in ' + JSON.stringify(r.ventBad));
  out.push((r.nameBad.length ? 'FAIL' : 'PASS') + ' P4 plates name only ops units: ' + r.nameSeen.length + ' lettered plate names checked against ' + JSON.stringify(r.units) + (r.nameBad.length ? '; unknown ' + JSON.stringify(r.nameBad) : ''));
  return out;
}
const failed = (r) => r.fabBad.length + r.rodBad + r.vents + r.nameBad.length;

async function main() {
  if (MUT) return runMutant(MUT, KNOWN, async () => { const r = await evaluate(); return { failed: failed(r), detail: report(r).filter((l) => l.startsWith('FAIL')).join(' / ') }; });
  const r = await evaluate();
  if (process.argv.includes('--json')) { console.log(JSON.stringify(r)); process.exit(failed(r) ? 1 : 0); }
  for (const l of report(r)) console.log(l);
  console.log(failed(r) ? 'FAIL: prop kit' : 'PASS: fabricators carry plate, lamp and seam; hanger rods end on beams; no flat black vents; plates name only ops units');
  process.exit(failed(r) ? 1 : 0);
}
main().catch((e) => { console.error('BROKEN: ' + (e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e)); process.exit(2); });
