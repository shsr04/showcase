// Note: saved game states for the dev loop, captured through the game's own save path (worker save.now -> localStorage endurance.run.v1) and restored by loading a page with that storage.
// Note: the cache directory is keyed by the bundle SHA-256 and a hash of the harness files that shape the walk, so any bundle or walker change starts an empty cache.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const evidence = require('./evidence.cjs');

const ROOT = process.env.GUIDED_FIXTURE_DIR || '/tmp/claude/guided-fast/fixtures';
const LIB_FILES = ['route.cjs', 'walk.cjs', 'page-init.cjs', 'browser.cjs', 'fixtures.cjs'];
exports.ROOT = ROOT;
exports.SAVE_KEY = 'endurance.run.v1';

exports.libHash = () => { const h = crypto.createHash('sha256'); for (const f of LIB_FILES) h.update(fs.readFileSync(path.join(__dirname, f))); return h.digest('hex'); };
exports.key = (bundle) => ({ bundleSha: evidence.bundleSha(bundle), libHash: exports.libHash() });
exports.dir = (key) => path.join(ROOT, key.bundleSha.slice(0, 16) + '-' + key.libHash.slice(0, 8));
const file = (key, id) => path.join(exports.dir(key), id + '.json');

// Note: returns the fixture only when its recorded key matches the current bundle and harness exactly; anything else is a miss.
exports.load = (id, bundle) => {
  const key = exports.key(bundle), f = file(key, id);
  if (!fs.existsSync(f)) return null;
  const rec = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (!rec.key || rec.key.bundleSha !== key.bundleSha || rec.key.libHash !== key.libHash) return null;
  return rec;
};
exports.store = (id, bundle, rec) => {
  const key = exports.key(bundle), f = file(key, id);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const out = Object.assign({ id, key, createdAt: new Date().toISOString() }, rec);
  fs.writeFileSync(f + '.tmp', JSON.stringify(out));
  fs.renameSync(f + '.tmp', f);
  return out;
};

// Note: fidelity signature: mirror and worker clocks, the physics pose and SHA-256 hashes of the worker's serialized world (whole and per part).
exports.SIGNATURE_SRC = `async () => {
  const hex = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const w = await H.simThread.serialize();
  const parts = {};
  for (const [k, v] of Object.entries((w && w.parts) || {})) parts[k] = (await hex(JSON.stringify(v))).slice(0, 16);
  const rest = Object.assign({}, w); delete rest.parts;
  return {
    t: H.ops.clock.t, tick: H.ops.clock.tick, workerT: w && w.clock ? w.clock.t : (rest.clock && rest.clock.t),
    world: await hex(JSON.stringify(w)), head: await hex(JSON.stringify(rest)), parts,
    pose: H.phys.poseState(), format: H.ops.save.FORMAT_V, schema: H.ops.SCHEMA, app: H.VERSION,
  };
}`;
exports.signature = (page) => page.evaluate(`(${exports.SIGNATURE_SRC})()`);

// Note: saves through the game's debug save (the same call the resume probe uses) and reads the stored record back.
exports.snapshot = async (page) => {
  const raw = await page.evaluate(async (k) => { await window.__halcyon.ops.save('guided-fast fixture'); return localStorage.getItem(k); }, exports.SAVE_KEY);
  if (!raw) throw new Error('the game wrote no save record');
  const sig = await exports.signature(page);
  return { raw, sig, bytes: raw.length };
};

// Note: compares a restored page with the capture signature; returns the list of differences (empty = faithful).
exports.compare = (want, got) => {
  const diffs = [];
  for (const k of ['t', 'tick', 'workerT', 'format', 'schema', 'app']) if (want[k] !== got[k]) diffs.push(`${k}: saved ${want[k]} restored ${got[k]}`);
  if (want.head !== got.head) diffs.push('worker world header differs');
  for (const k of new Set([...Object.keys(want.parts || {}), ...Object.keys(got.parts || {})])) if ((want.parts || {})[k] !== (got.parts || {})[k]) diffs.push('worker part ' + k + ' differs');
  const vd = (a, b) => (Array.isArray(a) && Array.isArray(b) ? Math.max(...a.map((x, i) => Math.abs(x - b[i]))) : a === b ? 0 : Infinity);
  const pw = want.pose || {}, pg = got.pose || {};
  const dp = vd(pw.pos, pg.pos), dv = vd(pw.vel, pg.vel), df = vd(pw.fwd, pg.fwd), dpi = Math.abs((pw.pitch || 0) - (pg.pitch || 0));
  if (dp > 1e-6 || dv > 1e-6 || df > 1e-6 || dpi > 1e-6 || pw.grounded !== pg.grounded || JSON.stringify(pw.platform) !== JSON.stringify(pg.platform) || JSON.stringify(pw.float) !== JSON.stringify(pg.float)) diffs.push(`pose differs (pos ${dp.toExponential(2)} m, vel ${dv.toExponential(2)} m/s, fwd ${df.toExponential(2)}, pitch ${dpi.toExponential(2)}, grounded ${pw.grounded}/${pg.grounded})`);
  return diffs;
};

// Note: cross-process capture lock so two runs never capture the same cache at once; a stale lock (dead pid) is taken over.
exports.lock = async (key, log) => {
  const d = exports.dir(key), f = path.join(d, 'capture.lock');
  fs.mkdirSync(d, { recursive: true });
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return () => { try { fs.unlinkSync(f); } catch (e) { /* Note: already gone. */ } }; } catch (e) { /* Note: lock held. */ }
    let pid = 0; try { pid = +fs.readFileSync(f, 'utf8'); } catch (e) { continue; }
    let alive = false; try { process.kill(pid, 0); alive = true; } catch (e) { alive = false; }
    if (!alive) { try { fs.unlinkSync(f); } catch (e) { /* Note: raced. */ } continue; }
    if (i % 20 === 0) log('fixture capture in progress by pid ' + pid + '; waiting');
    if (i > 1200) throw new Error('fixture capture lock timed out');
    await new Promise((r) => setTimeout(r, 500));
  }
};
