import * as THREE from "three";
import { WHEEL_RADIUS } from "../sim/car.js";
import { join } from "./carparts.js";
import { DESIGNS } from "./carshapes.js";
import { mechMap, rimFor, skinFor, skinMap, tyre } from "./carskin.js";

const RIVAL_COLORS = [0xd8d2c4, 0x1fa596, 0xc42a5c, 0x7a4fd0, 0xe07a1c, 0x2f78d8, 0x9cb21f];
const LIGHTS = { red: [0xff1a10, 2], white: [0xe8f4ff, 2.6], hot: [0xff7a22, 1.9] };

export function buildCarMesh(car, textures, { ghost = false } = {}) {
  const { spec } = car;
  const design = DESIGNS[spec.id];
  const mark = car.paint >= 0 ? RIVAL_COLORS[car.paint % RIVAL_COLORS.length] : spec.color;
  const group = new THREE.Group();
  const shadowy = ghost && new THREE.MeshBasicMaterial({ color: 0x9fefff, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending });
  const glow = (hex, power) => {
    if (ghost) return shadowy;
    const m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    m.color.setHex(hex).multiplyScalar(power);
    return m;
  };
  const shiny = (options) => shadowy || new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, envMap: textures.env, combine: THREE.AddOperation, ...options });
  const materials = {
    skin: shiny({ map: ghost ? null : skinFor(spec.id, mark, car.paint + 1), reflectivity: 0.1 }),
    mech: shiny({ map: textures.mech, reflectivity: 0.08 }),
    glass: shiny({ color: 0x06080c, reflectivity: 0.6 }),
    glow: glow(mark, 2.4),
    red: glow(...LIGHTS.red),
    white: glow(...LIGHTS.white),
    hot: glow(...LIGHTS.hot),
  };
  const maps = { skin: skinMap, mech: mechMap };
  for (const [bin, parts] of Object.entries(design.parts())) group.add(new THREE.Mesh(join(parts, maps[bin]), materials[bin]));

  const flames = design.jets.map(([x, y, z, r]) => {
    const core = new THREE.Mesh(new THREE.CircleGeometry(r * 0.8, 10).rotateY(Math.PI).translate(x, y, z + 0.08), glow(0xff5a14, 1.4));
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(r * 0.85, 1, 8, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.8, 2), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    flame.position.set(x, y, z);
    flame.visible = !ghost;
    group.add(core, flame);
    return { flame, core };
  });

  if (!ghost) {
    const spill = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 5.8).rotateX(-Math.PI / 2).translate(0, -0.4, 0), new THREE.MeshBasicMaterial({
      map: textures.glow, color: new THREE.Color(mark).multiplyScalar(0.9), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8,
    }));
    spill.name = "underglow";
    group.add(spill);
  }

  const tread = shadowy || new THREE.MeshLambertMaterial({ map: tyre() });
  const rim = shadowy || new THREE.MeshLambertMaterial({ map: rimFor(spec.id, mark), emissive: 0xffffff, emissiveIntensity: 0.35 });
  if (!ghost) rim.emissiveMap = rim.map;
  const wheels = [[0.88, 1.4, "front"], [-0.88, 1.4, "front"], [0.88, -1.35, "rear"], [-0.88, -1.35, "rear"]].map(([x, z, end]) => {
    const { r, w } = design.wheels[end];
    const holder = new THREE.Group();
    const round = new THREE.CylinderGeometry(r, r, w, 16).rotateZ(Math.PI / 2);
    const spin = new THREE.Mesh(round, [tread, rim, rim]);
    holder.add(spin);
    holder.position.set(Math.sign(x) * (0.88 + (w - 0.44) / 2), 0, z);
    group.add(holder);
    return { holder, spin, lift: r - WHEEL_RADIUS };
  });

  return {
    group,
    pose(p, q) {
      group.position.set(p[0], p[1], p[2]);
      group.quaternion.set(q[0], q[1], q[2], q[3]);
    },
    update(live) {
      live.wheels.forEach((w, i) => {
        wheels[i].holder.position.y = -0.15 - (0.62 - w.travel) + WHEEL_RADIUS + wheels[i].lift;
        wheels[i].holder.rotation.y = -w.steer;
        wheels[i].spin.rotation.x = w.spin;
      });
      if (ghost) return;
      const hot = live.boost > 0;
      for (const { flame, core } of flames) {
        flame.visible = !live.wrecked;
        flame.scale.set(hot ? 1.2 : 0.7, hot ? 1.2 : 0.7, hot ? 1.3 + Math.random() * 0.7 : 0.2 + Math.random() * 0.25);
        core.material.color.setHex(hot ? 0x9fdcff : 0xff5a14).multiplyScalar(hot ? 2.2 : 1.4);
      }
      materials.skin.color.setScalar(live.wrecked ? 0.14 : 1 - 0.5 * live.damage);
    },
  };
}
