import * as THREE from "three";
import { dot, mad, norm } from "../sim/vec.js";
import { pointOn, sampleAt } from "../sim/track.js";
import { ROOF } from "../sim/surface.js";

const color = new THREE.Color();

/** Collects triangles with texture coordinates and baked colors. */
export function mesher() {
  const pos = [];
  const uv = [];
  const col = [];
  const index = [];
  return {
    vertex(p, u, v, hex, shade) {
      color.setHex(hex).multiplyScalar(shade);
      pos.push(p[0], p[1], p[2]);
      uv.push(u, v);
      col.push(color.r, color.g, color.b);
      return pos.length / 3 - 1;
    },
    quad(a, b, c, d) {
      index.push(a, b, c, b, d, c);
    },
    build(material) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(index);
      g.computeBoundingSphere();
      return new THREE.Mesh(g, material);
    },
  };
}

const flat = (map, extra = {}) =>
  new THREE.MeshBasicMaterial({ map, vertexColors: true, side: THREE.DoubleSide, ...extra });

/** Runs of samples that satisfy a test, each with one closing sample. */
function runs(track, test) {
  const n = track.samples.length;
  const out = [];
  let open = null;
  for (let i = 0; i <= n; i++) {
    const m = track.samples[i % n];
    if (i < n && test(m)) {
      open ??= [];
      open.push(i);
    } else if (open) {
      open.push(i);
      out.push(open);
      open = null;
    }
  }
  return out;
}

/** Unlit material that is brighter than white, so it glows. */
function bright(hex, power) {
  const m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
  m.color.setHex(hex).multiplyScalar(power);
  return m;
}

export function buildTrackMesh(track, theme, textures) {
  const group = new THREE.Group();
  const n = track.samples.length;
  const sun = norm(theme.sun.dir);
  const at = (i) => track.samples[i % n];
  const lampPulse = (s) => 0.16 + 1.15 * Math.max(0, Math.cos((s / 16) * Math.PI * 2)) ** 3;
  // Note: about a quarter of the light strips are dead, since nobody repairs this place.
  const power = (s) => {
    const x = Math.sin(Math.floor(s / 14) * 91.7) * 4375.5;
    const luck = x - Math.floor(x);
    // Note: single tubes with gaps look built, one endless line does not.
    return luck < 0.26 || s % 14 > 9 ? 0.03 : 0.6 + luck * 0.35;
  };
  const light = (m, normal) =>
    m.kind === "tunnel" ? lampPulse(m.s) : theme.ambient + theme.sunlight * Math.max(0, dot(normal, sun)) ** 0.7;

  /** Sweeps a cross-section along a run. Points are [x, h] made from the sample. */
  function sweep(mesh, run, profile, paint, { length = 8, step = 2 } = {}) {
    const parts = profile(at(run[0])).length - 1;
    const rows = run.filter((_, k) => k % step === 0 || k === run.length - 1);
    for (let j = 0; j < parts; j++) {
      let last = null;
      for (const i of rows) {
        const m = at(i);
        const section = profile(m);
        const a = section[j];
        const b = section[j + 1];
        const dx = b[0] - a[0];
        const dh = b[1] - a[1];
        const l = Math.hypot(dx, dh) || 1;
        const normal = norm(mad(m.right.map((v) => (v * -dh) / l), m.up, dx / l));
        const { hex, shade, u } = paint(m, j, normal, l);
        const v = (i * track.spacing) / length;
        const now = [
          mesh.vertex(pointOn(m, a[0], a[1]), 0, v, hex, shade),
          mesh.vertex(pointOn(m, b[0], b[1]), u ?? l / length, v, hex, shade),
        ];
        if (last) mesh.quad(last[0], last[1], now[0], now[1]);
        last = now;
      }
    }
  }

  const solid = (m) => m.kind !== "jump";
  const road = mesher();
  for (const run of runs(track, solid)) {
    sweep(road, run, (m) => [[-m.width / 2, 0], [m.width / 2, 0]], (m, _, normal) => ({
      hex: theme.road, shade: light(m, normal) * 1.5, u: 1,
    }), { length: 24, step: 1 });
  }
  group.add(road.build(flat(textures.road)));

  const walls = mesher();
  const neon = mesher();
  const spill = mesher();
  for (const run of runs(track, solid)) {
    for (const side of [-1, 1]) {
      sweep(spill, run, (m) => [[(m.width / 2) * side, 0.03], [(m.width / 2 - 4.2) * side, 0.03]], (m) => ({
        hex: m.kind === "tunnel" ? theme.lamp : theme.neon, shade: m.kind === "tunnel" ? 0.35 * lampPulse(m.s) : 0.42 * power(m.s), u: 1,
      }));
    }
  }
  const under = mesher();
  for (const run of runs(track, (m) => solid(m) && m.kind !== "tunnel")) {
    for (const side of [-1, 1]) {
      sweep(walls, run, (m) => {
        const half = m.width / 2;
        const top = Number.isFinite(m.wall) ? m.wall : track.data.wall;
        return [[half * side, 0], [half * side, top], [(half + 0.45) * side, top], [(half + 0.45) * side, -0.9]];
      }, (m, j, normal) => ({
        hex: theme.wall,
        shade: light(m, normal) * (j === 1 ? 1.5 : 1.15),
        u: j === 1 ? 0.25 : 1,
      }), { length: 20 });
      const top = (m) => (Number.isFinite(m.wall) ? m.wall : track.data.wall);
      sweep(neon, run, (m) => [[(m.width / 2 - 0.03) * side, top(m) - 0.3], [(m.width / 2 - 0.03) * side, top(m) - 0.12]], (m) => ({ hex: theme.neon, shade: 2.1 * power(m.s) }));
    }
    sweep(under, run, (m) => [[-m.width / 2 - 0.45, -0.9], [m.width / 2 + 0.45, -0.9]], () => ({ hex: theme.wall, shade: 0.45 }));
  }
  group.add(walls.build(flat(textures.wall)), under.build(flat(textures.panel)), neon.build(flat(null)));
  group.add(spill.build(flat(textures.edge, { blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 })));

  const inside = mesher();
  const shell = mesher();
  const lamps = [];
  for (const run of runs(track, (m) => m.kind === "tunnel")) {
    const arch = (m) => {
      const h = m.width / 2;
      return [[h, 0], [h, 4.2], [h - 2, ROOF], [2 - h, ROOF], [-h, 4.2], [-h, 0]];
    };
    const bump = (m, k) => 1.6 * Math.sin(m.s * 0.21 + k * 2.1) + 1.1 * Math.sin(m.s * 0.083 + k);
    const hill = (m) => {
      const h = m.width / 2;
      return [[h + 9, -9], [h + 5 + bump(m, 0), 3], [h + 1.5, 9 + bump(m, 1)], [0, 12 + bump(m, 2)], [-h - 1.5, 9 + bump(m, 3)], [-h - 5 - bump(m, 4), 3], [-h - 9, -9]];
    };
    sweep(inside, run, arch, (m, j) => ({ hex: theme.rock, shade: lampPulse(m.s) * [0.9, 1.05, 1.2, 1.05, 0.9][j] }), { length: 6 });
    sweep(shell, run, hill, (m, j, normal) => ({
      hex: theme.rock, shade: theme.ambient + theme.sunlight * Math.max(0, -dot(normal, sun)) * 0.9,
    }), { length: 10, step: 4 });
    for (const i of [run[0], run[run.length - 1]]) {
      const m = at(i);
      const a = arch(m);
      const b = hill(m);
      const outer = [b[0], b[1], b[2], b[4], b[5], b[6]];
      const ring = a.map((q, k) => [
        shell.vertex(pointOn(m, q[0], q[1]), q[0] / 8, q[1] / 8, theme.rock, 0.95),
        shell.vertex(pointOn(m, outer[k][0], outer[k][1]), outer[k][0] / 8, outer[k][1] / 8, theme.rock, 0.7),
      ]);
      for (let k = 0; k + 1 < ring.length; k++) shell.quad(ring[k][0], ring[k][1], ring[k + 1][0], ring[k + 1][1]);
      const top = shell.vertex(pointOn(m, 0, b[3][1]), 0, b[3][1] / 8, theme.rock, 0.7);
      shell.quad(ring[2][1], top, ring[3][1], top);
    }
    for (const i of run) {
      const m = at(i);
      if (Math.floor(m.s / 16) !== Math.floor((m.s - track.spacing) / 16)) lamps.push(sampleAt(track, Math.round(m.s / 16) * 16));
    }
  }
  group.add(inside.build(flat(textures.tunnel)), shell.build(flat(textures.rock)));

  const matrix = new THREE.Matrix4();
  const basis = (m, x, h) => {
    const p = pointOn(m, x, h);
    return matrix.makeBasis(
      new THREE.Vector3(...m.right).negate(), new THREE.Vector3(...m.up), new THREE.Vector3(...m.t),
    ).setPosition(p[0], p[1], p[2]);
  };
  if (lamps.length) {
    const hot = bright(theme.lamp, 3);
    const bars = new THREE.InstancedMesh(new THREE.BoxGeometry(5, 0.14, 0.5), hot, lamps.length);
    const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 2.6, 0.4), hot, lamps.length * 2);
    lamps.forEach((m, i) => {
      bars.setMatrixAt(i, basis(m, 0, ROOF - 0.1));
      for (const k of [0, 1]) posts.setMatrixAt(i * 2 + k, basis(m, (k ? 1 : -1) * (m.width / 2 - 0.08), 2.7));
    });
    group.add(bars, posts);
  }

  // Note: lights at a steady distance beside the road make speed visible.
  const every = (step, test) => track.samples.filter((m) => m.kind === "road" && test(m) && Math.floor(m.s / step) !== Math.floor((m.s - track.spacing) / step));
  const sticks = every(18, () => true);
  const stick = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.7, 0.12), bright(theme.neon, 2), sticks.length * 2);
  sticks.forEach((m, i) => [-1, 1].forEach((side, k) => stick.setMatrixAt(i * 2 + k, basis(m, side * (m.width / 2 + 0.25), m.wall + 0.6))));
  group.add(stick);
  const steelwork = new THREE.MeshLambertMaterial({ map: textures.panel, color: theme.wall });
  const poles = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 1.1, 0.22), steelwork, sticks.length * 2);
  sticks.forEach((m, i) => [-1, 1].forEach((side, k) => poles.setMatrixAt(i * 2 + k, basis(m, side * (m.width / 2 + 0.25), m.wall - 0.1))));
  group.add(poles);
  const halo = (places, hex, size) => {
    const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(places.flat(), 3));
    group.add(new THREE.Points(g, new THREE.PointsMaterial({ map: textures.glow, color: new THREE.Color(hex).multiplyScalar(0.7), size, fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
  };
  halo(sticks.flatMap((m) => [-1, 1].map((side) => pointOn(m, side * (m.width / 2 + 0.25), m.wall + 0.6))), theme.neon, 3.4);
  if (lamps.length) halo(lamps.map((m) => pointOn(m, 0, ROOF - 0.4)), theme.lamp, 6);
  const arches = every(110, (m) => m.up[1] > 0.93);
  if (arches.length) {
    const lattice = (x, y) => {
      const map = textures.truss.clone();
      map.repeat.set(x, y);
      map.userData.keep = false;
      return new THREE.MeshLambertMaterial({ map, color: theme.wall, alphaTest: 0.5, side: THREE.DoubleSide });
    };
    const legs = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 11, 1.4), lattice(1, 7), arches.length * 2);
    const beams = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1.6, 1.4), lattice(14, 1), arches.length);
    const caps = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 2.2, 2.2), steelwork, arches.length * 2);
    const tubes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.16, 0.3), bright(theme.sign, 2.8), arches.length);
    const size = new THREE.Vector3();
    arches.forEach((m, i) => {
      [-1, 1].forEach((side, k) => legs.setMatrixAt(i * 2 + k, basis(m, side * (m.width / 2 + 1.7), 4)));
      [-1, 1].forEach((side, k) => caps.setMatrixAt(i * 2 + k, basis(m, side * (m.width / 2 + 1.7), 9.6)));
      beams.setMatrixAt(i, basis(m, 0, 9.6).scale(size.set(m.width + 4.6, 1, 1)));
      tubes.setMatrixAt(i, basis(m, 0, 8.75).scale(size.set(m.width - 1, 1, 1)));
    });
    group.add(legs, beams, tubes, caps);
    textures.signs.forEach((map, k) => {
      const own = arches.filter((_, i) => i % (textures.signs.length + 1) === k);
      if (!own.length) return;
      const boards = new THREE.InstancedMesh(new THREE.PlaneGeometry(8.4, 4.2), new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, color: new THREE.Color(1.5, 1.5, 1.5) }), own.length);
      const back = new THREE.InstancedMesh(new THREE.BoxGeometry(8.8, 4.6, 0.3), steelwork, own.length);
      const turn = new THREE.Matrix4().makeRotationY(Math.PI);
      own.forEach((m, i) => {
        const p = pointOn(m, 0, 12.4);
        boards.setMatrixAt(i, basis(m, 0, 12.4).setPosition(p[0] - m.t[0] * 0.3, p[1] - m.t[1] * 0.3, p[2] - m.t[2] * 0.3).multiply(turn));
        back.setMatrixAt(i, basis(m, 0, 12.4));
      });
      group.add(boards, back);
    });
  }

  const chevron = new THREE.Shape([[-1, -1.2], [0, -0.2], [1, -1.2], [1, -0.4], [0, 0.6], [-1, -0.4]].map((q) => new THREE.Vector2(...q)));
  const arrow = new THREE.ShapeGeometry(chevron).rotateX(Math.PI / 2).scale(1.9, 1, 1.9);
  const pads = new THREE.InstancedMesh(
    arrow, bright(theme.sign, 2.6), track.boosts.length * 3,
  );
  track.boosts.forEach((b, i) => {
    for (let k = 0; k < 3; k++) pads.setMatrixAt(i * 3 + k, basis(sampleAt(track, b.s - 2.6 + k * 2.6), b.x, 0.06));
  });
  pads.name = "pads";
  group.add(pads);

  const repair = track.samples.filter((m) => m.kind === "repair" && Math.floor(m.s / 6) !== Math.floor((m.s - track.spacing) / 6));
  const plus = new THREE.Shape([[-0.4, -1.2], [0.4, -1.2], [0.4, -0.4], [1.2, -0.4], [1.2, 0.4], [0.4, 0.4], [0.4, 1.2], [-0.4, 1.2], [-0.4, 0.4], [-1.2, 0.4], [-1.2, -0.4], [-0.4, -0.4]].map((q) => new THREE.Vector2(...q)));
  const crosses = new THREE.InstancedMesh(
    new THREE.ShapeGeometry(plus).rotateX(Math.PI / 2), bright(0x2cff7a, 1.5), repair.length,
  );
  repair.forEach((m, i) => crosses.setMatrixAt(i, basis(m, m.width / 4, 0.06)));
  group.add(crosses);

  const gate = sampleAt(track, 68);
  const frame = steelwork;
  const half = gate.width / 2 + 1;
  const holder = new THREE.Group();
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(1, 9, 1.4), frame);
    leg.position.set(half * side, 4, 0);
    holder.add(leg);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 1, 1.8, 1), new THREE.MeshBasicMaterial({ map: checker(), color: 0xffffff }));
  beam.position.y = 8;
  holder.add(beam);
  holder.applyMatrix4(basis(gate, 0, 0));
  group.add(holder);
  return group;
}

function checker() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 8;
  const g = canvas.getContext("2d");
  for (let x = 0; x < 16; x++) {
    for (let y = 0; y < 2; y++) {
      g.fillStyle = (x + y) % 2 ? "#f4ecd8" : "#23212b";
      g.fillRect(x * 4, y * 4, 4, 4);
    }
  }
  const t = new THREE.CanvasTexture(canvas);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
