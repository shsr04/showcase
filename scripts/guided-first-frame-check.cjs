// Note: C-012 / F-ops-2: the first mirrored frame of a pressed control must not read Ready before the worker answers events.get. No browser.
// Note: the page replica returns null for events.get until the worker answers (WORKER_ONLY in 96-ops-sim-host.js); here the same null is injected on the real Node world.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSimulation } = require('./lib/simulation.cjs');
// Note: --mutate=ready-on-pending copies the worker JS and removes the pending-press line; the run must then fail (runner entry expects exit 1).
function sourceDir() {
  const src = path.resolve(__dirname, '../public/endurance/js');
  if (!process.argv.includes('--mutate=ready-on-pending')) return src;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'first-frame-mutant-'));
  for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dir, f));
  const f = path.join(dir, '95-ops-controls.js'), t = fs.readFileSync(f, 'utf8'), from = "if (!ev && s && s.last) return mkStatus('accepted', 'Press sent'";
  if (!t.includes(from)) { console.log('FAIL mutant is stale'); process.exit(2); }
  fs.writeFileSync(f, t.replace(from, "if (false) return mkStatus('accepted', 'Press sent'"));
  return dir;
}
(async () => {
  const w = createSimulation({ seed: 731, directory: sourceDir() });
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
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e.stack); process.exit(1); });
