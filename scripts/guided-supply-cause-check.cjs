#!/usr/bin/env node
// Targeted RED/GREEN (F-OPS-4/RC-2): an unpowered gate leaf shows the computed supply cause and the breaker's own control location.
// Evidence class: Simulation verified (Node, candidate files). Cause states are set on the plant model directly, then read through the boundary view and the panel rows.
const { boot } = require('./lib/walkgrid.cjs');
let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };
async function main() {
  const W = await boot();
  const ev = (code) => W.w.evalIn(code);
  try {
    const gi = 0;
    ev(`globalThis.__g = { gi: ${gi}, th: H.C.GATE_THETA[${gi}], part: 'bnd.gate_' + H.C.GATE_TAGS[${gi}] + '_door_1' }`);
    const part = ev(`__g.part`), cid = ev(`H.ops.power.circuitOf(__g.part)`), cb = ev(`H.ops.power.circuit(${JSON.stringify(cid)}).feeder`);
    const src = ev(`H.ops.power.circuit(${JSON.stringify(cid)}).source`);
    const panel = () => { const rows = ev(`H.structure.gatePanelRows(__g.gi, __g.th)`); return { rows, row: (k) => (rows.find((r) => r[0] === k) || [])[1] }; };
    const view = () => ev(`H.ops.atmo.boundary(__g.part)`);
    const S = `H.ops.plant.S`;
    const own = ev(`(H.ops.controls.get(${JSON.stringify(cb + '.close_button')}) || {}).location || null`);
    ok('the feeder breaker has its own registered control with a location', !!own && /\S/.test(own.room || ''), own);
    // 1. open breaker
    ev(`${S}.breakers[${JSON.stringify(cb)}].state = 'open'; ${S}.loads[__g.part].powered = false`);
    let v = view(), p = panel();
    ok('open breaker: cause BREAKER OPEN, panel CAUSE row', v.supply && v.supply.causeText === 'BREAKER OPEN' && p.row('CAUSE') === 'BREAKER OPEN', v.supply);
    ok('open breaker: CB AT is the room of the breaker\'s own control (not a terminal lookup)', v.supply && v.supply.control && v.supply.control.id === cb + '.close_button' && own.room.startsWith(v.supply.control.room) && (p.row('CB AT') || '').startsWith(v.supply.control.room.toUpperCase()), { control: v.supply && v.supply.control, at: p.row('CB AT'), own });
    ev(`${S}.breakers[${JSON.stringify(cb)}].state = 'closed'`);
    // 2. dead bus
    const key = ev(`Object.keys(${S}.power.bus).find((k) => k === ${JSON.stringify(src)} || ${JSON.stringify(src)}.endsWith(k) || k.endsWith(${JSON.stringify(src)}.split('.').pop()))`);
    ok('source bus key found', !!key, { src, keys: ev(`Object.keys(${S}.power.bus)`) });
    ev(`${S}.power.bus[${JSON.stringify(key)}].on = false`);
    v = view(); p = panel();
    ok('closed breaker, dead bus: cause BUS .. DEAD (breaker not blamed)', v.supply && v.supply.breakerState === 'closed' && /^BUS S\d DEAD$/.test(v.supply.causeText) && /^BUS S\d DEAD$/.test(p.row('CAUSE') || ''), { supply: v.supply, cause: p.row('CAUSE') });
    ev(`${S}.power.bus[${JSON.stringify(key)}].on = true`);
    // 3. load shed
    ev(`${S}.loads[__g.part].shed = true`);
    v = view(); p = panel();
    ok('closed breaker, live bus, shed load: cause LOAD SHED', v.supply && v.supply.causeText === 'LOAD SHED' && p.row('CAUSE') === 'LOAD SHED', { supply: v.supply, cause: p.row('CAUSE') });
    ok('panel keeps SUPPLY breaker identity and CB AT in every cause', /^CB S\d\/[A-Z]+/.test(p.row('SUPPLY') || '') && !!p.row('CB AT'), p.rows);
    ev(`${S}.loads[__g.part].shed = false; ${S}.loads[__g.part].powered = true`);
    ok('powered leaf: no supply, no CAUSE row', !view().supply && !panel().rows.some((r) => r[0] === 'CAUSE'), panel().rows);
  } finally { /* Note: the geometry world needs no close. */ }
  if (failed) { console.error(failed + ' check(s) failed'); process.exitCode = 1; } else console.log('supply cause checks passed');
}
main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
