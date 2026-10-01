// Note: fast route probe on scripts/lib (the slow original was removed, see git 7f1257b): same plan, waypoints, shots and assertions; unpaced by default, fixture legs with --from/--to.
// Note: usage: node scripts/guided-h1-route-probe.fast.cjs [normal|ack|medical|resume] [--hide-records] [--from <fixture>] [--to <fixture>] [--no-shots] [--realtime] [--cold] [--accept]
const fs = require('fs');
const path = require('path');
const { probe } = require('./lib/harness.cjs');
const route = require('./lib/route.cjs');

const scenarioOf = (argv) => (argv.find((a, i) => ['normal', 'ack', 'medical', 'resume'].includes(a) && !['--from', '--to'].includes(argv[i - 1])) || 'normal');
const tagOf = (argv) => scenarioOf(argv) + (argv.includes('--hide-records') ? '-hidden-records' : '');
const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);

probe({ file: __filename, log: (argv) => `guided-h1-route-${tagOf(argv)}-${stamp}`, tag: tagOf }, async (h) => {
  const scenario = scenarioOf(h.args), hide = h.flag('--hide-records'), tag = tagOf(h.args);
  const plan = route.plan(scenario);
  // Note: medical shares the normal route up to the Home Core hall, so it starts from that fixture by default; ack and resume differ from the first step.
  let from = h.opt('--from', scenario === 'medical' ? 'hall-west' : 'fresh');
  if (h.mode.cold) from = 'fresh';
  const i0 = route.indexOf(plan, from);
  if (i0 < 0) throw new Error(`fixture ${from} is not on the ${scenario} plan`);
  const to = h.opt('--to', null), i1 = to ? route.indexOf(plan, to) + 1 : plan.length;
  if (to && i1 <= i0) throw new Error(`--to ${to} is not after --from ${from}`);
  const pg = await h.page({ fixture: from });
  // Note: --no-shots renders at every shot point (same frame sequence) but writes no PNG; the dev-loop runner uses it for pass/fail runs.
  const ctx = route.context({ page: pg, pace: h.mode.pace, capture: h.flag('--no-shots'), log: h.log, check: h.check, shotsDir: h.dirs.shots, tag: scenario + (hide ? '-hidden' : ''), shotNo0: route.shotsBefore(plan, i0) });
  await ctx.init();
  // Note: a leg that starts from the cold page saves the missing fixtures on the way (the same walk the capture does).
  if (scenario === 'normal' && !hide && !h.mode.cold) ctx.onFixture = async (id) => {
    const fixtures = require('./lib/fixtures.cjs');
    if (id === 'fresh' || fixtures.load(id, h.session.bundle)) return;
    const snap = await fixtures.snapshot(pg.page);
    fixtures.store(id, h.session.bundle, { raw: snap.raw, sig: snap.sig, bytes: snap.bytes, pace: h.mode.pace, capturedBy: 'route probe normal walk' });
    h.log(`# fixture ${id} stored (t=${snap.sig.t})`);
  };
  const out = Object.assign(ctx.out, { mode: scenario, hide, from, to, pace: h.mode.pace });
  if (hide) {
    out.hidden = await pg.page.evaluate(() => {
      // Note: E4 removed records.ops.wayfinding; the probe hides whatever records.ops.* records exist, so the route may not depend on any of them.
      const hidden = [];
      for (const r of H.ops.records.list((x) => String(x.id).startsWith('records.ops.'))) { r.copies = [{ store: 'store.hidden_for_probe', ok: false }]; hidden.push(r.id); }
      return hidden;
    });
  }
  out.start = await pg.page.evaluate(async () => ({ t: H.ops.clock.t, clock: H.ops.clock.fmt(), at: window.__walk.cur(), cw: (await H.simThread.read('cw.active', [])).map((a) => ({ id: a.id, cls: a.cls, acked: a.acked, title: a.title })) }));
  h.log('start', JSON.stringify(out.start));
  try { await route.run(ctx, plan, i0 + 1, i1); }
  finally {
    if (pg.errors.length) h.log('page errors', pg.errors.slice(0, 5));
    fs.mkdirSync(h.dirs.shots, { recursive: true });
    fs.writeFileSync(path.join(h.dirs.shots, `h1-manifest-${tag}${from !== 'fresh' || to ? '-' + from + '-' + (to || 'end') : ''}-${stamp}.json`), JSON.stringify(out, null, 1));
  }
});
