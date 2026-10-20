'use strict';
// Note: the two terminal states the UI checks scan: a fresh run after the opening (+301 s) and the seed-731 dead end (spare fixed, REPAIR pressed, +700 s); DOM stub, headless.
const BIND = 'bind.receiver_b_repair_button', STALE = 'stores.locker_a.link_03', SPARE = 'stores.service_link_module_b', MAIN = 'comms.receiver_b.repair_button';

// Note: waits until the automatic link_recovery replace order has finished and the robot is idle, as the player meets it.
async function settle(R) {
  const auto = () => R.ev(`const O = H.ops; const o = O.op.list((x) => x.device === 'robots.service_unit_a' && x.member === 'replace_module')[0]; return o ? O.op.finished(o) : false;`);
  for (let t = 0; !auto() && t < 4000; t += 30) await R.w.jump(30);
  for (let i = 0; i < 60; i++) { if (R.ev(`const r = H.ops.robots.list().find((x) => x.id === 'robots.service_unit_a'); return !r.move && !r.task && !r.job;`)) break; await R.w.jump(30); }
}

// Note: calls fn('fresh') then, after the dead-end steps, fn('dead-end'); returns after both.
async function eachState(R, fn) {
  await R.w.jump(301);
  await fn('fresh');
  await settle(R);
  const saved = R.ev(`const O = H.ops; return O.prog.save(${JSON.stringify(BIND)}, O.prog.get(${JSON.stringify(BIND)}).active.text.split(${JSON.stringify(STALE)}).join(${JSON.stringify(SPARE)}), 'term.robotics.prog').ok;`);
  if (!saved) throw new Error('ui-states: the dead-end binding save was refused');
  R.ev(`H.ops.controls.press(${JSON.stringify(MAIN)}, { by: 'fixture' }, { hold: false }); return 1;`);
  await R.w.jump(700);
  await fn('dead-end');
}

// Note: every terminal x view pair as fn(term, view, root); a view that renders nothing is skipped.
function eachView(R, fn) {
  for (const t of R.terminals()) for (const v of R.views(t.id)) { const root = R.render(t.id, v); if (root) fn(t, v, root); }
}

module.exports = { settle, eachState, eachView };
