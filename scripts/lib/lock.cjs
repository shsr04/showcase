'use strict';
// Note: cross-process lock file with an owner record {pid, token}; stale means the owner process is dead, never an age.
// Note: create is atomic (hard link of a finished temp file); takeover goes through one reaper mutex; release removes only the own lock.
const fs = require('node:fs');
const crypto = require('node:crypto');

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const readOwner = (file) => {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { return e.code === 'EISDIR' ? { legacyDir: true } : null; }
  try { const o = JSON.parse(raw); if (o && Number.isInteger(o.pid) && o.token) return o; } catch (e) { /* Note: legacy file holds a bare pid. */ }
  return /^\d+$/.test(raw.trim()) ? { pid: +raw.trim(), token: null } : { pid: 0, token: null };
};
// Note: link() fails with EEXIST when the file exists, and the file is complete the moment it becomes visible.
function tryCreate(file, owner) {
  const tmp = file + '.' + owner.token + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(owner));
  try { fs.linkSync(tmp, file); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } finally { try { fs.unlinkSync(tmp); } catch (e) { /* Note: already gone. */ } }
}
const unlinkAny = (p) => { try { const st = fs.lstatSync(p); if (st.isDirectory()) fs.rmSync(p, { recursive: true, force: true }); else fs.unlinkSync(p); } catch (e) { /* Note: already gone. */ } };

// Note: removes `file` only if its owner is still the dead process seen before; the reaper mutex keeps two reapers from deleting a fresh lock.
function reapIfDead(file, seen, legacyMaxAgeMs) {
  const reap = file + '.reap';
  const me = { pid: process.pid, token: crypto.randomBytes(6).toString('hex') };
  if (!tryCreate(reap, me)) {
    const o = readOwner(reap);
    let age = 0; try { age = Date.now() - fs.statSync(reap).mtimeMs; } catch (e) { return false; }
    if ((o && o.pid && !alive(o.pid)) || age > 30000) unlinkAny(reap);
    return false;
  }
  try {
    const now = readOwner(file);
    if (!now || JSON.stringify(now) !== JSON.stringify(seen)) return false;
    let dead = false;
    if (now.legacyDir) { let age = 0; try { age = Date.now() - fs.statSync(file).mtimeMs; } catch (e) { return false; } dead = age > legacyMaxAgeMs; }
    else dead = !now.pid || !alive(now.pid);
    if (dead) unlinkAny(file);
    return dead;
  } finally { const o = readOwner(reap); if (o && o.token === me.token) unlinkAny(reap); }
}

// Note: opts {waitMs, onWait(owner), legacyMaxAgeMs}; resolves to release(); throws Error('lock wait timeout') after waitMs.
async function acquire(file, opts = {}) {
  const owner = { pid: process.pid, token: crypto.randomBytes(8).toString('hex'), t: Date.now() };
  const t0 = Date.now(), waitMs = opts.waitMs === undefined ? 45 * 60 * 1000 : opts.waitMs;
  for (let i = 0; ; i++) {
    let created = false;
    try { created = tryCreate(file, owner); } catch (e) { if (e.code !== 'EISDIR' && e.code !== 'EEXIST') throw e; }
    if (created) return () => { const o = readOwner(file); if (o && o.token === owner.token) unlinkAny(file); };
    const seen = readOwner(file);
    if (seen && reapIfDead(file, seen, opts.legacyMaxAgeMs === undefined ? 15 * 60 * 1000 : opts.legacyMaxAgeMs)) { if (opts.onReap) opts.onReap(seen); continue; }
    if (Date.now() - t0 > waitMs) throw new Error('lock wait timeout');
    if (opts.onWait && i % 20 === 0) opts.onWait(seen);
    await new Promise((r) => setTimeout(r, opts.pollMs || 500));
  }
}

module.exports = { acquire, readOwner, alive };
