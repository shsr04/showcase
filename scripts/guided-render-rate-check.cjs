'use strict';
// Note: RC16-render-1/2, RC16-g3-2: worker-mode terminal views render at most 2 Hz and never wipe a focused input (C-012 AC5, E-020).
// Note: Evidence class: Simulation verified (Node, DOM stub, fake worker-mode simThread with 5 ms read latency, virtual clock at 10 Hz for 10 s).
const { createRenderer } = require('./lib/render-smoke.cjs');
const { runMutant, withMutantDir, broken } = require('./lib/mutate.cjs');
const MUT = process.env.RR_MUTANT || '';
// Note: usage: [RR_MUTANT=NAME] [RR_DEBUG=1] node scripts/guided-render-rate-check.cjs; RR_DEBUG prints the virtual render timestamps per run.
let failed = 0, firstFail = '';
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail).slice(0, 400))); if (!cond) { if (!failed) firstFail = name + ' :: ' + JSON.stringify(detail).slice(0, 160); failed++; } };
// Note: a mutant is a real source edit in a temporary copy of the worker files; the check must fail on it.
const MUTANTS = {
  // Attention: anchors name the shared gate; a weak repair that renders every completion or passes full=true must fail.
  'ungated-completion': ['87-ops-ui.js', "if (ui.renderAt !== null && now - ui.renderAt < RENDER_GAP) return false;", ''],
  'full-completion': ['87-ops-ui.js', "renderView(false);\n    return true;\n  }", "renderView(true);\n    return true;\n  }"],
  'never-render': ['87-ops-ui.js', "ui.dirty = true;\n    return flushRender(", "ui.dirty = false;\n    return flushRender("],
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Note: largest number of renders in any half-open window (t - 1, t] over the recorded virtual timestamps.
const maxPerSecond = (stamps) => stamps.reduce((m, t) => Math.max(m, stamps.filter((u) => u > t - 1 - 1e-9 && u <= t + 1e-9).length), 0);
// Note: runs every probe on source dir `dir` (undefined = the product tree); returns the failure count.
async function main(dir) {
  const R = await createRenderer({ directory: dir });
  const sb = R.w.sandbox;
  try {
    const terms = R.terminals();
    const ops = terms.find((t) => t.role === 'ops'), prog = terms.find((t) => t.role === 'prog');
    let virt = 100;
    sb.performance.now = () => virt * 1000;
    // Note: the fake worker answers reads from the in-context simulation after 5 ms, like postMessage latency.
    R.ev(`
      const call = (p, a) => { const parts = p.split('.'); const owner = parts.slice(0, -1).reduce((o, k) => o && o[k], H.ops); const f = owner && owner[parts[parts.length - 1]]; try { return typeof f === 'function' ? f.apply(owner, a || []) : null; } catch (e) { return null; } };
      const clean = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
      H.simThread = { mode: 'worker', ready: true,
        read: (p, a) => new Promise((res) => setTimeout(() => res(clean(call(p, a))), 5)),
        readSnapshot: (p, a) => new Promise((res) => setTimeout(() => res({ value: clean(call(p, a)), sampledAt: H.ops.clock.t }), 5)) };
      H.time = H.time || { real: 0 };
      const M = H.modules.find((m) => m.name === 'ops-ui'); globalThis.__opsUpdate = () => M.update.call(M);
      return 1;`);
    const step = async () => { virt += 0.1; R.ev(`H.time.real = ${virt}; __opsUpdate(); return 1;`); await sleep(14); };
    const count = () => R.ev('return H.ops.ui.renderCount();');
    async function run(label, term, view, withInput) {
      R.ev(`H.time.real = ${virt}; H.ops.ui.open(${JSON.stringify(term.id)}); H.ops.ui.setView(${JSON.stringify(view)}); return 1;`);
      // Note: first load: reads started by the open render must reach the screen within 1 s without waiting for the next 1 Hz tick.
      let early = 0, firstLoad = 0;
      for (let i = 0; i < 12; i++) { await step(); if (i === 0) early = count(); if (i === 8) firstLoad = count() - early; }
      let probe = null;
      // Note: focus lands right after a tick render, while its reads are in flight; the completions then arrive over the focused input.
      if (withInput) {
        for (let i = 0; i < 30 && probe === null; i++) {
          const before = count();
          virt += 0.1; R.ev(`H.time.real = ${virt}; __opsUpdate(); return 1;`);
          if (count() > before) probe = R.ev(`const m = document.querySelector('.main'); const i = document.createElement('input'); i.className = 'rr-probe'; m.appendChild(i); i.focus(); return document.activeElement === i;`);
          await sleep(14);
        }
      }
      const stamps = [];
      let last = count();
      for (let i = 0; i < 100; i++) {
        await step();
        const n = count();
        for (let k = last; k < n; k++) stamps.push(+(virt).toFixed(3));
        last = n;
      }
      const per = maxPerSecond(stamps);
      if (process.env.RR_DEBUG) console.log(JSON.stringify(stamps));
      console.log(label + ': ' + stamps.length + ' renders in 10 s, max ' + per + ' in any 1 s window');
      const survived = withInput ? R.ev(`const i = document.querySelector('.rr-probe'); return !!(i && i.isConnected && document.activeElement === i);`) : null;
      R.ev('H.ops.ui.close(); return 1;');
      return { stamps, per, probe, survived, firstLoad };
    }
    for (const [label, term, view] of [['Ops Subsystems', ops, 'overview'], ['Ops Work', ops, 'work'], ['Programming Traces', prog, 'runs']]) {
      const r = await run(label, term, view, false);
      ok(label + ': renders <= 2 per second (worker mode, 10 s)', r.per <= 2, { per: r.per, n: r.stamps.length });
      // Note: liveness; a gate that never renders would hide fresh data.
      ok(label + ': first load: a completion-fed render within 0.9 s of open (not only the 1 Hz tick)', r.firstLoad >= 1, r.firstLoad);
      ok(label + ': still refreshes (>= 8 renders in 10 s)', r.stamps.length >= 8, r.stamps.length);
      const f = await run(label + ' with focused input', term, view, true);
      ok(label + ': focused input exists before the run', f.probe === true, f.probe);
      ok(label + ': focused input survives 10 s of refresh (not wiped, still focused)', f.survived === true, f.survived);
    }
  } finally { R.close(); }
  console.log(failed ? 'FAILED ' + failed : 'ALL PASS');
  return failed;
}

if (MUT) {
  // Note: an exception thrown from a product timer bypasses the promise chain, so it is a broken mutant (exit 2), never a kill.
  for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => broken(MUT, e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e));
  // Note: a crash or a stale anchor is exit 2 via the lib; only the failed probes kill the mutant.
  runMutant(MUT, Object.keys(MUTANTS), () => {
    const [file, from, to] = MUTANTS[MUT];
    return withMutantDir({ edits: [[file, from, to]], prefix: 'rr-mut' }, async (dir) => { await main(dir); return { failed, detail: firstFail }; });
  });
} else {
  main(undefined).then((f) => process.exit(f ? 1 : 0), (e) => { console.error('CRASH', e && e.stack); process.exit(2); });
}
