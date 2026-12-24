import * as THREE from "three";
import { cross, dot, norm, rng } from "../sim/vec.js";
import { pointOn } from "../sim/track.js";
import { mesher } from "./trackmesh.js";
import { horn, prism, shard } from "./solids.js";
import { boulders, city, plants, scatter, spots } from "./props.js";

const glowing = (hex, power) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(power), side: THREE.DoubleSide });

/** Soft lights that hang in the air. `places` are points. */
function halos(group, places, textures, hex, size) {
  const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(places.flat(), 3));
  const points = new THREE.Points(g, new THREE.PointsMaterial({ map: textures.glow, color: hex, size, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  group.add(points);
  return points;
}

/** Copies of a shape set on the road, each with its own size. */
function onRoad(group, places, geometry, material, size = () => 1) {
  if (!places.length) return;
  const mesh = new THREE.InstancedMesh(geometry, material, places.length);
  const matrix = new THREE.Matrix4();
  const v = (a) => new THREE.Vector3(...a);
  places.forEach((m, i) => {
    // Note: things stand upright here even where the road is tilted.
    const right = norm(cross(m.t, [0, 1, 0]));
    const up = cross(right, m.t);
    const s = size(m, i);
    matrix.makeBasis(v(right).negate(), v(up), v(m.t)).setPosition(...m.p).scale(new THREE.Vector3(s, s, s));
    mesh.setMatrixAt(i, matrix);
  });
  mesh.computeBoundingSphere();
  group.add(mesh);
}

/** Road places where something may stand over the road: no loops, tunnels or flying cars nearby. */
function open(track, step) {
  const n = track.samples.length;
  return track.samples.filter((m, i) => i % step === 0 && [-60, -30, 0, 30, 60].every((d) => {
    const q = track.samples[(i + d + n) % n];
    return (q.kind === "road" || q.kind === "repair") && !q.flight && !q.ramp;
  }));
}

/** Set pieces of each world beside and above the road. */
export const DECOR = {
  day(group, track, surface, theme, textures) {
    const random = rng(61);
    const glass = new THREE.MeshLambertMaterial({ map: textures.rock, color: 0x8a7a80, emissive: 0x240803 });
    const places = spots(track, surface, 1, 190, 9, 130);
    for (let k = 0; k < 3; k++) {
      scatter(group, places.filter((_, i) => i % 3 === k), shard(random), glass, (o, r) => {
        const h = 5 + r.r ** 3 * 44;
        o.scale.set(1.2 + h * 0.13, h, 1.2 + h * 0.13);
        o.rotation.z = (r.r2 - 0.5) * 0.8;
        o.position.y -= 1;
      });
    }
    const dish = new THREE.SphereGeometry(1, 16, 5, 0, Math.PI * 2, 0, 1.1).rotateX(Math.PI);
    const map = textures.panel.clone();
    map.repeat.set(6, 2);
    map.userData.keep = false;
    scatter(group, spots(track, surface, 2, 22, 22, 90), dish, new THREE.MeshLambertMaterial({ map, color: theme.wall, side: THREE.DoubleSide }), (o, r) => {
      o.scale.setScalar(9 + r.r * 9);
      o.position.y += 11 + r.r * 5;
      o.rotation.set(0.5 + r.r2 * 0.5, r.turn, 0.3);
    });
    plants(group, track, surface, theme, textures, 8, 34);
    boulders(group, spots(track, surface, 3, 130, 8, 100), theme, textures, (r) => 1.5 + r.r ** 2 * 7);
  },
  dusk(group, track, surface, theme, textures) {
    city(group, track, surface, theme, textures);
    boulders(group, spots(track, surface, 6, 120, 8, 120), theme, textures, (r) => 2 + r.r2 * 8);
  },
  night(group, track, surface, theme, textures) {
    const random = rng(62);
    const ice = new THREE.MeshLambertMaterial({ map: textures.ice, color: 0xb8d8e4, emissive: 0x05202c, transparent: true, opacity: 0.93 });
    const places = spots(track, surface, 7, 230, 8, 110);
    for (let k = 0; k < 3; k++) {
      scatter(group, places.filter((_, i) => i % 3 === k), shard(random, 7), ice, (o, r) => {
        const h = 4 + r.r ** 2 * 32;
        o.scale.set(1.2 + h * 0.15, h, 1.2 + h * 0.15);
        o.rotation.z = (r.r2 - 0.5) * 0.6;
        o.position.y -= 1;
      });
    }
    plants(group, track, surface, theme, textures, 9, 26);
    boulders(group, spots(track, surface, 10, 90, 8, 90), theme, textures, (r) => 1.5 + r.r2 * 5);
  },
  mire(group, track, surface, theme, textures) {
    const wet = new THREE.MeshLambertMaterial({ map: textures.rock, color: 0xc8d49a, emissive: 0x10200a, side: THREE.DoubleSide });
    const cap = new THREE.LatheGeometry([[0, 1.16], [0.2, 1.14], [0.42, 1.04], [0.56, 0.86], [0.54, 0.82], [0.1, 0.92]].map((q) => new THREE.Vector2(...q)), 11);
    const stalk = horn([[0, -0.1, 0], [0.05, 0.3, 0.02], [0.02, 0.65, -0.02], [0, 0.95, 0]], [0.13, 0.08, 0.06, 0.09], 7);
    const gills = new THREE.RingGeometry(0.12, 0.53, 11).rotateX(Math.PI / 2).translate(0, 0.85, 0);
    const places = spots(track, surface, 21, 170, 9, 120);
    const stand = (o, r) => {
      const h = 4 + r.r ** 2 * 30;
      o.scale.set(h * (0.6 + r.r2 * 0.5), h, h * (0.6 + r.r2 * 0.5));
      o.rotation.z = (r.r2 - 0.5) * 0.36;
      o.position.y = Math.max(theme.liquid.y - 1, r.y - 1);
    };
    scatter(group, places, cap, wet, stand);
    scatter(group, places, stalk, wet, stand);
    // Note: every third mushroom glows pink against all the green.
    for (const [own, light, air] of [[(i) => i % 3 > 0, 0x9aff30, 0x4a8a14], [(i) => i % 3 === 0, 0xff3aa8, 0xa01a68]]) {
      const some = places.filter((_, i) => own(i));
      scatter(group, some, gills, glowing(light, 1.7), stand);
      halos(group, some.map((r) => [r.x, Math.max(theme.liquid.y, r.y) + (4 + r.r ** 2 * 30) * 0.8, r.z]), textures, air, 24);
    }
    // Note: roots loop out of the water like the backs of snakes.
    const root = horn([...Array(9)].map((_, i) => [Math.cos((i / 8) * Math.PI) * -1, Math.sin((i / 8) * Math.PI) - 0.15, Math.sin(i) * 0.12]), [0.13, 0.12, 0.1, 0.09, 0.08, 0.09, 0.1, 0.12, 0.13], 6);
    scatter(group, spots(track, surface, 22, 130, 8, 90), root, wet, (o, r) => {
      const s = 3 + r.r * 9;
      o.scale.set(s, s * (0.5 + r.r2 * 0.6), s);
      o.position.y = Math.max(theme.liquid.y, r.y);
    });
    plants(group, track, surface, theme, textures, 23, 26, 14);
    boulders(group, spots(track, surface, 24, 80, 8, 90), theme, textures, (r) => 1.5 + r.r2 * 5);
  },
  forge(group, track, surface, theme, textures) {
    const random = rng(63);
    const metal = mesher();
    const heat = mesher();
    const mouths = [];
    const sun = norm(theme.sun.dir);
    const paint = (normal, up) => [theme.wall, theme.ambient * 0.8 + theme.sunlight * Math.max(0, dot(normal, sun)) + (up ? 0 : 0.5)];
    const hot = () => [0xff7a14, 2.4];
    for (const r of spots(track, surface, 31, 46, 20, 120)) {
      // Note: a blast furnace is a stack of rings that glow through the gaps.
      const put = (mesh, y, options, color) => prism(mesh, { x: r.x, y, z: r.z, turn: r.turn, n: 10, ...options }, 8, color);
      let [y, wide] = [r.y - 4, 8 + r.r * 7];
      const floors = 3 + Math.floor(random() * 3);
      for (let k = 0; k < floors; k++) {
        const h = 9 + random() * 9;
        put(metal, y, { rx: wide, h, top: 0.9 }, paint);
        put(heat, y + h, { rx: wide * 0.8, h: 1.3 }, hot);
        put(metal, y + h + 1.3, { rx: wide * 0.98, h: 1.2 }, paint);
        y += h + 2.5;
        wide *= 0.84;
      }
      put(metal, y, { rx: wide * 0.5, h: 14, top: 0.8 }, paint);
      mouths.push([r.x, y + 17, r.z]);
      for (const k of [-1, 1]) prism(metal, { x: r.x + k * (wide + 6), y: r.y - 4, z: r.z, rx: 1.3, h: y - r.y - 6, n: 6, turn: r.turn, lean: [-k * 6, 0] }, 8, paint);
    }
    group.add(metal.build(new THREE.MeshBasicMaterial({ map: textures.panel, vertexColors: true, side: THREE.DoubleSide })));
    group.add(heat.build(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    halos(group, mouths, textures, 0xff6a18, 60);
    halos(group, mouths.map(([x, y, z]) => [x, y + 7, z]), textures, 0xa02a08, 85);
    const fang = new THREE.MeshLambertMaterial({ map: textures.rock, color: 0xa89490, emissive: 0x2a0800 });
    scatter(group, spots(track, surface, 32, 150, 9, 110), shard(random, 5), fang, (o, r) => {
      const h = 6 + r.r ** 2 * 34;
      o.scale.set(2 + h * 0.2, h, 2 + h * 0.2);
      o.rotation.z = (r.r2 - 0.5) * 0.5;
      o.position.y -= 2;
    });
    plants(group, track, surface, theme, textures, 33, 30, 26);
  },
  bone(group, track, surface, theme, textures) {
    const ivory = new THREE.MeshLambertMaterial({ map: textures.rock, color: 0xfff6ea, emissive: 0x3c362c, side: THREE.DoubleSide });
    // Note: one pair of ribs with a piece of spine, 1 unit is 1 metre.
    const arc = [...Array(9)].map((_, i) => {
      const a = -0.12 + (i / 8) * 1.45;
      return [Math.cos(a) * 11.6, Math.sin(a) * 15 - 1, (i / 8) ** 2 * -3];
    });
    const radii = [0.3, 0.5, 0.66, 0.74, 0.78, 0.8, 0.8, 0.78, 0.76];
    const spine = horn([[0, 14, -6.6], [0, 13.9, -4.4], [0, 14.5, -3.6], [0, 14, -2.6], [0, 13.9, 0.4]], [0.7, 1, 2, 1, 0.7], 7);
    // Note: whole skeletons lie along the road, each with ribs that grow and shrink again.
    const places = open(track, 7).filter((m) => m.up[1] > 0.8);
    const beasts = places.filter((m) => Math.floor(m.s / 7) % 34 < 15);
    const size = (m) => 0.9 + 0.32 * Math.sin((((Math.floor(m.s / 7) % 34) + 0.5) / 15) * Math.PI);
    for (const side of [1, -1]) onRoad(group, beasts, horn(arc.map(([x, y, z]) => [x * side, y, z]), radii, 6), ivory, size);
    onRoad(group, beasts, spine, ivory, size);

    const tusk = horn([...Array(8)].map((_, i) => [Math.cos((i / 7) * 2) - 1, Math.sin((i / 7) * 2) * 1.1, 0]), [0.17, 0.165, 0.15, 0.13, 0.11, 0.085, 0.05, 0.01], 7);
    scatter(group, spots(track, surface, 41, 80, 10, 130), tusk, ivory, (o, r) => {
      o.scale.setScalar(5 + r.r ** 2 * 26);
      o.rotation.set((r.r2 - 0.5) * 0.5, r.turn, 0);
      o.position.y -= 1.5;
    });
    const knuckle = new THREE.LatheGeometry([[0, -1], [0.5, -0.9], [0.62, -0.6], [0.3, -0.2], [0.3, 0.2], [0.6, 0.6], [0.5, 0.9], [0, 1]].map((q) => new THREE.Vector2(...q)), 8);
    scatter(group, spots(track, surface, 42, 170, 8, 100), knuckle, ivory, (o, r) => {
      o.scale.setScalar(0.8 + r.r ** 2 * 5);
      o.rotation.set(1.2 + r.r2, r.turn, r.r * 3);
    });
    plants(group, track, surface, theme, textures, 43, 14);
    boulders(group, spots(track, surface, 44, 130, 8, 120), theme, textures, (r) => 1.5 + r.r ** 2 * 9);
  },
  orbit(group, track, surface, theme, textures) {
    const metal = mesher();
    const lit = mesher();
    const cells = mesher();
    const lamps = [];
    const random = rng(64);
    const sun = norm(theme.sun.dir);
    const paint = (normal, up) => [theme.wall, theme.ambient * 0.7 + theme.sunlight * Math.max(0, dot(normal, sun)) + (up ? 0 : 0.1)];
    const window_ = () => [random() < 0.6 ? 0xffd890 : 0x8ad0ff, 1.8];
    for (const r of spots(track, surface, 51, 120, 14, 130)) {
      // Note: modules hang at any height, because there is no ground.
      const y = r.road - 46 + r.r * 66;
      const put = (mesh, dy, options, color = paint) => prism(mesh, { x: r.x, y: y + dy, z: r.z, turn: r.turn, n: 10, ...options }, 7, color);
      const wide = 3 + r.r2 * 5;
      const tall = 14 + random() * 26;
      put(metal, 0, { rx: wide, h: tall });
      put(metal, -3, { rx: wide * 0.5, h: 3, top: 2 });
      put(metal, tall, { rx: wide, h: 3, top: 0.5 });
      for (let k = 1; k < 4; k++) put(random() < 0.6 ? lit : metal, (tall * k) / 4, { rx: wide * 1.015, h: 0.5 }, random() < 0.7 ? window_ : paint);
      put(metal, tall * 0.5, { rx: 0.4, h: tall, n: 4 });
      lamps.push([r.x, y + tall * 1.5, r.z]);
      if (random() < 0.55) {
        const [c, s] = [Math.cos(r.turn), Math.sin(r.turn)];
        for (const k of [-1, 1]) {
          const at = (out, up) => [r.x + c * k * (wide + out), y + tall * 0.55 + up, r.z + s * k * (wide + out)];
          const corner = (out, up, u, v) => cells.vertex(at(out, up), u, v, 0x5a86e8, 0.55 + 0.6 * Math.abs(sun[2]));
          cells.quad(corner(3, -4, 0, 0), corner(26, -4, 6, 0), corner(3, 4, 0, 2), corner(26, 4, 6, 2));
          prism(metal, { x: r.x + c * k * (wide + 13), y: y + tall * 0.55 - 0.2, z: r.z + s * k * (wide + 13), rx: 13, rz: 0.2, h: 0.4, turn: r.turn }, 7, paint);
        }
      }
    }
    group.add(metal.build(new THREE.MeshBasicMaterial({ map: textures.panel, vertexColors: true, side: THREE.DoubleSide })));
    group.add(lit.build(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    group.add(cells.build(new THREE.MeshBasicMaterial({ map: textures.tunnel, vertexColors: true, side: THREE.DoubleSide })));
    halos(group, lamps, textures, 0xff3a1c, 14).name = "beacons";

    const lattice = textures.truss.clone();
    lattice.repeat.set(7, 1);
    lattice.userData.keep = false;
    const beam = new THREE.BoxGeometry(27, 3.4, 4).rotateY(Math.PI / 2).translate(0, -3, 0);
    const low = track.samples.filter((m, i) => i % 26 === 0 && m.kind !== "loop" && m.kind !== "jump" && m.up[1] > 0.7);
    onRoad(group, low, beam, new THREE.MeshLambertMaterial({ map: lattice, color: theme.wall, alphaTest: 0.5, side: THREE.DoubleSide }));

    // Note: the lift, a cable from the planet to far above, with cabins on the way.
    const xs = track.samples.map((m) => m.p[0]);
    const zs = track.samples.map((m) => m.p[2]);
    const [x, z] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2 + 40];
    const cable = mesher();
    for (const [dx, dz] of [[0, 0], [9, 0], [0, 9], [9, 9]]) prism(cable, { x: x + dx, y: -1600, z: z + dz, rx: 1.1, h: 3400, n: 6 }, 12, paint);
    for (let k = -5; k < 9; k++) prism(cable, { x: x + 4.5, y: k * 130, z: z + 4.5, rx: 13, h: 7, n: 8 }, 7, paint);
    group.add(cable.build(new THREE.MeshBasicMaterial({ map: textures.panel, vertexColors: true, side: THREE.DoubleSide, fog: false })));
    halos(group, [...Array(28)].map((_, k) => [x + 4.5, k * 65 - 600, z + 20]), textures, 0x9fd0ff, 30);
  },
  zero(group, track, surface, theme, textures) {
    const random = rng(65);
    const stone = mesher();
    const seams = mesher();
    const crowns = [];
    const sun = norm(theme.sun.dir);
    const paint = (normal) => [theme.rock, theme.ambient * 0.5 + 0.7 * Math.max(0, dot(normal, sun))];
    for (const r of spots(track, surface, 61, 190, 11, 120)) {
      const tall = 14 + r.r ** 2 * 90;
      const wide = 2.5 + r.r2 * 4 + tall * 0.04;
      const lean = random() < 0.3 ? [(random() - 0.5) * tall * 0.3, (random() - 0.5) * tall * 0.3] : [0, 0];
      const put = (mesh, options, color) => prism(mesh, { x: r.x, y: r.y - 4, z: r.z, turn: r.turn, lean, ...options }, 9, color);
      put(stone, { rx: wide, rz: wide * 0.55, h: tall }, paint);
      // Note: a thin plate that sticks out of the stone shows as a line of light.
      const ink = random() < 0.6 ? 0xb03aff : random() < 0.6 ? 0xffffff : 0xff7a2e;
      if (random() < 0.75) put(seams, { rx: wide * (0.1 + random() * 0.1), rz: wide * 0.565, h: tall * (0.7 + random() * 0.25), lean: lean.map((v) => v * 0.85) }, () => [ink, 1.5]);
      if (random() < 0.35) put(seams, { y: r.y + tall * 0.55, rx: wide * 1.02, rz: wide * 0.57, h: 0.4, lean: [0, 0] }, () => [ink, lean[0] ? 0 : 1.5]);
      if (tall > 40 && !lean[0]) crowns.push({ ...r, y: r.y + tall + 6, wide });
    }
    group.add(stone.build(new THREE.MeshBasicMaterial({ map: textures.panel, vertexColors: true, side: THREE.DoubleSide })));
    group.add(seams.build(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    scatter(group, crowns, new THREE.TorusGeometry(1, 0.05, 4, 24).rotateX(Math.PI / 2), glowing(0xd8a0ff, 1.8), (o, r) => {
      o.scale.set(r.wide * 1.9, r.wide * 3, r.wide * 1.9);
      o.rotation.x = (r.r2 - 0.5) * 0.7;
    });
    if (crowns.length) halos(group, crowns.map((r) => [r.x, r.y, r.z]), textures, 0x6a2ab0, 70);
    // Note: bows of light over the road, the gates of the final.
    const bow = new THREE.TorusGeometry(12.5, 0.16, 4, 26, Math.PI);
    const gates = open(track, 45);
    onRoad(group, gates.filter((_, i) => i % 2), bow, glowing(0xffffff, 1.7));
    onRoad(group, gates.filter((_, i) => i % 2 === 0), bow, glowing(0xb03aff, 1.9));
    boulders(group, spots(track, surface, 62, 90, 8, 100), theme, textures, (r) => 1.5 + r.r2 * 6);
  },
};
