'use strict';
// Note: seed-731 dead-end fixture (design-ui 7.C-003.4): spare fixed in the binding, REPAIR pressed, hull breaker left tripped; headless, no browser.
const { createSimulation } = require('./simulation.cjs');

const BIND = 'bind.receiver_b_repair_button', STALE = 'stores.locker_a.link_03', SPARE = 'stores.service_link_module_b';
const MAIN = 'comms.receiver_b.repair_button', BACK = 'comms.receiver_b.repair_backup_button', TERM = 'term.robotics.prog', ROBOT = 'robots.service_unit_a';
const BREAKER = 'power.cb.s4.hull', DOOR = 'bnd.hull_door_4';

// Note: waits until the automatic link_recovery replace order has finished and the robot is idle (the state the player meets).
async function settle(w, O) {
  const auto = () => O.op.list((o) => o.device === ROBOT && o.member === 'replace_module')[0];
  for (let t = 0; !(auto() && O.op.finished(auto())) && t < 4000; t += 30) await w.jump(30);
  for (let i = 0; i < 60; i++) { const r = O.robots.list().find((x) => x.id === ROBOT); if (!r.move && !r.task && !r.job) break; await w.jump(30); }
}

// Note: opts {directory, stalePress: true presses REPAIR once with the stale spare first}; returns {w, O, ev, stale} with the fix saved and REPAIR pressed (t = 0 of the dead end).
async function build(opts = {}) {
  const w = createSimulation({ seed: 731, directory: opts.directory });
  await w.init(); await w.jump(301);
  const O = w.sandbox.H.ops;
  await settle(w, O);
  let stale = null;
  if (opts.stalePress) {
    // Note: the stale-spare press fails with E-STO-0303; its Next line must send the player to the binding on the Ops tablet.
    stale = O.controls.press(MAIN, { by: 'fixture' }, { hold: false });
    for (let t = 0; t < 900; t += 30) {
      await w.jump(30);
      const o = O.op.list((x) => x.device === ROBOT && x.member === 'replace_module' && x.origin && x.origin.event === stale.id)[0];
      if (o && O.op.finished(o)) break;
    }
    await settle(w, O);
  }
  const s = O.prog.save(BIND, O.prog.get(BIND).active.text.split(STALE).join(SPARE), TERM);
  if (!s || !s.ok) throw new Error('fixture: binding save refused ' + JSON.stringify(s));
  const ev = O.controls.press(MAIN, { by: 'fixture' }, { hold: false });
  return { w, O, ev, stale };
}

// Note: the dead-end start save (blocked state, +700 s) as worker storage, for stills and the blind seat (localStorage endurance.run.v1).
async function saveBlocked(opts = {}) {
  const f = await build(opts);
  try {
    await f.w.jump(700);
    await f.w.command('save.now', ['dead-end fixture seed 731']);
    return f.w.storage();
  } finally { f.w.close(); }
}

module.exports = { build, settle, saveBlocked, BIND, STALE, SPARE, MAIN, BACK, TERM, ROBOT, BREAKER, DOOR };

// Note: CLI: node scripts/lib/dead-end-fixture.cjs <out.json> writes the blocked-state storage.
if (require.main === module) {
  const out = process.argv[2];
  if (!out) { console.error('usage: dead-end-fixture.cjs <out.json>'); process.exit(2); }
  saveBlocked().then((st) => { require('node:fs').writeFileSync(out, JSON.stringify(st)); console.log('dead-end fixture written: ' + out + ' keys ' + Object.keys(st).join(',')); })
    .catch((e) => { console.error(e && e.stack || e); process.exit(1); });
}
