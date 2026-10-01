// Note: group D consequence-equivalence probe for the E-004 shift: the same seed on the pre-shift reference bundle (impact t=300) and the bundle under test (impact t=1), compared in ship-clock time.
// Note: usage: node scripts/guided-shift-equivalence.fast.cjs --no-daemon [--name RUN] [--horizon 3600]; GUIDED_REF_BUNDLE overrides the reference copy, GUIDED_BUNDLE the bundle under test.
// Note: tolerances, fixed before the first run:
//   (a) plant state: numeric leaves of persist.snapshot().parts with time-valued keys shifted by 299 s; |d| <= 1e-6 + 1e-3*|old| per leaf (0.1 %), non-numeric leaves equal; pre-impact (impact - 0.25 s) and at control (impact + 1 s).
//   (b) ops.rng.state(): exact equality (integer), pre-impact and at control.
//   (c) cascade timeline (events hist, C&W hist, damage logs, diag codes) as (ship clock, label) sequences: same labels in the same order, clock |d| <= 1 s; expectDetail outcomes equal.
//   (d) contact windows: same ids, open/close/pass clock |d| <= 1 s; eclipse and Thalia/relay positions at 24 common ship-clock samples: relative vector |d| <= 1e-6, eclipse flags equal.
//   (e) flare: SPE ship clock equal (text), |dt| <= 0.
//   (f) records: same id order; provenance and copy stamps in ship clock |d| <= 1 s.
const path = require('path');
const { probe } = require('./lib/harness.cjs');
const { WALK_QUERY } = require('./lib/browser.cjs');

const SHIFT_S = 299;
const OLD = { incident: 300, start: 301 }, NEW = { incident: 1, start: 2 };
const REF = process.env.GUIDED_REF_BUNDLE || '/home/simon/PersonalProjects/showcase/tmp/main-dev-loop/guided-exploration/ledger/thread-005/bundle-7685a38b-reference.html';
const TOL = { rel: 1e-3, abs: 1e-6, clock: 1, vec: 1e-6 };
// Note: keys whose numeric value is a world time; they are compared after subtracting the 299 s shift from the reference value.
const TIME_KEY = /^(t|t0|t1|at|since|until|ackBy|created|endedAt|start|end|open|close|next|nextRandom|last|lastT|tl|from|to|due|expires|startedAt|doneAt|time|updated)$|(At|T|Time|Until|Since)$/;

// Note: in-page collector; mode 'state' reads the plant/rng, 'timeline' reads logs, records and windows.
const COLLECT = (args) => {
  const O = H.ops, F = O.flight, s = O.persist.snapshot();
  const fmt = (t) => (Number.isFinite(t) ? O.clock.fmt(t) : null);
  const out = { t: O.clock.t, clock: O.clock.fmt(), rng: O.rng.state(), snapRng: s.rng };
  const sc = F.scenario(), deb = sc.events.find((e) => e.kind === 'debris' && e.zone === 'ext.ring.s4');
  const exp = deb && deb.expectDetail;
  const eq = (id) => { const e = O.equip.get(id); return { alive: O.equip.alive ? O.equip.alive(id) : null, e: e && JSON.parse(JSON.stringify(e, (k, v) => (typeof v === 'function' ? undefined : v))) }; };
  out.expect = exp ? Object.fromEntries(Object.entries(exp).map(([k, ids]) => [k, Object.fromEntries(ids.map((id) => [id, eq(id)]))])) : null;
  out.ctlB = eq('thermal.controller_b');
  if (args.mode === 'state') { out.parts = s.parts; return out; }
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
      const xs = TIME_KEY.test(key) && x >= SHIFT_S - 1 ? x - SHIFT_S : x;
      const d = Math.abs(xs - y);
      if (d > TOL.abs + TOL.rel * Math.abs(xs)) out.push({ k, old: x, oldShifted: xs, new: y, d });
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
  const horizon = +h.opt('--horizon', 3600);
  const TEST = h.session.bundle;
  h.log('# reference bundle: ' + REF + ' sha256 ' + require('./lib/evidence.cjs').bundleSha(REF));
  h.log('# tolerances: ' + JSON.stringify(TOL) + '; horizon ' + horizon + ' s after control');
  const open = async (bundle, query) => { h.session.bundle = bundle; try { return await h.page({ query, settle: 0, walker: false }); } finally { h.session.bundle = TEST; } };
  // Note: track 1, fresh start (normal opening advance) on the main thread; track 2, a ?pos= view link at t=0 stepped by hand to just before the impact.
  const [fo, fn] = await Promise.all([open(REF, WALK_QUERY + '&simThread=main'), open(TEST, WALK_QUERY + '&simThread=main')]);
  const pos = await fn.page.evaluate(() => H.player.pos.map((v) => v.toFixed(3)).join(','));
  const [vo, vn] = await Promise.all([open(REF, WALK_QUERY + '&simThread=main&pos=' + pos), open(TEST, WALK_QUERY + '&simThread=main&pos=' + pos)]);
  const pre = async (pg, imp) => pg.page.evaluate(([imp, C]) => { const O = H.ops; const dt = imp - 0.25 - O.clock.t; if (dt > 0) O.advance(dt, Math.ceil(dt / O.clock.DT) + 2); return (0, eval)('(' + C + ')')({ mode: 'state' }); }, [imp, COLLECT.toString()]);
  const ctl = async (pg) => pg.page.evaluate((C) => (0, eval)('(' + C + ')')({ mode: 'state' }), COLLECT.toString());
  const [po, pn, co, cn] = [await pre(vo, OLD.incident), await pre(vn, NEW.incident), await ctl(fo), await ctl(fn)];
  h.log('pre-impact clocks', JSON.stringify({ old: [po.t, po.clock], new: [pn.t, pn.clock] }), 'control clocks', JSON.stringify({ old: [co.t, co.clock], new: [cn.t, cn.clock] }));
  // Note: (a) plant state.
  const focus = (d) => d.filter((x) => /thermal|power|bus|soc|batt|atmo|eclss|controller_b|link|radiator|loop|pump/i.test(x.k));
  for (const [lab, a, b] of [['pre-impact (impact-0.25 s)', po, pn], ['at control (impact+1 s)', co, cn]]) {
    const d = diffState(a.parts, b.parts), f = focus(d);
    h.log('(a) ' + lab + ': ' + d.length + ' differing leaves, ' + f.length + ' in plant focus paths');
    h.log('(a) ' + lab + ' first 40 focus diffs', JSON.stringify(f.slice(0, 40)));
    h.log('(a) ' + lab + ' first 25 other diffs', JSON.stringify(d.filter((x) => !f.includes(x)).slice(0, 25)));
    const dc = diffState(a.ctlB, b.ctlB);
    h.check('(a) ' + lab + ': plant snapshot leaves within tolerance', d.length === 0, { diffs: d.length, focus: f.length });
    h.check('(a) ' + lab + ': thermal.controller_b equipment state within tolerance', dc.length === 0, dc.slice(0, 10));
    h.check('(b) ' + lab + ': ops.rng.state() equal', a.rng === b.rng, { old: a.rng, new: b.rng });
  }
  // Note: (c) cascade timeline after the same ship-clock span from control.
  const run = (pg) => pg.page.evaluate(([hz, C, t0]) => { const O = H.ops; let left = hz; while (left > 0) { const dt = Math.min(60, left); O.advance(dt, Math.ceil(dt / O.clock.DT) + 2); left -= dt; } return (0, eval)('(' + C + ')')({ mode: 'timeline', t0 }); }, [horizon, COLLECT.toString(), pg === fo ? OLD.incident : NEW.incident]);
  const t0 = Date.now();
  const [to, tn] = await Promise.all([run(fo), run(fn)]);
  h.log('timeline advance wall ' + (Date.now() - t0) + ' ms; clocks old ' + to.clock + ' new ' + tn.clock);
  for (const k of Object.keys(to.tl)) {
    const bad = cmpSeq(to.tl[k], tn.tl[k]);
    h.log('(c) ' + k + ' old', JSON.stringify(to.tl[k].slice(0, 30).map((x) => x.clock + ' ' + x.label)));
    h.log('(c) ' + k + ' new', JSON.stringify(tn.tl[k].slice(0, 30).map((x) => x.clock + ' ' + x.label)));
    h.check('(c) ' + k + ' timeline same labels/order, clock within 1 s', bad.length === 0, bad.slice(0, 8));
  }
  const de = diffState(to.expect, tn.expect);
  h.log('(c) expectDetail state at horizon (new)', JSON.stringify(tn.expect).slice(0, 1500));
  h.check('(c) expectDetail outcome states equal at horizon', de.length === 0, de.slice(0, 10));
  h.check('(b) ops.rng.state() equal at horizon', to.rng === tn.rng, { old: to.rng, new: tn.rng });
  const dz = diffState(to.parts || {}, tn.parts || {});
  // Note: (d) contact windows, eclipse, Thalia, relay.
  h.log('(d) windows old', JSON.stringify(to.wins.map((w) => [w.id, w.open, w.close, w.passStart, w.passEnd])));
  h.log('(d) windows new', JSON.stringify(tn.wins.map((w) => [w.id, w.open, w.close, w.passStart, w.passEnd])));
  const wb = to.wins.map((w, i) => { const v = tn.wins[i]; const ds = v ? ['open', 'close', 'passStart', 'passEnd'].map((k) => (w[k] === null && v[k] === null ? 0 : Math.abs(clockS(w[k]) - clockS(v[k])))) : [NaN]; return { id: w.id, newId: v && v.id, maxD: Math.max(...ds.map((x) => (Number.isNaN(x) ? Infinity : x))) }; });
  h.check('(d) contact windows: same ids, open/close/pass clock within 1 s', to.wins.length === tn.wins.length && wb.every((x) => x.id === x.newId && x.maxD <= TOL.clock), wb);
  const sv = to.samples.map((a, i) => { const b = tn.samples[i]; return { clock: [a.clock, b.clock], moon: vecRel(a.moon, b.moon), relay: vecRel(a.relay, b.relay), gateway: vecRel(a.gateway, b.gateway), orbit: vecRel(a.r, b.r), ecl: JSON.stringify(a.ecl) === JSON.stringify(b.ecl), sun: a.sun === null ? null : Math.abs(a.sun - b.sun) }; });
  h.log('(d) sample eclipse old/new [0..3]', JSON.stringify(to.samples.slice(0, 4).map((x) => [x.clock, x.ecl, x.sun])), JSON.stringify(tn.samples.slice(0, 4).map((x) => [x.clock, x.ecl, x.sun])));
  const vmax = (k) => Math.max(...sv.map((x) => x[k]));
  h.check('(d) Thalia position at 24 common clocks within 1e-6 rel', vmax('moon') <= TOL.vec, vmax('moon'));
  h.check('(d) relay position at 24 common clocks within 1e-6 rel', vmax('relay') <= TOL.vec, vmax('relay'));
  h.check('(d) gateway position at 24 common clocks within 1e-6 rel', vmax('gateway') <= TOL.vec, vmax('gateway'));
  h.check('(d) ship orbit position at 24 common clocks within 1e-6 rel', vmax('orbit') <= TOL.vec, vmax('orbit'));
  h.check('(d) eclipse state equal at 24 common clocks', sv.every((x) => x.ecl && (x.sun === null || x.sun <= 1e-6)), sv.filter((x) => !x.ecl || x.sun > 1e-6).slice(0, 5));
  // Note: (e) flare.
  h.check('(e) flare (SPE) at the same ship clock', to.spe.clock === tn.spe.clock && to.spe.t - SHIFT_S === tn.spe.t, { old: to.spe, new: tn.spe });
  // Note: (f) records order and stamps.
  const rb = []; const n = Math.max(to.recs.length, tn.recs.length);
  for (let i = 0; i < n; i++) { const a = to.recs[i], b = tn.recs[i]; if (!a || !b || a.id !== b.id || a.prov !== b.prov || JSON.stringify(a.copies) !== JSON.stringify(b.copies)) rb.push({ i, old: a, new: b }); }
  const dr = (x) => x.recs.find((r) => r.id === 'records.ops.active_debris_report');
  h.log('(f) debris report old/new', JSON.stringify(dr(to)), JSON.stringify(dr(tn)), 'records', to.recs.length, tn.recs.length);
  h.check('(f) records same order, provenance and copy stamps in ship clock', rb.length === 0, rb.slice(0, 8));
  for (const pg of [fo, fn, vo, vn]) if (pg.errors.length) h.log('page errors', JSON.stringify(pg.errors.slice(0, 5)));
  h.check('no page errors', [fo, fn, vo, vn].every((pg) => !pg.errors.length), [fo, fn, vo, vn].map((pg) => pg.errors.length));
  void dz; void path;
});
