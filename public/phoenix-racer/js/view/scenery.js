import * as THREE from "three";
import { dot, norm, rng } from "../sim/vec.js";
import { mesher } from "./trackmesh.js";
import { skyTexture } from "./textures.js";
import { prism } from "./solids.js";
import { DECOR } from "./decor.js";
import { block, scatter } from "./props.js";
import { planet, stars } from "./space.js";

function terrainMesh(surface, theme, textures) {
  const { x0, z0, nx, nz, step, heights } = surface.terrain;
  const sun = norm(theme.sun.dir);
  const mesh = mesher();
  const [low, mid, high] = theme.ground.map((c) => new THREE.Color(c));
  const mix = new THREE.Color();
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const h = (a, b) => heights[Math.min(nz - 1, Math.max(0, j + b)) * nx + Math.min(nx - 1, Math.max(0, i + a))];
      const normal = norm([h(-1, 0) - h(1, 0), 2 * step, h(0, -1) - h(0, 1)]);
      const y = h(0, 0);
      const k = Math.min(1, Math.max(0, (y + 10) / 50));
      mix.copy(low).lerp(mid, 1 - normal[1] ** 4).lerp(high, k * 0.7);
      const shade = theme.ambient * 0.9 + theme.sunlight * Math.max(0, dot(normal, sun)) * 1.1;
      mesh.vertex([x0 + i * step, y, z0 + j * step], (i * step) / 14, (j * step) / 14, mix.getHex(), shade);
      if (i && j) {
        const d = j * nx + i;
        // Note: the diagonal matches the one used by the collision height.
        mesh.quad(d - nx, d - nx - 1, d, d - 1);
      }
    }
  }
  return mesh.build(new THREE.MeshBasicMaterial({ map: textures.ground, vertexColors: true, side: THREE.DoubleSide }));
}

/** Posts under raised road, so that it does not float. */
function supports(group, track, surface, theme, textures) {
  const places = [];
  track.samples.forEach((m, i) => {
    if (i % 26 || m.up[1] < 0.8 || m.kind === "jump") return;
    const y = surface.terrainHeight(m.p[0], m.p[2]);
    const h = m.p[1] - 0.8 - y;
    const clear = track.samples.every((q, k) => k % 4 || q.p[1] > m.p[1] - 4 || Math.hypot(q.p[0] - m.p[0], q.p[2] - m.p[2]) > q.width / 2 + 3);
    if (h > 3 && clear) places.push({ x: m.p[0], y: y - 1, z: m.p[2], h: h + 1, turn: Math.atan2(m.t[0], m.t[2]) });
  });
  scatter(group, places, block(), new THREE.MeshLambertMaterial({ map: textures.panel, color: theme.wall }), (o, r) => o.scale.set(3.2, r.h, 1.6));
}

/** Dead industrial giants on the horizon, with warning lights. */
function giants(group, track, theme, textures) {
  const xs = track.samples.map((m) => m.p[0]);
  const zs = track.samples.map((m) => m.p[2]);
  const mid = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
  const reach = [(Math.max(...xs) - Math.min(...xs)) / 2, (Math.max(...zs) - Math.min(...zs)) / 2];
  const random = rng(91);
  const lights = [];
  const mesh = mesher();
  const sun = norm(theme.sun.dir);
  const paint = (normal) => [theme.wall, 0.5 + 0.6 * Math.max(0, dot(normal, sun))];
  for (let i = 0; i < 38; i++) {
    const turn = (i / 38) * Math.PI * 2 + random() * 0.12;
    const far = 150 + random() * 340;
    const x = mid[0] + Math.cos(turn) * (reach[0] + far);
    const z = mid[1] + Math.sin(turn) * (reach[1] + far);
    const h = 110 + random() ** 2 * 420;
    const w = 14 + random() * 28;
    const n = [4, 6, 8, 4][Math.floor(random() * 4)];
    const add = (dx, y, options) => prism(mesh, { x: x + dx, y, z, turn, n, ...options }, 48, paint);
    add(0, -30, { rx: w * 1.7, rz: w * 1.3, h: h * 0.32, top: 0.72 });
    add(0, h * 0.2, { rx: w, rz: w * 0.8, h: h * 0.62, top: 0.62 });
    add(0, h * 0.8, { rx: w * 0.4, h: h * 0.3, top: 0.15 });
    if (random() < 0.6) add(0, h * (0.45 + random() * 0.25), { rx: w * 1.5, h: h * 0.05, top: 0.8, n: 8 });
    for (let k = 0; k < 3; k++) if (random() < 0.6) add((random() - 0.5) * w * 4.4, -30, { rx: 3 + random() * 5, h: h * (0.3 + random() * 0.4), n: 8, top: 0.7 });
    lights.push(x, h * 1.1, z, x, h * 0.7, z);
  }
  // Note: haze hides the feet of the towers, like the thick fog of old racers.
  const material = new THREE.MeshBasicMaterial({ map: textures.mega, vertexColors: true, side: THREE.DoubleSide, fog: false });
  const haze = new THREE.Color(theme.fog);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.haze = { value: haze };
    shader.vertexShader = shader.vertexShader.replace("void main() {", "varying float rise;\nvoid main() {\n rise = position.y;");
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", "varying float rise; uniform vec3 haze;\nvoid main() {")
      .replace("#include <fog_fragment>", "gl_FragColor.rgb = mix(gl_FragColor.rgb, haze, clamp(0.5 + 0.5 * exp(-rise / 90.0), 0.0, 1.0));");
  };
  const towers = mesh.build(material);
  const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(lights, 3));
  const beacons = new THREE.Points(g, new THREE.PointsMaterial({ map: textures.glow, color: 0xff3a1c, size: 34, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  beacons.name = "beacons";
  group.add(towers, beacons);
}

/** One flat sheet that fills all ground below its height. */
function lake({ terrain }, { liquid }, textures) {
  const [w, d] = [terrain.nx * terrain.step, terrain.nz * terrain.step];
  const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(terrain.x0 + w / 2, liquid.y, terrain.z0 + d / 2);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / liquid.size, (uv.getY(i) * d) / liquid.size);
  const sheet = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: textures.liquid, color: new THREE.Color().setScalar(liquid.power) }));
  sheet.name = "lake";
  return sheet;
}

export function buildScenery(track, surface, theme, textures) {
  const group = new THREE.Group();
  DECOR[track.data.side](group, track, surface, theme, textures);
  if (!theme.space) {
    group.add(terrainMesh(surface, theme, textures));
    supports(group, track, surface, theme, textures);
    giants(group, track, theme, textures);
  }
  if (theme.liquid) group.add(lake(surface, theme, textures));

  const sky = new THREE.Group();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(2200, 24, 16),
    new THREE.MeshBasicMaterial({ map: skyTexture(theme), side: THREE.BackSide, fog: false, depthWrite: false }),
  );
  dome.renderOrder = -4;
  const disc = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures.disc, color: theme.sun.color, fog: false, depthWrite: false }));
  disc.position.set(...norm(theme.sun.dir).map((v) => v * 2000));
  disc.scale.setScalar(theme.sun.size * 4.6);
  disc.renderOrder = -1;
  sky.add(dome, disc);
  if (theme.sun.eclipse) {
    disc.material.color.multiplyScalar(2.2);
    const moon = new THREE.Mesh(new THREE.CircleGeometry(theme.sun.size * 0.95, 40), new THREE.MeshBasicMaterial({ color: 0x020102, fog: false, depthWrite: false }));
    moon.position.copy(disc.position).multiplyScalar(0.98);
    moon.lookAt(0, 0, 0);
    sky.add(moon);
  }
  if (theme.stars) sky.add(stars(theme.stars));
  if (theme.space) sky.add(planet(theme.sun.dir));
  sky.name = "sky";
  group.add(sky);
  return group;
}
