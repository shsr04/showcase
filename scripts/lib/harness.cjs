// Note: shared probe harness: modes, checks, evidence tee, pages (cold, pooled or fixture-restored) and daemon routing; a probe file only holds its assertions.
// Note: usage in a probe: require('./lib/harness.cjs').probe({ file: __filename, log: 'name' }, async (h) => { ... });
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const evidence = require('./evidence.cjs');
const browserLib = require('./browser.cjs');
const walkLib = require('./walk.cjs');
const shotsLib = require('./shots.cjs');
const fixtures = require('./fixtures.cjs');
const route = require('./route.cjs');

const FAST_DIR = '/tmp/claude/guided-fast';
exports.FAST_DIR = FAST_DIR;
exports.SOCK = path.join(FAST_DIR, 'daemon.sock');

// Note: hash of every harness file; a daemon started from older harness code is restarted instead of serving.
exports.libHash = () => { const h = crypto.createHash('sha256'); for (const f of fs.readdirSync(__dirname).filter((x) => x.endsWith('.cjs')).sort()) h.update(f).update(fs.readFileSync(path.join(__dirname, f))); return h.digest('hex'); };

// Note: modes: --realtime restores wall-clock pacing; --accept is cold, no fixtures, full walk and the only acceptance label; --cold skips fixtures but stays dev-loop.
exports.parseMode = (argv) => {
  const accept = argv.includes('--accept');
  return { pace: argv.includes('--realtime') ? 'realtime' : 'unpaced', accept, cold: accept || argv.includes('--cold'), fixtures: [], pooled: false };
};

// Note: a small counting semaphore that bounds concurrent page loads (each load is one busy renderer and about 1 GB).
function limiter(n) {
  let active = 0; const q = [];
  const next = () => { if (active >= n || !q.length) return; active++; const { fn, res, rej } = q.shift(); fn().then(res, rej).finally(() => { active--; next(); }); };
  return (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); });
}
const loadLimit = limiter(+process.env.GUIDED_FAST_LOADS || 4);

class Session {
  constructor({ browser, pool, mode, log, bundle }) {
    this.browser = browser; this.pool = pool || null; this.mode = mode; this.log = log; this.bundle = bundle || evidence.bundlePath(); this.pages = [];
  }
  // Note: recipe = { fixture: 'fresh' | fixture id, query, viewport, manualAtReady, settle, walker, initScripts: [{ fn, arg }] (never pooled) }; returns { page, context, errors, loadMs, fixture }.
  async page(recipe) {
    const r = Object.assign({ fixture: 'fresh', walker: true }, recipe || {});
    const manual = r.manualAtReady !== false;
    let fx = null;
    if (r.fixture && r.fixture !== 'fresh') {
      if (this.mode.cold) throw new Error('fixture ' + r.fixture + ' requested in cold mode');
      fx = await this.fixture(r.fixture);
    }
    const open = { query: r.query, viewport: r.viewport, manualAtReady: manual, storage: fx ? { [fixtures.SAVE_KEY]: fx.raw } : null, bundle: this.bundle, initScripts: r.initScripts };
    const poolKey = fx ? 'fixture:' + fx.id + ':' + fx.createdAt : 'fresh:' + (r.query === undefined ? browserLib.WALK_QUERY : r.query);
    let pg = null;
    if (this.pool && !this.mode.accept && manual && !r.initScripts) pg = await this.pool.take(poolKey, open);
    if (pg) { this.mode.pooled = true; if (r.viewport) await pg.page.setViewportSize(r.viewport); }
    else pg = await loadLimit(() => browserLib.openPage(null, open));
    this.pages.push(pg);
    pg.fixture = fx ? fx.id : null;
    this.log(`# page ${fx ? 'fixture ' + fx.id : 'cold'}${pg.pooled ? ' (pre-loaded by the daemon)' : ''}: ready after ${pg.loadMs} ms`);
    if (manual) await browserLib.setPace(pg.page, this.mode.pace);
    if (fx) {
      const got = await fixtures.signature(pg.page);
      const diffs = fixtures.compare(fx.sig, got);
      this.log(`# fixture ${fx.id} restore check: ${diffs.length ? 'DIFFERS: ' + diffs.join('; ') : 'faithful (clock, tick, worker world hash, physics pose)'}`);
      if (diffs.length) throw new Error('fixture ' + fx.id + ' did not restore faithfully: ' + diffs.join('; '));
      if (!this.mode.fixtures.includes(fx.id)) this.mode.fixtures.push(fx.id);
    } else if (manual && r.settle !== 0) await browserLib.settle(pg.page, r.settle);
    if (manual && r.walker) await walkLib.install(pg.page);
    return pg;
  }
  async fixture(id) {
    let fx = fixtures.load(id, this.bundle);
    if (fx) return fx;
    const key = fixtures.key(this.bundle), lk = key.bundleSha + key.libHash;
    const locks = global.__guidedCaptureLocks || (global.__guidedCaptureLocks = new Map());
    while (locks.has(lk)) await locks.get(lk).catch(() => {});
    fx = fixtures.load(id, this.bundle);
    if (fx) return fx;
    const p = this.capture(id);
    locks.set(lk, p);
    try { await p; } finally { locks.delete(lk); }
    fx = fixtures.load(id, this.bundle);
    if (!fx) throw new Error('fixture ' + id + ' was not captured');
    return fx;
  }
  // Note: walks the normal route once from a cold start with the unpaced walker, rendering at the shot points without writing PNGs, and saves every missing fixture up to upTo.
  async capture(upTo) {
    const key = fixtures.key(this.bundle);
    const release = await fixtures.lock(key, this.log);
    const t0 = Date.now();
    try {
      if (fixtures.load(upTo, this.bundle)) return;
      this.log(`# fixture cache miss: ${upTo} in ${fixtures.dir(key)}; capturing by walking the normal route from a cold start (${this.mode.pace})`);
      const saveMode = this.mode;
      this.mode = Object.assign({}, saveMode, { fixtures: [], cold: true });
      let pg;
      try { pg = await this.page({ fixture: 'fresh' }); } finally { this.mode = Object.assign(saveMode, { pooled: saveMode.pooled }); }
      const plan = route.plan('normal'), end = route.indexOf(plan, upTo);
      if (end < 0) throw new Error('unknown fixture ' + upTo);
      const failures = [];
      const ctx = route.context({ page: pg, pace: this.mode.pace, capture: true, scenario: 'normal', log: (...a) => this.log('[capture]', ...a), check: (n, ok, d) => { this.log('[capture] ' + (ok ? 'PASS ' : 'FAIL ') + n + (d === undefined ? '' : ' :: ' + JSON.stringify(d))); if (!ok) failures.push(n); } });
      ctx.onFixture = async (id) => {
        if (id === 'fresh' || fixtures.load(id, this.bundle)) return;
        const snap = await fixtures.snapshot(pg.page);
        fixtures.store(id, this.bundle, { raw: snap.raw, sig: snap.sig, bytes: snap.bytes, pace: this.mode.pace, capturedBy: 'normal route walk from a cold start' });
        this.log(`[capture] fixture ${id} stored (t=${snap.sig.t}, ${snap.bytes} bytes)`);
      };
      await ctx.init();
      await route.run(ctx, plan, 0, end + 1);
      if (failures.length) throw new Error('fixture capture walk failed: ' + failures.join('; '));
      this.log(`# fixture capture done in ${Date.now() - t0} ms`);
      await this.closePage(pg);
    } finally { release(); }
  }
  async closePage(pg) { const i = this.pages.indexOf(pg); if (i >= 0) this.pages.splice(i, 1); await browserLib.closePage(pg); }
  async closeAll() { await Promise.all(this.pages.splice(0).map((pg) => browserLib.closePage(pg))); }
}
exports.Session = Session;

// Note: runs one probe function with a session and an output function; returns { code, results, logFile, wallMs }.
exports.runProbe = async (meta, fn, { argv, out, browser, pool, via }) => {
  const t0 = Date.now();
  const mode = exports.parseMode(argv);
  const dirs = evidence.dirs(mode);
  const logName = typeof meta.log === 'function' ? meta.log(argv, mode) : meta.log;
  const sink = evidence.sink(path.join(dirs.evidence, logName + '.log'), out);
  const command = 'node ' + path.relative(evidence.REPO, meta.file) + (argv.length ? ' ' + argv.join(' ') : '') + (via ? '  [' + via + ']' : '');
  sink.start(evidence.header(mode, command));
  const results = [];
  const log = (...a) => sink.log(...a);
  const session = new Session({ browser, pool, mode, log });
  const h = {
    args: argv, mode, dirs, stamp: evidence.stamp(), log, quiet: (...a) => sink.quiet(...a), results, session,
    flag: (n) => argv.includes(n),
    opt: (n, d) => { const i = argv.indexOf(n); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d; },
    positional: () => argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--from', '--to', '--run'].includes(argv[i - 1]))),
    check: (name, ok, detail) => { results.push({ name, ok: !!ok }); log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))); },
    page: (recipe) => session.page(recipe),
    closePage: (pg) => session.closePage(pg),
    step: (page, n) => browserLib.step(page, n),
    walk: (page, wps, o) => walkLib.walk(page, wps, o),
    brief: walkLib.brief,
    shot: (page, o) => shotsLib.shot(page, Object.assign({ dir: dirs.shots, pace: mode.pace }, o)),
  };
  try { await fn(h); } catch (error) { h.check('probe completed without an exception', false, String((error && error.message) || error)); }
  finally { await session.closeAll(); }
  sink.rewriteHeader(evidence.header(mode, command) + (mode.pooled ? '\n# note: at least one page was pre-loaded by the daemon (cold-loaded earlier, idle in manual mode)' : ''));
  const failed = results.filter((r) => !r.ok);
  const code = failed.length || !results.length ? 1 : 0;
  log(`\n${results.length - failed.length}/${results.length} checks passed${meta.tag ? ' (' + meta.tag(argv) + ')' : ''}`);
  if (failed.length) log('FAILED: ' + failed.map((r) => r.name).join('; '));
  log(`# wall ${((Date.now() - t0) / 1000).toFixed(1)} s; evidence ${sink.file}`);
  return { code, results, logFile: sink.file, wallMs: Date.now() - t0 };
};

// Note: client side of the daemon socket: one JSON line out, streamed JSON lines back.
exports.request = (message, onLine) => new Promise((resolve, reject) => {
  const conn = net.createConnection(exports.SOCK);
  let buf = '', done = false;
  conn.on('connect', () => conn.write(JSON.stringify(message) + '\n'));
  conn.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      if (m.type === 'line') { if (onLine) onLine(m.line); continue; }
      done = true; conn.end(); resolve(m);
    }
  });
  conn.on('error', reject);
  conn.on('close', () => { if (!done) reject(new Error('daemon closed the connection')); });
});
exports.ping = async () => { try { return await exports.request({ op: 'ping' }); } catch (e) { return null; } };

// Note: the probe entry point: inside the daemon it only registers; run directly it routes to a live daemon unless --accept, --no-daemon or GUIDED_FAST_NO_DAEMON=1, else it runs in-process.
exports.probe = (meta, fn) => {
  if (global.__guidedDaemonRegister) { global.__guidedDaemonRegister(meta, fn); return; }
  if (require.main && require.main.filename !== meta.file) { module.exports.registered = { meta, fn }; return; }
  const argv = process.argv.slice(2);
  (async () => {
    const local = argv.includes('--accept') || argv.includes('--no-daemon') || process.env.GUIDED_FAST_NO_DAEMON === '1';
    const pong = local ? null : await exports.ping();
    if (pong && pong.libHash === exports.libHash()) {
      const r = await exports.request({ op: 'run', file: meta.file, argv, env: pick(process.env) }, (line) => console.log(line));
      if (!r.refused) { process.exitCode = r.code; return; }
      console.log('# note: the daemon refused the run (' + r.refused + '); running in-process');
    }
    else if (pong) console.log('# note: the daemon runs older harness code; running in-process (restart it with: node scripts/guided-run.cjs daemon restart)');
    const r = await exports.runProbe(meta, fn, { argv: argv.filter((a) => a !== '--no-daemon'), out: (l) => console.log(l), via: 'in-process' });
    process.exitCode = r.code;
  })().catch((error) => { console.error(error); process.exitCode = 1; });
};

// Note: only GUIDED_* variables travel to the daemon (bundle, ledger and fixture overrides).
// Note: keys are sorted so equal GUIDED_* values compare equal in any insertion order.
const pick = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith('GUIDED_')).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
exports.pick = pick;
