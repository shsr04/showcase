#!/usr/bin/env node
// Note: targeted probe for the blind driver; start, look, walk, wait, then reads the hidden trace to prove walk and wait move the player and advance game time after Begin.
// Note: usage: node scripts/guided-blind-driver-probe.cjs [--name LOG]; evidence goes to GUIDED_LEDGER (default thread-004).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { START_T } = require('./lib/opening.cjs');

const nameArg = process.argv.indexOf('--name');
const tag = nameArg > 0 ? process.argv[nameArg + 1] : 'probe';
const LEDGER = process.env.GUIDED_LEDGER || '/home/simon/PersonalProjects/showcase/tmp/main-dev-loop/guided-exploration/ledger/thread-004';
process.env.GUIDED_LEDGER = LEDGER;
const driver = path.join(__dirname, 'guided-blind-driver.fast.cjs');
const run = 'smoke-intro-' + tag;
const evidenceDir = path.join(LEDGER, 'evidence');
fs.mkdirSync(evidenceDir, { recursive: true });
const logFile = path.join(evidenceDir, `guided-blind-driver-${tag}.log`);
const lines = [];
const out = (s) => { lines.push(s); console.log(s); fs.writeFileSync(logFile, lines.join('\n') + '\n'); };
out('# date: ' + new Date().toString());
out('# command: node scripts/guided-blind-driver-probe.cjs ' + process.argv.slice(2).join(' '));
out('# driver: ' + path.basename(driver));
const results = [];
const check = (n, ok, detail) => { results.push({ n, ok: !!ok }); out((ok ? 'PASS ' : 'FAIL ') + n + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); };

const call = (...args) => execFileSync(process.execPath, [driver, ...args], { encoding: 'utf8', env: process.env, timeout: 600000 }).trim();
const tracePath = () => {
  for (const d of ['evidence/dev', 'evidence']) {
    const f = path.join(LEDGER, d, `guided-blind-trace-${run}.jsonl`);
    if (fs.existsSync(f)) return f;
  }
  return null;
};
const rows = () => { const f = tracePath(); return f ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.step && r.label !== 'end') : []; };
const dist = (a, b) => Math.hypot((a.s || 0) - (b.s || 0), (a.y || 0) - (b.y || 0), (a.rho || 0) - (b.rho || 0));

try {
  const outputs = [];
  outputs.push(call('start', '--run', run));
  outputs.push(call('act', 'look', 'left', '10'));
  outputs.push(call('act', 'walk', 'forward', '3'));
  outputs.push(call('act', 'walk', 'forward', '3'));
  outputs.push(call('act', 'wait', '2'));
  outputs.push(call('stop'));
  const t = rows();
  out('# trace rows: ' + JSON.stringify(t.map((r) => ({ step: r.step, label: r.label, cmd: r.action && r.action.cmd, gameT: r.gameT, s: r.s, y: r.y, rho: r.rho, mode: r.cameraMode }))));
  check('contract: start and every act printed exactly one image path', outputs.slice(0, 5).every((o) => /^\S+\.png$/.test(o) && !o.includes('\n')), outputs.slice(0, 5));
  check('trace has the five steps', t.length >= 5, t.length);
  const [r1, r2, r3, r4, r5] = t;
  if (t.length >= 5) {
    check('fresh opening at world time ' + START_T, Math.abs(r1.gameT - START_T) < 5, r1.gameT);
    const moved = dist(r2, r4);
    check('walk forward 6 s moved the player at least 3 m', moved >= 3, { moved: Math.round(moved * 100) / 100 });
    check('walk advanced game time by at least 5 s', r4.gameT - r2.gameT >= 5, { dt: Math.round((r4.gameT - r2.gameT) * 100) / 100 });
    check('wait 2 advanced game time by at least 1.9 s', r5.gameT - r4.gameT >= 1.9, { dt: Math.round((r5.gameT - r4.gameT) * 100) / 100 });
    check('camera in walk mode after the first walk', r3.cameraMode === 'walk', r3.cameraMode);
  }
} catch (e) {
  check('probe ran to the end', false, String((e && e.message) || e).slice(0, 300));
  try { call('stop'); } catch (e2) { /* Note: the session may not exist. */ }
}
const failed = results.filter((r) => !r.ok);
out(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) { out('FAILED: ' + failed.map((r) => r.n).join('; ')); process.exitCode = 1; }
