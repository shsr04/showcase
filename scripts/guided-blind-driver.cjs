#!/usr/bin/env node
/*
 * BLIND DRIVER: commands only.
 *
 *   node scripts/guided-blind-driver.cjs start
 *   node scripts/guided-blind-driver.cjs act look left|right|up|down <degrees>
 *   node scripts/guided-blind-driver.cjs act walk forward|back|left|right <seconds>
 *   node scripts/guided-blind-driver.cjs act interact
 *   node scripts/guided-blind-driver.cjs act click <x> <y>
 *   node scripts/guided-blind-driver.cjs act key <name>
 *   node scripts/guided-blind-driver.cjs act wait <seconds>
 *   node scripts/guided-blind-driver.cjs stop
 *
 * Each act prints the path of one new 960x540 screenshot.
 */
// Note: persistent headless session for a screenshots-only player; a daemon holds the browser and listens on a unix socket, the client commands talk to it.
// Note: the hidden trace (position, heading, game time, nearest place, terminal state, success flag) goes to the ledger evidence directory and is never printed here.
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const evidence = require('./guided-evidence-lib.cjs');

const DIR = '/tmp/claude/guided-blind';
const SOCK = path.join(DIR, 'driver.sock');
const BUDGET = +process.env.GUIDED_BLIND_BUDGET || 200;
const repo = path.resolve(__dirname, '..');
const BUNDLE = process.env.GUIDED_BUNDLE || path.join(repo, 'public/endurance/index.html');
const ORIGIN = 'http://blind-game.invalid';

// Note: client side: each command opens the unix socket, sends one JSON line and prints the reply.
function request(message) {
  return new Promise((resolve, reject) => {
    const conn = net.createConnection(SOCK);
    let buf = '';
    conn.on('connect', () => conn.write(JSON.stringify(message) + '\n'));
    conn.on('data', (d) => { buf += d; if (buf.includes('\n')) { conn.end(); try { resolve(JSON.parse(buf.split('\n')[0])); } catch (e) { reject(e); } } });
    conn.on('error', reject);
  });
}

async function client() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'daemon') return daemon(rest);
  if (cmd === 'start') {
    fs.mkdirSync(DIR, { recursive: true });
    const run = (rest.includes('--run') ? rest[rest.indexOf('--run') + 1] : '') || new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15);
    try { const r = await request({ op: 'ping' }); if (r && r.ok) { console.log('a session is already running; use stop first'); process.exitCode = 1; return; } } catch (e) { /* Note: no daemon yet, which is the normal case. */ }
    try { fs.unlinkSync(SOCK); } catch (e) { /* Note: stale socket file, if any. */ }
    const log = fs.openSync(path.join(DIR, 'daemon.log'), 'a');
    const child = spawn(process.execPath, [__filename, 'daemon', run], { detached: true, stdio: ['ignore', log, log], env: process.env });
    child.unref();
    for (let i = 0; i < 400; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try { const r = await request({ op: 'status' }); if (r && r.ready) { if (r.shot) console.log(r.shot); return; } if (r && r.error) { console.log(r.error); process.exitCode = 1; return; } } catch (e) { /* Note: daemon still starting. */ }
    }
    console.log('the session did not start in time');
    process.exitCode = 1;
    return;
  }
  if (cmd === 'act' || cmd === 'stop') {
    let r;
    try { r = await request({ op: cmd, args: rest }); } catch (e) { console.log('no session is running; use start'); process.exitCode = 1; return; }
    if (r.shot) console.log(r.shot);
    else console.log(r.line || 'ok');
    if (r.error) process.exitCode = 1;
    return;
  }
  console.log('commands: start | act <command> | stop');
  process.exitCode = 1;
}

// Note: daemon side: holds the browser session, the action budget and the hidden trace.
async function daemon([run]) {
  const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');
  const smoke = /^(smoke|test|throwaway)/i.test(run);
  const shotDir = smoke ? path.join(evidence.SHOTS_DIR, 'blind', '_' + run) : path.join(evidence.SHOTS_DIR, 'blind');
  fs.mkdirSync(shotDir, { recursive: true });
  if (!smoke && fs.readdirSync(shotDir).some((f) => /^step-\d+\.png$/.test(f)) && process.env.GUIDED_BLIND_FORCE !== '1') {
    fs.writeFileSync(path.join(DIR, 'start-error.txt'), 'the screenshot directory already holds a run; move it away first');
  }
  fs.mkdirSync(evidence.EVIDENCE_DIR, { recursive: true });
  const traceFile = path.join(evidence.EVIDENCE_DIR, `guided-blind-trace-${run}.jsonl`);
  fs.writeFileSync(traceFile, '');
  const state = { run, step: 0, ended: false, outcome: null, ready: false, error: null };
  let browser, page, frames = 0;
  const trace = (row) => fs.appendFileSync(traceFile, JSON.stringify(row) + '\n');

  try {
    if (fs.existsSync(path.join(DIR, 'start-error.txt'))) { state.error = fs.readFileSync(path.join(DIR, 'start-error.txt'), 'utf8'); fs.unlinkSync(path.join(DIR, 'start-error.txt')); throw new Error(state.error); }
    browser = await chromium.launch({ headless: true, executablePath: '/opt/google/chrome/chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
    const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
    // Note: a fixed plain image returned once the budget is used up or the session has ended.
    const endedShot = path.join(shotDir, 'session-ended.png');
    { const p2 = await context.newPage(); await p2.setContent('<body style="margin:0;background:#111;color:#eee;font:700 64px sans-serif;display:flex;align-items:center;justify-content:center;height:540px">SESSION ENDED</body>'); await p2.screenshot({ path: endedShot }); await p2.close(); }
    state.endedShot = endedShot;
    page = await context.newPage();
    // Note: the page is served from disk through a route; no TCP listener is needed.
    await page.route(ORIGIN + '/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/endurance')) return route.fulfill({ path: BUNDLE, contentType: 'text/html' });
      return route.fulfill({ status: 404, body: '' });
    });
    await page.goto(ORIGIN + '/endurance/?nosound=1&quality=low', { waitUntil: 'load' });
    await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 240000 });
    await page.waitForTimeout(1000);
    // Note: a player presses Begin; the intro shot then hands over to walking by itself.
    await page.click('#board');
    await page.evaluate(() => { const X = window.__halcyon; X.step(2); });
    frames += 2;
    await advance(75);
    // Note: calibrate the turn direction once (forward x up against a yaw increment); the result is used silently.
    state.turnSign = await page.evaluate(() => {
      const X = window.__halcyon, P = H.player, v3 = H.v3, y0 = P.yaw, s0 = P.snapshot();
      const right = v3.cross([0, 0, 0], s0.forward, s0.viewUp);
      X.look((y0 * 180) / Math.PI + 10, 0); X.step(1);
      const s1 = P.snapshot(), d = v3.sub([0, 0, 0], s1.forward, s0.forward), k = v3.dot(d, right);
      X.look((y0 * 180) / Math.PI, (s0.pitch * 180) / Math.PI); X.step(1);
      return k > 0 ? 1 : -1;
    });
    state.ready = true;
    await snapshot('start', { cmd: 'start' });
  } catch (error) {
    state.error = 'the session could not start';
    fs.appendFileSync(path.join(DIR, 'daemon.log'), String(error && error.stack || error) + '\n');
  }

  // Note: advances game time in 1:1 paced steps of 3 frames (0.05 s); the world runs only while an action runs.
  async function advance(nFrames, held) {
    const t0 = Date.now();
    let f = 0;
    while (f < nFrames) {
      const n = Math.min(3, nFrames - f);
      await page.evaluate((n) => window.__halcyon.step(n), n);
      f += n; frames += n;
      const want = t0 + (f / 60) * 1000, now = Date.now();
      if (want > now) await new Promise((r) => setTimeout(r, want - now));
    }
    void held;
  }
  function hidden() { return page.evaluate(() => {
    const R = H.C.R_FLOOR, L = 2 * Math.PI * R, SPORT = H.C.HOME_CORE.portal.theta * R, c = H.geo.toCyl(H.player.pos);
    let near = null, best = Infinity;
    for (const p of H.places.list()) { const d = Math.hypot(p.pos[0] - H.player.pos[0], p.pos[1] - H.player.pos[1], p.pos[2] - H.player.pos[2]); if (d < best) { best = d; near = p.label; } }
    const text = document.getElementById('ops-ws') ? document.getElementById('ops-ws').innerText : '';
    const open = H.app.console || null;
    return { s: Math.round((((c.theta * R) % L + L) % L) * 100) / 100, y: Math.round(c.y * 100) / 100, u: Math.round(((c.theta * R) % L + L) % L * 100 - SPORT * 100) / 100, rho: Math.round(c.rho * 10) / 10, yawDeg: Math.round(((H.player.yaw * 180) / Math.PI) * 10) / 10, gameT: Math.round(H.ops.clock.t * 100) / 100, clock: H.ops.clock.fmt(), nearestPlace: near, nearestPlaceDist: Math.round(best), terminal: open, success: open === 'term.ops.main' && /Active faults/i.test(text), grounded: !!H.player.grounded };
  }); }
  async function snapshot(label, action) {
    state.step++;
    const file = path.join(shotDir, `step-${String(state.step).padStart(3, '0')}.png`);
    await page.evaluate(() => window.__halcyon.render());
    await page.waitForTimeout(400);
    await page.screenshot({ path: file });
    const h = await hidden().catch(() => ({}));
    trace(Object.assign({ step: state.step, label, action }, h));
    if (h.success) state.success = true;
    return { file, hidden: h };
  }

  async function act(args) {
    const [verb, a1, a2] = args;
    const num = (v, lo, hi, dflt) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
    if (verb === 'look') {
      const d = num(a2, 0, 180, 15), dir = a1;
      await page.evaluate(([dir, d, sign]) => {
        const X = window.__halcyon, P = H.player, yaw = (P.yaw * 180) / Math.PI, pitch = (P.pitch * 180) / Math.PI;
        if (dir === 'left') X.look(yaw - sign * d, pitch);
        else if (dir === 'right') X.look(yaw + sign * d, pitch);
        else if (dir === 'up') X.look(yaw, Math.min(80, pitch + d));
        else if (dir === 'down') X.look(yaw, Math.max(-80, pitch - d));
        X.step(2);
      }, [dir, d, state.turnSign]);
      frames += 2;
      return { cmd: 'look ' + dir + ' ' + d };
    }
    if (verb === 'walk') {
      const secs = num(a2, 0, 30, 1), key = { forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD' }[a1];
      if (!key) throw new Error('walk needs forward, back, left or right');
      await page.evaluate((k) => window.__halcyon.key(k, true), key);
      try { await advance(Math.round(secs * 60)); } finally { await page.evaluate((k) => window.__halcyon.key(k, false), key); }
      await page.evaluate(() => window.__halcyon.step(6)); frames += 6;
      return { cmd: 'walk ' + a1 + ' ' + secs };
    }
    if (verb === 'interact') {
      await page.evaluate(() => { const X = window.__halcyon; X.press('interact'); X.step(3); });
      frames += 3;
      await advance(30);
      return { cmd: 'interact' };
    }
    if (verb === 'click') {
      const x = num(a1, 0, 959, 480), y = num(a2, 0, 539, 270);
      await page.mouse.click(x, y);
      await advance(15);
      return { cmd: `click ${x} ${y}` };
    }
    if (verb === 'key') {
      if (!a1 || !/^[A-Za-z0-9+\-_]{1,20}$/.test(a1)) throw new Error('key needs a key name');
      await page.keyboard.down(a1);
      await advance(9);
      await page.keyboard.up(a1);
      await advance(6);
      return { cmd: 'key ' + a1 };
    }
    if (verb === 'wait') {
      await advance(Math.round(num(a1, 0, 60, 1) * 60));
      return { cmd: 'wait ' + num(a1, 0, 60, 1) };
    }
    throw new Error('unknown command');
  }

  async function finish(outcome) {
    state.ended = true; state.outcome = outcome;
    trace({ step: state.step, label: 'end', outcome, success: !!state.success, actions: state.step - 1 });
    try { await browser.close(); } catch (e) { /* Note: the browser may already be gone. */ }
  }

  // Note: socket server: requests run one at a time in arrival order.
  try { fs.unlinkSync(SOCK); } catch (e) { /* Note: no stale socket. */ }
  let busy = Promise.resolve();
  const server = net.createServer((conn) => {
    let buf = '';
    conn.on('data', async (d) => {
      buf += d;
      if (!buf.includes('\n')) return;
      const msg = JSON.parse(buf.split('\n')[0]);
      buf = '';
      const reply = (o) => { conn.write(JSON.stringify(o) + '\n'); };
      busy = busy.then(async () => {
        try {
          if (msg.op === 'ping') return reply({ ok: true });
          if (msg.op === 'status') {
            if (state.error) { reply({ error: state.error }); setTimeout(() => process.exit(1), 300); return; }
            if (!state.ready) return reply({ ready: false });
            return reply({ ready: true, shot: path.join(shotDir, 'step-001.png') });
          }
          if (msg.op === 'stop') {
            if (!state.ended) await finish(state.success ? 'stopped after success' : 'stopped by the player');
            reply({ line: 'ok' });
            setTimeout(() => process.exit(0), 200);
            return;
          }
          if (msg.op === 'act') {
            // Note: once the budget is used up every further act answers with the fixed SESSION ENDED image; the daemon stays up so the answer is the same.
            if (state.ended) return reply({ shot: state.endedShot });
            const used = state.step - 1;
            if (used >= BUDGET) { await finish(state.success ? 'budget reached after success' : 'budget exhausted'); return reply({ shot: state.endedShot }); }
            let action;
            try { action = await act(msg.args || []); } catch (e) { return reply({ line: 'command not understood', error: true }); }
            const snap = await snapshot('act', action);
            if (BUDGET - (state.step - 1) <= 0) await finish(state.success ? 'budget reached after success' : 'budget exhausted');
            return reply({ shot: snap.file });
          }
          reply({ line: 'unknown request', error: true });
        } catch (e) { reply({ line: 'internal error', error: true }); fs.appendFileSync(path.join(DIR, 'daemon.log'), String(e && e.stack || e) + '\n'); }
      });
    });
  });
  server.listen(SOCK);
  process.on('SIGTERM', async () => { if (!state.ended) await finish('terminated'); process.exit(0); });
}

client().catch((error) => { console.log('error'); fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(path.join(DIR, 'client.log'), String(error && error.stack || error) + '\n'); process.exitCode = 1; });
