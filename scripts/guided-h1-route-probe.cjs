// Note: H1 physical route probe: C-09 -> Home Core portal -> Ring Deck -> A1 -> Operations at 2.4 m/s, 1:1 time, real doors and collision, with 960x540 screenshots at every decision point.
// Note: usage: node guided-h1-route-probe.cjs <normal|ack|medical|resume> [--hide-records]; scenarios write h1-<scenario>-NN-<place>.png and a JSON manifest into the ledger screenshots directory.
const fs = require('fs');
const path = require('path');
const lib = require('./guided-walk-lib.cjs');
const evidence = require('./guided-evidence-lib.cjs');

const mode = process.argv[2] || 'normal';
const hide = process.argv.includes('--hide-records');
const tag = mode + (hide ? '-hidden-records' : '');
const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
evidence.tee(process.env.GUIDED_LOG_NAME || `guided-h1-route-${tag}-${stamp}`, process.env.GUIDED_LOG_NOTE);
fs.mkdirSync(evidence.SHOTS_DIR, { recursive: true });

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); };
const manifest = [];
let shotNo = 0;

// Note: waypoint tables in (s, y); the Home Core level first, then the Ring Deck. SPORT is the Home Core portal arc position.
const P = (SPORT, A1) => ({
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
  // Note: the Operations building: facade door (s=102), front-band gap door (y=21), hall (y=22.25), OPERATIONS room door (s=122, y=23.5), console at the room's west end.
  opsHall: [{ s: 102, y: 22.3, tol: 0.8, label: 'Operations hall' }, { s: 119.5, y: 22.3, tol: 0.9, label: 'hall before the OPERATIONS room door' }],
  opsRoom: [{ s: 122, y: 26.0, tol: 0.7, label: 'OPERATIONS room (inside its door)' }],
  // Note: the wrong turn the player actually took: east through the Medical door, Medical level, its portal and its surface exit.
  medDoor: [{ s: SPORT + 50, y: 0, tol: 1.2, label: 'Medical door approach' }, { s: SPORT + 56, y: 0, tol: 1.0, label: 'through the Medical door' }],
  medHallA: [{ s: SPORT + 120 + 10.5 - 12, y: 0, tol: 1.5, label: 'Medical hall (portal corridor mouth ahead)' }],
  medHallB: [{ s: SPORT + 120 + 10.5, y: 2.5, tol: 0.8, label: 'Medical portal corridor entrance' }],
  medCorridor: [{ s: SPORT + 120 + 10.5, y: 12, tol: 0.8, label: 'Medical portal corridor' }, { s: SPORT + 120 + 10.5, y: 16.5, tol: 0.8, label: 'Medical landing approach' }, { s: SPORT + 120 + 10.4, y: 20, tol: 0.8, label: 'Medical landing' }],
  medStairs: [{ s: SPORT + 120 + 7, y: 20, tol: 0.8, label: 'Medical stairs foot' }, { s: SPORT + 120 - 4, y: 20, tol: 0.8, label: 'Medical stairs mid' }, { s: SPORT + 120 - 10.5, y: 20, tol: 0.9, label: 'Medical surface exit (stair head)' }],
  medToSpokeChoice: [{ s: SPORT + 120 - 30, y: 14, tol: 1.5, label: 'Ring Deck beyond the Medical exit board' }, { s: 835, y: -2, tol: 2.0, label: 'Spoke A/B board ahead' }],
});

(async () => {
  const { browser, page, errors } = await lib.launch();
  const out = { mode, hide, segments: [], doors: null, shots: manifest };
  try {
    await page.goto(lib.BASE + '/endurance/?autostart=1&skipIntro=1&nosound=1&quality=low', { waitUntil: 'load' });
    await lib.ready(page);
    await page.waitForTimeout(1500);
    if (hide) {
      out.hidden = await page.evaluate(() => {
        const ids = ['records.ops.active_debris_report', 'records.ops.wayfinding'], hidden = [];
        for (const id of ids) { const r = H.ops.records.get(id); if (r) { r.copies = [{ store: 'store.hidden_for_probe', ok: false }]; hidden.push(id); } }
        return hidden;
      });
    }
    const geo = await lib.install(page);
    const SPORT = geo.SPORT;
    const A1 = await page.evaluate(() => H.C.GATE_THETA[0] * H.C.R_FLOOR);
    const W = P(SPORT, A1);
    const start = await page.evaluate(async () => ({ t: H.ops.clock.t, clock: H.ops.clock.fmt(), at: window.__walk.cur(), cw: (await H.simThread.read('cw.active', [])).map((a) => ({ id: a.id, cls: a.cls, acked: a.acked, title: a.title })) }));
    out.start = start;
    console.log('start', JSON.stringify(start));

    // Note: 960x540 screenshot of what the player sees, at the current position; yaw overrides the heading (degrees, 0 = toward +s, 90 = toward +y).
    const shot = async (place, yaw, note) => {
      shotNo++;
      const file = `h1-${mode}${hide ? '-hidden' : ''}-${String(shotNo).padStart(2, '0')}-${place}.png`;
      const info = await page.evaluate((yaw) => {
        const X = window.__halcyon, snap = H.player.snapshot();
        const prev = snap.yaw !== undefined ? snap.yaw : null;
        if (yaw !== undefined && yaw !== null) { X.look(yaw, 0); X.step(1); }
        window.__walk.frames += 1;
        X.render();
        const q = window.__walk.cur(), a = H.player.snapshot();
        return { at: q, yawDeg: a.yaw !== undefined ? Math.round(((a.yaw * 180) / Math.PI) * 10) / 10 : null, gameT: Math.round(H.ops.clock.t * 100) / 100, clock: H.ops.clock.fmt(), prevYaw: prev };
      }, yaw);
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(evidence.SHOTS_DIR, file), timeout: 180000 });
      manifest.push({ file, scenario: tag, place, note: note || '', at: info.at, yawDeg: info.yawDeg, gameT: info.gameT, clock: info.clock, viewport: '960x540' });
      console.log('shot', file, JSON.stringify({ at: info.at, yawDeg: info.yawDeg, gameT: info.gameT }));
      return file;
    };

    const seg = async (name, wps, o) => {
      const r = await page.evaluate(([wps, o]) => window.__walk.walk(wps, o), [wps, o || {}]);
      out.segments.push({ name, ok: r.ok, gameSec: r.gameSec, wall: r.wall, frames: r.frames, stalls: r.stalls, jumps: r.jumps, falls: r.falls, start: r.start, end: r.end, failed: r.failed || null, reached: r.reached.map((x) => ({ label: x.label, at: x.at, gameT: x.gameT, doors: x.doors })) });
      check(`${name}: reached ${wps[wps.length - 1].label}`, r.ok, { gameSec: r.gameSec, wall: r.wall, stalls: r.stalls.length, falls: (r.falls || []).length, jumps: (r.jumps || []).length, end: r.end, failed: r.failed || null });
      if (r.stalls.length) console.log('  stalls', JSON.stringify(r.stalls));
      if (!r.ok) throw new Error(name + ' failed at ' + JSON.stringify(r.end));
      return r;
    };

    await shot('opening', undefined, 'first frame after Begin: cabin C-09, aimed through the doorway');

    // Note: ACK at the Home Core control first: walk to the existing Haven A C&W control, aim, press E like a player.
    if (mode === 'ack') {
      const info = await page.evaluate(() => {
        const c = H.ops.panelControls.list().find((x) => x.id === 'cw.ack.haven_a');
        if (!c) return null;
        const st = H.ops.panelControls.stations().find((s) => s.id === c.station) || {};
        const R = H.C.R_FLOOR, L = 2 * Math.PI * R, g = H.geo.toCyl(c.pos), t = H.geo.tangent(c.pos), n = st.normal || [0, 1, 0];
        return { id: c.id, pos: c.pos, station: c.station, standS: ((g.theta * R) % L + L) % L + H.v3.dot(n, t) * 0.75, standY: g.y + n[1] * 0.75 };
      });
      out.ackControl = info;
      if (!info) throw new Error('ACK control not found');
      await seg('ACK walk (C-09 to Haven A control)', [W.cabinDoor[0], { s: info.standS, y: info.standY, tol: 0.35, label: 'Haven ACK stand' }]);
      await page.evaluate((pos) => window.__walk.aimAt(pos), info.pos);
      await shot('ack-control', undefined, 'standing at the existing Haven A C&W acknowledge control');
      let press = null;
      for (let k = 0; k < 2 && !press; k++) press = await page.evaluate(() => window.__walk.interact());
      await page.evaluate(() => window.__walk.wait(1.5));
      // Note: the authoritative worker list, not the main-thread mirror, says which alarms are still active.
      const after = await page.evaluate(async () => ({ active: (await H.simThread.read('cw.active', [])).map((a) => ({ id: a.id, cls: a.cls, acked: a.acked, title: a.title })), t: H.ops.clock.t }));
      out.ack = { press, after };
      check('ACK pressed at the Haven A control; active faults remain, acknowledged not cleared', after.active.length > 0 && after.active.every((a) => a.acked), { press, active: after.active });
      await shot('after-ack-hall', undefined, 'after ACK: the control and the hall');
    } else if (mode === 'resume') {
      await seg('cabin to hall', [...W.cabinDoor, ...W.hallWest]);
      const before = await page.evaluate(() => ({ at: window.__walk.cur(), t: H.ops.clock.t }));
      await page.evaluate(() => window.__halcyon.ops.save('probe-resume'));
      await page.waitForTimeout(1500);
      await page.reload({ waitUntil: 'load' });
      await lib.ready(page);
      await lib.install(page);
      const after = await page.evaluate(() => ({ at: window.__walk.cur(), t: H.ops.clock.t, restored: !!H.ops.save.restored, fresh: !!H.ops.save.fresh, started: H.app.started }));
      out.resume = { before, after };
      check('resume from the hall: same place, saved world time, no fresh-start placement', after.restored && !after.fresh && Math.abs(after.at.s - before.at.s) < 0.3 && Math.abs(after.at.y - before.at.y) < 0.3 && after.t >= before.t - 0.3 && after.t < before.t + 5, { before, after });
      await page.evaluate(() => { H.app.start(false, { skipIntro: true }); });
      await page.waitForTimeout(800);
      await page.evaluate(() => { window.__halcyon.step(2); });
      await shot('resume-hall', undefined, 'first view after resuming the save in the Home Core hall');
    }

    if (mode !== 'resume') {
      await seg('C-09 doorway', W.cabinDoor);
      await shot('cabin-doorway', -90, 'in the doorway looking out, before turning (decision: which way from the cabin)');
      await seg('Home Core hall', W.hallWest);
    }
    await shot('hall-west', 0, 'hall, heading east along the route (the blade is now behind)');
    await seg('Home Core hall to the corridor mouth', W.hallEast);
    await shot('hall-junction', 0, 'Home Core junction: hall east, corridor mouth ahead (decision: corridor versus continuing east)');

    if (mode === 'medical') {
      await seg('toward the Medical door', W.medDoor);
      await shot('medical-door', 0, 'the Medical door at the hall end (the wrong turn)');
      await seg('Medical hall toward the portal corridor mouth', W.medHallA);
      await shot('medical-hall', 0, 'Medical hall, corridor mouth ahead: which way to the surface');
      await seg('Medical portal corridor entrance', W.medHallB);
      await shot('medical-corridor-mouth', 90, 'Medical portal corridor entrance, looking north into the corridor');
      await seg('Medical portal corridor and landing', W.medCorridor);
      await shot('medical-landing', 90, 'Medical landing, heading +y toward the wall plate');
      await seg('Medical stairs', W.medStairs);
      await shot('medical-exit-ahead', 180, 'Medical surface exit: looking ahead (-s, toward Operations)');
      await shot('medical-exit-glance-left', 150, 'Medical surface exit: glance 30 degrees toward +y');
      await shot('medical-exit-glance-right', 210, 'Medical surface exit: glance 30 degrees toward -y');
      await shot('medical-exit-behind', 0, 'Medical surface exit: looking back (+s, toward Spoke B)');
      await seg('Medical exit to the Spoke A/B board', W.medToSpokeChoice);
    } else {
      await seg('portal corridor entrance', W.corridorA);
      await shot('corridor-entrance', -90, 'portal corridor entrance looking down the corridor (decision: lift versus stairs)');
      await seg('portal corridor to the landing', W.corridorB);
      await shot('corridor-landing-approach', -90, 'end of the portal corridor, looking at the landing');
      await seg('landing', W.landing);
      await shot('landing', 180, 'landing: stairs ahead and lift behind (decision: stairs versus lift)');
      await seg('stairs', W.stairs);
      const onDeck = await page.evaluate(() => { const q = window.__walk.cur(); return { at: q, onDeck: Math.abs(q.rho - H.C.R_FLOOR) < 0.8 }; });
      check('stairs lead to the Ring Deck surface', onDeck.onDeck, onDeck);
      await shot('ring-deck-exit-ahead', 180, 'Ring Deck exit: looking ahead (-s, toward Operations)');
      await shot('ring-deck-exit-glance-left', 150, 'Ring Deck exit: glance 30 degrees toward +y');
      await shot('ring-deck-exit-glance-right', 210, 'Ring Deck exit: glance 30 degrees toward -y');
      await shot('ring-deck-exit-behind', 0, 'Ring Deck exit: looking back (+s, toward Spoke B)');
      await seg('Ring Deck exit to the Spoke A/B board', W.toSpokeChoice);
    }
    await shot('spoke-choice-ahead', 180, 'Spoke A/B decision: the Sector 1 board ahead');
    await shot('spoke-choice-lane', 200, 'Spoke A/B decision: the lane and floor stencil');
    await seg('Ring Deck to A1', W.toA1);
    await shot('a1-entrance', 180, 'A1 entrance: gate ahead');
    await seg('through A1 to Operations facade', W.throughA1);
    out.doors = await page.evaluate(() => Object.fromEntries([...window.__walk.doorLog.entries()].map(([k, v]) => [k, v])));
    await shot('ops-facade', 90, 'Operations facade seen from the walkway');
    await seg('Operations door', W.opsDoor);
    await shot('ops-door', 90, 'Operations door (outside)');
    await seg('into Operations', W.opsInside);
    await shot('ops-lobby', 90, 'just inside the Operations building door, looking ahead');
    const termInfo = await page.evaluate(() => { const t = H.ops.ui.terminals().find((x) => x.id === 'term.ops.main'); const R = H.C.R_FLOOR, L = 2 * Math.PI * R, g = H.geo.toCyl(t.stand); return { id: t.id, pos: t.screen || t.pos, stand: t.stand, stand_s: ((g.theta * R) % L + L) % L, stand_y: g.y, label: t.label, room: t.room }; });
    out.terminal = termInfo;
    await seg('Operations hall', W.opsHall);
    await shot('ops-hall', 90, 'Operations hall: the OPERATIONS room door ahead');
    await seg('into the OPERATIONS room', W.opsRoom);
    await shot('ops-room-threshold-ahead', 90, 'inside the OPERATIONS room door, looking straight ahead (+y): is the console visible from the room threshold');
    await page.evaluate((pos) => window.__walk.aimAt(pos), termInfo.pos);
    await shot('ops-room-threshold-console', undefined, 'inside the OPERATIONS room door, turned toward the Operations console');
    await seg('OPERATIONS room to the console', [{ s: 104, y: 28.5, tol: 1.0, label: 'room middle' }, { s: termInfo.stand_s, y: termInfo.stand_y, tol: 0.5, label: 'Operations console stand' }]);
    await page.evaluate((pos) => window.__walk.aimAt(pos), termInfo.pos);
    const prompt = await page.evaluate(() => { const c = H.interact.current; return c ? { id: c.id, prompt: c.prompt } : null; });
    check('Operations console prompt is offered at the stand point', !!prompt, prompt);
    await shot('ops-console-stand', undefined, 'at the console stand point, prompt visible');
    await page.evaluate(() => window.__walk.interact());
    await page.waitForFunction(() => H.app.console === 'term.ops.main', null, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(3000);
    const consoleState = await page.evaluate(() => ({ open: H.app.console, text: document.getElementById('ops-ws') ? document.getElementById('ops-ws').innerText : '' }));
    out.console = { open: consoleState.open, text: consoleState.text.slice(0, 3000) };
    check('Operations console opened by E at the stand point', consoleState.open === 'term.ops.main', { open: consoleState.open });
    await shot('ops-console-open', undefined, 'Operations console as it opens');
    out.final = await page.evaluate(() => ({ t: H.ops.clock.t, clock: H.ops.clock.fmt(), at: window.__walk.cur(), gameSecTotal: Math.round((window.__walk.frames / 60) * 10) / 10 }));
  } catch (error) {
    check('probe completed without an exception', false, String(error && error.message || error));
  } finally {
    if (errors.length) console.log('page errors', errors.slice(0, 5));
    await browser.close().catch(() => {});
  }
  fs.writeFileSync(path.join(evidence.SHOTS_DIR, `h1-manifest-${tag}-${stamp}.json`), JSON.stringify(out, null, 1));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed (${tag})`);
  if (failed.length) { console.error('FAILED: ' + failed.map((r) => r.name).join('; ')); process.exitCode = 1; }
})().catch((error) => { console.error(error); process.exitCode = 1; });
