// Note: Simulation regression (no browser): opening t=-299 -> t=2 (E5 cautions), +1 h, +12 h jump, save, restore, +60 s, no boot errors.
// Usage: node scripts/guided-regress-check.cjs [--seeds 731,4242]   (or env REGRESS_SEEDS=731,4242)
// Note: DEFAULT is ONE seed (731, about 48 s measured in Thread 014 on a shared machine). The second seed 4242 is opt-in via --seeds 731,4242 or REGRESS_SEEDS; each added seed costs about the same again.
const path = require('node:path');
const vm = require('node:vm');
const { createSimulation } = require(path.resolve(__dirname, 'lib/simulation.cjs'));

const argIx = process.argv.indexOf('--seeds');
const seeds = String((argIx >= 0 && process.argv[argIx + 1]) || process.env.REGRESS_SEEDS || '731').split(',').map(Number);

(async () => {
  let bad = 0;
  const rd = (w, s) => vm.runInContext(s, w.sandbox);
  const st = (w, tag) => {
    const o = JSON.parse(rd(w, 'JSON.stringify({t:H.ops.clock.t,clk:H.ops.clock.fmt(),cw:H.ops.cw.active().map(a=>a.code+(a.acked?"*":"")),ops:H.ops.op.list().length,err:(H.errors||[]).length})'));
    console.log(tag, JSON.stringify(o));
    return o;
  };
  const bootErr = (w) => w.messages.filter((m) => m.type === 'boot-error' || (m.type === 'error' && !m.requestId));
  console.log('seeds: ' + seeds.join(','));
  for (const seed of seeds) {
    console.log('=== seed', seed);
    const w = createSimulation({ seed, search: '?newrun=1' });
    try {
      await w.init();
      const a = st(w, 'fresh      ');
      if (a.t !== -299) { bad++; console.log('FAIL pre-roll start t', a.t); }
      await w.jump(301); const b = st(w, 't=2 start   ');
      if (b.t !== 2 || b.clk !== 'D214 10:05:01') { bad++; console.log('FAIL E5 t=2'); }
      const codes = b.cw.join().replace(/\*/g, '').split(',').sort().join();
      console.log('E5 opening cautions', codes, (codes === 'IMPACT,TRIP' ? 'OK' : 'UNEXPECTED'));
      if (codes !== 'IMPACT,TRIP') bad++;
      await w.jump(3600); st(w, '+1 h       ');
      await w.jump(43200); const d = st(w, '+12 h (+13h)');
      await w.command('save.now', ['regress']);
      const snap = await w.serialize(); console.log('serialize bytes', JSON.stringify(snap).length);
      const stg = w.storage();
      const w2 = createSimulation({ seed, search: '', storage: stg });
      try {
        await w2.init(); const e = st(w2, 'restored    ');
        if (Math.abs(e.t - d.t) > 1e-6) { bad++; console.log('FAIL restore advanced clock', d.t, e.t); }
        await w2.jump(60); st(w2, 'restored+60s');
        if (bootErr(w2).length) { bad++; console.log('FAIL boot-error w2', bootErr(w2)); }
      } finally { w2.close(); }
      if (bootErr(w).length) { bad++; console.log('FAIL boot-error w', bootErr(w)); }
      const errs = w.messages.filter((m) => m.type === 'error');
      console.log('error messages', errs.length, errs.slice(0, 3).map((m) => m.error || JSON.stringify(m).slice(0, 200)));
      if (errs.length) bad++;
    } catch (e) { bad++; console.log('THROWN', (e && e.stack) || e); } finally { w.close(); }
  }
  console.log(bad ? 'REGRESS FAIL ' + bad : 'REGRESS OK');
  process.exit(bad ? 1 : 0);
})();
