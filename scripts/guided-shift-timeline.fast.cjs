// Note: targeted RED/GREEN probe for the E-004 timeline shift (incident t=1, epoch D214 10:04:59): world-t keyed values, calendar helpers and rebased orbit phases.
// Note: usage: node scripts/guided-shift-timeline.fast.cjs --no-daemon [--name RED|GREEN]; GUIDED_BUNDLE selects the bundle under test.
const { probe } = require('./lib/harness.cjs');
const { WALK_QUERY } = require('./lib/browser.cjs');
const OPEN = require('./lib/opening.cjs');

const SHIFT_S = 299;
// Note: world-t pass centres of the first five passes (CW-0..CW-4) on the pre-shift bundle 7685a38b (dependency map C); the shift moves each by -299 s.
const OLD_CENTRES = [3655, 12428, 21201, 29973, 38746];

probe({ file: __filename, log: (argv) => 'guided-shift-timeline' + (argv.includes('--name') ? '-' + argv[argv.indexOf('--name') + 1] : '') }, async (h) => {
  // Note: page W is the normal worker start; page M runs the simulation on the main thread so its internals can be read directly.
  const [W, M] = await Promise.all([h.page({ settle: 0, walker: false }), h.page({ query: WALK_QUERY + '&simThread=main', settle: 0, walker: false })]);
  const start = await W.page.evaluate(() => ({ t: H.ops.clock.t, clock: H.ops.clock.fmt(), opening: !!H.app.opening, mode: H.simThread && H.simThread.mode }));
  h.log('worker start', JSON.stringify(start));
  h.check('A: normal (worker) start hands over control at t=' + OPEN.START_T, Math.abs(start.t - OPEN.START_T) < 1e-6 && !start.opening, start);
  h.check('A: normal (worker) start clock reads ' + OPEN.START_CLOCK, start.clock === OPEN.START_CLOCK, start.clock);

  const r = await M.page.evaluate(() => {
    const O = H.ops, F = O.flight, P = F.P, R2D = 180 / Math.PI;
    const sc = F.scenario(), deb = sc.events.find((e) => e.kind === 'debris' && e.zone === 'ext.ring.s4');
    const cs = O.content.scenario && (typeof O.content.scenario === 'function' ? O.content.scenario() : O.content.scenario);
    const cdeb = cs && cs.events.find((e) => e.id === 'evt.debris_s4');
    const rec = O.records.get('records.ops.wayfinding');
    const find = (o, key, depth = 0) => { if (!o || typeof o !== 'object' || depth > 6) return undefined; if (key in o) return o[key]; for (const v of Object.values(o)) { const x = find(v, key, depth + 1); if (x !== undefined) return x; } return undefined; };
    const snap = O.persist.snapshot();
    const nextRandom = find(snap.parts, 'nextRandom');
    const ev = (F.events() || []).filter((e) => /debris/.test(JSON.stringify(e))).slice(0, 2);
    const ang = (x, y) => ((Math.atan2(y, x) * R2D) % 360 + 360) % 360;
    const r0 = F.propagate(0).r, rl = F.relayPos(0), gw = F.gatewayPos(0), mo = F.moonPos(0);
    const n = Math.sqrt(P.MU / Math.pow(P.R_ORBIT, 3)), nRelay = Math.sqrt(P.MU / Math.pow(P.RELAY_R, 3)), wPlanet = (2 * Math.PI) / P.PLANET_ROT_S, nMoon = Math.sqrt(P.MU / Math.pow(P.MOON_DIST, 3));
    const wins = F.windows(5, { all: true }).map((w) => ({ id: w.id, centre: (w.passStart + w.passEnd) / 2, open: w.open, close: w.close, openClock: w.open == null ? null : O.clock.fmt(w.open) }));
    return {
      t: O.clock.t, clock: O.clock.fmt(), epochHour: O.clock.epochHour, fmt: [0, 1, 2].map((x) => O.clock.fmt(x)),
      deb: deb && { t: deb.t, fragments: deb.fragments, canon: !!deb.contentGeometry }, cdebT: cdeb && cdeb.t,
      impactLog: ev.map((e) => ({ t: e.t, clock: O.clock.fmt(e.t), kind: e.kind, id: e.id || e.event })),
      rec: rec && { provT: rec.provenance && rec.provenance.t, copiesT: (rec.copies || []).map((c) => c.t) },
      at: O.content.at(214, 10, 5, 1), spe: O.campaign.SPE.t, speClock: O.clock.fmt(O.campaign.SPE.t),
      nextRandom, nextRandomClock: Number.isFinite(nextRandom) ? O.clock.fmt(nextRandom) : null,
      phase0: ang(-r0[0], -r0[1]), relay0: ang(rl[0], -rl[2]), gateway0: ang(gw[0], -gw[2]), moon0: ang(mo[0], mo[1] / Math.cos(P.MOON_INCL)),
      thaliaPhase0: sc.thaliaPhase0 !== undefined ? sc.thaliaPhase0 : (cs && cs.thaliaPhase0), rates: { n, nRelay, wPlanet, nMoon }, wins,
    };
  });
  h.log('main-thread internals', JSON.stringify(r));
  const near = (a, b, tol) => Number.isFinite(a) && Math.abs(a - b) <= tol;
  const dAng = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
  const deg = (rad) => (rad * 180) / Math.PI;
  // Note: group A, events and fresh start.
  h.check('A: main-thread start hands over control at t=' + OPEN.START_T + ' (' + OPEN.START_CLOCK + ')', near(r.t, OPEN.START_T, 1e-6) && r.clock === OPEN.START_CLOCK, { t: r.t, clock: r.clock });
  h.check('A: merged opening debris event at t=' + OPEN.INCIDENT_T + ' keeps the tuned canonical geometry', r.deb && near(r.deb.t, OPEN.INCIDENT_T, 1e-9) && r.deb.canon && r.deb.fragments === 520, r.deb);
  h.check('A: content scenario evt.debris_s4 at t=' + OPEN.INCIDENT_T, near(r.cdebT, OPEN.INCIDENT_T, 1e-9), r.cdebT);
  h.check('A: impact logged at ' + OPEN.IMPACT_CLOCK, r.impactLog.some((e) => e.clock === OPEN.IMPACT_CLOCK && near(e.t, OPEN.INCIDENT_T, 0.25)), r.impactLog);
  // Note: the debris report record was removed (E-008); the wayfinding notice is the surviving calendar-keyed record, stamped at(214,10,5) = t=1.
  h.check('A: wayfinding record provenance and copies at t=' + OPEN.INCIDENT_T + ' (' + OPEN.IMPACT_CLOCK + ')', r.rec && r.rec.provT === OPEN.INCIDENT_T && r.rec.copiesT.length > 0 && r.rec.copiesT.every((x) => x === OPEN.INCIDENT_T), r.rec);
  h.check('A: flare (SPE) at t=36001, D214 20:05:00', r.spe === 36001 && r.speClock === 'D214 20:05:00', { t: r.spe, clock: r.speClock });
  h.check('A: next micro-impact draw on the same 10-min clock grid (D214 10:10:00, t=301)', r.nextRandom === 301 && r.nextRandomClock === 'D214 10:10:00', { t: r.nextRandom, clock: r.nextRandomClock });
  // Note: group B, calendar helpers.
  h.check('B: epochHour is 10 + 299/3600', near(r.epochHour, OPEN.EPOCH_HOUR, 1e-9), r.epochHour);
  h.check('B: fmt(0/1/2) read D214 10:04:59 / 10:05:00 / 10:05:01', r.fmt.join('|') === ['D214 10:04:59', OPEN.IMPACT_CLOCK, OPEN.START_CLOCK].join('|'), r.fmt);
  h.check('B: content.at(214,10,5,1) resolves against the live epoch to t=2', r.at === 2, r.at);
  // Note: group C, phases at world t=0 carry 299 s of motion; tolerances 1e-6 deg (float), passes 5 s (old centres rounded to 1 s).
  const want = { phase0: 150 + deg(r.rates.n * SHIFT_S), relay0: -150 + deg(r.rates.nRelay * SHIFT_S), gateway0: deg(r.rates.wPlanet * SHIFT_S), moon0: deg(2.3 + r.rates.nMoon * SHIFT_S) };
  h.log('expected phases at t=0 (deg)', JSON.stringify(want));
  h.check('C: orbit phase at t=0 is 150 deg + 299 s of motion', dAng(r.phase0, want.phase0) < 1e-6, { got: r.phase0, want: want.phase0 });
  h.check('C: relay A angle at t=0 is -150 deg + 299 s of motion', dAng(r.relay0, want.relay0) < 1e-6, { got: r.relay0, want: want.relay0 });
  h.check('C: gateway longitude at t=0 is 0 deg + 299 s of planet spin', dAng(r.gateway0, want.gateway0) < 1e-6, { got: r.gateway0, want: want.gateway0 });
  h.check('C: Thalia phase at t=0 is 2.3 rad + 299 s of motion', dAng(r.moon0, want.moon0) < 1e-6, { got: r.moon0, want: want.moon0, thaliaPhase0: r.thaliaPhase0 });
  // Note: pass ids are CW-<pass index>; the reference start lists CW-0..CW-4 with these centres, so ids and order must stay the same.
  const cw = OLD_CENTRES.map((c, i) => ({ id: 'CW-' + i, want: c - SHIFT_S, got: r.wins[i] && r.wins[i].id === 'CW-' + i ? r.wins[i].centre : null }));
  h.check('C: first five pass centres (CW-0..CW-4) move by -299 s in world time, same ids', cw.every((x) => near(x.got, x.want, 5)), cw);
  for (const pg of [W, M]) if (pg.errors.length) h.log('page errors', JSON.stringify(pg.errors.slice(0, 5)));
  h.check('no page errors', !W.errors.length && !M.errors.length, [...W.errors, ...M.errors].slice(0, 5));
});
