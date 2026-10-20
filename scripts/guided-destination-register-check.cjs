#!/usr/bin/env node
'use strict';
// Note: C-004 AC2 / PK-1a: the F2 destination register as ONE data file (scripts/lib/destinations.cjs) compared with the runtime register (H.ringKit.REGISTER, O.term, ring signs, level stairs); external sources are never destinations.
// Note: evidence class Source inspected + Simulation verified (Node, headless geometry + ops model); no browser.
// Note: Usage: node scripts/guided-destination-register-check.cjs [--mutate=NAME] (--mutate=__list__ prints the names). Exit 0 = all PASS.
const { boot } = require('./lib/walkgrid.cjs');
const { runMutant } = require('./lib/mutate.cjs');
const real = require('./lib/destinations.cjs');
const fs = require('node:fs');
const path = require('node:path');
const HSTATUS = JSON.parse(fs.readFileSync(path.join(__dirname, 'guided-h-status.json'), 'utf8'));

const clone = (x) => JSON.parse(JSON.stringify(x));
const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

// Note: data mutants edit a clone of the data file; source mutants patch the vm copy of the product source; each names the property that must fail.
const MUTANTS = {
  'room-renamed': { expect: 'register.runtime-equals-data', patch: [['30-ring.js', "'STORES · SECTOR 6 : DECK −2 / SPARES VAULT / RECEIVING · RFID / STORES TERMINAL'", "'STORES · SECTOR 6 : DECK −2 / SPARES VAULT / ROBOT BAY / STORES TERMINAL'"]] },
  'portal-label-dropped': { expect: 'register.runtime-equals-data', patch: [['30-ring.js', "STORES TERMINAL', 'SPARES VAULT · DECK −2 ↓'],", "STORES TERMINAL'],"]] },
  'external-destination': { expect: 'external.never-destination', data: (d) => { d.DESTINATIONS.push({ key: 'g2', reg: 'G-2', fn: 'ops', addr: 'G-2 · SECTOR 1 : RING DECK / G-2 / G-2', term: 'term.ops.main', ids: ['term.ops.main'], sector: 1, area: 'Operations Centre', room: 'OPERATIONS' }); } },
  'external-connection': { expect: 'external.never-destination', data: (d) => { d.CONNECTIONS.push({ id: 'ops-thalia', name: 'Ops -> Thalia', from: 'ops', to: 'Thalia' }); } },
  'id-unknown': { expect: 'ids.resolve', data: (d) => { d.DESTINATIONS.find((x) => x.key === 'thermal').ids.push('term.thermal.nope'); } },
  'sector-wrong': { expect: 'ids.facility-room-sector', data: (d) => { d.DESTINATIONS.find((x) => x.key === 'water').sector = 3; } },
  'roundtrip-dropped': { expect: 'connections.required-ends', data: (d) => { d.CONNECTIONS = d.CONNECTIONS.filter((c) => c.id !== 'havenD-ops'); } },
  'garden-dropped': { expect: 'connections.required-ends', data: (d) => { d.CONNECTIONS = d.CONNECTIONS.filter((c) => c.to !== 'garden'); } },
  'below-deck-without-via': { expect: 'register.below-deck-entry-via', data: (d) => { delete d.DESTINATIONS.find((x) => x.key === 'havenD').via; } },
  'h-row-dropped': { expect: 'hstatus.covers-h0-h11', hstatus: (h) => { h.rows.splice(5, 1); } },
  'h-gate-empty': { expect: 'hstatus.rows-carry-gate-and-proof', hstatus: (h) => { h.rows[2].gate = ''; } },
  'h-met-without-proof': { expect: 'hstatus.rows-carry-gate-and-proof', hstatus: (h) => { h.rows[3].status = 'met'; h.rows[3].checks = []; h.rows[3].gapEntries = []; } },
  'leg-without-connection': { expect: 'connections.legs-derived', legs: (l) => l.concat([{ id: 'phantom', name: 'phantom', stops: ['term.ops.main', 'term.ops.main'] }]) },
};

// Note: the F2 spec table of required ends (delivery order list): a key listed here needs an inbound connection, `back` keys also an outbound one (Garden and return, Haven D and return, Haven A, Spares Vault, Hull Access).
const REQUIRED_IN = ['ops', 'thermal', 'switchgear', 'powercond', 'fab', 'vault', 'hull', 'labs', 'observatory', 'garden', 'water', 'growhall', 'havenD', 'havenA'];
const REQUIRED_OUT = ['vault', 'hull', 'garden', 'havenD', 'havenA', 'fab'];

function evaluate(W, D, legsFn, HS) {
  const H = W.H, O = W.O, checks = [];
  const ok = (name, cond, detail) => checks.push({ name, ok: !!cond, detail: cond ? undefined : detail });
  const rows = D.DESTINATIONS, conns = D.CONNECTIONS;
  // Note: structure of the data itself.
  const keys = rows.map((r) => r.key);
  ok('data.unique-keys', new Set(keys).size === keys.length, keys.filter((k, i) => keys.indexOf(k) !== i));
  const allIds = rows.flatMap((r) => r.ids);
  ok('data.unique-ids', new Set(allIds).size === allIds.length, allIds.filter((k, i) => allIds.indexOf(k) !== i));
  // Note: external sources never appear as a destination row, address, id, connection end or stop.
  const ext = (s) => D.EXTERNAL.some((e) => norm(s).toLowerCase().split(/[^a-z0-9-]+/).includes(e.toLowerCase().replace(/ /g, '')) || norm(s).toLowerCase().includes(e.toLowerCase()));
  const strings = rows.flatMap((r) => [r.key, r.reg, r.addr, r.term, ...r.ids]).concat(conns.flatMap((c) => [c.from, c.to, c.name, ...(c.stops || []), ...((c.parts || []).flat())])).filter(Boolean);
  ok('external.never-destination', !strings.filter(ext).length, strings.filter(ext));
  const runtimeExt = (H.ringKit.REGISTER || []).filter((r) => ext(r[1]) || ext(r[2]));
  ok('external.not-in-runtime-register', !runtimeExt.length, runtimeExt);
  // Note: every F2 id resolves in the runtime (terminal, document, information point, station or panel).
  const stations = O.panelControls && O.panelControls.stations ? O.panelControls.stations() : [];
  const missing = allIds.filter((id) => !(O.term.get(id) || stations.some((x) => x.id === id) || (D.NON_TERMINAL_PREFIX.test(id) && O.term.get(id))));
  ok('ids.resolve', !missing.length, missing);
  const bad = [];
  for (const r of rows) {
    if (!r.term || !r.area) continue;
    const t = O.term.get(r.term);
    if (!t) continue;
    if (!(t.sector + 1 === r.sector && String(t.area).includes(r.area) && t.room === r.room)) bad.push({ id: r.term, want: [r.sector, r.area, r.room], got: [t.sector + 1, t.area, t.room] });
    if (!t.stand) bad.push({ id: r.term, noStandPoint: true });
  }
  ok('ids.facility-room-sector', !bad.length, bad);
  // Note: runtime register equals the data rows exactly (order, route key, name, address, entry via); an extra runtime row or a missing one fails.
  const want = rows.filter((r) => r.reg).map((r) => [r.fn, r.reg, r.addr].concat(r.via ? [r.via] : []).join(' | '));
  const got = (H.ringKit.REGISTER || []).map((r) => r.slice(0, r[3] ? 4 : 3).join(' | '));
  ok('register.runtime-equals-data', want.length === got.length && want.every((w, i) => w === got[i]), { onlyData: want.filter((w) => !got.includes(w)), onlyRuntime: got.filter((g) => !want.includes(g)) });
  // Note: address form FUNCTION · SECTOR : LEVEL / FACILITY / ROOM, facility and room agree with the terminal the row names.
  const addrBad = [];
  for (const r of rows.filter((x) => x.addr && x.area)) {
    const a = norm(r.addr).toUpperCase();
    if (!/HOME CORE LEVEL/.test(a) && !a.includes('SECTOR ' + r.sector + ' :')) addrBad.push(r.key + ': sector');
    if (!a.includes(' / ' + r.area.toUpperCase().replace(/&/g, '&') + ' / ' + r.room.toUpperCase())) addrBad.push(r.key + ': facility/room');
    if (!/(RING DECK|DECK −2|HOME CORE LEVEL)/.test(a)) addrBad.push(r.key + ': level');
  }
  ok('register.address-form', !addrBad.length, addrBad);
  // Note: below-deck rows (Deck -2, Home Core level) carry the real portal label as Entry via; every ring-deck row has none.
  const viaBad = rows.filter((r) => r.addr && ((/DECK −2|HOME CORE LEVEL/.test(r.addr) && !r.via) || (/RING DECK/.test(r.addr) && r.via))).map((r) => r.key);
  ok('register.below-deck-entry-via', !viaBad.length, viaBad);
  const labels = H.ring.signs.map((x) => norm(x.label));
  const portalMissing = D.PORTAL_LABELS().filter((want2) => !(labels.some((l) => l.includes(want2)) || want2.split(' · ').every((part) => labels.some((l) => l.includes(part.replace(/ ↓$/, '').trim())))));
  ok('register.portal-label-on-ring-deck', !portalMissing.length, portalMissing);
  const lvlBad = rows.filter((r) => r.level && r.level !== 'core' && !(H.ring.levels[r.level] && H.ring.walk.stairs.some((q) => Math.abs(q.sP - H.ring.levels[r.level].sP) < 5))).map((r) => r.key);
  ok('register.level-has-descent-portal', !lvlBad.length, lvlBad);
  // Note: connections: ends are destination keys, the required F2 ends are covered inbound (and outbound for round trips), stops resolve, legs are derived from the connections only.
  const ends = new Set(rows.map((r) => r.key).concat(['cabin']));
  const endBad = conns.filter((c) => !ends.has(c.from) || !ends.has(c.to)).map((c) => c.id);
  ok('connections.ends-are-destinations', !endBad.length, endBad);
  const inMiss = REQUIRED_IN.filter((k) => !conns.some((c) => c.to === k)), outMiss = REQUIRED_OUT.filter((k) => !conns.some((c) => c.from === k));
  ok('connections.required-ends', !inMiss.length && !outMiss.length, { noInbound: inMiss, noOutbound: outMiss });
  const stopBad = [];
  for (const c of conns) {
    const specs = [].concat(c.stops || [], ...(c.parts || [])).map((s) => s.replace(/^(walk:)?(lane:)?/, '')).filter((s) => s && s !== 'here' && s !== 'portal-exit' && !s.startsWith('place:'));
    for (const s of specs) if (!O.term.get(s)) stopBad.push(c.id + ': ' + s);
    for (const k of [c.from, c.to]) { const id = D.standId(k); if (id && !id.startsWith('place:') && !O.term.get(id)) stopBad.push(c.id + ': ' + id); }
  }
  ok('connections.stops-resolve', !stopBad.length, stopBad);
  const ids = conns.map((c) => c.id), names = conns.map((c) => c.name);
  ok('connections.unique', new Set(ids).size === ids.length && new Set(names).size === names.length, ids.filter((k, i) => ids.indexOf(k) !== i));
  const lg = legsFn(), lgBad = lg.filter((l) => !ids.includes(l.id)).map((l) => l.id);
  ok('connections.legs-derived', !lgBad.length && lg.length === conns.filter((c) => !c.mode).length, { notConnections: lgBad, legs: lg.length });
  const homeCore = O.term.get('info.haven');
  ok('connections.lift-rows-exist', conns.filter((c) => c.lift).every((c) => (H.C.LEVEL_LIFTS || []).some((r) => r.ringKey === c.lift)) && !!homeCore, conns.filter((c) => c.lift).map((c) => c.lift));
  // Note: C-004 AC1/AC4: the H-status registry names every H0-H11 gate with its items, checks or stated gaps; `met` needs at least one check.
  const rowsH = (HS && HS.rows) || [];
  ok('hstatus.covers-h0-h11', Array.from({ length: 12 }, (_, i) => 'H' + i).every((h) => rowsH.some((r) => r.id === h)), rowsH.map((r) => r.id));
  ok('hstatus.rows-carry-gate-and-proof', rowsH.every((r) => r.gate && r.gate.length > 20 && Array.isArray(r.items) && r.items.length && ['met', 'incomplete'].includes(r.status) && ((r.checks && r.checks.length) || (r.gapEntries && r.gapEntries.length)) && !(r.status === 'met' && !(r.checks && r.checks.length))), rowsH.filter((r) => !(r.gate && r.gate.length > 20)).map((r) => r.id).concat(rowsH.filter((r) => r.status === 'met' && !(r.checks || []).length).map((r) => r.id)));
  return checks;
}

(async () => {
  const argv = process.argv.slice(2), mutArg = argv.find((a) => a.startsWith('--mutate='));
  if (mutArg) {
    const name = mutArg.slice(9);
    await runMutant(name, Object.keys(MUTANTS), async () => {
      const m = MUTANTS[name], d = clone({ DESTINATIONS: real.DESTINATIONS, CONNECTIONS: real.CONNECTIONS });
      if (m.data) m.data(d);
      const D = Object.assign({}, real, d);
      // Note: legs of a mutated data set come from the same generator over the mutated connections.
      const legsFn = () => (m.legs ? m.legs(legsFrom(D)) : legsFrom(D));
      const W = await boot({ settle: false, patch: m.patch });
      const hs = clone(HSTATUS); if (m.hstatus) m.hstatus(hs);
      const checks = evaluate(W, D, legsFn, hs);
      const failedNames = checks.filter((c) => !c.ok).map((c) => c.name), hit = failedNames.includes(m.expect);
      return { failed: hit ? failedNames.length : 0, detail: 'failed [' + failedNames.join(', ') + '], expected ' + m.expect + (hit ? '' : ' MISSING') };
    });
    return;
  }
  const W = await boot({ settle: false });
  const checks = evaluate(W, real, () => real.legs(), HSTATUS);
  let failed = 0;
  for (const c of checks) { console.log((c.ok ? 'PASS ' : 'FAIL ') + c.name + (c.ok ? '' : ' :: ' + JSON.stringify(c.detail))); if (!c.ok) failed++; }
  console.log('INFO destinations ' + real.DESTINATIONS.length + ', connections ' + real.CONNECTIONS.length + ', runtime register ' + (W.H.ringKit.REGISTER || []).length);
  console.log(failed ? 'FAILED ' + failed + ' of ' + checks.length : 'ALL PASS ' + checks.length);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });

// Note: legs over an arbitrary connection list (mutated data): the generator in destinations.cjs reads the module's own table, so the mutated copy is passed through this helper.
function legsFrom(D) { return D.CONNECTIONS.filter((c) => !c.mode).map((c) => ({ id: c.id, name: c.name })); }
