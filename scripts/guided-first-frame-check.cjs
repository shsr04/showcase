// Note: C-012 / F-ops-2: the first mirrored frame of a pressed control must not read Ready before the worker answers events.get. No browser.
// Note: the page replica returns null for events.get until the worker answers (WORKER_ONLY in 96-ops-sim-host.js); here the same null is injected on the real Node world.
const { createSimulation } = require('./lib/simulation.cjs');
const { withMutantDir, runMutant } = require('./lib/mutate.cjs');
// Note: --mutate=ready-on-pending copies the worker JS and removes the pending-press line; the run must then fail (runner entry expects exit 1).
const MUTANTS = { 'ready-on-pending': [['95-ops-controls.js', "if (!ev && s && s.last) return mkStatus('accepted', 'Press sent'", "if (false) return mkStatus('accepted', 'Press sent'"]] };
const mutArg = process.argv.find((a) => a.startsWith('--mutate='));
async function run(directory) {
  const w = createSimulation({ seed: 731, directory });
  let bad = 0;
  const check = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' :: ' + JSON.stringify(d))); if (!ok) bad++; };
  try {
    await w.init(); await w.jump(301);
    const O = w.sandbox.H.ops, PC = O.panelControls;
    const ids = PC.list().filter((c) => !c.foreign && c.kind === 'button' && !c.guard && !/^cw\./.test(c.id)).slice(0, 6).map((c) => c.id);
    const real = O.events.get;
    for (const id of ids) {
      const unpressed = PC.status(id);
      check(id + ': unpressed control reads Ready (no press, nothing to wait for)', unpressed.state === 'ready' && unpressed.text === 'Ready', unpressed);
      PC.operate(id, undefined, { by: 'player', hold: false });
      await w.jump(1);
      const last = O.controls.state(id).last;
      O.events.get = () => null; // Note: first mirrored frame: the press is known, its event is not mirrored yet.
      let first;
      try { first = PC.status(id); } finally { O.events.get = real; }
      check(id + ': first mirrored frame (event not yet mirrored) does not read Ready', !!last && first.state !== 'ready' && first.text !== 'Ready' && first.event === last, { last, first });
      const later = PC.status(id);
      check(id + ': after the worker answers the real state shows (event ' + last + ')', later.event === last, { first: first.text, later: later.text });
    }
  } finally { w.close(); }
  console.log(bad ? 'FIRST-FRAME FAIL ' + bad : 'FIRST-FRAME OK');
  return bad;
}
(async () => {
  if (mutArg) {
    const name = mutArg.slice(9);
    await runMutant(name, Object.keys(MUTANTS), async () => ({ failed: await withMutantDir({ edits: MUTANTS[name], prefix: 'first-frame' }, run), detail: 'first-frame property failed' }));
    return;
  }
  process.exit((await run()) ? 1 : 0);
})().catch((e) => { console.error(e.stack); process.exit(1); });
