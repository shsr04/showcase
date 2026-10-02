// Note: the H1 route (C-09 -> Home Core portal -> Ring Deck -> A1 -> Operations) as one step plan shared by the route probe and the fixture capture.
// Note: plan steps are {seg}, {shot}, {fixture} markers and {fn} custom steps; a leg run restores a fixture and continues after its marker.
const walk = require('./walk.cjs');

// Note: waypoint tables in (s, y), copied from the removed guided-h1-route-probe.cjs (see git 7f1257b); SPORT is the Home Core portal arc position.
// Note: Operations hall rows mirror 92-ops-damage.js YF = 15.5 and HALLS = [5.5, 10.5]: hall centre 15.5 + 8.0 = 23.5, hall back wall and door ring-door-11 at 26.0.
// Warning: guided-hall-sync-check.cjs asserts OPS_ANCHORS and the ops* rows against the real ring (RR-6); a hall change fails there by name, not as a stray leg.
const OPS_YF = 15.5, OPS_HALLS = [5.5, 10.5];
const OPS_HALL_Y = OPS_YF + (OPS_HALLS[0] + OPS_HALLS[1]) / 2, OPS_DOOR_Y = OPS_YF + OPS_HALLS[1];
exports.OPS_ANCHORS = { hallY: OPS_HALL_Y, doorY: OPS_DOOR_Y, roomY: OPS_DOOR_Y + 1.5 };
exports.tables = (SPORT, A1) => ({
  cabinDoor: [{ s: SPORT - 28, y: 3.0, tol: 0.35, label: 'C-09 doorway' }],
  hallWest: [{ s: SPORT - 24, y: 0.0, tol: 1.0, label: 'Home Core hall west' }],
  hallEast: [{ s: SPORT - 10, y: 0.0, tol: 1.0, label: 'Home Core hall middle' }, { s: SPORT + 4, y: -0.5, tol: 1.0, label: 'Home Core hall east (corridor mouth ahead)' }],
  corridorA: [{ s: SPORT + 10.5, y: -2.5, tol: 0.8, label: 'portal corridor entrance' }],
  corridorB: [{ s: SPORT + 10.5, y: -16.5, tol: 0.8, label: 'portal landing approach' }],
  landing: [{ s: SPORT + 10.4, y: -20, tol: 0.8, label: 'landing' }],
  stairs: [{ s: SPORT + 7, y: -20, tol: 0.8, label: 'stairs foot' }, { s: SPORT - 4, y: -20, tol: 0.8, label: 'stairs mid' }, { s: SPORT - 10.5, y: -20, tol: 0.9, label: 'Ring Deck exit (stair head)' }],
  toSpokeChoice: [{ s: SPORT - 30, y: -14, tol: 1.5, label: 'Ring Deck beyond the exit board' }, { s: 835, y: -2, tol: 2.0, label: 'Spoke A/B board ahead' }],
  toA1: [{ s: A1 + 300, y: -1.5, tol: 2, label: 'lane west of the Spoke board' }, { s: A1 + 40, y: -1.5, tol: 2, label: 'lane before A1' }, { s: A1 + 14, y: -1.5, tol: 1.2, label: 'A1 entrance' }],
  throughA1: [{ s: A1 - 12, y: -1.5, tol: 1.2, label: 'A1 beyond' }, { s: 135, y: -1.5, tol: 2, label: 'Sector 1 opposite Operations' }, { s: 104, y: 6, tol: 1.2, label: 'Operations facade approach' }],
  opsDoor: [{ s: 102, y: 12, tol: 0.9, label: 'Operations door (outside)' }],
  opsInside: [{ s: 102, y: 19, tol: 0.9, label: 'Operations door (inside)' }],
  opsHall: [{ s: 102, y: OPS_HALL_Y, tol: 0.8, label: 'Operations hall' }, { s: 119.5, y: OPS_HALL_Y, tol: 0.9, label: 'hall before the OPERATIONS room door' }],
  opsRoom: [{ s: 122, y: OPS_DOOR_Y + 1.5, tol: 0.7, label: 'OPERATIONS room (inside its door)' }],
  medDoor: [{ s: SPORT + 50, y: 0, tol: 1.2, label: 'Medical door approach' }, { s: SPORT + 56, y: 0, tol: 1.0, label: 'through the Medical door' }],
  medHallA: [{ s: SPORT + 120 + 10.5 - 12, y: 0, tol: 1.5, label: 'Medical hall (portal corridor mouth ahead)' }],
  medHallB: [{ s: SPORT + 120 + 10.5, y: 2.5, tol: 0.8, label: 'Medical portal corridor entrance' }],
  medCorridor: [{ s: SPORT + 120 + 10.5, y: 12, tol: 0.8, label: 'Medical portal corridor' }, { s: SPORT + 120 + 10.5, y: 16.5, tol: 0.8, label: 'Medical landing approach' }, { s: SPORT + 120 + 10.4, y: 20, tol: 0.8, label: 'Medical landing' }],
  medStairs: [{ s: SPORT + 120 + 7, y: 20, tol: 0.8, label: 'Medical stairs foot' }, { s: SPORT + 120 - 4, y: 20, tol: 0.8, label: 'Medical stairs mid' }, { s: SPORT + 120 - 10.5, y: 20, tol: 0.9, label: 'Medical surface exit (stair head)' }],
  medToSpokeChoice: [{ s: SPORT + 120 - 30, y: 14, tol: 1.5, label: 'Ring Deck beyond the Medical exit board' }, { s: 835, y: -2, tol: 2.0, label: 'Spoke A/B board ahead' }],
});

// Note: fixture points on the normal route, in order; 'fresh' is the cold start itself (t=2 in C-09 after the 301 s opening pre-roll).
exports.FIXTURES = ['fresh', 'cabin-door', 'hall-west', 'deck-exit', 'spoke-board', 'a1-entrance', 'ops-threshold'];

const seg = (name, key) => ({ seg: name, key });
const shot = (place, yaw, note) => ({ shot: place, yaw, note });
const fixture = (id) => ({ fixture: id });

// Note: the plan after the Home Core hall, shared by normal, ack and resume; medical replaces the portal part.
function tail(medical) {
  const portal = medical ? [
    seg('toward the Medical door', 'medDoor'), shot('medical-door', 0, 'the Medical door at the hall end (the wrong turn)'),
    seg('Medical hall toward the portal corridor mouth', 'medHallA'), shot('medical-hall', 0, 'Medical hall, corridor mouth ahead: which way to the surface'),
    seg('Medical portal corridor entrance', 'medHallB'), shot('medical-corridor-mouth', 90, 'Medical portal corridor entrance, looking north into the corridor'),
    seg('Medical portal corridor and landing', 'medCorridor'), shot('medical-landing', 90, 'Medical landing, heading +y toward the wall plate'),
    seg('Medical stairs', 'medStairs'),
    shot('medical-exit-ahead', 180, 'Medical surface exit: looking ahead (-s, toward Operations)'),
    shot('medical-exit-glance-left', 150, 'Medical surface exit: glance 30 degrees toward +y'),
    shot('medical-exit-glance-right', 210, 'Medical surface exit: glance 30 degrees toward -y'),
    shot('medical-exit-behind', 0, 'Medical surface exit: looking back (+s, toward Spoke B)'),
    seg('Medical exit to the Spoke A/B board', 'medToSpokeChoice'),
  ] : [
    seg('portal corridor entrance', 'corridorA'), shot('corridor-entrance', -90, 'portal corridor entrance looking down the corridor (decision: lift versus stairs)'),
    seg('portal corridor to the landing', 'corridorB'), shot('corridor-landing-approach', -90, 'end of the portal corridor, looking at the landing'),
    seg('landing', 'landing'), shot('landing', 180, 'landing: stairs ahead and lift behind (decision: stairs versus lift)'),
    seg('stairs', 'stairs'),
    { fn: 'onDeck' },
    fixture('deck-exit'),
    shot('ring-deck-exit-ahead', 180, 'Ring Deck exit: looking ahead (-s, toward Operations)'),
    shot('ring-deck-exit-glance-left', 150, 'Ring Deck exit: glance 30 degrees toward +y'),
    shot('ring-deck-exit-glance-right', 210, 'Ring Deck exit: glance 30 degrees toward -y'),
    shot('ring-deck-exit-behind', 0, 'Ring Deck exit: looking back (+s, toward Spoke B)'),
    seg('Ring Deck exit to the Spoke A/B board', 'toSpokeChoice'),
  ];
  return [
    shot('hall-west', 0, 'hall, heading east along the route (the blade is now behind)'),
    seg('Home Core hall to the corridor mouth', 'hallEast'),
    shot('hall-junction', 0, 'Home Core junction: hall east, corridor mouth ahead (decision: corridor versus continuing east)'),
    ...portal,
    medical ? null : fixture('spoke-board'),
    shot('spoke-choice-ahead', 180, 'Spoke A/B decision: the Sector 1 board ahead'),
    shot('spoke-choice-lane', 200, 'Spoke A/B decision: the lane and floor stencil'),
    seg('Ring Deck to A1', 'toA1'),
    medical ? null : fixture('a1-entrance'),
    shot('a1-entrance', 180, 'A1 entrance: gate ahead'),
    seg('through A1 to Operations facade', 'throughA1'),
    { fn: 'doors' },
    shot('ops-facade', 90, 'Operations facade seen from the walkway'),
    seg('Operations door', 'opsDoor'), shot('ops-door', 90, 'Operations door (outside)'),
    seg('into Operations', 'opsInside'), shot('ops-lobby', 90, 'just inside the Operations building door, looking ahead'),
    { fn: 'terminal' },
    seg('Operations hall', 'opsHall'), shot('ops-hall', 90, 'Operations hall: the OPERATIONS room door ahead'),
    seg('into the OPERATIONS room', 'opsRoom'),
    medical ? null : fixture('ops-threshold'),
    shot('ops-room-threshold-ahead', 90, 'inside the OPERATIONS room door, looking straight ahead (+y): is the console visible from the room threshold'),
    { fn: 'aimConsole' },
    shot('ops-room-threshold-console', undefined, 'inside the OPERATIONS room door, turned toward the Operations console'),
    { fn: 'toConsole' },
    shot('ops-console-stand', undefined, 'at the console stand point, prompt visible'),
    { fn: 'openConsole' },
    shot('ops-console-open', undefined, 'Operations console as it opens'),
    { fn: 'final' },
  ].filter(Boolean);
}

// Note: scenario plans; ack and resume have their own opening steps and then follow the normal route.
exports.plan = (scenario) => {
  const opening = [fixture('fresh'), shot('opening', undefined, 'first frame after Begin: cabin C-09, aimed through the doorway')];
  const cabinToHall = [seg('C-09 doorway', 'cabinDoor'), fixture('cabin-door'), shot('cabin-doorway', -90, 'in the doorway looking out, before turning (decision: which way from the cabin)'), seg('Home Core hall', 'hallWest'), fixture('hall-west')];
  if (scenario === 'ack') return [...opening, { fn: 'ack' }, ...cabinToHall.filter((s) => !s.fixture), ...tail(false).filter((s) => !s.fixture)];
  if (scenario === 'resume') return [...opening, seg('cabin to hall', 'cabinToHall'), { fn: 'resume' }, ...tail(false).filter((s) => !s.fixture)];
  if (scenario === 'medical') return [...opening, ...cabinToHall, ...tail(true)];
  return [...opening, ...cabinToHall, ...tail(false)];
};

// Note: runs plan steps from index i0 to i1 (exclusive); ctx supplies page, check, log, shot and fixture hooks; custom steps live in ctx.fns.
exports.run = async (ctx, plan, i0, i1) => {
  const { page } = ctx;
  for (let i = i0; i < i1; i++) {
    const st = plan[i];
    if (st.fixture) { if (ctx.onFixture) await ctx.onFixture(st.fixture, i); continue; }
    if (st.shot) { await ctx.shot(st.shot, st.yaw, st.note); continue; }
    if (st.fn) { await ctx.fns[st.fn](ctx); continue; }
    const wps = st.key === 'cabinToHall' ? [...ctx.W.cabinDoor, ...ctx.W.hallWest] : ctx.W[st.key];
    const r = await walk.walk(page, wps, {});
    ctx.out.segments.push({ name: st.seg, ok: r.ok, gameSec: r.gameSec, wall: r.wall, frames: r.frames, stalls: r.stalls, jumps: r.jumps, falls: r.falls, start: r.start, end: r.end, failed: r.failed || null, reached: r.reached.map((x) => ({ label: x.label, at: x.at, gameT: x.gameT, doors: x.doors })) });
    ctx.check(`${st.seg}: reached ${wps[wps.length - 1].label}`, r.ok, { gameSec: r.gameSec, wall: r.wall, stalls: r.stalls.length, falls: (r.falls || []).length, jumps: (r.jumps || []).length, end: r.end, failed: r.failed || null });
    if (r.stalls.length) ctx.log('  stalls', JSON.stringify(r.stalls));
    if (!r.ok) throw new Error(st.seg + ' failed at ' + JSON.stringify(r.end));
  }
};

exports.indexOf = (plan, id) => plan.findIndex((s) => s.fixture === id);

// Note: custom plan steps, ported one to one from the removed guided-h1-route-probe.cjs (see git 7f1257b); ctx.presentWait replaces the old fixed console waits with condition waits of the same maximum length.
exports.fns = {
  async onDeck(ctx) {
    const onDeck = await ctx.page.evaluate(() => { const q = window.__walk.cur(); return { at: q, onDeck: Math.abs(q.rho - H.C.R_FLOOR) < 0.8 }; });
    ctx.check('stairs lead to the Ring Deck surface', onDeck.onDeck, onDeck);
  },
  async doors(ctx) { ctx.out.doors = await ctx.page.evaluate(() => Object.fromEntries([...window.__walk.doorLog.entries()].map(([k, v]) => [k, v]))); },
  async terminal(ctx) {
    ctx.out.terminal = await ctx.page.evaluate(() => { const t = H.ops.ui.terminals().find((x) => x.id === 'term.ops.main'); const R = H.C.R_FLOOR, L = 2 * Math.PI * R, g = H.geo.toCyl(t.stand); return { id: t.id, pos: t.screen || t.pos, stand: t.stand, stand_s: ((g.theta * R) % L + L) % L, stand_y: g.y, label: t.label, room: t.room }; });
  },
  async aimConsole(ctx) { await ctx.ensureTerminal(); await ctx.page.evaluate((pos) => window.__walk.aimAt(pos), ctx.out.terminal.pos); },
  async toConsole(ctx) {
    const t = ctx.out.terminal;
    await ctx.seg('OPERATIONS room to the console', [{ s: 104, y: 28.5, tol: 1.0, label: 'room middle' }, { s: t.stand_s, y: t.stand_y, tol: 0.5, label: 'Operations console stand' }]);
    await ctx.page.evaluate((pos) => window.__walk.aimAt(pos), t.pos);
    const prompt = await ctx.page.evaluate(() => { const c = H.interact.current; return c ? { id: c.id, prompt: c.prompt } : null; });
    ctx.check('Operations console prompt is offered at the stand point', !!prompt, prompt);
  },
  async openConsole(ctx) {
    await ctx.page.evaluate(() => window.__walk.interact());
    // Note: no game frames run during these waits in either harness (manual mode); they only let the console DOM fill from worker replies.
    await ctx.page.waitForFunction(() => H.app.console === 'term.ops.main', null, { timeout: 10000 }).catch(() => {});
    if (ctx.pace === 'realtime') await ctx.page.waitForTimeout(3000);
    else await ctx.page.evaluate(async () => { const t0 = window.__fast.realNow(); let prev = null; while (window.__fast.realNow() - t0 < 3000) { await window.__fast.barrier(1000); const el = document.getElementById('ops-ws'), txt = el ? el.innerText : ''; if (txt && txt === prev) return; prev = txt; await new Promise((r) => setTimeout(r, 250)); } });
    const consoleState = await ctx.page.evaluate(() => ({ open: H.app.console, text: document.getElementById('ops-ws') ? document.getElementById('ops-ws').innerText : '' }));
    ctx.out.console = { open: consoleState.open, text: consoleState.text.slice(0, 3000) };
    ctx.check('Operations console opened by E at the stand point', consoleState.open === 'term.ops.main', { open: consoleState.open });
  },
  async final(ctx) { ctx.out.final = await ctx.page.evaluate(() => ({ t: H.ops.clock.t, clock: H.ops.clock.fmt(), at: window.__walk.cur(), gameSecTotal: Math.round((window.__walk.frames / 60) * 10) / 10 })); },
  async ack(ctx) {
    const info = await ctx.page.evaluate(() => {
      const c = H.ops.panelControls.list().find((x) => x.id === 'cw.ack.haven_a');
      if (!c) return null;
      const st = H.ops.panelControls.stations().find((s) => s.id === c.station) || {};
      const R = H.C.R_FLOOR, L = 2 * Math.PI * R, g = H.geo.toCyl(c.pos), t = H.geo.tangent(c.pos), n = st.normal || [0, 1, 0];
      return { id: c.id, pos: c.pos, station: c.station, standS: ((g.theta * R) % L + L) % L + H.v3.dot(n, t) * 0.75, standY: g.y + n[1] * 0.75 };
    });
    ctx.out.ackControl = info;
    if (!info) throw new Error('ACK control not found');
    await ctx.seg('ACK walk (C-09 to Haven A control)', [ctx.W.cabinDoor[0], { s: info.standS, y: info.standY, tol: 0.35, label: 'Haven ACK stand' }]);
    await ctx.page.evaluate((pos) => window.__walk.aimAt(pos), info.pos);
    await ctx.shot('ack-control', undefined, 'standing at the existing Haven A C&W acknowledge control');
    let press = null;
    for (let k = 0; k < 2 && !press; k++) press = await ctx.page.evaluate(() => window.__walk.interact());
    await ctx.page.evaluate(() => window.__walk.wait(1.5));
    const after = await ctx.page.evaluate(async () => ({ active: (await H.simThread.read('cw.active', [])).map((a) => ({ id: a.id, cls: a.cls, acked: a.acked, title: a.title })), t: H.ops.clock.t }));
    ctx.out.ack = { press, after };
    ctx.check('ACK pressed at the Haven A control; active faults remain, acknowledged not cleared', after.active.length > 0 && after.active.every((a) => a.acked), { press, active: after.active });
    await ctx.shot('after-ack-hall', undefined, 'after ACK: the control and the hall');
  },
  async resume(ctx) {
    const before = await ctx.page.evaluate(() => ({ at: window.__walk.cur(), t: H.ops.clock.t }));
    await ctx.page.evaluate(() => window.__halcyon.ops.save('probe-resume'));
    // Note: the old probe waited 1.5 s wall here with no frames stepped; the save promise above already waits for the storage write.
    await ctx.page.waitForTimeout(ctx.pace === 'realtime' ? 1500 : 100);
    await ctx.reload();
    const after = await ctx.page.evaluate(() => ({ at: window.__walk.cur(), t: H.ops.clock.t, restored: !!H.ops.save.restored, fresh: !!H.ops.save.fresh, started: H.app.started }));
    ctx.out.resume = { before, after };
    ctx.check('resume from the hall: same place, saved world time, no fresh-start placement', after.restored && !after.fresh && Math.abs(after.at.s - before.at.s) < 0.3 && Math.abs(after.at.y - before.at.y) < 0.3 && after.t >= before.t - 0.3 && after.t < before.t + 5, { before, after });
    await ctx.page.evaluate(() => { H.app.start(false, { skipIntro: true }); });
    // Note: the old probe let the free-running loop play about 0.8 s here; the page is manual from Ready now, so the same game time is stepped (48 frames).
    await ctx.stepFrames(48);
    await ctx.page.evaluate(() => { window.__halcyon.step(2); });
    await ctx.shot('resume-hall', undefined, 'first view after resuming the save in the Home Core hall');
  },
};

// Note: builds the plan context for one page; o = { page: pageInfo, pace, capture, log, check, shotsDir, tag, shotNo0 }; capture=true renders at shots without writing PNGs.
exports.context = (o) => {
  const shotsLib = require('./shots.cjs');
  const browserLib = require('./browser.cjs');
  const path = require('path');
  const pg = o.page;
  const ctx = {
    page: pg.page, pace: o.pace, log: o.log, check: o.check, fns: exports.fns, out: { segments: [], doors: null, shots: [] }, W: null, shotNo: o.shotNo0 || 0,
    async init() {
      const g = await ctx.page.evaluate(() => ({ SPORT: H.C.HOME_CORE.portal.theta * H.C.R_FLOOR, A1: H.C.GATE_THETA[0] * H.C.R_FLOOR }));
      ctx.W = exports.tables(g.SPORT, g.A1);
      return ctx;
    },
    async shot(place, yaw, note) {
      ctx.shotNo++;
      const file = `h1-${o.tag || 'normal'}-${String(ctx.shotNo).padStart(2, '0')}-${place}.png`;
      const info = await shotsLib.shot(ctx.page, { dir: o.shotsDir, file, yaw, pace: o.pace, capture: !o.capture });
      if (o.capture) return null;
      ctx.out.shots.push({ file, path: info.file, scenario: o.tag, place, note: note || '', at: info.at, yawDeg: info.yawDeg, gameT: info.gameT, clock: info.clock, viewport: '960x540' });
      ctx.log('shot', file, JSON.stringify({ at: info.at, yawDeg: info.yawDeg, gameT: info.gameT }));
      return file;
    },
    async seg(name, wps) { return exports.run(Object.assign(ctx, { W: Object.assign({}, ctx.W, { __seg: wps }) }), [{ seg: name, key: '__seg' }], 0, 1); },
    async stepFrames(n) { return browserLib.step(ctx.page, n); },
    async ensureTerminal() { if (!ctx.out.terminal) await exports.fns.terminal(ctx); },
    // Note: reload keeps the context's storage (the save just written) and reinstalls pacing and the walker.
    async reload() {
      await ctx.page.reload({ waitUntil: 'commit' });
      await browserLib.ready(ctx.page);
      await browserLib.setPace(ctx.page, o.pace);
      await require('./walk.cjs').install(ctx.page);
    },
  };
  void path;
  return ctx;
};

// Note: number of shots the full plan takes before step index i (so a leg keeps the full run's file numbers).
exports.shotsBefore = (plan, i) => plan.slice(0, i).filter((s) => s.shot).length;
