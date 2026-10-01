// Note: warm-session daemon on a unix socket: keeps one browser and a pool of pre-loaded pages, runs probe modules in-process and streams their output back.
// Note: start/stop through `node scripts/guided-run.cjs daemon start|stop|status`; the log is /tmp/claude/guided-fast/daemon.log.
const fs = require('fs');
const net = require('net');
const path = require('path');
const harness = require('./harness.cjs');
const browserLib = require('./browser.cjs');
const evidence = require('./evidence.cjs');
const fixtures = require('./fixtures.cjs');

const CAP = +process.env.GUIDED_FAST_POOL || 4;
const SCRIPTS = path.resolve(__dirname, '..');
const log = (...a) => fs.appendFileSync(path.join(harness.FAST_DIR, 'daemon.log'), new Date().toISOString() + ' ' + a.join(' ') + '\n');

// Note: pool of idle pages in manual mode; an entry is only handed out when its bundle hash (and fixture record) still matches, and every take triggers a refill.
class Pool {
  constructor() { this.ready = []; this.loading = new Map(); this.demand = new Map(); this.hits = 0; this.misses = 0; }
  countKey(k) { return this.ready.filter((e) => e.key === k).length + (this.loading.get(k) || 0); }
  size() { return this.ready.length + [...this.loading.values()].reduce((a, b) => a + b, 0); }
  purgeStale() {
    const sha = evidence.bundleSha();
    for (const e of this.ready.filter((x) => x.pg.bundleSha !== evidence.bundleSha(x.recipe.bundle) || (x.recipe.bundle === evidence.bundlePath() && x.pg.bundleSha !== sha))) {
      this.ready.splice(this.ready.indexOf(e), 1); browserLib.closePage(e.pg); log('pool: dropped stale page', e.key);
    }
  }
  async take(key, recipe) {
    this.purgeStale();
    this.demand.set(key, { n: ((this.demand.get(key) || {}).n || 0) + 1, recipe, at: Date.now() });
    const i = this.ready.findIndex((e) => e.key === key && e.recipe.bundle === recipe.bundle && e.pg.bundleSha === evidence.bundleSha(recipe.bundle));
    let pg = null;
    if (i >= 0) { pg = this.ready.splice(i, 1)[0].pg; pg.pooled = true; this.hits++; } else this.misses++;
    setImmediate(() => this.refill());
    return pg;
  }
  // Note: keeps the most demanded recipes loaded, one page each, then a second 'fresh' page, up to CAP pages.
  refill() {
    const wanted = [...this.demand.entries()].sort((a, b) => b[1].n - a[1].n || b[1].at - a[1].at);
    for (const [key, d] of wanted) {
      if (this.size() >= CAP) break;
      if (d.recipe.storage && !this.fixtureCurrent(key, d.recipe)) continue;
      while (this.size() < CAP && this.countKey(key) < (key.startsWith('fresh:') ? 2 : 1)) this.load(key, d.recipe);
    }
  }
  fixtureCurrent(key, recipe) { const id = key.split(':')[1]; const fx = fixtures.load(id, recipe.bundle); return !!fx && key === 'fixture:' + fx.id + ':' + fx.createdAt; }
  load(key, recipe) {
    this.loading.set(key, (this.loading.get(key) || 0) + 1);
    const t0 = Date.now();
    browserLib.openPage(null, recipe).then((pg) => { this.ready.push({ key, recipe, pg }); log('pool: loaded', key, Date.now() - t0, 'ms'); })
      .catch((e) => log('pool: load failed', key, e.message))
      .finally(() => { this.loading.set(key, this.loading.get(key) - 1); });
  }
  stats() { return { ready: this.ready.map((e) => e.key), loading: [...this.loading.entries()].filter(([, n]) => n > 0).map(([k, n]) => k + ' x' + n), hits: this.hits, misses: this.misses, cap: CAP }; }
}

async function main() {
  fs.mkdirSync(harness.FAST_DIR, { recursive: true });
  const libHash = harness.libHash();
  const env0 = JSON.stringify(harness.pick(process.env));
  const pool = new Pool();
  // Note: the default warm set: two cold walk pages, so the first probe after start does not wait for a load.
  pool.demand.set('fresh:' + browserLib.WALK_QUERY, { n: 1, recipe: { query: undefined, manualAtReady: true, storage: null, bundle: evidence.bundlePath() }, at: Date.now() });
  pool.refill();
  let running = 0;
  try { fs.unlinkSync(harness.SOCK); } catch (e) { /* Note: no stale socket. */ }
  const server = net.createServer((conn) => {
    let buf = '';
    conn.on('error', () => {});
    conn.on('data', async (d) => {
      buf += d;
      if (!buf.includes('\n')) return;
      const msg = JSON.parse(buf.split('\n')[0]); buf = '';
      const send = (o) => { try { conn.write(JSON.stringify(o) + '\n'); } catch (e) { /* Note: client went away. */ } };
      try {
        if (msg.op === 'ping') return send({ type: 'pong', pid: process.pid, libHash, bundleSha: evidence.bundleSha(), running, pool: pool.stats(), env: env0 });
        if (msg.op === 'stop') { send({ type: 'done', code: 0 }); log('stop requested'); await Promise.all(pool.ready.map((e) => browserLib.closePage(e.pg))); try { fs.unlinkSync(harness.SOCK); } catch (e) { /* Note: gone. */ } process.exit(0); }
        if (msg.op === 'warm') {
          for (const r of msg.recipes || []) {
            if (r.fixture) { const fx = fixtures.load(r.fixture, evidence.bundlePath()); if (!fx) continue; pool.demand.set('fixture:' + fx.id + ':' + fx.createdAt, { n: 1, recipe: { query: undefined, manualAtReady: true, storage: { [fixtures.SAVE_KEY]: fx.raw }, bundle: evidence.bundlePath() }, at: Date.now() }); }
            else pool.demand.set('fresh:' + browserLib.WALK_QUERY, { n: 2, recipe: { query: undefined, manualAtReady: true, storage: null, bundle: evidence.bundlePath() }, at: Date.now() });
          }
          pool.refill();
          return send({ type: 'done', code: 0, pool: pool.stats() });
        }
        if (msg.op === 'run') {
          // Note: GUIDED_* overrides are process-wide here, so a run with different ones is refused and the client runs it in-process.
          if (JSON.stringify(harness.pick(msg.env || {})) !== env0) return send({ type: 'done', code: null, refused: 'GUIDED_* environment differs from the daemon' });
          running++;
          const t0 = Date.now();
          try {
            // Note: probe files are re-read on every run, so an edited probe needs no daemon restart (harness edits do, see libHash).
            for (const k of Object.keys(require.cache)) if (k.startsWith(SCRIPTS) && !k.startsWith(__dirname)) delete require.cache[k];
            let reg = null;
            global.__guidedDaemonRegister = (meta, fn) => { reg = { meta, fn }; };
            try { require(msg.file); } finally { global.__guidedDaemonRegister = null; }
            if (!reg) throw new Error(msg.file + ' did not register a probe');
            const r = await harness.runProbe(reg.meta, reg.fn, { argv: msg.argv || [], out: (line) => send({ type: 'line', line }), pool, via: 'daemon pid ' + process.pid });
            log('run', path.basename(msg.file), (msg.argv || []).join(' '), 'code', r.code, Date.now() - t0, 'ms');
            send({ type: 'done', code: r.code, wallMs: r.wallMs, logFile: r.logFile });
          } finally { running--; }
          return;
        }
        send({ type: 'done', code: 1, error: 'unknown op' });
      } catch (e) { log('error', e && e.stack || e); send({ type: 'line', line: 'daemon error: ' + (e && e.message || e) }); send({ type: 'done', code: 1 }); }
    });
  });
  server.listen(harness.SOCK, () => log('listening', harness.SOCK, 'pid', process.pid, 'libHash', libHash.slice(0, 12)));
  process.on('SIGTERM', async () => { await Promise.all(pool.ready.map((e) => browserLib.closePage(e.pg))); try { fs.unlinkSync(harness.SOCK); } catch (e) { /* Note: gone. */ } process.exit(0); });
}

main().catch((e) => { log('fatal', e && e.stack || e); process.exit(1); });
