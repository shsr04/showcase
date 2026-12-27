/** Deep space around the table: a planet, asteroids, stars that turn into streaks, and engine fire. */
import * as THREE from "../../vendor/three.module.js";

const STARS = 420;

/** @param {import("./render.js").View} view */
export function buildSpace(view) {
  const { scene } = view;
  const planet = view.block(new THREE.SphereGeometry(900, 32, 20), "planet", 0);
  planet.position.set(-1150, -1900, -650);
  planet.castShadow = planet.receiveShadow = false;
  const ring = view.block(new THREE.RingGeometry(1150, 1650, 48, 1).rotateX(-Math.PI / 2.5), "violetBar", 400);
  ring.material.side = THREE.DoubleSide;
  ring.position.copy(planet.position);
  ring.rotation.z = 0.35;
  ring.castShadow = ring.receiveShadow = false;

  const stars = new THREE.InstancedMesh(new THREE.BoxGeometry(5, 5, 5), new THREE.MeshBasicMaterial(), STARS);
  stars.frustumCulled = false;
  const spots = Array.from({ length: STARS }, (_, i) => {
    stars.setColorAt(i, new THREE.Color([0xffffff, 0x9cd8ff, 0xffc890, 0xe0a0ff][i % 4]));
    return { x: (Math.random() - 0.5) * 4200, y: -300 - Math.random() * 1200, z: (Math.random() - 0.5) * 3600, k: 0.5 + Math.random() };
  });
  scene.add(stars);

  const rocks = Array.from({ length: 16 }, (_, i) => {
    const r = 26 + Math.random() * 70;
    const geometry = new THREE.IcosahedronGeometry(r, 1);
    const p = geometry.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const s = 1 + 0.25 * Math.sin((p.getX(k) * 2.3 + p.getY(k) * 3.1 + p.getZ(k) * 1.7) / r + i);
      p.setXYZ(k, p.getX(k) * s, p.getY(k) * s, p.getZ(k) * s);
    }
    const mesh = view.block(geometry, i % 4 === 0 ? "magma" : "rock");
    const side = i % 2 ? 1 : -1;
    mesh.position.set(side * (430 + Math.random() * 900), -120 - Math.random() * 500, (Math.random() - 0.5) * 2400);
    mesh.userData.turn = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
    return mesh;
  });

  // Note: the table is a ship, with wings at the sides and engines at the front.
  for (const side of [-1, 1]) {
    const wing = new THREE.Shape([[0, -300], [150, 120], [170, 360], [70, 300], [0, 380]].map(([x, y]) => new THREE.Vector2(side * x, y)));
    const mesh = view.block(new THREE.ExtrudeGeometry(wing, { depth: 26, bevelEnabled: false }).rotateX(Math.PI / 2), "hull");
    mesh.position.set(side * 262 + 1, -8, 60);
    const gun = view.block(new THREE.CylinderGeometry(13, 17, 330, 8).rotateX(Math.PI / 2), "tech");
    gun.position.set(side * 405, -12, 250);
    const strip = view.block(new THREE.BoxGeometry(9, 6, 260), side < 0 ? "redBar" : "slimeBar");
    strip.position.set(side * 330, -4, 230);
  }
  const flames = [-190, -65, 65, 190].map((x) => {
    const nozzle = view.block(new THREE.CylinderGeometry(34, 46, 46, 10, 1, true).rotateX(Math.PI / 2), "tech");
    nozzle.position.set(x, -38, 566);
    nozzle.material.side = THREE.DoubleSide;
    const flame = new THREE.Mesh(new THREE.ConeGeometry(34, 170, 8).rotateX(Math.PI / 2).translate(0, 0, 85), new THREE.MeshBasicMaterial({ map: view.look("lava").map }));
    flame.position.set(x, -38, 570);
    scene.add(flame);
    return flame;
  });

  const dummy = new THREE.Object3D();
  return (time, dt, speed) => {
    planet.rotation.y += dt * 0.03;
    spots.forEach((s, i) => {
      s.z += dt * speed * 260 * s.k;
      if (s.z > 1800) s.z -= 3600;
      dummy.position.set(s.x, s.y, s.z);
      dummy.scale.set(1, 1, 1 + speed * speed * 3.5);
      dummy.updateMatrix();
      stars.setMatrixAt(i, dummy.matrix);
    });
    stars.instanceMatrix.needsUpdate = true;
    for (const rock of rocks) {
      rock.position.z += dt * speed * 90;
      if (rock.position.z > 1400) rock.position.z = -1500;
      const { turn } = rock.userData;
      rock.rotation.set(rock.rotation.x + turn.x * dt * 1.6, rock.rotation.y + turn.y * dt * 1.6, rock.rotation.z + turn.z * dt * 1.6);
    }
    flames.forEach((f, i) => f.scale.set(1, 1, (0.6 + speed * 0.4) * (0.85 + 0.15 * Math.sin(time * 40 + i * 2))));
  };
}
