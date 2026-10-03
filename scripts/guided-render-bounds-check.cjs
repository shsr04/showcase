#!/usr/bin/env node
'use strict';
// Note: V-059 (Spares floor drops out by view): every static render item's culling sphere must contain every vertex of every one of its LOD meshes, else the frustum test drops visible geometry.
// Note: headless ring (structure, ring, routes); data = H.render.statics with vertex copies taken at upload; evidence class Simulation verified (geometry), no browser.
// Note: usage: node scripts/guided-render-bounds-check.cjs [--json] [--mutate=near-only|chunk-mid|__list__]; exit 0 PASS, 1 FAIL (or MUTANT-KILLED), 2 broken, 3 MUTANT-SURVIVED.
const { loadRing } = require('./lib/ring-headless.cjs');
const { replaceOnce, runMutant } = require('./lib/mutate.cjs');

const MUT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const KNOWN = ['near-only', 'chunk-mid'];
// Note: TOL = metres a vertex may lie outside the sphere (float noise); MIN_STATICS guards a recorder that saw nothing.
const TOL = 0.01, MIN_STATICS = 50;

const UP_HEAD = '  upload(opts = {}) {';
const UP_REC = '  upload(opts = {}) { const m = this.upload__(opts); const p = new Float32Array(this.nv * 3); for (let i = 0; i < this.nv; i++) { p[i * 3] = this.f32[i * 8]; p[i * 3 + 1] = this.f32[i * 8 + 1]; p[i * 3 + 2] = this.f32[i * 8 + 2]; } m.__pos = p; return m; }\n  upload__(opts = {}) {';
// Note: mutant = the pre-fix kit flush: culling sphere of the near LOD only.
const KIT_FIX = 'bounds: far ? unionBounds(near.bounds, far.bounds) : near.bounds,';
const KIT_OLD = 'bounds: near.bounds,';
// Note: mutant = the pre-fix ring chunk: culling sphere of the mid LOD only.
const CHUNK_FIX = 'bounds: unionBounds(unionBounds(l0.bounds, l1.bounds), l2.bounds),', CHUNK_OLD = 'bounds: l1.bounds,';

function patch(f, src) {
  if (f === '04-material.js') return replaceOnce(src, UP_HEAD, UP_REC, f);
  if (f === '30-ring.js' && MUT === 'near-only') return replaceOnce(src, KIT_FIX, KIT_OLD, f);
  if (f === '30-ring.js' && MUT === 'chunk-mid') return replaceOnce(src, CHUNK_FIX, CHUNK_OLD, f);
  return src;
}

async function evaluate() {
  const { H } = await loadRing({ patch, log: (m) => { if (process.env.BOUNDS_VERBOSE) console.error('[headless] ' + m); } });
  const list = (H.render && H.render.statics) || [];
  if (list.length < MIN_STATICS) throw new Error('only ' + list.length + ' static items (< ' + MIN_STATICS + ')');
  const bad = [];
  let meshes = 0, verts = 0, noPos = 0;
  list.forEach((it, i) => {
    const b = it.bounds;
    for (const [li, l] of it.lods.entries()) {
      const p = l.mesh && l.mesh.__pos;
      if (!p) { noPos++; continue; }
      if (l.mesh.instanceCount > 0) continue;
      meshes++;
      let worst = 0;
      for (let k = 0; k < p.length; k += 3) { verts++; const d = Math.hypot(p[k] - b.c[0], p[k + 1] - b.c[1], p[k + 2] - b.c[2]) - b.r; if (d > worst) worst = d; }
      if (worst > TOL) bad.push({ item: i, lod: li, maxDist: l.maxDist, out: +worst.toFixed(3), r: +b.r.toFixed(2), c: b.c.map((x) => +x.toFixed(1)) });
    }
  });
  if (!meshes) throw new Error('no mesh vertices recorded (upload recorder not effective)');
  return { statics: list.length, meshes, verts, noPos, bad };
}

async function main() {
  if (MUT) return runMutant(MUT, KNOWN, async () => { const r = await evaluate(); return { failed: r.bad.length, detail: r.bad.length + ' LOD meshes outside their culling sphere' }; });
  const r = await evaluate();
  if (process.argv.includes('--json')) { console.log(JSON.stringify(r)); process.exit(r.bad.length ? 1 : 0); }
  console.log('static items ' + r.statics + ', LOD meshes ' + r.meshes + ', vertices ' + r.verts + (r.noPos ? ', meshes without vertex copy ' + r.noPos : ''));
  for (const b of r.bad.slice(0, 10)) console.log('  item ' + b.item + ' lod ' + b.lod + ' (maxDist ' + b.maxDist + '): vertex ' + b.out + ' m outside sphere r ' + b.r + ' at ' + b.c.join(','));
  console.log(r.bad.length ? 'FAIL: ' + r.bad.length + ' LOD meshes reach outside their culling sphere' : 'PASS: every static LOD mesh lies inside its culling sphere');
  process.exit(r.bad.length ? 1 : 0);
}
main().catch((e) => { console.error('BROKEN: ' + (e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e)); process.exit(2); });
