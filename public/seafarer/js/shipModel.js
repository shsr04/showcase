import * as THREE from 'three';
import { HULL, sStern, sStem, halfBreadth, hullNormal, railY, mainDeckY, topY } from './hull.js';
import { MASTS, BOWSPRIT, SAILS, spritYardPos } from './rig.js';
import * as TX from './textures.js';

const V3 = THREE.Vector3;

// Note: Builds an indexed grid surface from a point function; flip reverses the winding.
function gridGeometry(nu, nv, fn, flip = false) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const r = fn(i / nu, j / nv);
    pos.push(r.p[0], r.p[1], r.p[2]);
    uv.push(r.uv[0], r.uv[1]);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    if (flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function hullUV(s, y) {
  const t = TX.HULL_TEX;
  return [(s - t.s0) / (t.s1 - t.s0), (y - t.y0) / (t.y1 - t.y0)];
}

// Note: Solves the coupled (s, y) parametrisation of a hull band between two stations.
function bandPoint(sa, sb, yLo, yHi, u, v, inset = 0) {
  let s = sa + (sb - sa) * u, y = 0;
  for (let k = 0; k < 3; k++) {
    const lo = typeof yLo === 'function' ? yLo(s) : yLo;
    const hi = typeof yHi === 'function' ? yHi(s) : yHi;
    y = lo + (hi - lo) * v;
    const a = Math.max(sa, sStern(y) + 0.001), b = Math.min(sb, sStem(y) - 0.001);
    s = a + (b - a) * u;
  }
  return { s, y, x: Math.max(0.02, halfBreadth(s, y) - inset) };
}

function band(sa, sb, yLo, yHi, nu, nv, side, inset = 0) {
  return gridGeometry(nu, nv, (u, v) => {
    const q = bandPoint(sa, sb, yLo, yHi, u, v, inset);
    return { p: [side * q.x, q.y, q.s], uv: hullUV(q.s, q.y) };
  }, (side < 0) !== (inset > 0));
}

// Note: Rectangular-section timber swept along a polyline; sections orient by an up hint.
function sweptBox(points, w, h, upHint = new V3(0, 1, 0), outward = null) {
  const pos = [], idx = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const t = new V3().subVectors(points[Math.min(n - 1, i + 1)], points[Math.max(0, i - 1)]).normalize();
    let side = outward ? outward[i].clone() : new V3().crossVectors(t, upHint).normalize();
    const up = new V3().crossVectors(side, t).normalize();
    side = new V3().crossVectors(t, up).normalize();
    const o = outward ? 0 : -w / 2;
    const c = [
      p.clone().addScaledVector(side, o).addScaledVector(up, -h / 2),
      p.clone().addScaledVector(side, o + w).addScaledVector(up, -h / 2),
      p.clone().addScaledVector(side, o + w).addScaledVector(up, h / 2),
      p.clone().addScaledVector(side, o).addScaledVector(up, h / 2),
    ];
    for (const v of c) pos.push(v.x, v.y, v.z);
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < 4; k++) {
    const a = i * 4 + k, b = i * 4 + ((k + 1) % 4), c = a + 4, d = b + 4;
    idx.push(a, b, c, b, d, c);
  }
  idx.push(0, 2, 1, 0, 3, 2);
  const e = (n - 1) * 4;
  idx.push(e, e + 1, e + 2, e, e + 2, e + 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  return ng;
}

// Note: Thin cylinder between two points, used for spars and standing rigging.
function rod(a, b, r0, r1 = r0, seg = 8) {
  const d = new V3().subVectors(b, a);
  const len = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, false);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), d.normalize());
  g.applyQuaternion(q);
  g.translate(a.x, a.y, a.z);
  return g;
}

function merge(geoms) {
  let total = 0;
  const list = geoms.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of list) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of list) {
    if (!g.attributes.normal) g.computeVertexNormals();
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    o += g.attributes.position.count;
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  m.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  m.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return m;
}

// Note: Bronze muzzle-loader profile: cascabel, reinforces, chase and muzzle swell.
function cannonGeometry(len, bore) {
  const r = bore * 1.6;
  const pts = [
    [0, -0.1 * len], [r * 0.45, -0.1 * len], [r * 0.6, -0.06 * len], [r * 0.3, -0.03 * len], [r * 1.25, 0], [r * 1.25, 0.04 * len],
    [r * 1.12, 0.05 * len], [r * 1.12, 0.32 * len], [r * 1.2, 0.33 * len], [r * 1.2, 0.36 * len], [r * 1.0, 0.37 * len],
    [r * 0.88, 0.85 * len], [r * 1.05, 0.9 * len], [r * 1.05, 0.96 * len], [r * 0.95, len], [bore * 0.5, len], [bore * 0.5, 0.9 * len],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 14);
  g.rotateX(Math.PI / 2);
  return g;
}

function sailMaterial(kind, seed, sunUniform) {
  const m = new THREE.MeshStandardMaterial({ map: TX.sailTexture(kind, seed), roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  // Note: Linen transmits sunlight; back-lit sails glow through.
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uSunView = sunUniform.view;
    sh.uniforms.uSunCol = sunUniform.color;
    sh.fragmentShader = 'uniform vec3 uSunView;\nuniform vec3 uSunCol;\n' + sh.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n totalEmissiveRadiance += uSunCol * diffuseColor.rgb * 0.22 * max(0.0, -dot(normal, uSunView));');
  };
  return m;
}

export class ShipModel {
  constructor() {
    this.root = new THREE.Group();
    this.sunUniform = { view: { value: new V3(0, 1, 0) }, color: { value: new THREE.Color(1, 1, 1) } };
    const hullTex = TX.hullTextures();
    this.mats = {
      hull: new THREE.MeshStandardMaterial({ map: hullTex.map, bumpMap: hullTex.bump, bumpScale: 1.2, roughness: 0.82, metalness: 0 }),
      inner: new THREE.MeshStandardMaterial({ map: TX.woodTexture('#6b2d1c', 4), roughness: 0.85 }),
      deck: new THREE.MeshStandardMaterial({ map: TX.deckTexture(), roughness: 0.9 }),
      dark: new THREE.MeshStandardMaterial({ map: TX.woodTexture('#2a1d14', 2), roughness: 0.8 }),
      spar: new THREE.MeshStandardMaterial({ map: TX.woodTexture('#6a4a2e', 3), roughness: 0.75 }),
      panel: new THREE.MeshStandardMaterial({ map: TX.paintedPanelTexture(), roughness: 0.8 }),
      transom: new THREE.MeshStandardMaterial({ map: TX.transomTexture(), roughness: 0.8 }),
      red: new THREE.MeshStandardMaterial({ color: 0x7a2015, roughness: 0.75 }),
      bronze: new THREE.MeshStandardMaterial({ color: 0xa8743a, roughness: 0.38, metalness: 1.0 }),
      iron: new THREE.MeshStandardMaterial({ color: 0x1d1c1b, roughness: 0.6, metalness: 0.7 }),
      rope: new THREE.MeshStandardMaterial({ color: 0x2b2118, roughness: 0.95 }),
      grating: new THREE.MeshStandardMaterial({ map: TX.gratingTexture(), roughness: 0.9 }),
      lantern: new THREE.MeshStandardMaterial({ color: 0x3a2a12, emissive: 0xffa040, emissiveIntensity: 0.25, roughness: 0.4 }),
      galagala: new THREE.MeshStandardMaterial({ color: 0xcfc7b2, roughness: 0.9 }),
    };
    this.buildHull();
    this.buildDecks();
    this.buildTimbers();
    this.buildGuns();
    this.buildFittings();
    this.buildRig();
    this.buildFlags();
    this.mergeStatic();
    this.root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  }

  // Note: Bakes every static mesh into one geometry per material to keep draw calls low.
  mergeStatic() {
    const dynamic = new Set([this.rudderPivot, ...this.lowerGuns.flatMap((g) => [g.hinge, g.gun]), ...this.upperGuns.map((g) => g.group), ...this.sails.map((s) => s.pivot), ...this.flags.map((f) => f.pivot)]);
    this.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const byMat = new Map();
    const remove = [];
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      for (let p = o.parent; p && p !== this.root; p = p.parent) if (dynamic.has(p)) return;
      const g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      if (!byMat.has(o.material)) byMat.set(o.material, []);
      byMat.get(o.material).push(g);
      remove.push(o);
    });
    for (const o of remove) o.parent.remove(o);
    for (const [mat, list] of byMat) this.root.add(new THREE.Mesh(merge(list), mat));
  }

  add(geom, mat, parent = this.root) {
    const m = new THREE.Mesh(geom, mat);
    parent.add(m);
    return m;
  }

  buildHull() {
    const H = HULL, M = this.mats;
    const segs = [
      [-30, H.poopFront, H.poop, 18],
      [H.poopFront, H.sterncastleFront, H.tolda, 16],
      [H.sterncastleFront, H.forecastleBack, (s) => railY(s), 34],
      [H.forecastleBack, 30, (s) => topY(s), 30],
    ];
    for (const side of [1, -1]) {
      for (const [sa, sb, top, nu] of segs) {
        this.add(band(sa, sb, 0, top, nu, 30, side), M.hull);
      }
      // Note: Inner faces of the bulwarks above each deck.
      this.add(band(H.sterncastleFront, H.forecastleBack, (s) => mainDeckY(s), (s) => railY(s), 30, 2, side, 0.2), M.inner);
      this.add(band(H.poopFront, H.sterncastleFront, H.tolda - 1.0, H.tolda, 14, 2, side, 0.2), M.inner);
      this.add(band(-30, H.poopFront, H.poop - 1.0, H.poop, 14, 2, side, 0.2), M.inner);
      this.add(band(H.forecastleBack, 30, H.forecastle - 1.0, (s) => topY(s), 18, 2, side, 0.2), M.inner);
    }
    // Note: Cap rails closing the top of every bulwark.
    const capRail = (sa, sb, top, n) => {
      for (const side of [1, -1]) {
        const pts = [];
        for (let i = 0; i <= n; i++) {
          const q = bandPoint(sa, sb, 0, top, i / n, 1);
          pts.push(new V3(side * (q.x - 0.1), q.y + 0.04, q.s));
        }
        this.add(sweptBox(pts, 0.34, 0.1), M.dark);
      }
    };
    capRail(H.sterncastleFront, H.forecastleBack, (s) => railY(s), 30);
    capRail(H.poopFront, H.sterncastleFront, H.tolda, 12);
    capRail(-30, H.poopFront, H.poop, 12);
    capRail(H.forecastleBack, 30, (s) => topY(s), 16);
    // Note: Flat square-tuck transom from the tuck up to the poop rail, on the same rows as the poop band so the seam has no cracks.
    const tr = gridGeometry(8, 20, (u, v) => {
      const y = H.poop * (10 + 20 * v) / 30;
      const s = sStern(y);
      const hb = halfBreadth(s + 0.002, y);
      const x = (u * 2 - 1) * hb;
      return { p: [x, y, s], uv: [0.5 - x / 8.4, (y - 4.7) / 9.8] };
    });
    this.add(tr, M.transom);
    // Note: Inner face of the transom, seen from the poop deck.
    this.add(gridGeometry(8, 20, (u, v) => {
      const y = H.poop * (10 + 20 * v) / 30;
      const s = sStern(y) + 0.01;
      return { p: [(u * 2 - 1) * halfBreadth(s, y), y, s], uv: [u * 2, v * 2] };
    }, true), M.inner);
    // Note: Bulkheads facing the waist, under the castle decks, out to the planking; strips close the bulwark ends above.
    const bulk = (s, y0, y1, facing, top) => {
      const g = gridGeometry(6, 6, (u, v) => {
        const y = y0 + (y1 - y0) * v;
        const hb = halfBreadth(s, y);
        return { p: [(u * 2 - 1) * hb, y, s], uv: [u * 2, v] };
      }, facing > 0);
      this.add(g, M.panel);
      for (const side of [1, -1]) {
        this.add(gridGeometry(1, 2, (u, v) => {
          const y = y1 + (top - y1) * v;
          return { p: [side * (halfBreadth(s, y) - 0.2 * (1 - u)), y, s], uv: [u * 0.1, v * 0.5] };
        }, (facing > 0) !== (side < 0)), M.inner);
      }
    };
    bulk(H.sterncastleFront, mainDeckY(H.sterncastleFront), H.tolda - 1.0, 1, H.tolda);
    bulk(H.poopFront, H.tolda - 1.0, H.poop - 1.0, 1, H.poop);
    bulk(H.forecastleBack, mainDeckY(H.forecastleBack), H.forecastle - 1.0, -1, topY(H.forecastleBack));
  }

  buildDecks() {
    const H = HULL, M = this.mats;
    const deck = (sa, sb, yf, n) => {
      const g = gridGeometry(n, 1, (u, v) => {
        let s = sa + (sb - sa) * u;
        const y = typeof yf === 'function' ? yf(s) : yf;
        s = Math.max(sStern(y) + 0.05, Math.min(sStem(y) - 0.05, s));
        const hb = Math.max(0.02, halfBreadth(s, y) - 0.18);
        const x = (v * 2 - 1) * hb;
        return { p: [x, y, s], uv: [s / 4, x / 4] };
      }, true);
      this.add(g, M.deck);
    };
    deck(H.sterncastleFront - 0.2, H.forecastleBack + 0.2, (s) => mainDeckY(s), 30);
    deck(H.poopFront - 0.1, H.sterncastleFront, H.tolda - 1.0, 12);
    deck(-25, H.poopFront, H.poop - 1.0, 12);
    deck(H.forecastleBack, 25, H.forecastle - 1.0, 16);
  }

  buildTimbers() {
    const H = HULL, M = this.mats;
    // Note: Keel, stem and sternpost.
    const keel = [];
    for (let i = 0; i <= 10; i++) { const s = sStern(0) + (sStem(0) - sStern(0)) * i / 10; keel.push(new V3(0, -H.keelDepth / 2 + 0.02, s)); }
    this.add(sweptBox(keel, 0.42, H.keelDepth + 0.05, new V3(0, 1, 0)), M.galagala);
    const stem = [];
    for (let i = 0; i <= 24; i++) { const y = -0.4 + 12.9 * i / 24; stem.push(new V3(0, y, sStem(y) + 0.05)); }
    this.add(sweptBox(stem, 0.45, 0.5, new V3(1, 0, 0)), M.dark);
    const post = [];
    for (let i = 0; i <= 8; i++) { const y = -0.4 + 6.0 * i / 8; post.push(new V3(0, y, sStern(y) - 0.12)); }
    this.add(sweptBox(post, 0.36, 0.45, new V3(1, 0, 0)), M.dark);
    // Note: Wales following the sheer, the heavy longitudinal belts of the hull.
    const sheerLift = (s) => 0.38 * (railY(s) - 8.55);
    for (const base of [5.25, 6.72, 7.9]) {
      for (const side of [1, -1]) {
        const pts = [], outs = [];
        const y0 = base;
        const sa = sStern(y0 + 0.6) + 0.15, sb = sStem(y0) - 0.25;
        for (let i = 0; i <= 50; i++) {
          const s = sa + (sb - sa) * i / 50;
          const y = y0 + sheerLift(s);
          const n = hullNormal(s, y);
          pts.push(new V3(side * halfBreadth(s, y), y, s));
          outs.push(new V3(side * n[0], n[1], n[2]));
        }
        this.add(sweptBox(pts, 0.16, 0.22, undefined, outs), M.dark);
      }
    }
    // Note: Vertical skids crossing the wales amidships, typical of Iberian hulls.
    for (const s of [-1.9, 0.7, 3.4, 6.0, 8.7]) {
      for (const side of [1, -1]) {
        const pts = [], outs = [];
        for (let i = 0; i <= 10; i++) {
          const y = 5.1 + (railY(s) - 0.1 - 5.1) * i / 10;
          const n = hullNormal(s, y);
          pts.push(new V3(side * halfBreadth(s, y), y, s));
          outs.push(new V3(side * n[0], n[1], n[2]));
        }
        this.add(sweptBox(pts, 0.1, 0.2, new V3(0, 0, 1), outs.map((o) => o)), M.dark);
      }
    }
    // Note: Beakhead platform projecting forward of the stem, with its supporting knee.
    const beak = new THREE.Shape();
    beak.moveTo(-1.2, 0); beak.lineTo(1.2, 0); beak.lineTo(0.25, 6.2); beak.lineTo(-0.25, 6.2); beak.closePath();
    const bg = new THREE.ExtrudeGeometry(beak, { depth: 0.18, bevelEnabled: false });
    bg.rotateX(Math.PI / 2);
    bg.rotateX(-0.1);
    const s0 = sStem(8.2) - 0.6;
    bg.translate(0, 8.35, s0);
    this.add(bg, M.grating);
    const knee = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      // Note: The knee rises to meet the underside of the platform's forward half.
      const y = 4.8 + (8.6 - 4.8) * Math.sin(t * Math.PI / 2);
      knee.push(new V3(0, y, sStem(y) + t * t * 5.25));
    }
    this.add(sweptBox(knee, 0.34, 0.5, new V3(1, 0, 0)), M.dark);
    for (const side of [1, -1]) {
      const r0 = new V3(side * 1.1, 8.9, s0 + 0.2), r1 = new V3(side * 0.22, 9.4, s0 + 6.0);
      this.add(rod(r0, r1, 0.05), M.dark);
      // Note: Stanchions stand the head rail on the platform.
      for (const t of [0.3, 0.55, 0.8, 1.0]) {
        const p = r0.clone().lerp(r1, t);
        this.add(rod(new V3(p.x, 8.35 + Math.tan(0.1) * (p.z - s0), p.z), p, 0.035), M.dark);
      }
    }
    // Note: Rudder hung on the sternpost; rotates about the raked hinge line.
    this.rudderPivot = new THREE.Group();
    const hingeBot = new V3(0, -0.35, sStern(-0.35) - 0.3);
    const hingeTop = new V3(0, 7.2, sStern(7.2) - 0.3);
    this.rudderPivot.position.copy(hingeBot);
    const axis = new V3().subVectors(hingeTop, hingeBot).normalize();
    this.rudderAxis = axis;
    const rs = new THREE.Shape();
    rs.moveTo(0, 0); rs.lineTo(1.45, 0); rs.lineTo(1.2, 3.2); rs.lineTo(0.65, 5.5); rs.lineTo(0.3, 7.6); rs.lineTo(0, 7.6); rs.closePath();
    const rg = new THREE.ExtrudeGeometry(rs, { depth: 0.22, bevelEnabled: false });
    rg.translate(0, 0, -0.11);
    rg.rotateY(Math.PI / 2);
    rg.rotateX(-Math.atan2(-axis.z, axis.y));
    this.rudderMesh = this.add(rg, M.hull, this.rudderPivot);
    this.rudderMesh.material = M.galagala;
    this.root.add(this.rudderPivot);
    // Note: Chainwales (channels) with deadeyes where the shrouds come down.
    this.channels = {};
    const chan = (name, sa, sb, y) => {
      for (const side of [1, -1]) {
        const pts = [], outs = [];
        for (let i = 0; i <= 6; i++) {
          const s = sa + (sb - sa) * i / 6;
          const n = hullNormal(s, y);
          pts.push(new V3(side * halfBreadth(s, y), y, s));
          outs.push(new V3(side, 0, 0).add(new V3(side * n[0], 0, n[2])).normalize());
        }
        this.add(sweptBox(pts, 0.62, 0.12, undefined, outs), M.dark);
      }
      this.channels[name] = { sa, sb, y };
    };
    chan('main', MASTS.main.s - 2.6, MASTS.main.s + 2.4, railY(MASTS.main.s) - 0.45);
    chan('fore', MASTS.fore.s - 1.7, MASTS.fore.s + 2.0, HULL.forecastle - 0.6);
    chan('mizzen', MASTS.mizzen.s - 1.6, MASTS.mizzen.s + 1.4, HULL.tolda - 0.45);
    chan('bonav', MASTS.bonav.s - 1.0, MASTS.bonav.s + 1.0, HULL.poop - 0.4);
  }

  buildGuns() {
    const M = this.mats;
    this.lowerGuns = [];
    const heavy = cannonGeometry(3.0, 0.16);
    const light = cannonGeometry(2.3, 0.1);
    const swivel = cannonGeometry(1.2, 0.06);
    const lidGeom = new THREE.BoxGeometry(TX.LOWER_PORTS.size + 0.12, TX.LOWER_PORTS.size + 0.12, 0.09);
    lidGeom.translate(0, -(TX.LOWER_PORTS.size + 0.12) / 2, 0.045);
    for (const side of [1, -1]) {
      for (const s of TX.LOWER_PORTS.s) {
        const y = TX.LOWER_PORTS.y;
        const n = hullNormal(s, y);
        const out = new V3(side * n[0], n[1], n[2]).normalize();
        const p = new V3(side * halfBreadth(s, y), y, s);
        // Note: Port lid hinged at its top edge, painted red.
        const hinge = new THREE.Group();
        const yh = y + TX.LOWER_PORTS.size / 2 + 0.06;
        hinge.position.set(side * halfBreadth(s, yh), yh, s).addScaledVector(out, 0.02);
        hinge.lookAt(hinge.position.clone().add(out));
        const lid = this.add(lidGeom, M.red, hinge);
        this.root.add(hinge);
        const gun = new THREE.Group();
        gun.position.copy(p);
        gun.lookAt(p.clone().add(new V3(side, 0, 0)));
        const barrel = this.add(heavy, M.bronze, gun);
        barrel.position.z = -3.3;
        this.root.add(gun);
        this.lowerGuns.push({ side, s, hinge, lid, gun, barrel, out, p, open: 0, run: 0 });
      }
    }
    // Note: Waist guns on carriages firing through the bulwark ports.
    this.upperGuns = [];
    const carriage = new THREE.BoxGeometry(0.75, 0.5, 1.5);
    const wheel = new THREE.CylinderGeometry(0.26, 0.26, 0.12, 12);
    wheel.rotateZ(Math.PI / 2);
    for (const side of [1, -1]) {
      for (const s of TX.UPPER_PORTS.s) {
        const dy = mainDeckY(s);
        const hb = halfBreadth(s, dy + 0.55);
        const g = new THREE.Group();
        g.position.set(side * (hb - 1.3), dy, s);
        g.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        const c = this.add(carriage, M.dark, g); c.position.set(0, 0.28, -0.2);
        for (const [x, z] of [[-0.42, 0.3], [0.42, 0.3], [-0.42, -0.7], [0.42, -0.7]]) { const w = this.add(wheel, M.dark, g); w.position.set(x, 0.26, z); }
        const b = this.add(light, M.bronze, g); b.position.set(0, 0.58, -0.6);
        this.root.add(g);
        this.upperGuns.push({ side, s, group: g, barrel: b, recoil: 0, muzzle: new V3(side * (hb + 0.4), dy + 0.58, s) });
      }
    }
    // Note: Swivel guns (bercos) on the castle rails.
    const swivels = [[-15.5, HULL.poop], [-13.0, HULL.poop], [-9.5, HULL.tolda], [-6.5, HULL.tolda], [12.5, HULL.forecastle], [15.5, HULL.forecastle + 0.3]];
    for (const side of [1, -1]) for (const [s, y] of swivels) {
      const hb = halfBreadth(s, y) - 0.1;
      const g = new THREE.Group();
      g.position.set(side * hb, y + 0.18, s);
      g.rotation.y = side > 0 ? Math.PI / 2 - 0.15 : -Math.PI / 2 + 0.15;
      const b = this.add(swivel, M.iron, g); b.position.z = -0.4;
      this.add(rod(new V3(0, -0.3, 0), new V3(0, 0, 0), 0.03), M.iron, g);
      this.root.add(g);
    }
  }

  buildFittings() {
    const M = this.mats, H = HULL;
    // Note: Main hatch grating, capstan, pumps and the ship's boat stowed in the waist.
    const dy = (s) => mainDeckY(s);
    const hatch = new THREE.BoxGeometry(2.6, 0.32, 3.2);
    const hm = this.add(hatch, M.grating); hm.position.set(0, dy(-0.6) + 0.16, -0.6);
    const capstan = new THREE.Group();
    this.add(new THREE.CylinderGeometry(0.42, 0.5, 1.0, 14), M.dark, capstan).position.y = 0.5;
    this.add(new THREE.CylinderGeometry(0.62, 0.62, 0.28, 14), M.dark, capstan).position.y = 1.12;
    for (let i = 0; i < 4; i++) {
      const bar = this.add(new THREE.BoxGeometry(2.8, 0.08, 0.08), M.spar, capstan);
      bar.position.y = 1.15; bar.rotation.y = i * Math.PI / 4;
    }
    capstan.position.set(0, dy(-3.4), -3.4);
    this.root.add(capstan);
    for (const x of [-0.9, 0.9]) { const p = this.add(new THREE.CylinderGeometry(0.16, 0.18, 1.1, 8), M.dark); p.position.set(x, dy(MASTS.main.s - 1.2) + 0.55, MASTS.main.s - 1.2); }
    // Note: The batel, built from the same lines plan at boat scale.
    const boat = new THREE.Group();
    const sc = 8.6 / 34, sy = 1.15 / 4.3;
    for (const side of [1, -1]) {
      const g = gridGeometry(20, 6, (u, v) => {
        const s = -15 + 32 * u;
        const y = 4.3 * v;
        const ss = Math.max(sStern(y) + 0.01, Math.min(sStem(y) - 0.01, s));
        return { p: [side * halfBreadth(ss, y) * 0.24, y * sy, ss * sc], uv: [u, v] };
      }, side < 0);
      this.add(g, new THREE.MeshStandardMaterial({ map: M.inner.map, roughness: 0.85, side: THREE.DoubleSide }), boat);
    }
    for (let i = 0; i < 4; i++) { const th = this.add(new THREE.BoxGeometry(2.1, 0.06, 0.25), M.spar, boat); th.position.set(0, 0.85, -2.6 + i * 1.7); }
    boat.position.set(0, dy(5.8) + 0.55, 5.8);
    this.root.add(boat);
    for (const z of [4.0, 7.6]) { const ch = this.add(new THREE.BoxGeometry(2.2, 0.55, 0.22), M.dark); ch.position.set(0, dy(z) + 0.27, z); }
    // Note: Belfry at the forecastle front with a bronze bell.
    const bel = new THREE.Group();
    for (const x of [-0.5, 0.5]) this.add(rod(new V3(x, 0, 0), new V3(x, 1.5, 0), 0.07), M.dark, bel);
    this.add(rod(new V3(-0.65, 1.5, 0), new V3(0.65, 1.5, 0), 0.08), M.dark, bel);
    const bellPts = [[0, 0.42], [0.08, 0.42], [0.14, 0.38], [0.17, 0.2], [0.24, 0.04], [0.28, 0]].map(([x, y]) => new THREE.Vector2(x, y));
    const bell = this.add(new THREE.LatheGeometry(bellPts, 16), M.bronze, bel);
    bell.position.y = 1.0;
    bel.position.set(0, H.forecastle - 1.0, H.forecastleBack + 0.4);
    this.root.add(bel);
    this.bellPos = new V3(0, H.forecastle + 0.2, H.forecastleBack + 0.4);
    // Note: Balustrades along the castle fronts.
    const balustrade = (s, y, facing) => {
      const hb = halfBreadth(s, y + 1.0) - 0.25;
      this.add(rod(new V3(-hb - 0.15, y + 1.0, s), new V3(hb + 0.15, y + 1.0, s), 0.07), M.dark);
      for (let x = -hb; x <= hb + 0.01; x += 0.42) {
        if (Math.abs(x) < 0.7 && facing) continue;
        this.add(rod(new V3(x, y, s), new V3(x, y + 1.0, s), 0.045, 0.035, 6), M.dark);
      }
    };
    balustrade(H.sterncastleFront, H.tolda - 1.0, true);
    balustrade(H.poopFront, H.poop - 1.0, true);
    balustrade(H.forecastleBack, H.forecastle - 1.0, true);
    // Note: Ladders from the waist up to the castles.
    for (const [s0, s1, y0, y1] of [[H.sterncastleFront + 1.6, H.sterncastleFront + 0.05, dy(H.sterncastleFront), H.tolda - 1.0], [H.forecastleBack - 1.4, H.forecastleBack - 0.05, dy(H.forecastleBack), H.forecastle - 1.0]]) {
      for (const x of [-0.45, 0.45]) this.add(rod(new V3(x, y0, s0), new V3(x, y1, s1), 0.05), M.dark);
      for (let i = 1; i < 7; i++) { const t = i / 7; this.add(rod(new V3(-0.45, y0 + (y1 - y0) * t, s0 + (s1 - s0) * t), new V3(0.45, y0 + (y1 - y0) * t, s0 + (s1 - s0) * t), 0.035), M.dark); }
    }
    // Note: Three stern lanterns on the poop.
    const lan = new THREE.Group();
    this.add(new THREE.CylinderGeometry(0.28, 0.22, 0.75, 8), M.lantern, lan);
    this.add(new THREE.ConeGeometry(0.33, 0.45, 8), M.iron, lan).position.y = 0.6;
    this.add(new THREE.SphereGeometry(0.08, 8, 6), M.bronze, lan).position.y = 0.9;
    for (const [x, extra] of [[0, 0.5], [-2.2, 0], [2.2, 0]]) {
      const l = lan.clone();
      const s = sStern(H.poop) - 0.1;
      l.position.set(x, H.poop + 1.0 + extra, s - 0.25);
      this.add(rod(new V3(x, H.poop, s + 0.3), new V3(x, H.poop + 0.6 + extra, s - 0.25), 0.05), M.iron);
      this.root.add(l);
    }
    // Note: Anchors catted at the bows: iron shank, arms and a wooden stock.
    for (const side of [1, -1]) {
      const a = new THREE.Group();
      this.add(rod(new V3(0, 0, 0), new V3(0, 3.6, 0), 0.08), M.iron, a);
      for (const sgn of [1, -1]) this.add(rod(new V3(0, 0, 0), new V3(sgn * 1.1, 0.9, 0), 0.07, 0.05), M.iron, a);
      this.add(rod(new V3(0, 3.3, -1.5), new V3(0, 3.3, 1.5), 0.13, 0.09), M.dark, a);
      this.add(new THREE.TorusGeometry(0.2, 0.04, 6, 12), M.iron, a).position.y = 3.8;
      const end = new V3(side * (halfBreadth(16.0, 10.9) + 1.0), 11.1, 16.6);
      a.rotation.set(0.15, 0, side * 0.12);
      // Note: The ring hangs just under the cathead end, so the anchor clears the bow.
      a.position.copy(end).add(new V3(0, -0.25, 0)).sub(new V3(0, 3.8, 0).applyEuler(a.rotation));
      this.root.add(a);
      this.add(rod(new V3(side * (halfBreadth(16.0, 10.9) - 0.3), 10.9, 16.0), end, 0.14), M.dark);
    }
  }

  buildRig() {
    const M = this.mats;
    this.masts = {};
    this.yards = {};
    const mastFoot = { fore: HULL.forecastle - 1.0, main: mainDeckY(MASTS.main.s), mizzen: HULL.tolda - 1.0, bonav: HULL.poop - 1.0 };
    // Note: Basket rims are seen from inside the tops too.
    const basket = new THREE.MeshStandardMaterial({ map: M.panel.map, roughness: 0.8, side: THREE.DoubleSide });
    for (const [name, m] of Object.entries(MASTS)) {
      const g = new THREE.Group();
      g.position.set(0, 0, m.s);
      g.rotation.x = m.rake;
      const foot = mastFoot[name];
      this.add(rod(new V3(0, foot - 0.2, 0), new V3(0, m.lowerTop, 0), m.r, m.r * 0.72, 12), M.spar, g);
      // Note: Rope wooldings bound around the lower mast.
      for (let y = foot + 1.5; y < m.lowerTop - 3; y += 1.6) {
        this.add(new THREE.CylinderGeometry(m.r * 1.04, m.r * 1.04, 0.22, 12), M.rope, g).position.y = y;
      }
      if (m.topR > 0) {
        // Note: Round fighting top (gavea) with its basket rim.
        const top = new THREE.Group();
        this.add(new THREE.CylinderGeometry(m.topR, m.topR * 0.6, 0.35, 18), M.dark, top);
        this.add(new THREE.CylinderGeometry(m.topR * 1.02, m.topR, 1.0, 18, 1, true), basket, top).position.y = 0.65;
        top.position.y = m.topY;
        g.add(top);
        this.add(rod(new V3(0, m.topY - 1.4, 0), new V3(0, m.topY, 0), m.r * 1.3, m.r * 0.8, 10), M.dark, g);
      }
      if (m.topmastTop > 0) {
        this.add(rod(new V3(0, m.lowerTop - 2.6, -m.r * 1.6), new V3(0, m.topmastTop, -m.r * 1.6), m.r * 0.55, m.r * 0.32, 10), M.spar, g);
        this.add(new THREE.BoxGeometry(m.r * 2.2, 0.45, m.r * 4), M.dark, g).position.set(0, m.lowerTop + 0.1, -m.r * 0.8);
        this.add(new THREE.CylinderGeometry(0.42, 0.42, 0.6, 10), M.dark, g).position.set(0, m.topmastTop - 0.9, -m.r * 1.6);
      }
      this.root.add(g);
      this.masts[name] = g;
    }
    // Note: Bowsprit with the spritsail yard slung beneath.
    const b0 = new V3(0, BOWSPRIT.y, BOWSPRIT.s);
    const bd = new V3(0, Math.sin(BOWSPRIT.angle), Math.cos(BOWSPRIT.angle));
    this.add(rod(b0, b0.clone().addScaledVector(bd, BOWSPRIT.length), BOWSPRIT.r, BOWSPRIT.r * 0.5, 10), M.spar);
    this.sails = [];
    let seed = 10;
    for (const def of SAILS) {
      const mat = sailMaterial(def.kind, seed++, this.sunUniform);
      const pivot = new THREE.Group();
      let mesh, geom, yardMesh = null, bundle = null;
      if (def.type === 'lateen') {
        const m = MASTS[def.mast];
        pivot.position.set(0, 0, m.s);
        const [ax, ay] = def.A, [px, py] = def.P;
        const A = new V3(0, ay, ax), P = new V3(0, py, px);
        const ext = new V3().subVectors(P, A).normalize();
        yardMesh = this.add(rod(A.clone().addScaledVector(ext, -0.8), P.clone().addScaledVector(ext, 0.5), 0.2, 0.09, 8), M.spar, pivot);
        geom = this.lateenGeometry(def);
        // Note: Outlicker lashed to the mast and resting on the taffrail, carrying the lateen sheet over the stern.
        if (def.mast === 'bonav') this.add(rod(new V3(0, HULL.poop - 0.2, m.s + Math.sin(m.rake) * (HULL.poop - 0.2)), new V3(0, HULL.poop + 0.2, m.s + def.C[0] - 1.0), 0.09), M.spar);
      } else if (def.type === 'sprit') {
        const sp = spritYardPos();
        pivot.position.set(0, sp.y, sp.s);
        yardMesh = this.add(rod(new V3(-def.yardL / 2, 0, 0), new V3(def.yardL / 2, 0, 0), 0.13, 0.13, 8), M.spar, pivot);
        geom = this.squareGeometry(def);
      } else {
        const m = MASTS[def.mast];
        pivot.position.set(0, def.yardY, m.s + Math.sin(m.rake) * def.yardY + 0.95);
        yardMesh = this.add(rod(new V3(-def.yardL / 2, 0, 0), new V3(0, 0, 0), 0.09, 0.24, 10), M.spar, pivot);
        this.add(rod(new V3(0, 0, 0), new V3(def.yardL / 2, 0, 0), 0.24, 0.09, 10), M.spar, pivot);
        geom = this.squareGeometry(def);
      }
      mesh = new THREE.Mesh(geom, mat);
      mesh.castShadow = true;
      pivot.add(mesh);
      // Note: Furled canvas bundle, visible when the sail is taken in.
      if (def.type !== 'lateen') {
        bundle = this.add(rod(new V3(-def.topW / 2 + 0.3, -0.25, 0.05), new V3(def.topW / 2 - 0.3, -0.25, 0.05), 0.22, 0.22, 8), new THREE.MeshStandardMaterial({ color: 0xd4c8aa, roughness: 0.95 }), pivot);
      } else {
        const [ax, ay] = def.A, [px, py] = def.P;
        bundle = this.add(rod(new V3(0, ay - 0.2, ax), new V3(0, py - 0.2, px), 0.2, 0.12, 8), new THREE.MeshStandardMaterial({ color: 0xd4c8aa, roughness: 0.95 }), pivot);
      }
      this.root.add(pivot);
      const base = geom.attributes.position.array.slice();
      this.sails.push({ def, pivot, mesh, geom, base, bundle, yardMesh, brace: 0, fill: 0, billow: 0, luff: 0, phase: Math.random() * 10 });
    }
    this.buildStandingRigging();
    this.buildRunningRigging();
  }

  obstacle(a, b, r) {
    (this.obstacles || (this.obstacles = [])).push({ a: a.clone(), b: b.clone(), r });
  }

  // Note: Canvas drapes over masts, stays and shrouds: each vertex is pushed along the sail normal out of any obstacle.
  collideSail(sl) {
    const def = sl.def, pos = sl.geom.attributes.position.array;
    const ax = def.type === 'lateen' ? 0 : 2;
    const P = sl.pivot.position, th = sl.pivot.rotation.y;
    const c = Math.cos(th), sn = Math.sin(th);
    const box = sl.box || (sl.box = (() => {
      const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let i = 0; i < sl.base.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], sl.base[i + k]); b[k + 3] = Math.max(b[k + 3], sl.base[i + k]); }
      b[ax] -= 3; b[ax + 3] += 3;
      return b;
    })());
    const toLocal = (v) => { const x = v.x - P.x, y = v.y - P.y, z = v.z - P.z; return [x * c - z * sn, y, x * sn + z * c]; };
    const near = [];
    for (const o of this.obstacles) {
      const a = toLocal(o.a), b = toLocal(o.b);
      let hit = true;
      for (let k = 0; k < 3 && hit; k++) if (Math.max(a[k], b[k]) + 0.8 < box[k] || Math.min(a[k], b[k]) - 0.8 > box[k + 3]) hit = false;
      if (hit) near.push({ a, b, R: o.r + 0.5 });
    }
    if (!near.length) return;
    const side = sl.billow >= 0 ? 1 : -1;
    const probe = (o, i) => {
      const dx = o.b[0] - o.a[0], dy = o.b[1] - o.a[1], dz = o.b[2] - o.a[2];
      const L2 = dx * dx + dy * dy + dz * dz;
      let t = ((pos[i] - o.a[0]) * dx + (pos[i + 1] - o.a[1]) * dy + (pos[i + 2] - o.a[2]) * dz) / L2;
      t = Math.max(0, Math.min(1, t));
      const cx = o.a[0] + dx * t, cy = o.a[1] + dy * t, cz = o.a[2] + dz * t;
      const ex = pos[i] - cx, ey = pos[i + 1] - cy, ez = pos[i + 2] - cz;
      const d2 = ex * ex + ey * ey + ez * ez;
      const en = ax === 0 ? ex : ez;
      const other = d2 - en * en;
      // Note: Soft tent profile, so neighbouring vertices lift too and no triangle cuts through the obstacle.
      const W = 2.4 * o.R;
      if (other >= W * W) return null;
      const q = Math.sqrt(other) / W;
      return { cn: ax === 0 ? cx : cz, en, need: o.R * Math.sqrt(1 - q * q * q * (q * (q * 6 - 15) + 10)) };
    };
    for (const o of near) {
      // Note: A lateen drapes over everything on its belly side.
      if (ax === 0) { o.sg = side; continue; }
      // Note: A square sail keeps an obstacle clear of the yard on its side, so a sail taken aback presses against the mast.
      const dy = o.b[1] - o.a[1], t = Math.abs(dy) < 1e-6 ? 0 : Math.max(0, Math.min(1, (box[4] - o.a[1]) / dy));
      const nh = o.a[2] + (o.b[2] - o.a[2]) * t;
      if (Math.abs(nh) > 0.05) { o.sg = -Math.sign(nh); continue; }
      // Note: One passing close to the yard goes wholly behind or wholly in front of the cloth, whichever needs the smaller push.
      let front = 0, back = 0;
      for (let i = 0; i < pos.length; i += 3) {
        const p = probe(o, i);
        if (p) { front = Math.max(front, p.need - p.en); back = Math.max(back, p.need + p.en); }
      }
      o.sg = front === back ? side : (front < back ? 1 : -1);
    }
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < pos.length; i += 3) {
      for (const o of near) {
        const p = probe(o, i);
        if (!p || o.sg * p.en >= p.need) continue;
        pos[i + ax] = p.cn + o.sg * p.need;
      }
    }
  }

  squareGeometry(def) {
    const nu = 14, nv = 12;
    return gridGeometry(nu, nv, (u, v) => {
      const w = def.topW + (def.botW - def.topW) * v;
      return { p: [(u - 0.5) * w, -v * def.drop - 0.3, 0], uv: [u, 1 - v] };
    });
  }

  lateenGeometry(def) {
    const [ax, ay] = def.A, [px, py] = def.P, [cx, cy] = def.C;
    const nu = 16, nv = 10;
    return gridGeometry(nu, nv, (u, v) => {
      const lx = ax + (px - ax) * u, ly = ay + (py - ay) * u;
      const t = v * (1 - 0.0 * u);
      const s = lx + (cx - lx) * t, y = ly + (cy - ly) * t - 0.25 * (1 - t);
      return { p: [0, y, s], uv: [1 - u, 1 - v * (1 - u * 0.5)] };
    });
  }

  buildStandingRigging() {
    const M = this.mats;
    const geoms = [];
    this.ratlineSegs = [];
    const mastPoint = (name, y) => {
      const m = MASTS[name];
      return new V3(0, y, m.s + Math.sin(m.rake) * y);
    };
    const shrouds = (name, headY, n, chanKey, r) => {
      const ch = this.channels[chanKey];
      const head = mastPoint(name, headY);
      for (const side of [1, -1]) {
        const feet = [];
        for (let i = 0; i < n; i++) {
          const s = ch.sa + 0.3 + (ch.sb - ch.sa - 0.6) * i / Math.max(1, n - 1);
          const x = side * (halfBreadth(s, ch.y) + 0.55);
          const foot = new V3(x, ch.y + 0.15, s);
          feet.push(foot);
          const h = head.clone(); h.x = side * 0.35;
          geoms.push(rod(foot, h, r, r, 5));
          this.obstacle(foot, h, r);
          // Note: Deadeye pair at the channel.
          geoms.push(rod(foot.clone().add(new V3(0, -0.25, 0)), foot.clone().add(new V3(0, 0.25, 0)), 0.14, 0.14, 8));
        }
        // Note: Ratlines tied across the shrouds every 40 cm.
        for (let y = ch.y + 0.8; y < headY - 1.8; y += 0.4) {
          for (let i = 0; i < n - 1; i++) {
            const p = (f) => { const t = (y - f.y) / (headY - f.y); return f.clone().lerp(new V3(side * 0.35, headY, head.z), t); };
            this.ratlineSegs.push(p(feet[i]), p(feet[i + 1]));
          }
        }
      }
    };
    shrouds('main', MASTS.main.topY - 0.6, 7, 'main', 0.055);
    shrouds('fore', MASTS.fore.topY - 0.6, 6, 'fore', 0.05);
    shrouds('mizzen', MASTS.mizzen.topY - 0.4, 4, 'mizzen', 0.04);
    shrouds('bonav', MASTS.bonav.lowerTop - 1.2, 3, 'bonav', 0.035);
    // Note: Topmast shrouds down to the rim of each top.
    for (const name of ['main', 'fore']) {
      const m = MASTS[name];
      const head = mastPoint(name, m.topmastTop - 1.4);
      for (const side of [1, -1]) for (let i = 0; i < 3; i++) {
        const foot = mastPoint(name, m.topY + 0.4).add(new V3(side * m.topR * 0.95, 0, -0.6 + 0.6 * i));
        geoms.push(rod(foot, head.clone().add(new V3(side * 0.2, 0, 0)), 0.03, 0.03, 5));
        this.obstacle(foot, head.clone().add(new V3(side * 0.2, 0, 0)), 0.03);
      }
    }
    // Note: Stays leading forward to keep the masts against the pull of the sails.
    const bs = (t) => new V3(0, BOWSPRIT.y + Math.sin(BOWSPRIT.angle) * t, BOWSPRIT.s + Math.cos(BOWSPRIT.angle) * t);
    const stays = [
      [mastPoint('main', MASTS.main.topY - 0.3), new V3(0, HULL.forecastle - 0.6, MASTS.fore.s + 1.6), 0.085],
      [mastPoint('main', MASTS.main.topmastTop - 0.4).add(new V3(0, 0, -0.7)), mastPoint('fore', MASTS.fore.topY + 0.3), 0.045],
      [mastPoint('fore', MASTS.fore.topY - 0.3), bs(14), 0.07],
      [mastPoint('fore', MASTS.fore.topmastTop - 0.4).add(new V3(0, 0, -0.55)), bs(BOWSPRIT.length - 0.6), 0.04],
      [mastPoint('mizzen', MASTS.mizzen.topY - 0.3), mastPoint('main', 17.0), 0.05],
      [mastPoint('bonav', MASTS.bonav.lowerTop - 0.8), mastPoint('mizzen', MASTS.mizzen.topY - 0.3), 0.04],
    ];
    for (const [a, b, r] of stays) { geoms.push(rod(a, b, r, r, 6)); this.obstacle(a, b, r); }
    this.mainStay = stays[0];
    // Note: Masts, topmasts, the bowsprit and the stem head are solid obstacles for the canvas.
    const foot = { fore: HULL.forecastle - 1.0, main: mainDeckY(MASTS.main.s), mizzen: HULL.tolda - 1.0, bonav: HULL.poop - 1.0 };
    for (const [name, m] of Object.entries(MASTS)) {
      this.obstacle(mastPoint(name, foot[name]), mastPoint(name, m.lowerTop), m.r);
      if (m.topmastTop) this.obstacle(mastPoint(name, m.lowerTop - 2.6).add(new V3(0, 0, -m.r * 1.6)), mastPoint(name, m.topmastTop).add(new V3(0, 0, -m.r * 1.6)), m.r * 0.55);
    }
    this.obstacle(bs(0), bs(BOWSPRIT.length), BOWSPRIT.r);
    this.obstacle(new V3(0, 8.5, sStem(8.5)), new V3(0, 12.2, sStem(12.2)), 0.5);
    this.add(merge(geoms), M.rope);
    const rg = new THREE.BufferGeometry().setFromPoints(this.ratlineSegs);
    this.root.add(new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0x2b2118, transparent: true, opacity: 0.85 })));
  }

  // Note: Lifts, braces and sheets are re-routed every frame as yards swing and sails fill.
  buildRunningRigging() {
    const max = 120;
    this.runGeom = new THREE.BufferGeometry();
    this.runGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 6), 3));
    this.runLines = new THREE.LineSegments(this.runGeom, new THREE.LineBasicMaterial({ color: 0x3b2f22, transparent: true, opacity: 0.9 }));
    this.runLines.frustumCulled = false;
    this.root.add(this.runLines);
  }

  buildFlags() {
    const M = this.mats;
    this.flags = [];
    const flagGeom = (w, h, nu, nv, taper = 0) => gridGeometry(nu, nv, (u, v) => {
      const hh = h * (1 - taper * u);
      return { p: [0, (v - 0.5) * hh, -u * w], uv: [u, v] };
    });
    const mk = (texture, w, h, parent, pos, taper, nu = 24) => {
      const g = flagGeom(w, h, nu, 6, taper);
      const mat = new THREE.MeshStandardMaterial({ map: texture, side: THREE.DoubleSide, roughness: 0.85 });
      const pivot = new THREE.Group();
      pivot.position.copy(pos);
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = true;
      pivot.add(mesh);
      parent.add(pivot);
      this.flags.push({ pivot, mesh, geom: g, base: g.attributes.position.array.slice(), w, phase: Math.random() * 6 });
    };
    // Note: Royal standard on an ensign staff over the stern, pennants at the mastheads.
    const s = sStern(HULL.poop) + 0.3;
    this.add(rod(new V3(0, HULL.poop - 1, s), new V3(0, HULL.poop + 6.5, s - 0.9), 0.07, 0.05), M.spar);
    mk(TX.flagTexture(), 4.2, 3.1, this.root, new V3(0, HULL.poop + 4.9, s - 0.7), 0);
    mk(TX.christFlagTexture(), 2.6, 2.4, this.masts.main, new V3(0, MASTS.main.topmastTop + 0.2, -MASTS.main.r * 1.6), 0);
    mk(TX.pennantTexture(), 11, 0.9, this.masts.fore, new V3(0, MASTS.fore.topmastTop, -MASTS.fore.r * 1.6), 0.85, 40);
    mk(TX.pennantTexture(), 8, 0.8, this.masts.mizzen, new V3(0, MASTS.mizzen.lowerTop + 0.1, 0), 0.85, 32);
    mk(TX.pennantTexture(), 6, 0.6, this.masts.bonav, new V3(0, MASTS.bonav.lowerTop, 0), 0.85, 28);
    for (const name of ['main', 'fore', 'mizzen', 'bonav']) {
      const m = MASTS[name];
      const top = m.topmastTop || m.lowerTop;
      this.add(rod(new V3(0, top - 0.2, m.topmastTop ? -m.r * 1.6 : 0), new V3(0, top + 1.6, m.topmastTop ? -m.r * 1.6 : 0), 0.04), M.spar, this.masts[name]);
    }
  }

  // Note: Per-frame animation: sail shape and furling, yard bracing, flags and gunports.
  update(dt, time, state) {
    for (const sl of this.sails) {
      const ss = state.sails[sl.def.id];
      if (!this.started) { sl.fill = ss.fill; sl.brace = ss.brace; sl.billow = ss.billow; }
      sl.fill += (ss.fill - sl.fill) * Math.min(1, dt * 0.6);
      sl.billow += (ss.billow - sl.billow) * Math.min(1, dt * 3.5);
      sl.luff += (ss.luff - sl.luff) * Math.min(1, dt * 2);
      const target = ss.brace;
      sl.brace += Math.max(-dt * 0.12, Math.min(dt * 0.12, target - sl.brace));
      sl.pivot.rotation.y = sl.brace;
      this.shapeSail(sl, time);
      sl.bundle.visible = sl.fill < 0.85;
      sl.mesh.visible = sl.fill > 0.03;
    }
    const wind = state.apparentLocal;
    for (const f of this.flags) this.waveFlag(f, time, wind);
    this.rudderPivot.quaternion.setFromAxisAngle(this.rudderAxis, state.rudder);
    for (const g of this.lowerGuns) {
      const want = state.portsOpen[g.side > 0 ? 0 : 1];
      g.open += Math.max(-dt * 0.5, Math.min(dt * 0.5, want - g.open));
      g.lid.rotation.x = -g.open * 1.25;
      const runTarget = g.open > 0.95 ? 1 : 0;
      g.run += Math.max(-dt * 0.35, Math.min(dt * 0.35, runTarget - g.run));
      g.barrel.position.z = -3.3 + g.run * 1.15 - (g.recoil || 0);
      if (g.recoil) g.recoil = Math.max(0, g.recoil - dt * 0.6);
    }
    for (const g of this.upperGuns) {
      g.barrel.position.z = -0.6 - g.recoil;
      g.recoil = Math.max(0, g.recoil - dt * 0.5);
    }
    this.updateRunning();
    this.started = true;
  }

  shapeSail(sl, time) {
    const def = sl.def, pos = sl.geom.attributes.position.array, base = sl.base;
    const f = Math.max(0.02, sl.fill);
    const depth = sl.billow * (def.type === 'lateen' ? 1.6 : 2.2);
    const luff = sl.luff;
    const t = time * 7 + sl.phase;
    if (def.type === 'lateen') {
      const [ax, ay] = def.A, [px, py] = def.P;
      const nu = 16, nv = 10;
      const want = (sl.billow >= 0 ? 1 : -1) * (MASTS[def.mast].r + 0.35);
      sl.off = sl.off === undefined ? want : sl.off + (want - sl.off) * 0.03;
      sl.yardMesh.position.x = sl.off;
      sl.bundle.position.x = sl.off;
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const k = (j * (nu + 1) + i) * 3;
        const u = i / nu, v = j / nv;
        const lx = ax + (px - ax) * u, ly = ay + (py - ay) * u;
        // Note: Brailing gathers the canvas up to the yard.
        const bs = base[k + 2], by = base[k + 1];
        pos[k + 2] = lx + (bs - lx) * f;
        pos[k + 1] = ly + (by - ly) * f;
        const shape = Math.sin(Math.PI * Math.min(1, v * 1.15)) * Math.sin(Math.PI * u) * (1 - v * 0.4);
        const flap = luff * 0.35 * Math.sin(u * 11 - t * 1.3 + v * 3) * Math.sin(Math.PI * v);
        pos[k] = sl.off + (depth * shape + flap) * f;
      }
    } else {
      const nu = 14, nv = 12;
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const k = (j * (nu + 1) + i) * 3;
        const u = i / nu, v = j / nv;
        pos[k] = base[k];
        pos[k + 1] = base[k + 1] * f - 0.3 * (1 - f);
        const a = 2 * u - 1;
        const shape = (1 - a * a * 0.85) * Math.sin(Math.PI * Math.min(1, 0.12 + v * 0.8)) * (0.25 + 0.75 * v);
        const flap = luff * 0.45 * Math.sin(a * 6 - t + v * 4) * v;
        pos[k + 2] = (depth * shape + flap) * f;
      }
    }
    this.collideSail(sl);
    sl.geom.attributes.position.needsUpdate = true;
    sl.geom.computeVertexNormals();
  }

  waveFlag(fl, time, wind) {
    const speed = Math.hypot(wind.x, wind.z);
    // Note: Flags stream downwind of the apparent wind, slewing about their staff.
    fl.pivot.rotation.y = Math.atan2(-wind.x, -wind.z);
    const pos = fl.geom.attributes.position.array, base = fl.base;
    const k = 1.9 / Math.max(1, fl.w * 0.2), w = 2.4 + speed * 0.55;
    const droop = Math.max(0, 1 - speed / 5);
    for (let i = 0; i < pos.length; i += 3) {
      const x = -base[i + 2];
      const a = x / fl.w;
      pos[i] = a * (0.35 + 0.25 * a) * fl.w * 0.12 * Math.sin(k * x - time * w + fl.phase) + a * 0.05 * Math.sin(3 * k * x - time * w * 1.7);
      pos[i + 1] = base[i + 1] - droop * x * 0.6;
      pos[i + 2] = base[i + 2] * (1 - droop * 0.4);
    }
    fl.geom.attributes.position.needsUpdate = true;
    fl.geom.computeVertexNormals();
  }

  updateRunning() {
    const arr = this.runGeom.attributes.position.array;
    let n = 0;
    const push = (a, b) => { if (n + 6 > arr.length) return; arr[n++] = a.x; arr[n++] = a.y; arr[n++] = a.z; arr[n++] = b.x; arr[n++] = b.y; arr[n++] = b.z; };
    const loc = (sl, x, y, z) => sl.pivot.localToWorld(new V3(x, y, z)).applyMatrix4(this._rootInv);
    this.root.updateMatrixWorld(true);
    this._rootInv = this._rootInv || new THREE.Matrix4();
    this._rootInv.copy(this.root.matrixWorld).invert();
    const mastTop = (name) => { const m = MASTS[name]; return new V3(0, (m.topmastTop || m.lowerTop) - 1.0, m.s + Math.sin(m.rake) * m.lowerTop - (m.topmastTop ? m.r * 1.6 : 0)); };
    for (const sl of this.sails) {
      const d = sl.def;
      if (d.type === 'lateen') {
        const m = MASTS[d.mast];
        const peak = loc(sl, 0, d.P[1], d.P[0]);
        push(new V3(0, m.lowerTop - 0.5, m.s + Math.sin(m.rake) * m.lowerTop), loc(sl, 0, (d.A[1] + d.P[1]) * 0.5 + 1.2, (d.A[0] + d.P[0]) * 0.5));
        push(peak, new V3(0, m.lowerTop - 0.3, m.s + Math.sin(m.rake) * m.lowerTop));
        if (sl.fill > 0.1) {
          const pa = sl.geom.attributes.position.array, kc = 10 * 17 * 3;
          const clew = loc(sl, pa[kc], pa[kc + 1], pa[kc + 2]);
          push(clew, new V3(0, HULL.poop + 0.2, d.mast === 'bonav' ? d.C[0] + MASTS.bonav.s - 1.0 : sStern(HULL.tolda) + 0.6));
        }
        continue;
      }
      const L = d.yardL / 2;
      const armP = loc(sl, L, 0, 0), armS = loc(sl, -L, 0, 0);
      if (d.type !== 'sprit') {
        // Note: Course lifts lead to the underside of the top, clear of the topsail.
        const m = MASTS[d.mast];
        const lift = (side) => (d.kind === 'course' ? new V3(side * m.topR * 0.9, m.topY - 0.2, m.s + Math.sin(m.rake) * m.topY) : mastTop(d.mast));
        push(armP, lift(1)); push(armS, lift(-1));
        // Note: Main braces lead aft to the mizzen top, fore braces to the mainstay, both clear of the canvas.
        if (d.mast === 'main') {
          const mz = MASTS.mizzen, at = (side) => new V3(side * mz.topR * 0.9, mz.topY - 0.2, mz.s + Math.sin(mz.rake) * mz.topY);
          push(armP, at(1)); push(armS, at(-1));
        } else {
          const [a, b] = this.mainStay, at = a.clone().lerp(b, (a.y - 18) / (a.y - b.y));
          push(armP, at); push(armS, at);
        }
      }
      if (sl.fill > 0.1) {
        // Note: Sheets start at the clew vertices of the shaped canvas.
        const pa = sl.geom.attributes.position.array, kb = 12 * 15 * 3;
        const cp = loc(sl, pa[kb + 42], pa[kb + 43], pa[kb + 44]), cs = loc(sl, pa[kb], pa[kb + 1], pa[kb + 2]);
        if (d.kind === 'course') {
          const ms = MASTS[d.mast].s;
          const sh = (side) => { const s = ms - 5.5; const y = railY(s) + 0.1; return new V3(side * (halfBreadth(s, y) + 0.1), y, s); };
          const tk = (side) => { const s = ms + 6.5; const y = topY(s) + 0.1; return new V3(side * (halfBreadth(s, y) - 0.1), y, s); };
          push(cp, sh(1)); push(cs, sh(-1));
          push(cp, tk(1)); push(cs, tk(-1));
        } else if (d.kind === 'top') {
          const below = this.sails.find((o) => o.def.mast === d.mast && o.def.kind === 'course');
          push(cp, loc(below, below.def.yardL / 2 - 0.3, 0, 0)); push(cs, loc(below, -below.def.yardL / 2 + 0.3, 0, 0));
        } else {
          push(cp, new V3(1.5, HULL.forecastle + 0.2, 17)); push(cs, new V3(-1.5, HULL.forecastle + 0.2, 17));
        }
      }
    }
    for (let i = n; i < arr.length; i++) arr[i] = 0;
    this.runGeom.attributes.position.needsUpdate = true;
    this.runGeom.setDrawRange(0, n / 3);
  }

  // Note: World-space muzzle positions for firing a broadside on one side.
  muzzles(side) {
    const list = [];
    for (const g of this.lowerGuns) if (g.side === side) list.push({ kind: 'lower', ref: g, local: g.p.clone().addScaledVector(g.out, 0.7) });
    for (const g of this.upperGuns) if (g.side === side) list.push({ kind: 'upper', ref: g, local: g.muzzle.clone() });
    return list;
  }
}
