#!/usr/bin/env node
'use strict';
// Note: V-062 (level-lift landing doors read as flat grey slabs): every landing door of every level lift needs a frame, a floor indicator with labels, a lit call button of sensible size and a visible call lamp.
// Note: headless ring plus the real 61-level-lifts.js; data = the call station parts drawn into a recording builder (landing frame: x out of the wall, y up, z along the wall); evidence class Simulation verified (geometry data), no browser.
// Note: usage: node scripts/guided-lift-door-check.cjs [--json] [--mutate=<name>|__list__]; exit 0 PASS, 1 FAIL (or MUTANT-KILLED), 2 broken, 3 MUTANT-SURVIVED.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadRing, DIR } = require('./lib/ring-headless.cjs');
const { replaceOnce, runMutant } = require('./lib/mutate.cjs');

const MUT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const KNOWN = ['nojamb', 'noheader', 'nowindows', 'nolabels', 'small-plate', 'nohalo', 'hidden-lamp'];
const DOOR_W = 1.1, DOOR_H = 2.1;
// Note: size rules in metres: jamb strip width, header band height, indicator window area, call plate, lit ring and lamp.
const MIN = { jamb: 0.1, header: 0.12, window: 0.003, plateW: 0.18, plateH: 0.3, ring: 0.012, lamp: 0.004 };

// Note: mutants edit the product source once each (unique anchors): a weak kit would pass them.
const EDITS = {
  nojamb: ['for (const sg of [-1, 1]) mb.box([0.03, 1.05, sg * KIT.jambZ], [0.02, 1.05, KIT.jambHalf]);', ''],
  noheader: ['mb.box([0.03, KIT.headY, 0], [0.02, KIT.headHalfY, KIT.headHalfZ]);', ''],
  nowindows: ['for (const sg of [-1, 1]) {\n            mb.setColor(0x14181c', 'for (const sg of []) {\n            mb.setColor(0x14181c'],
  nolabels: ['if (K && K.text) {\n            mb.setColor(0xf4f6f7', 'if (false) {\n            mb.setColor(0xf4f6f7'],
  'small-plate': ['plateHalf: [0.015, 0.15, 0.1] }', 'plateHalf: [0.015, 0.14, 0.08] }'],
  nohalo: ['mb.setColor(0xffe7b8, 0.4).setMat(0, 0.5, 0, ZR)', 'mb.setColor(0xffe7b8, 0.4).setMat(0, 0, 0, ZR)'],
  'hidden-lamp': ['mb.box([0.0455, 0, 0], [0.0015, 0.04, 0.04]); };', 'mb.box([0, 0, 0], [0.0015, 0.04, 0.04]); };'],
};
function patch(f, src) { return MUT && f === '61-level-lifts.js' ? replaceOnce(src, EDITS[MUT][0], EDITS[MUT][1], f) : src; }

function recorder(get) {
  return class Rec {
    constructor() { this.m = null; this.c = 0; }
    setColor(c) { this.c = c; return this; }
    setMat(metal, emis, pat, flags) { this.m = { c: this.c, metal, emis, pat, flags }; return this; }
    box(c, h) { get().boxes.push(Object.assign({}, this.m, { ctr: c, half: h })); }
    quad() { get().quads++; }
    tube() {}
    pushTransform() {} popTransform() {}
    upload() { return {}; }
  };
}

async function evaluate() {
  const { H, sandbox } = await loadRing({});
  vm.runInContext(patch('61-level-lifts.js', fs.readFileSync(path.join(DIR, '61-level-lifts.js'), 'utf8')), sandbox, { filename: '61-level-lifts.js' });
  await H.modules.find((x) => x.name === 'level-lifts').init({ gl: {}, progress() {}, Q: H.Q });
  const LL = H.levelLifts, K = H.ringKit, cars = LL.cars;
  if (cars.length < 3) throw new Error('only ' + cars.length + ' level lifts');
  const bad = [];
  const land = [];
  const area = (b) => 4 * b.half[1] * b.half[2];
  const keptText = K.text;
  for (const part of ['door', 'button']) {
    let seen = { boxes: [], quads: 0, texts: [] };
    K.text = (mb, str, ...rest) => { seen.texts.push(String(str).toUpperCase()); return keptText.call(K, mb, str, ...rest); };
    LL.stationsWith(recorder(() => seen), part, (q, end) => { land.push({ part, id: q.k + '/' + end, seen }); seen = { boxes: [], quads: 0, texts: [] }; });
    K.text = keptText;
  }
  if (land.length !== 2 * 2 * cars.length) throw new Error('landing records ' + land.length + ' vs ' + 4 * cars.length);
  for (const { part, id, seen } of land) {
    const b = seen.boxes;
    if (part === 'door') {
      // Note: jambs: both sides, floor to the door top, strip at least MIN.jamb wide, next to the opening (inner edge within 0.15 m of it).
      const jamb = (sg) => b.some((x) => Math.sign(x.ctr[2]) === sg && x.ctr[1] - x.half[1] <= 0.01 && x.ctr[1] + x.half[1] >= DOOR_H && 2 * x.half[2] >= MIN.jamb && Math.abs(x.ctr[2]) - x.half[2] >= DOOR_W / 2 - 0.001 && Math.abs(x.ctr[2]) - x.half[2] <= DOOR_W / 2 + 0.15);
      if (!jamb(1) || !jamb(-1)) bad.push(id + ': no wide jamb strip on ' + (!jamb(1) && !jamb(-1) ? 'both sides' : !jamb(1) ? 'the +z side' : 'the -z side'));
      // Note: header: spans the opening and both jambs, at least MIN.header tall, starting at the door top.
      const head = b.find((x) => x.ctr[1] - x.half[1] <= DOOR_H + 0.02 && x.ctr[1] + x.half[1] >= DOOR_H + MIN.header && x.half[2] >= DOOR_W / 2 + MIN.jamb);
      if (!head) bad.push(id + ': no header band above the door');
      // Note: floor indicator: two lamp windows inside the header band over the opening.
      const win = b.filter((x) => x.ctr[1] > DOOR_H && x.ctr[1] < DOOR_H + 0.3 && Math.abs(x.ctr[2]) < DOOR_W / 2 && area(x) >= MIN.window && x !== head);
      if (win.length < 2) bad.push(id + ': ' + win.length + ' indicator lamp windows (>= 2 of ' + MIN.window + ' m2)');
      else if (new Set(win.map((x) => Math.sign(x.ctr[2]))).size < 2) bad.push(id + ': indicator windows all on one side of the door centre');
      if (JSON.stringify(seen.texts.slice().sort()) !== JSON.stringify(['DECK', 'LEVEL'])) bad.push(id + ': indicator labels ' + JSON.stringify(seen.texts) + ' vs ["DECK","LEVEL"]');
    } else {
      const plate = b.find((x) => 2 * x.half[1] >= MIN.plateH && 2 * x.half[2] >= MIN.plateW);
      if (!plate) bad.push(id + ': call plate smaller than ' + MIN.plateW + ' x ' + MIN.plateH + ' m');
      const ring = b.find((x) => x.emis >= 0.4 && area(x) >= MIN.ring);
      if (!ring) bad.push(id + ': no lit ring (emissive >= 0.4, >= ' + MIN.ring + ' m2) around the call button');
    }
  }
  // Note: the plates the wall-label audit sees must match the drawn plate size.
  for (const e of LL.signage()) if (!(e.w >= MIN.plateW && e.h >= MIN.plateH)) bad.push(e.control + ': signage rectangle ' + e.w + ' x ' + e.h + ' is smaller than the call plate rule');
  // Note: the registered-call lamp must stand clear in front of the plate (plate front at x = 0.03), else the lamp is hidden in the plate.
  const lamp = { boxes: [], quads: 0, texts: [] };
  LL.callLampWith(recorder(() => lamp));
  if (!lamp.boxes.length) bad.push('call lamp mesh has no boxes');
  for (const x of lamp.boxes) if (x.ctr[0] - x.half[0] < 0.03 - 1e-6) bad.push('call lamp box front at x ' + (x.ctr[0] - x.half[0]).toFixed(3) + ' hides inside the plate (front 0.03)');
  if (!lamp.boxes.some((x) => 4 * x.half[1] * x.half[2] >= MIN.lamp)) bad.push('call lamp smaller than ' + MIN.lamp + ' m2');
  return { landings: land.length / 2, bad };
}

async function main() {
  if (MUT) return runMutant(MUT, KNOWN, async () => { const r = await evaluate(); return { failed: r.bad.length, detail: r.bad.slice(0, 2).join('; ') }; });
  const r = await evaluate();
  if (process.argv.includes('--json')) { console.log(JSON.stringify(r)); process.exit(r.bad.length ? 1 : 0); }
  console.log('level-lift landings checked: ' + r.landings);
  for (const b of r.bad.slice(0, 20)) console.log('  ' + b);
  console.log(r.bad.length ? 'FAIL: ' + r.bad.length + ' landing door kit defects' : 'PASS: every level-lift landing has frame, indicator, lit call button and a visible call lamp');
  process.exit(r.bad.length ? 1 : 0);
}
main().catch((e) => { console.error('BROKEN: ' + (e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e)); process.exit(2); });
