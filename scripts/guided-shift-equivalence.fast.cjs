// Note: group D consequence-equivalence probe for the E-004 shift: the same seed on the pre-shift reference bundle (impact t=300) and the bundle under test (impact t=1), compared in ship-clock time.
// Note: usage: node scripts/guided-shift-equivalence.fast.cjs --no-daemon [--name RUN] [--horizon 3600]; GUIDED_REF_BUNDLE overrides the reference copy, GUIDED_BUNDLE the bundle under test.
// Note: tolerances, fixed before the first run:
//   (a) plant state: numeric leaves of persist.snapshot().parts with time-valued keys shifted by 299 s; |d| <= 1e-6 + 1e-3*|old| per leaf (0.1 %), non-numeric leaves equal; pre-impact (impact - 0.25 s) and at control (impact + 1 s).
//   (b) ops.rng.state(): exact equality (integer), pre-impact and at control.
//   (c) cascade timeline (events hist, C&W hist, damage logs, diag codes) as (ship clock, label) sequences: same labels in the same order, clock |d| <= 1 s; expectDetail outcomes equal.
//   (d) contact windows: same ids, open/close/pass clock |d| <= 1 s; eclipse and Thalia/relay positions at 24 common ship-clock samples: relative vector |d| <= 1e-6, eclipse flags equal.
//   (e) flare: SPE ship clock equal (text), |dt| <= 0.
//   (f) records: same id order; provenance and copy stamps in ship clock |d| <= 1 s.
//   (g) sun fraction samples: both missing (null/NaN/undefined) counts as equal; one missing is a mismatch; both numbers |d| <= 1e-6.
//   (h) named leaves (loop B temperature/flow, loop A bypass request, battery SOC): logged old vs new at each checkpoint, numeric |d| <= 1e-6 + 1e-3*|old| after the time shift, a leaf missing on one side only is a mismatch.
// Note: seed pin: both bundles load with ?opsSeed=SEED (default 12345, override --seed N), so ops.rng.state() and parts.run.seed start identical; --horizon takes seconds or a comma list and the compare also runs at 3600 and 21600 when below the final horizon (CW-4 and the flare lie ~10 h after impact, so use --horizon 43200 to cover them).
// Note: the exit code is 0 only if every check passes.
const path = require('path');
const { probe } = require('./lib/harness.cjs');
const { WALK_QUERY } = require('./lib/browser.cjs');

const SHIFT_S = 299;
const OLD = { incident: 300, start: 301 }, NEW = { incident: 1, start: 2 };
const REF = process.env.GUIDED_REF_BUNDLE || '/home/simon/PersonalProjects/showcase/tmp/main-dev-loop/guided-exploration/ledger/thread-005/bundle-7685a38b-reference.html';
const TOL = { rel: 1e-3, abs: 1e-6, clock: 1, vec: 1e-6, sun: 1e-6 };
const NAMED = { loopBTemp: /thermal\.loop_b.*(temp|\.T$|\.t_)/i, loopBFlow: /thermal\.loop_b.*(flow|mdot)/i, loopABypass: /thermal\.loop_a\.bypass_valve\.position_request\.v\.v$|loop_a.*bypass/i, batterySoc: /socPct|storage_charge|batt(ery)?\.[a-z_.]*(soc|charge)/i };
const NAMED_SRC = Object.fromEntries(Object.entries(NAMED).map(([k, r]) => [k, [r.source, r.flags]]));
const missing = (v) => v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v));
const sunDiff = (a, b) => (missing(a) && missing(b) ? 0 : missing(a) || missing(b) ? Infinity : Math.abs(a - b));
// Note: keys whose numeric value is a world time; they are compared after subtracting the 299 s shift from the reference value.
const TIME_KEY = /^(t|t0|t1|at|since|until|ackBy|created|endedAt|start|end|open|close|next|nextRandom|last|lastT|tl|from|to|due|expires|startedAt|doneAt|time|updated|changed|logged|started|ended|lastEval|lastFire|nextDue|lastTrip|completed|finished|tLast|tFirst)$|(At|T|Time|Until|Since)$/;

// Note: in-page collector; mode 'state' reads the plant/rng, 'timeline' reads logs, records and windows.
const COLLECT = (args) => {
  const O = H.ops, F = O.flight, s = O.persist.snapshot();
  const fmt = (t) => (Number.isFinite(t) ? O.clock.fmt(t) : null);
  const out = { t: O.clock.t, clock: O.clock.fmt(), rng: O.rng.state(), snapRng: s.rng, seed: s.parts.run && s.parts.run.seed };
  const fl = (o, pre, acc) => { if (o && typeof o === 'object') { for (const [k, v] of Object.entries(o)) fl(v, pre ? pre + '.' + k : k, acc); } else acc[pre] = o; return acc; };
  const fp = fl(s.parts, '', {});
  out.named = {};
  for (const [nm, rs] of Object.entries(args.named)) out.named[nm] = Object.fromEntries(Object.entries(fp).filter(([k, v]) => new RegExp(rs[0], rs[1]).test(k) && typeof v === 'number' && !/\.(t|changed|logged)$/.test(k)).slice(0, 12));
  const sc = F.scenario(), deb = sc.events.find((e) => e.kind === 'debris' && e.zone === 'ext.ring.s4');
  const exp = deb && deb.expectDetail;
  const eq = (id) => { const e = O.equip.get(id); return { alive: O.equip.alive ? O.equip.alive(id) : null, e: e && JSON.parse(JSON.stringify(e, (k, v) => (typeof v === 'function' ? undefined : v))) }; };
  out.expect = exp ? Object.fromEntries(Object.entries(exp).map(([k, ids]) => [k, Object.fromEntries(ids.map((id) => [id, eq(id)]))])) : null;
  out.ctlB = eq('thermal.controller_b');
  if (args.mode === 'state') { out.parts = s.parts; return out; }
  out.parts = null;
  const p = s.parts;
  const ev = (a, lab) => (a || []).map((x) => ({ t: x.t !== undefined ? x.t : x.at, label: lab(x) }));
  out.tl = {
    events: ev(p.events.hist, (x) => [x.id || x.event, x.kind].join('/')),
    cw: ev(p.cw.hist, (x) => [x.id || x.code || x.key, x.state || x.kind || x.ev || ''].join('/')),
    damage: ev(p.damage.log, (x) => [x.id || x.target || x.dev, x.kind || x.mode || ''].join('/')),
    plantDamage: ev(p.plant.damageLog, (x) => [x.id || x.target || x.dev, x.kind || x.mode || ''].join('/')),
    diag: ev(p.core.diag, (x) => [x.code, x.device || x.dev || ''].join('/')),
    flightEvents: (F.events() || []).map((e) => ({ t: e.t, label: [e.event, e.kind].join('/') })),
  };
  for (const k of Object.keys(out.tl)) out.tl[k] = out.tl[k].map((x) => Object.assign(x, { clock: fmt(x.t) }));
  out.wins = F.windows(8, { all: true }).map((w) => ({ id: w.id, open: fmt(w.open), close: fmt(w.close), passStart: fmt(w.passStart), passEnd: fmt(w.passEnd), openT: w.open, closeT: w.close, psT: w.passStart, peT: w.passEnd }));
  out.spe = { t: O.campaign.SPE.t, clock: fmt(O.campaign.SPE.t) };
  // Note: positions at 24 common ship-clock samples, one every 15 min from the impact clock; args.t0 is the impact world time of this bundle.
  out.samples = [];
  for (let i = 0; i < 24; i++) {
    const t = args.t0 + i * 900;
    let ecl = null; try { ecl = F.eclipse(t); } catch (e) { ecl = 'err:' + e.message; }
    out.samples.push({ clock: fmt(t), moon: F.moonPos(t), relay: F.relayPos(t), gateway: F.gatewayPos(t), r: F.propagate(t).r, ecl: ecl && typeof ecl === 'object' ? { inEclipse: ecl.inEclipse, entry: fmt(ecl.entry), exit: fmt(ecl.exit), lenS: Math.round(ecl.lenS) } : ecl, sun: F.sunFrac ? (() => { try { return F.sunFrac(t); } catch (e) { return null; } })() : null });
  }
  out.recs = O.records.list().map((r) => ({ id: r.id, prov: r.provenance && fmt(r.provenance.t), copies: (r.copies || []).map((c) => fmt(c.t)) }));
  return out;
};

// Note: flattens an object to path -> leaf.
const flat = (o, pre = '', acc = {}) => {
  if (o && typeof o === 'object') { for (const [k, v] of Object.entries(o)) flat(v, pre ? pre + '.' + k : k, acc); if (!Object.keys(o).length) acc[pre] = Array.isArray(o) ? '[]' : '{}'; }
  else acc[pre] = o;
  return acc;
};
const diffState = (a, b) => {
  const fa = flat(a), fb = flat(b), out = [];
  for (const k of new Set([...Object.keys(fa), ...Object.keys(fb)])) {
    const x = fa[k], y = fb[k], key = k.split('.').pop();
    if (typeof x === 'number' && typeof y === 'number') {
      // Note: the new clock boots at t = -SHIFT_S (E-005 pre-roll), so world-time stamps read SHIFT_S lower; time-named leaves that are not stamps (T temperature, tick-based next) stay equal unshifted.
      const xs = (TIME_KEY.test(key) || /^(plant\.latch|flight\.env\.fired)\.|\.impacts\.\d+$/.test(k)) && Math.abs(x - SHIFT_S - y) <= Math.abs(x - y) ? x - SHIFT_S : x;
      // Note: ars.b is a dose-weighted time sum (sum dD*t), so it reads SHIFT_S * ars.a lower after the shift.
      const xb = /\.ars\.b$/.test(k) && typeof fa[k.replace(/b$/, 'a')] === 'number' ? x - SHIFT_S * fa[k.replace(/b$/, 'a')] : xs;
      const d = Math.abs(xb - y);
      if (d > TOL.abs + TOL.rel * Math.abs(xb)) out.push({ k, old: x, oldShifted: xb, new: y, d });
    } else if (x !== y) out.push({ k, old: x, new: y });
  }
  return out;
};
const clockS = (c) => { const m = /D(\d+) (\d+):(\d+):(\d+)/.exec(c || ''); return m ? ((+m[1] * 24 + +m[2]) * 60 + +m[3]) * 60 + +m[4] : NaN; };
const cmpSeq = (a, b) => {
  const bad = [];
  if (a.length !== b.length) bad.push({ len: [a.length, b.length] });
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    if (!x || !y || x.label !== y.label || !(Math.abs(clockS(x.clock) - clockS(y.clock)) <= TOL.clock)) bad.push({ i, old: x && x.clock + ' ' + x.label, new: y && y.clock + ' ' + y.label });
  }
  return bad;
};
const vecRel = (a, b) => { const d = Math.hypot(...a.map((v, i) => v - b[i])), n = Math.hypot(...a) || 1; return d / n; };

probe({ file: __filename, log: (argv) => 'guided-shift-equivalence' + (argv.includes('--name') ? '-' + argv[argv.indexOf('--name') + 1] : '') }, async (h) => {
  const hz = String(h.opt('--horizon', '3600')).split(',').map(Number).filter((x) => x > 0);
  const horizon = Math.max(...hz), SEED = +h.opt('--seed', 12345);
  const cps = [...new Set([...[3600, 21600].filter((x) => x < horizon), ...hz])].sort((a, b) => a - b);
  const TEST = h.session.bundle;
  h.log('# reference bundle: ' + REF + ' sha256 ' + require('./lib/evidence.cjs').bundleSha(REF));
  h.log('# tolerances: ' + JSON.stringify(TOL) + '; checkpoints after control ' + JSON.stringify(cps) + '; opsSeed ' + SEED);
  const open = async (bundle, query) => { h.session.bundle = bundle; try { return await h.page({ query: query + '&opsSeed=' + SEED, settle: 0, walker: false }); } finally { h.session.bundle = TEST; } };
  // Note: track 1, fresh start (normal opening advance) on the main thread; track 2, a ?pos= view link at t=0 stepped by hand to just before the impact.
  const [fo, fn] = await Promise.all([open(REF, WALK_QUERY + '&simThread=main'), open(TEST, WALK_QUERY + '&simThread=main')]);
  const pos = await fn.page.evaluate(() => H.player.pos.map((v) => v.toFixed(3)).join(','));
  const [vo, vn] = await Promise.all([open(REF, WALK_QUERY + '&simThread=main&pos=' + pos), open(TEST, WALK_QUERY + '&simThread=main&pos=' + pos)]);
  const col = (pg, mode, extra) => pg.page.evaluate(([C, a]) => (0, eval)('(' + C + ')')(a), [COLLECT.toString(), Object.assign({ mode, named: NAMED_SRC }, extra)]);
  const pre = async (pg, imp) => { await pg.page.evaluate(([imp]) => { const O = H.ops; const dt = imp - 0.25 - O.clock.t; if (dt > 0) O.advance(dt, Math.ceil(dt / O.clock.DT) + 2); }, [imp]); return col(pg, 'state'); };
  const [po, pn, co, cn] = [await pre(vo, OLD.incident), await pre(vn, NEW.incident), await col(fo, 'state'), await col(fn, 'state')];
  // Note: the view pages are only needed for the pre-impact state; closing them frees two browsers before the long advance.
  await Promise.all([h.closePage(vo), h.closePage(vn)]);
  h.log('pre-impact clocks', JSON.stringify({ old: [po.t, po.clock], new: [pn.t, pn.clock] }), 'control clocks', JSON.stringify({ old: [co.t, co.clock], new: [cn.t, cn.clock] }));
  // Note: named leaves are logged old vs new and checked per leaf; a leaf present on one side only is a mismatch.
  const named = (lab, a, b) => {
    const bad = [];
    for (const nm of Object.keys(NAMED)) {
      const x = a.named[nm], y = b.named[nm], keys = [...new Set([...Object.keys(x), ...Object.keys(y)])];
      h.log('(h) ' + lab + ' ' + nm + ' (' + keys.length + ' leaves)', JSON.stringify(keys.map((k) => [k, x[k], y[k]])));
      if (!keys.length) bad.push({ nm, none: true });
      for (const k of keys) { const xo = TIME_KEY.test(k.split('.').pop()) && Math.abs(x[k] - SHIFT_S - y[k]) <= Math.abs(x[k] - y[k]) ? x[k] - SHIFT_S : x[k]; if (typeof x[k] !== 'number' || typeof y[k] !== 'number' || Math.abs(xo - y[k]) > TOL.abs + TOL.rel * Math.abs(xo)) bad.push({ k, old: x[k], new: y[k] }); }
    }
    h.check('(h) ' + lab + ': named leaves (loop B temp/flow, loop A bypass, battery SOC) old vs new within tolerance', bad.length === 0, bad.slice(0, 12));
  };
  h.log('# run seed parts.run.seed pre old/new ' + po.seed + '/' + pn.seed + '; control ' + co.seed + '/' + cn.seed + '; rng pre ' + po.rng + '/' + pn.rng + ' control ' + co.rng + '/' + cn.rng);
  h.check('run seed pinned identical on both bundles', po.seed === SEED && pn.seed === SEED && co.seed === SEED && cn.seed === SEED, [po.seed, pn.seed, co.seed, cn.seed]);
  // Note: (a) plant state.
  const focus = (d) => d.filter((x) => /thermal|power|bus|soc|batt|atmo|eclss|controller_b|link|radiator|loop|pump/i.test(x.k));
  for (const [lab, a, b] of [['pre-impact (impact-0.25 s)', po, pn], ['at control (impact+1 s)', co, cn]]) {
    const d = diffState(a.parts, b.parts), f = focus(d);
    h.log('(a) ' + lab + ': ' + d.length + ' differing leaves, ' + f.length + ' in plant focus paths');
    h.log('(a) ' + lab + ' first 40 focus diffs', JSON.stringify(f.slice(0, 40)));
    { const fam = {}; for (const x of d) { const g = x.k.replace(/\.\d+(?=\.|$)/g, '.N'); fam[g] = (fam[g] || 0) + 1; } h.log('(a) ' + lab + ' diff families', JSON.stringify(Object.entries(fam).sort((p, q) => q[1] - p[1]).slice(0, 40))); }
    h.log('(a) ' + lab + ' first 25 other diffs', JSON.stringify(d.filter((x) => !f.includes(x)).slice(0, 25)));
    const dc = diffState(a.ctlB, b.ctlB);
    h.check('(a) ' + lab + ': plant snapshot leaves within tolerance', d.length === 0, { diffs: d.length, focus: f.length });
    h.check('(a) ' + lab + ': thermal.controller_b equipment state within tolerance', dc.length === 0, dc.slice(0, 10));
    h.check('(b) ' + lab + ': ops.rng.state() equal', a.rng === b.rng, { old: a.rng, new: b.rng });
    named(lab, a, b);
  }
  // Note: (c)-(f) run at every checkpoint after the same ship-clock span from control; the pages advance cumulatively in 60 s steps.
  // Warning: one synchronous task over hours of ticks grows renderer native memory to GBs (P7L1, T6H6), so each 60 s step ends the task and each checkpoint is its own evaluate.
  const step = (pg, span) => pg.page.evaluate(async ([span]) => {
    const O = H.ops; let left = span;
    while (left > 0) { const dt = Math.min(60, left); O.advance(dt, Math.ceil(dt / O.clock.DT) + 2); left -= dt; await new Promise((r) => setTimeout(r, 0)); }
    return O.clock.t;
  }, [span]);
  const grab = (pg, t0) => pg.page.evaluate(([C, t0, named]) => (0, eval)('(' + C + ')')({ mode: 'timeline', t0, named }), [COLLECT.toString(), t0, NAMED_SRC]);
  const run = async (pg, t0, tag) => {
    const outs = []; let done = 0;
    for (const cp of cps) { for (let s = done; s < cp; s += 1800) await step(pg, Math.min(1800, cp - s)); done = cp; outs.push(await grab(pg, t0)); h.log('# ' + tag + ' reached checkpoint +' + cp + ' s, clock ' + outs[outs.length - 1].clock); }
    return outs;
  };
  const w0 = Date.now();
  const [tso, tsn] = await Promise.all([run(fo, OLD.incident, 'old'), run(fn, NEW.incident, 'new')]);
  h.log('timeline advance wall ' + (Date.now() - w0) + ' ms');
  cps.forEach((cp, ci) => {
    const to = tso[ci], tn = tsn[ci], L = '[+' + cp + ' s] ';
    h.log(L + 'clocks old ' + to.clock + ' new ' + tn.clock);
    for (const k of Object.keys(to.tl)) {
      const bad = cmpSeq(to.tl[k], tn.tl[k]);
      h.log('(c) ' + L + k + ' old', JSON.stringify(to.tl[k].slice(0, 30).map((x) => x.clock + ' ' + x.label)));
      h.log('(c) ' + L + k + ' new', JSON.stringify(tn.tl[k].slice(0, 30).map((x) => x.clock + ' ' + x.label)));
      h.check('(c) ' + L + k + ' timeline same labels/order, clock within 1 s', bad.length === 0, bad.slice(0, 8));
    }
    const de = diffState(to.expect, tn.expect);
    h.log('(c) ' + L + 'expectDetail state (new)', JSON.stringify(tn.expect).slice(0, 600));
    h.check('(c) ' + L + 'expectDetail outcome states equal', de.length === 0, de.slice(0, 10));
    h.check('(b) ' + L + 'ops.rng.state() equal', to.rng === tn.rng, { old: to.rng, new: tn.rng });
    named(L.trim(), to, tn);
    // Note: (d) contact windows, eclipse, Thalia, relay.
    h.log('(d) ' + L + 'windows old', JSON.stringify(to.wins.map((w) => [w.id, w.open, w.close, w.passStart, w.passEnd])));
    h.log('(d) ' + L + 'windows new', JSON.stringify(tn.wins.map((w) => [w.id, w.open, w.close, w.passStart, w.passEnd])));
    const wb = to.wins.map((w, i) => { const v = tn.wins[i]; const ds = v ? ['open', 'close', 'passStart', 'passEnd'].map((k) => (w[k] === null && v[k] === null ? 0 : Math.abs(clockS(w[k]) - clockS(v[k])))) : [NaN]; return { id: w.id, newId: v && v.id, maxD: Math.max(...ds.map((x) => (Number.isNaN(x) ? Infinity : x))) }; });
    h.check('(d) ' + L + 'contact windows: same ids, open/close/pass clock within 1 s', to.wins.length === tn.wins.length && wb.every((x) => x.id === x.newId && x.maxD <= TOL.clock), wb);
    if (ci > 0) return;
    const sv = to.samples.map((a, i) => { const b = tn.samples[i]; return { clock: [a.clock, b.clock], moon: vecRel(a.moon, b.moon), relay: vecRel(a.relay, b.relay), gateway: vecRel(a.gateway, b.gateway), orbit: vecRel(a.r, b.r), ecl: JSON.stringify(a.ecl) === JSON.stringify(b.ecl), sun: sunDiff(a.sun, b.sun), sunOld: a.sun, sunNew: b.sun }; });
    h.log('(d) sample eclipse old/new [0..3]', JSON.stringify(to.samples.slice(0, 4).map((x) => [x.clock, x.ecl, x.sun])), JSON.stringify(tn.samples.slice(0, 4).map((x) => [x.clock, x.ecl, x.sun])));
    const vmax = (k) => Math.max(...sv.map((x) => x[k]));
    h.check('(d) Thalia position at 24 common clocks within 1e-6 rel', vmax('moon') <= TOL.vec, vmax('moon'));
    h.check('(d) relay position at 24 common clocks within 1e-6 rel', vmax('relay') <= TOL.vec, vmax('relay'));
    h.check('(d) gateway position at 24 common clocks within 1e-6 rel', vmax('gateway') <= TOL.vec, vmax('gateway'));
    h.check('(d) ship orbit position at 24 common clocks within 1e-6 rel', vmax('orbit') <= TOL.vec, vmax('orbit'));
    const eb = sv.filter((x) => !x.ecl || !(x.sun <= TOL.sun));
    h.check('(d) eclipse state equal at 24 common clocks (both-missing sun counts equal)', eb.length === 0, eb.slice(0, 5));
    // Note: (e) flare.
    h.check('(e) flare (SPE) at the same ship clock', to.spe.clock === tn.spe.clock && to.spe.t - SHIFT_S === tn.spe.t, { old: to.spe, new: tn.spe });
    // Note: (f) records order and stamps.
    const rb = []; const n = Math.max(to.recs.length, tn.recs.length);
    for (let i = 0; i < n; i++) { const a = to.recs[i], b = tn.recs[i]; if (!a || !b || a.id !== b.id || a.prov !== b.prov || JSON.stringify(a.copies) !== JSON.stringify(b.copies)) rb.push({ i, old: a, new: b }); }
    const dr = (x) => x.recs.find((r) => r.id === 'records.ops.active_debris_report');
    h.log('(f) debris report old/new', JSON.stringify(dr(to)), JSON.stringify(dr(tn)), 'records', to.recs.length, tn.recs.length);
    h.check('(f) records same order, provenance and copy stamps in ship clock', rb.length === 0, rb.slice(0, 8));
  });
  // Note: flare and records are also checked at the last checkpoint, where the horizon may have passed the flare.
  {
    const to = tso[tso.length - 1], tn = tsn[tsn.length - 1], L = '[+' + cps[cps.length - 1] + ' s] ';
    h.check('(e) ' + L + 'flare (SPE) at the same ship clock', to.spe.clock === tn.spe.clock && to.spe.t - SHIFT_S === tn.spe.t, { old: to.spe, new: tn.spe });
    const rb = []; const n = Math.max(to.recs.length, tn.recs.length);
    for (let i = 0; i < n; i++) { const a = to.recs[i], b = tn.recs[i]; if (!a || !b || a.id !== b.id || a.prov !== b.prov || JSON.stringify(a.copies) !== JSON.stringify(b.copies)) rb.push({ i, old: a, new: b }); }
    h.check('(f) ' + L + 'records same order, provenance and copy stamps in ship clock', rb.length === 0, rb.slice(0, 8));
  }
  for (const pg of [fo, fn, vo, vn]) if (pg.errors && pg.errors.length) h.log('page errors', JSON.stringify(pg.errors.slice(0, 5)));
  h.check('no page errors', [fo, fn, vo, vn].every((pg) => !pg.errors.length), [fo, fn, vo, vn].map((pg) => pg.errors.length));
  void path;
});
