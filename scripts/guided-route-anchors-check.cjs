#!/usr/bin/env node
'use strict';
// Note: C-002 AC5 / RC16-g1-6: route anchors (scripts/lib/route.cjs), ring doors and below-deck ENTRY VIA paths built from the real registry, checked, and publishable with --out FILE.
// Note: evidence class Simulation verified + geometric (Node, headless geometry + ops records, real colliders); no browser.
// Note: Usage: node scripts/guided-route-anchors-check.cjs [--out FILE] [--mutate=NAME].
// Note: Exit 0 = all PASS.
// Note: the JSON holds geometry and registry data only (no commit id, no time); the default run writes nothing.
const fs = require('node:fs');
const route = require('./lib/route.cjs');
const { boot } = require('./lib/walkgrid.cjs');
const { runMutant } = require('./lib/mutate.cjs');

const argv = process.argv.slice(2);
const outArg = argv.indexOf('--out') >= 0 ? argv[argv.indexOf('--out') + 1] : null;
const mutArg = argv.find((a) => a.startsWith('--mutate='));
const r3 = (x) => Math.round(x * 1000) / 1000;

// Note: patch edits run on the vm copy of the source (geometry.cjs option); an anchor that is missing or doubled is a broken mutant (exit 2), never a kill.
const MUTANTS = {
  // Note: a record names sector 5 while the Spares Vault stair lies in sector 6.
  'record-sector-wrong': { expect: 'entry-via.records-match-register', patch: [['94-ops-campaign.js', 'ENTRY VIA: RING DECK / SECTOR 6 / SPARES VAULT · DECK −2 ↓', 'ENTRY VIA: RING DECK / SECTOR 5 / SPARES VAULT · DECK −2 ↓']] },
  // Note: the register renames the Spares Vault entry; no level and no record resolves it any more.
  'register-via-renamed': { expect: 'entry-via.register-resolves', patch: [['30-ring.js', "'SPARES VAULT · DECK −2 ↓'],", "'SPARES VAULT · DECK −3 ↓'],"]] },
  // Note: a route table is dropped from route.cjs; the plan still names it.
  'route-anchor-dropped': { expect: 'anchors.plan-keys-exist', route: (real) => ({ OPS_ANCHORS: real.OPS_ANCHORS, plan: real.plan, tables: (a, b) => { const t = real.tables(a, b); delete t.opsRoom; return t; } }) },
  // Note: an anchor is moved 60 m into the hall back wall; no ground or a collider stands there.
  'route-anchor-in-wall': { expect: 'anchors.standing-walkable', route: (real) => ({ OPS_ANCHORS: real.OPS_ANCHORS, plan: real.plan, tables: (a, b) => { const t = real.tables(a, b); t.opsHall[0] = Object.assign({}, t.opsHall[0], { y: t.opsHall[0].y + 60 }); return t; } }) },
};

// Note: the whole check as one function over a booted world, so a mutated world or route module runs the very same code.
function evaluate(w, routeMod) {
  const H = w.H, R = H.C.R_FLOOR, L = 2 * Math.PI * R;
  const checks = [];
  const ok = (name, cond, detail) => checks.push({ name, ok: !!cond, detail: cond ? undefined : detail });
  const SPORT = H.C.HOME_CORE.portal.theta * R, A1 = H.C.GATE_THETA[0] * R;
  const tables = routeMod.tables(SPORT, A1);

  // Note: doors: every ring door id, unique, with a finite position
  const doors = H.ring.doors.map((d) => ({ id: d.id, s: r3(d.s), y: r3(d.y), axis: d.axis, w: r3(d.w), h: r3(d.h) }));
  ok('doors.unique-ids', new Set(doors.map((d) => d.id)).size === doors.length && doors.length > 0, doors.map((d) => d.id).filter((id, i, a) => a.indexOf(id) !== i));
  ok('doors.finite-positions', doors.every((d) => Number.isFinite(d.s) && Number.isFinite(d.y)), doors.filter((d) => !Number.isFinite(d.s) || !Number.isFinite(d.y)).map((d) => d.id));

  // Note: anchors: every table point stands on walkable, head-clear ground
  const anchors = [];
  for (const [table, pts] of Object.entries(tables)) pts.forEach((p, i) => {
    const grounds = new Set();
    for (let dr = -0.3; dr <= 12.5; dr += 0.1) { const g = w.free(p.s, p.y, R + dr, false); if (g) grounds.add(r3(g.rho)); }
    anchors.push({ id: table + '#' + i, table, label: p.label, s: r3(p.s), y: r3(p.y), tol: p.tol, ground: [...grounds].sort((a, b) => a - b), doors: w.nearDoors({ s: p.s, y: p.y }, 1.5).map((d) => d.id) });
  });
  ok('anchors.unique-ids', new Set(anchors.map((a) => a.id)).size === anchors.length && anchors.length > 0, anchors.length);
  ok('anchors.finite', anchors.every((a) => Number.isFinite(a.s) && Number.isFinite(a.y) && a.tol > 0 && a.label), anchors.filter((a) => !(Number.isFinite(a.s) && Number.isFinite(a.y) && a.tol > 0 && a.label)).map((a) => a.id));
  ok('anchors.standing-walkable', anchors.every((a) => a.ground.length > 0), anchors.filter((a) => !a.ground.length).map((a) => a.id + ' ' + a.label));
  // Note: the plans may only name tables that exist (cabinToHall is the two cabin tables joined in route.run; __seg is a caller-supplied segment).
  const used = new Set(['normal', 'ack', 'resume', 'medical'].flatMap((sc) => routeMod.plan(sc).filter((s) => s.key).map((s) => s.key)));
  const missing = [...used].filter((k) => k !== 'cabinToHall' && !tables[k]);
  ok('anchors.plan-keys-exist', used.size > 0 && !missing.length && !!tables.cabinDoor && !!tables.hallWest, missing);

  // Note: Operations anchors: constants agree with the table rows and with real door ids
  const oa = routeMod.OPS_ANCHORS, near = (a, b) => Math.abs(a - b) < 1e-6;
  ok('anchors.ops-constants-in-tables', tables.opsHall && tables.opsRoom && near(oa.hallY, tables.opsHall[0].y) && near(oa.roomY, tables.opsRoom[0].y) && near(oa.roomY, oa.doorY + 1.5), { oa, hall: tables.opsHall && tables.opsHall[0].y, room: tables.opsRoom && tables.opsRoom[0].y });
  const doorRow = (id) => doors.find((d) => d.id === id);
  const roomDoor = doors.find((d) => Math.abs(d.y - oa.doorY) < 0.6 && Math.abs(w.wrap(d.s - (tables.opsRoom ? tables.opsRoom[0].s : 0))) < 3);
  const lobbyAnchor = anchors.find((a) => a.id === 'opsInside#0');
  ok('anchors.ops-doors-resolve', !!roomDoor && !!lobbyAnchor && lobbyAnchor.doors.length > 0 && !lobbyAnchor.doors.includes(roomDoor.id) && !!doorRow(lobbyAnchor.doors[0]), { roomDoor, lobby: lobbyAnchor && lobbyAnchor.doors });

  // Note: ENTRY VIA: ring directory register + the records that print an ENTRY VIA line
  const reg = H.ringKit.REGISTER.map(([fn, name, addr, via]) => ({ fn, name, addr, via: via || null }));
  const levels = H.ring.levels, sectorOf = (sP) => Math.floor((((sP % L) + L) % L) / (L / 6)) + 1;
  const stairs = H.ring.walk.stairs;
  const resolve = (via) => {
    const text = via.replace(/\s*↓\s*$/, '').toUpperCase();
    // Note: the Medical Centre entry names the Home Core portal, which is the core level's stair.
    if (text === 'HOME CORE PORTAL · HOME CORE') return { key: 'core', parts: ['HOME CORE'] };
    const key = Object.keys(levels).find((k) => levels[k].label && levels[k].label.toUpperCase() === text);
    return key ? { key, parts: text.split(' · ') } : null;
  };
  const below = reg.filter((r) => /DECK −2|HOME CORE LEVEL/.test(r.addr));
  ok('entry-via.register-has-via', below.length > 0 && below.every((r) => r.via && /↓$/.test(r.via)), below.filter((r) => !r.via || !/↓$/.test(r.via)).map((r) => r.name));
  ok('entry-via.register-unique', new Set(reg.map((r) => r.name)).size === reg.length, reg.map((r) => r.name).filter((n, i, a) => a.indexOf(n) !== i));
  const withVia = reg.filter((r) => r.via);
  const resolved = withVia.map((r) => ({ r, hit: resolve(r.via) }));
  ok('entry-via.register-resolves', withVia.length > 0 && resolved.every((x) => x.hit && x.hit.parts.every((p) => x.r.addr.toUpperCase().includes(p))), resolved.filter((x) => !x.hit || !x.hit.parts.every((p) => x.r.addr.toUpperCase().includes(p))).map((x) => x.r.name + ' via ' + x.r.via));
  const entryVia = [];
  const badStand = [], badSector = [];
  for (const { r, hit } of resolved) {
    if (!hit) continue;
    const lv = levels[hit.key], st = stairs.find((s) => Math.abs(s.sP - lv.sP) < 0.01);
    const sector = sectorOf(lv.sP), addrSector = /SECTOR (\d)/.exec(r.addr);
    // Note: the stair head on the Ring Deck is the stand point of the entry: 1.5 m before the first tread, mid-stair y.
    const stand = st ? { s: r3(st.s0 - 1.5), y: r3((st.y0 + st.y1) / 2), rho: R } : null;
    const free = stand ? w.free(stand.s, stand.y, stand.rho, false) : null;
    if (!st || !free) badStand.push(r.name);
    if (addrSector && +addrSector[1] !== sector) badSector.push(r.name + ' address S' + addrSector[1] + ' vs stair S' + sector);
    entryVia.push({ name: r.name, address: r.addr, via: r.via, level: hit.key, sector, stand, standWalkable: !!free, records: [] });
  }
  ok('entry-via.stand-walkable', entryVia.length > 0 && !badStand.length, badStand);
  ok('entry-via.address-sector-matches-stair', !badSector.length, badSector);
  // Note: the core stair row of the route table (Ring Deck exit, stair head) is the same point as the entry stand.
  const coreStand = entryVia.find((e) => e.level === 'core' && e.stand);
  const exitRow = tables.stairs && tables.stairs[tables.stairs.length - 1];
  ok('entry-via.core-stand-equals-route-exit', !!coreStand && !!exitRow && Math.abs(coreStand.stand.s - exitRow.s) < 0.01 && Math.abs(coreStand.stand.y - exitRow.y) < 0.01, { coreStand: coreStand && coreStand.stand, exitRow });
  const recs = [];
  for (const rec of H.ops.records.list()) {
    const text = rec && rec.data && typeof rec.data.text === 'string' ? rec.data.text : '';
    for (const line of text.split('\n')) {
      const m = /^ENTRY VIA: RING DECK \/ SECTOR (\d) \/ (.+)$/.exec(line.trim());
      if (m) recs.push({ id: rec.id, sector: +m[1], via: m[2] });
      else if (/^ENTRY VIA/.test(line.trim())) recs.push({ id: rec.id, sector: null, via: line.trim() });
    }
  }
  const recBad = [];
  for (const q of recs) {
    const e = entryVia.find((x) => x.via === q.via);
    if (!e) recBad.push(q.id + ': no register entry for "' + q.via + '"');
    else { if (e.sector !== q.sector) recBad.push(q.id + ': says SECTOR ' + q.sector + ', stair is in SECTOR ' + e.sector); e.records.push(q.id); }
  }
  ok('entry-via.records-match-register', recs.length > 0 && !recBad.length, recBad);

  const opsAnchors = { hallY: r3(oa.hallY), doorY: r3(oa.doorY), roomY: r3(oa.roomY) };
  return { checks, data: { opsAnchors, anchors, doors, entryVia } };
}

(async () => {
  if (mutArg) {
    const name = mutArg.slice(9);
    await runMutant(name, Object.keys(MUTANTS), async () => {
      const m = MUTANTS[name];
      const w = await boot({ settle: false, patch: m.patch });
      const { checks } = evaluate(w, m.route ? m.route(route) : route);
      const failedNames = checks.filter((c) => !c.ok).map((c) => c.name);
      const hit = failedNames.includes(m.expect);
      return { failed: hit ? failedNames.length : 0, detail: 'failed [' + failedNames.join(', ') + '], expected ' + m.expect + (hit ? '' : ' MISSING') };
    });
    return;
  }
  const w = await boot({ settle: false });
  const { checks, data } = evaluate(w, route);
  let failed = 0;
  for (const c of checks) { console.log((c.ok ? 'PASS ' : 'FAIL ') + c.name + (c.ok ? '' : ' :: ' + JSON.stringify(c.detail))); if (!c.ok) failed++; }
  console.log('INFO anchors ' + data.anchors.length + ', doors ' + data.doors.length + ', entryVia ' + data.entryVia.length);
  if (outArg) { fs.writeFileSync(outArg, JSON.stringify(data, null, 1) + '\n'); console.log('WROTE ' + outArg); }
  console.log(failed ? 'FAILED ' + failed + ' of ' + checks.length : 'ALL PASS ' + checks.length);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
