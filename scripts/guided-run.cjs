#!/usr/bin/env node
// Note: dev-loop runner for the fast guided probes; `--changed` runs only the probes that cover changed files, `--all` runs every probe, `--accept` runs every probe cold as acceptance evidence.
// Note: usage: node scripts/guided-run.cjs [--changed|--all|--accept] [--list] [--shots] [--realtime] [--jobs N] [--no-daemon] [--since-head]
// Note: usage: node scripts/guided-run.cjs daemon start|stop|restart|status|warm [fixture ...]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execSync } = require('child_process');
const harness = require('./lib/harness.cjs');
const evidence = require('./lib/evidence.cjs');

const REPO = evidence.REPO;
const STATE = path.join(harness.FAST_DIR, 'state', 'baseline.json');
const ALL = ['h0', 'route', 'watch', 'geometry', 'sign', 'blind'];

// Note: one runner entry per probe invocation; route runs its four scenarios as separate entries.
const PROBES = [
  { id: 'h0', group: 'h0', file: 'scripts/guided-h0-start-probe.fast.cjs', args: [] },
  { id: 'route:normal', group: 'route', file: 'scripts/guided-h1-route-probe.fast.cjs', args: ['normal'] },
  { id: 'route:medical', group: 'route', file: 'scripts/guided-h1-route-probe.fast.cjs', args: ['medical'] },
  { id: 'route:ack', group: 'route', file: 'scripts/guided-h1-route-probe.fast.cjs', args: ['ack'] },
  { id: 'route:resume', group: 'route', file: 'scripts/guided-h1-route-probe.fast.cjs', args: ['resume'] },
  { id: 'watch', group: 'watch', file: 'scripts/guided-watch-eviction-probe.fast.cjs', args: [] },
  { id: 'geometry', group: 'geometry', file: 'scripts/guided-h1-geometry-walk.fast.cjs', args: [] },
  { id: 'sign', group: 'sign', file: 'scripts/guided-sign-arrow-check.fast.cjs', args: [] },
  { id: 'newattempt', group: 'h0', file: 'scripts/guided-h0-newattempt-probe.fast.cjs', args: [] },
  { id: 'console-open', group: 'h0', file: 'scripts/guided-ops-console-open-probe.fast.cjs', args: [] },
  { id: 'timeline', group: 'h0', file: 'scripts/guided-shift-timeline.fast.cjs', args: [] },
  { id: 'blind-probe', group: 'blind', file: 'scripts/guided-blind-driver-probe.cjs', args: [] },
  { id: 'blind', group: 'blind', file: 'scripts/guided-blind-driver.fast.cjs', args: null },
];

// Note: embedded bundle modules to probe groups; a module missing here maps to every probe.
const WALK = ['route', 'watch', 'geometry', 'sign', 'blind', 'h0'];
const MODULES = {
  '00-namespace.js': ALL, '01-math.js': ALL, '05-time.js': ALL, '06-camera.js': ALL, '07-input.js': ALL, '08-physics.js': WALK, '99-main.js': ALL,
  '02-gl.js': ['route', 'blind', 'h0'], '03-glsl.js': ['route', 'blind', 'h0'], '04-material.js': ['route', 'blind', 'h0'], '09-render.js': ['route', 'blind', 'h0'], '10-sky.js': ['route', 'blind', 'h0'], '15-post.js': ['route', 'blind', 'h0'],
  '20-structure.js': ['route', 'geometry', 'watch', 'sign', 'blind'], '30-ring.js': ['route', 'geometry', 'watch', 'sign', 'blind'],
  '35-props.js': ['route', 'h0', 'blind', 'geometry'], '36-screens.js': ['route', 'h0', 'blind'], '40-veg.js': ['route', 'blind'], '50-garden.js': ['route', 'blind'], '55-water.js': ['route', 'blind'],
  '60-elevators.js': ['route', 'geometry', 'blind'], '70-ui.js': ['h0', 'route', 'blind'], '71-shipmap.js': ['h0', 'route', 'blind'], '80-audio.js': ['h0'],
  '81-ops-core.js': ['route', 'h0', 'watch', 'blind'], '82-ops-lang.js': ['route', 'h0', 'blind'], '83-ops-plant.js': ['route', 'h0', 'watch', 'blind'], '84-ops-services.js': ['route', 'h0', 'watch', 'blind'],
  '85-ops-flight.js': ['route', 'h0', 'blind'], '86-ops-content.js': ['route', 'h0', 'blind'], '87-ops-ui.js': ['route', 'h0', 'blind'], '88-ops-save.js': ['route', 'h0'], '89-ops-bind.js': ['route', 'h0', 'watch', 'geometry', 'blind'],
  '90-ops-cw.js': ['route', 'h0', 'blind'], '91-ops-fx.js': ['route', 'h0', 'blind'], '92-ops-damage.js': ['route', 'h0', 'watch', 'blind'], '93-ops-dmgfx.js': ['route', 'h0', 'blind'], '94-ops-campaign.js': ['route', 'h0', 'blind'], '95-ops-controls.js': ['route', 'h0', 'blind'],
  '96-ops-sim-host.js': ['route', 'h0', 'watch', 'geometry', 'blind'], 'sim-worker': ['route', 'h0', 'watch', 'geometry', 'blind'], 'page': ['h0', 'route', 'blind'],
};

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
// Note: splits the bundle into its embedded modules, the worker runtime and the remaining page (markup, styles, boot glue).
function bundleParts(file, text) {
  const src = text === undefined ? fs.readFileSync(file, 'utf8') : text, parts = {};
  const w0 = src.indexOf('<script type="text/plain" id="sim-worker">'), w1 = src.indexOf('</script>', w0);
  parts['sim-worker'] = sha(src.slice(w0, w1));
  const re = /\/\* ==== ([\w.-]+) ==== \*\//g, marks = [];
  let m;
  while ((m = re.exec(src))) if (m.index > w1) marks.push({ name: m[1], at: m.index });
  for (let i = 0; i < marks.length; i++) parts[marks[i].name] = sha(src.slice(marks[i].at, i + 1 < marks.length ? marks[i + 1].at : src.length));
  parts.page = sha(src.slice(0, w0) + src.slice(w1, marks.length ? marks[0].at : src.length));
  return parts;
}

// Note: maps one repository path to probe groups (null = not covered by any fast probe).
function groupsOf(rel) {
  if (rel.startsWith('scripts/lib/')) return ALL;
  const p = PROBES.find((x) => x.file === rel);
  if (p) return [p.group];
  return null;
}

function candidates(sinceHead) {
  const sh = (c) => { try { return execSync(c, { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean); } catch (e) { return []; } };
  const files = [...new Set([...sh('git diff --name-only HEAD'), ...sh('git ls-files --others --exclude-standard')])];
  const inputs = {};
  for (const f of files) { const g = groupsOf(f); if (g && fs.existsSync(path.join(REPO, f))) inputs['file:' + f] = { groups: g, sha: sha(fs.readFileSync(path.join(REPO, f))) }; }
  // Note: the bundle is always compared by module, so a GUIDED_BUNDLE copy or an uncommitted edit both count.
  const bundle = evidence.bundlePath();
  if (fs.existsSync(bundle)) for (const [name, h] of Object.entries(bundleParts(bundle))) inputs['bundle:' + name] = { groups: MODULES[name] || ALL, sha: h };
  return inputs;
}

// Note: --since-head baseline: the HEAD version of every candidate (absent files and a missing HEAD bundle count as changed).
function headBaseline(inputs) {
  const show = (rel) => { try { return execSync('git show HEAD:' + rel, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { return null; } };
  const base = {};
  for (const k of Object.keys(inputs)) if (k.startsWith('file:')) { const t = show(k.slice(5)); if (t !== null) base[k] = sha(t); }
  const b = show('public/endurance/index.html');
  if (b !== null) for (const [name, h] of Object.entries(bundleParts(null, b))) base['bundle:' + name] = h;
  return base;
}

function loadState() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (e) { return {}; } }
function saveState(s) { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(s, null, 1)); }

// Note: a probe entry is affected when an input mapped to its group differs from the input recorded at its last passing run (no record = affected).
function affected(inputs, state, sinceHead) {
  const out = new Map(), head = sinceHead ? headBaseline(inputs) : null;
  for (const p of PROBES) {
    const base = head || (state[p.id] || {}).inputs || {};
    const why = Object.entries(inputs).filter(([k, v]) => v.groups.includes(p.group) && base[k] !== v.sha).map(([k]) => k);
    if (why.length) out.set(p.id, why);
  }
  return out;
}

function run(cmd, args, env) {
  return new Promise((resolve) => {
    const t0 = Date.now(), child = spawn(cmd, args, { cwd: REPO, env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code, out, ms: Date.now() - t0 }));
  });
}

// Note: blind smoke: a short scripted session; PASS when start and every act print exactly one existing PNG path and nothing else.
async function blindSmoke(extra, env) {
  const file = path.join(REPO, 'scripts/guided-blind-driver.fast.cjs'), runName = 'smoke-guided-run-' + Date.now();
  const cmds = [['start', '--run', runName, ...extra], ['act', 'look', 'left', '30'], ['act', 'walk', 'forward', '2'], ['act', 'wait', '1'], ['stop']];
  let out = '', ok = true;
  const t0 = Date.now();
  for (const c of cmds) {
    const r = await run(process.execPath, [file, ...c], env);
    const lines = r.out.trim().split('\n');
    const good = c[0] === 'stop' ? r.code === 0 : r.code === 0 && lines.length === 1 && /\.png$/.test(lines[0]) && fs.existsSync(lines[0]);
    out += (good ? 'PASS ' : 'FAIL ') + c.join(' ') + ' -> ' + r.out.trim() + '\n';
    if (!good) ok = false;
  }
  return { code: ok ? 0 : 1, out, ms: Date.now() - t0 };
}

async function daemonCmd(sub, rest) {
  const pong = await harness.ping();
  if (sub === 'status') { console.log(pong ? JSON.stringify(pong, null, 1) : 'no daemon'); if (pong) console.log('harness matches: ' + (pong.libHash === harness.libHash())); return; }
  if (sub === 'stop' || sub === 'restart') { if (pong) { await harness.request({ op: 'stop' }).catch(() => {}); for (let i = 0; i < 50 && (await harness.ping()); i++) await new Promise((r) => setTimeout(r, 200)); for (let i = 0; i < 25 && fs.existsSync(harness.SOCK); i++) await new Promise((r) => setTimeout(r, 200)); console.log('stopped ' + pong.pid); } else if (sub === 'stop') console.log('no daemon'); if (sub === 'stop') return; }
  if (sub === 'start' || sub === 'restart') {
    if (pong && sub === 'start') { console.log('already running: pid ' + pong.pid); return; }
    fs.mkdirSync(harness.FAST_DIR, { recursive: true });
    const log = fs.openSync(path.join(harness.FAST_DIR, 'daemon.log'), 'a');
    const child = spawn(process.execPath, [path.join(__dirname, 'lib/daemon.cjs')], { detached: true, stdio: ['ignore', log, log], env: process.env });
    child.unref();
    for (let i = 0; i < 100; i++) { await new Promise((r) => setTimeout(r, 200)); const p = await harness.ping(); if (p) { console.log('daemon pid ' + p.pid + ' on ' + harness.SOCK); return; } }
    console.log('the daemon did not start; see ' + path.join(harness.FAST_DIR, 'daemon.log'));
    process.exitCode = 1;
    return;
  }
  if (sub === 'warm') { const r = await harness.request({ op: 'warm', recipes: rest.length ? rest.map((f) => (f === 'fresh' ? {} : { fixture: f })) : [{}] }); console.log(JSON.stringify(r.pool)); return; }
  console.log('daemon start|stop|restart|status|warm');
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === 'daemon') return daemonCmd(argv[1], argv.slice(2));
  const accept = argv.includes('--accept'), all = argv.includes('--all') || accept, sinceHead = argv.includes('--since-head');
  const jobs = +(argv[argv.indexOf('--jobs') + 1] || 0) || (accept ? 2 : 3);
  const passThrough = ['--realtime', '--accept', '--cold'].filter((f) => argv.includes(f));
  const inputs = candidates(sinceHead), state = loadState();
  const why = all ? new Map(PROBES.map((p) => [p.id, ['--all']])) : affected(inputs, state, sinceHead);
  if (argv.includes('--list') || !why.size) {
    if (!why.size) console.log('no probe is affected by the current changes');
    for (const [id, w] of why) console.log(id + ': ' + w.join(', '));
    return;
  }
  const env = Object.assign({}, process.env);
  if (!accept && !argv.includes('--no-daemon')) { const p = await harness.ping(); if (!p || p.libHash !== harness.libHash()) await daemonCmd(p ? 'restart' : 'start', []); }
  if (argv.includes('--no-daemon') || accept) env.GUIDED_FAST_NO_DAEMON = '1';
  console.log(`running ${why.size} probe(s)${all ? '' : ' affected by changes'}, ${jobs} at a time${accept ? ' (acceptance: cold, no fixtures, full walk)' : ''}`);
  for (const [id, w] of why) console.log('  ' + id + ' <- ' + w.slice(0, 6).join(', ') + (w.length > 6 ? ` (+${w.length - 6})` : ''));
  const queue = PROBES.filter((p) => why.has(p.id)), results = [];
  const t0 = Date.now();
  const worker = async () => {
    for (let p; (p = queue.shift());) {
      // Note: --changed runs the route without PNGs (render only) because shots are GPU-bound in software GL; --all and --accept take every screenshot.
      const extra = p.group === 'route' && !all && !argv.includes('--shots') ? ['--no-shots'] : [];
      const r = p.args === null ? await blindSmoke(passThrough.filter((f) => f !== '--cold'), env) : await run(process.execPath, [path.join(REPO, p.file), ...p.args, ...extra, ...passThrough], env);
      const ev = (r.out.match(/# wall [\d.]+ s; evidence (.+)$/m) || [])[1] || '';
      const counts = (r.out.match(/^(\d+)\/(\d+) checks passed/m) || []).slice(1).join('/');
      results.push({ id: p.id, ok: r.code === 0, ms: r.ms, counts, ev, out: r.out });
      console.log(`${r.code === 0 ? 'PASS' : 'FAIL'} ${p.id} ${(r.ms / 1000).toFixed(1)} s ${counts ? '(' + counts + ' checks) ' : ''}${ev}`);
      if (r.code !== 0) console.log(r.out.split('\n').filter((l) => /^FAIL|FAILED|Error/.test(l)).slice(0, 8).map((l) => '    ' + l).join('\n'));
      if (r.code === 0 && !accept) { state[p.id] = { at: new Date().toISOString(), inputs: Object.fromEntries(Object.entries(inputs).filter(([, v]) => v.groups.includes(p.group)).map(([k, v]) => [k, v.sha])) }; saveState(state); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, worker));
  console.log('\nprobe                 result  wall s');
  for (const r of results) console.log(`${r.id.padEnd(22)}${(r.ok ? 'PASS' : 'FAIL').padEnd(8)}${(r.ms / 1000).toFixed(1)}`);
  console.log(`total wall ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
