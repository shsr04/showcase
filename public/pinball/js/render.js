/** Draws the table: low-poly models, pixel textures, few pixels and few colours. */
import * as THREE from "../../vendor/three.module.js";
import { ARC, BALL_R, COLLIDERS, DOCK, FLIPPERS, RAILS, SPINNERS } from "./table.js";
import { MISSIONS } from "./rules.js";
import { TILES, paintApron, paintField, paintLamp, paintVortex } from "./textures.js";
import { buildSpace } from "./space.js";

const WALL_H = 24;
const TRAIL = 260;
const COLORS = { amber: 0xffb52e, aqua: 0x35e0ff, coral: 0xff5230, lime: 0x9bf03a, pink: 0xff6ad0 };
const HEAT = [0xbfe8ff, 0x35e0ff, 0x9bf03a, 0xffd02e, 0xff6a20, 0xff30c0];

/** Lamp id → [x, y, radius, colour, glyph, shape]. */
const LAMPS = {
  ...Object.fromEntries([..."SUN"].map((ch, i) => [`lane${i}`, [211 + i * 40, 172, 11, COLORS.amber, ch]])),
  ...Object.fromEntries([..."CHAOS"].map((ch, i) => [`chaos${i}`, [158 + i * 36, 532 - Math.sin((i / 4) * Math.PI) * 14, 15, COLORS.aqua, ch]])),
  ...Object.fromEntries(MISSIONS.map((m, i) => {
    const a = -Math.PI / 2 + (i / 5) * Math.PI * 2;
    return [`mission-${m.id}`, [230 + Math.cos(a) * 58, 616 + Math.sin(a) * 58, 15, COLORS.lime, String(i + 1)]];
  })),
  rampL: [125, 490, 17, COLORS.coral, "", "arrow"], rampR: [335, 490, 17, COLORS.coral, "", "arrow"],
  orbitL: [42, 460, 16, COLORS.pink, "", "arrow"], orbitR: [418, 460, 16, COLORS.pink, "", "arrow"],
  dock: [230, 474, 17, COLORS.amber, "", "arrow"],
  ...Object.fromEntries([0, 1, 2].flatMap((i) => [
    [`targetL${i}`, [68, 556 + i * 33, 9, COLORS.coral, ""]], [`targetR${i}`, [392, 556 + i * 33, 9, COLORS.lime, ""]],
  ])),
  ...Object.fromEntries([2, 4, 8, 16].map((n, i) => [`x${n}`, [170 + i * 40, 725, 16, COLORS.pink, n > 9 ? "16" : `${n}X`]])),
  kickback: [33, 770, 11, COLORS.lime, "K"],
  save: [230, 818, 27, COLORS.amber, "AGAIN"],
};

const place = (object, x, y, z = 0) => {
  object.position.set(x - 250, z, y - 500);
  return object;
};

function pixelTexture(canvas, repeat = false) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestMipmapNearestFilter;
  if (repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Spreads a texture evenly over any model, seen along the main direction of each face. */
function spreadTexture(geometry, size) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const p = flat.attributes.position;
  const uv = new Float32Array(p.count * 2);
  const [a, b, c, n, m] = Array.from({ length: 5 }, () => new THREE.Vector3());
  for (let i = 0; i < p.count; i += 3) {
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(p, i + k));
    n.copy(c).sub(b).cross(m.copy(a).sub(b));
    const [x, y, z] = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
    [a, b, c].forEach((v, k) => {
      const [s, t] = y >= x && y >= z ? [v.x, v.z] : x > z ? [v.z, v.y] : [v.x, v.y];
      uv[(i + k) * 2] = s / size;
      uv[(i + k) * 2 + 1] = -t / size;
    });
  }
  flat.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  flat.computeVertexNormals();
  return flat;
}

const solid = (shape, height, curves = 10) =>
  new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: curves }).rotateX(Math.PI / 2).translate(0, height, 0);

const POST = {
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
  fragmentShader: `
    varying vec2 vUv;
    uniform sampler2D map; uniform vec2 size; uniform vec3 flash;
    float bayer2(vec2 a){ a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
    float bayer4(vec2 a){ return bayer2(0.5 * a) * 0.25 + bayer2(a); }
    void main(){
      vec3 c = clamp(texture2D(map, vUv).rgb, 0.0, 1.0);
      c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
      gl_FragColor = vec4(floor(clamp(c + flash, 0.0, 1.0) * 20.0 + bayer4(vUv * size)) / 20.0, 1.0);
    }`,
};

export class View {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.BasicShadowMap;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05030f);
    this.camera = new THREE.PerspectiveCamera(20, 1, 200, 9000);
    [this.looks, this.balls, this.lamps, this.hits, this.parts] = Array.from({ length: 5 }, () => new Map());
    this.time = 0;
    this.shake = new THREE.Vector2();
    this.rumble = 0;
    this.zoom = 0;
    this.flash = 0;
    this.flashes = true;
    this.speed = 1;
    this.target = new THREE.WebGLRenderTarget(8, 8, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.HalfFloatType });
    this.post = new THREE.ShaderMaterial({
      ...POST, depthTest: false,
      uniforms: { map: { value: this.target.texture }, size: { value: new THREE.Vector2() }, flash: { value: new THREE.Color(0, 0, 0) } },
    });
    this.postScene = new THREE.Scene().add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.post));
    this.postCamera = new THREE.Camera();
    this.dummy = new THREE.Object3D();
    this.buildLight();
    this.buildField();
    this.buildWalls();
    this.buildCabinet();
    this.buildNovas();
    this.buildHole();
    this.buildRails();
    this.buildMovers();
    this.buildParticles();
    this.moveSpace = buildSpace(this);
  }

  /** The shared material for one texture tile. */
  look(name) {
    if (!this.looks.has(name)) this.looks.set(name, new THREE.MeshLambertMaterial({ map: pixelTexture(TILES[name](), true) }));
    return this.looks.get(name);
  }

  /** Adds a textured model. `size` is table units per tile, 0 keeps the model's own layout. */
  block(geometry, tile, size) {
    const material = this.look(tile);
    const spread = size ?? material.map.image.width * 2;
    const mesh = new THREE.Mesh(spread ? spreadTexture(geometry, spread) : geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    this.scene.add(mesh);
    return mesh;
  }

  buildLight() {
    this.scene.add(new THREE.HemisphereLight(0xc4d4ff, 0x6a3a7a, 1.8));
    const sun = new THREE.DirectionalLight(0xffe6c4, 3);
    sun.position.set(-420, 1000, -420);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -620, right: 620, top: 720, bottom: -720, near: 100, far: 2600 });
    sun.shadow.bias = -0.002;
    sun.shadow.normalBias = 1.5;
    this.pop = new THREE.PointLight(0xffb060, 0, 360, 1);
    this.glow = new THREE.PointLight(0xff5a20, 300, 300, 1);
    place(this.glow, 230, 440, 70);
    this.scene.add(sun, this.pop, this.glow);
  }

  buildField() {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(500, 1010).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: pixelTexture(paintField()) }));
    floor.receiveShadow = true;
    this.scene.add(place(floor, 250, 505));
    // Note: a moving energy field below the flippers.
    const map = pixelTexture(TILES.lava(), true);
    map.repeat.set(3.3, 0.55);
    this.pool = new THREE.Mesh(new THREE.PlaneGeometry(420, 70).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map }));
    this.scene.add(place(this.pool, 230, 938, 0.6));
    place(this.block(new THREE.BoxGeometry(420, 3, 7), "hazard"), 230, 902, 1);
    for (const [id, [x, y, r, color, glyph, shape]] of Object.entries(LAMPS)) {
      const material = new THREE.MeshBasicMaterial({ map: pixelTexture(paintLamp(glyph, shape)), alphaTest: 0.5 });
      const lamp = new THREE.Mesh(new THREE.PlaneGeometry(r * 2.2, r * 2.2).rotateX(-Math.PI / 2), material);
      this.scene.add(place(lamp, x, y, 1));
      this.lamps.set(id, { material, color: new THREE.Color(color), glow: 0, x, y });
    }
    const apron = new THREE.Mesh(new THREE.BoxGeometry(418, 4, 76), Array.from({ length: 6 }, (_, i) =>
      i === 2 ? new THREE.MeshLambertMaterial({ map: pixelTexture(paintApron()) }) : this.look("hull")));
    this.scene.add(place(apron, 229, 972, 30));
  }

  buildWalls() {
    const tiles = {
      rim: "steelBar", divider: "steelBar", guide: "brassBar", lane: "redBar", gate: "plasmaBar", block: "violetBar",
      slingwall: "boneBar", ramp: "plasmaBar", dock: "violetBar", drop: "hazard", sling: "slimeBar",
    };
    for (const c of COLLIDERS) {
      if (c.kind === "bumper") continue;
      const height = c.kind === "rim" ? 36 : c.kind === "gate" ? 14 : WALL_H;
      const tile = c.kind === "target" ? (c.id[6] === "L" ? "redBar" : "slimeBar") : tiles[c.kind];
      const shape = new THREE.Shape();
      if (c.shape === "arc") {
        shape.absarc(0, 0, c.R + c.r, c.from, c.to, false);
        shape.absarc(0, 0, c.R - c.r, c.to, c.from, true);
        place(this.block(solid(shape, height, 18), tile), c.x, c.y);
        continue;
      }
      const length = Math.hypot(c.x2 - c.x1, c.y2 - c.y1);
      shape.absarc(length / 2, 0, c.r, -Math.PI / 2, Math.PI / 2, false);
      shape.absarc(-length / 2, 0, c.r, Math.PI / 2, Math.PI * 1.5, false);
      const mesh = place(this.block(solid(shape, height, 3), tile), (c.x1 + c.x2) / 2, (c.y1 + c.y2) / 2);
      mesh.rotation.y = -Math.atan2(c.y2 - c.y1, c.x2 - c.x1);
      if (c.id) {
        mesh.material = mesh.material.clone();
        this.parts.set(c.id, mesh);
      }
    }
    for (const m of [(x) => x, (x) => 460 - x]) {
      const fill = (points, height, tile) => this.block(solid(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(m(x) - 250, y - 500))), height), tile);
      fill([[92, 716], [92, 786], [136, 815]], WALL_H - 5, "hazard");
      fill([[18, 506], [46, 540], [46, 642], [18, 682]], WALL_H - 1, "tech");
      fill([[103, 384], [125, 358], [147, 384]], WALL_H - 1, "tech");
    }
  }

  buildCabinet() {
    for (const x of [-6, 508]) {
      place(this.block(new THREE.BoxGeometry(36, 96, 1062), "tech"), x, 505, -4);
      place(this.block(new THREE.BoxGeometry(12, 5, 1062), "hazard"), x, 505, 45);
    }
    place(this.block(new THREE.BoxGeometry(550, 96, 36), "tech"), 251, -12, -4);
    place(this.block(new THREE.BoxGeometry(550, 5, 12), "hazard"), 251, -12, 45);
    place(this.block(new THREE.BoxGeometry(550, 76, 30), "hull"), 251, 1030, -14);
    const corner = new THREE.Shape();
    corner.moveTo(-236, -245);
    corner.lineTo(238, -245);
    corner.lineTo(238, 0);
    corner.absarc(0, 0, ARC.r + 6, 0, -Math.PI, true);
    corner.lineTo(-236, -245);
    place(this.block(solid(corner, 32, 18), "magma"), ARC.x, ARC.y);
  }

  buildNovas() {
    this.novas = COLLIDERS.filter((c) => c.kind === "bumper").map((c, i) => {
      const color = new THREE.Color([COLORS.coral, COLORS.aqua, COLORS.pink][i]);
      const group = new THREE.Group();
      const map = pixelTexture(TILES[["lava", "plasma", "lava"][i]](), true);
      const core = new THREE.Mesh(new THREE.IcosahedronGeometry(21, 2), new THREE.MeshBasicMaterial({ map, color: i === 2 ? 0xff9af0 : 0xffffff }));
      core.position.y = 27;
      const spikes = new THREE.Group();
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        const spike = new THREE.Mesh(new THREE.ConeGeometry(5, 15, 4).rotateX(Math.PI / 2).translate(0, 0, 24), new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.5, flatShading: true }));
        spike.rotation.y = a;
        spikes.add(spike);
      }
      spikes.position.y = 26;
      group.add(this.block(new THREE.CylinderGeometry(21, 26, 10, 12).translate(0, 5, 0), "hazard"), core, spikes);
      this.scene.add(place(group, c.x, c.y));
      return { id: c.id, group, core, spikes, color, hit: 0, x: c.x, y: c.y };
    });
  }

  buildHole() {
    this.vortex = new THREE.Mesh(new THREE.CircleGeometry(30, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: pixelTexture(paintVortex()), alphaTest: 0.5 }));
    this.scene.add(place(this.vortex, DOCK.x, DOCK.y, 1.2));
    const roof = new THREE.Shape([[190, 392], [230, 352], [270, 392], [270, 384], [230, 372], [190, 384]].map(([x, y]) => new THREE.Vector2(x - 250, y - 500)));
    this.block(solid(roof, WALL_H + 1), "tech");
    // Note: a crystal hangs over the hole inside two spinning rings.
    this.crystal = new THREE.Group();
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(15, 0).scale(1, 1.7, 1), new THREE.MeshLambertMaterial({ color: 0xc050ff, emissive: 0x7010c0, flatShading: true }));
    this.rings = [22, 30].map((r, i) => new THREE.Mesh(new THREE.TorusGeometry(r, 2.2, 4, 14), this.look(i ? "brassBar" : "plasmaBar")));
    this.crystal.add(gem, ...this.rings);
    this.crystal.traverse((m) => (m.castShadow = true));
    this.scene.add(place(this.crystal, 230, 360, 66));
  }

  buildRails() {
    Object.assign(this.look("grate"), { alphaTest: 0.5, side: THREE.DoubleSide });
    for (const path of RAILS) {
      const pts = path.points;
      const last = pts.length - 1;
      const split = pts.findIndex((p) => p[2] >= 57);
      const at = (i, off, lift) => {
        const [a, b] = [pts[Math.max(0, i - 1)], pts[Math.min(last, i + 1)]];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return new THREE.Vector3(pts[i][0] - ((b[1] - a[1]) / l) * off - 250, pts[i][2] + lift, pts[i][1] + ((b[0] - a[0]) / l) * off - 500);
      };
      const strip = (a, b) => {
        const positions = [];
        for (let i = 0; i < split; i++) {
          const [p, q, r, s] = [at(i, ...a), at(i, ...b), at(i + 1, ...a), at(i + 1, ...b)];
          for (const v of [p, q, r, q, s, r]) positions.push(v.x, v.y, v.z);
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
        this.block(geometry, "grate");
      };
      strip([16, 1], [-16, 1]);
      for (const side of [-1, 1]) strip([17 * side, 2], [17 * side, 17]);
      const tube = (points, count, r, tile) => this.block(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), count, r, 4), tile, 16);
      for (const [off, lift] of [[-7, 1], [7, 1], [-13, 12], [13, 12]]) {
        const line = [];
        for (let i = split - 1; i <= last - 3; i += 3) line.push(at(i, off, lift));
        tube(line, line.length * 2, 1.7, Math.abs(off) > 8 ? "plasmaBar" : "steelBar");
      }
      for (let i = split + 2; i < last - 4; i += 9) tube([at(i, -13, 12), at(i, -9, 1), at(i, 0, -2), at(i, 9, 1), at(i, 13, 12)], 6, 1.6, "steelBar");
    }
  }

  buildMovers() {
    this.flippers = FLIPPERS.map((f) => {
      const build = (grow, height, tile) => {
        const phi = Math.acos((f.r0 - f.r1) / f.len);
        const shape = new THREE.Shape();
        shape.absarc(0, 0, f.r0 + grow, phi, Math.PI * 2 - phi, false);
        shape.absarc(f.len, 0, f.r1 + grow, -phi, phi, false);
        return this.block(solid(shape, height, 5), tile);
      };
      const group = new THREE.Group();
      group.add(build(0, 17, "redBar"), build(-3, 21, "boneBar"), this.block(new THREE.CylinderGeometry(5, 5, 26, 8).translate(0, 13, 0), "plasmaBar"));
      this.scene.add(place(group, f.x, f.y, 2));
      return group;
    });
    this.spinners = SPINNERS.map((s) => place(this.block(new THREE.BoxGeometry(s.w - 6, 20, 3), "hazard"), s.x, s.y, 15));
    this.plunger = this.block(new THREE.CylinderGeometry(7, 7, 70, 8).rotateX(Math.PI / 2), "redBar");
    this.ballGeometry = new THREE.SphereGeometry(BALL_R + 0.5, 16, 12);
    this.ballMaterial = new THREE.MeshMatcapMaterial({ matcap: pixelTexture(TILES.chrome()) });
  }

  buildParticles() {
    const make = (count, size) => {
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshBasicMaterial(), count);
      mesh.frustumCulled = false;
      const list = Array.from({ length: count }, (_, i) => {
        mesh.setColorAt(i, new THREE.Color(1, 1, 1));
        return { life: 0, p: new THREE.Vector3(0, -999, 0), v: new THREE.Vector3() };
      });
      this.scene.add(mesh);
      return { mesh, list, next: 0 };
    };
    this.sparks = make(220, 5);
    this.trail = make(TRAIL, 13);
  }

  burst(x, y, z, color, count = 10, force = 1) {
    const { mesh, list } = this.sparks;
    for (let i = 0; i < count; i++) {
      const s = list[this.sparks.next];
      const a = Math.random() * Math.PI * 2;
      const v = (60 + Math.random() * 230) * force;
      s.life = 0.35 + Math.random() * 0.5;
      s.p.set(x - 250, z, y - 500);
      s.v.set(Math.cos(a) * v, 90 + Math.random() * 230, Math.sin(a) * v);
      mesh.setColorAt(this.sparks.next, new THREE.Color(color));
      this.sparks.next = (this.sparks.next + 1) % list.length;
    }
    mesh.instanceColor.needsUpdate = true;
  }

  /** Reacts to a rules cue with light, sparks and shakes. */
  react(cue, data = {}) {
    const nova = this.novas.find((n) => n.id === data.id);
    const power = 1 + Math.min(2, (data.chain ?? 0) / 50);
    if (nova) {
      nova.hit = 1;
      this.pop.position.copy(nova.group.position).setY(70);
      this.pop.color.copy(nova.color);
      this.pop.intensity = 2200;
      this.rumble = Math.max(this.rumble, 2.5 * power);
      this.burst(nova.x, nova.y, 34, nova.color, Math.round(8 * power), power);
    } else if (this.parts.has(data.id)) {
      this.hits.set(data.id, 1);
      const p = this.parts.get(data.id).position;
      this.burst(p.x + 250, p.z + 500, 18, COLORS.amber, Math.round(7 * power), power);
    }
    if (cue === "nudge") this.shake.set(data.dx, data.dy).multiplyScalar(0.08);
    const big = { jackpot: 9, super: 16, supernova: 20, multiball: 14, missionDone: 11, extra: 8, hyper: 14, tier: 6, prize: 9, kickback: 7, tilt: 14 }[cue];
    if (big) {
      this.rumble = big;
      this.zoom = big / 260;
      this.flash = Math.min(1, big / 14);
      const [x, y] = cue === "supernova" ? [251, 245] : [230, 380];
      for (const c of [COLORS.amber, COLORS.aqua, COLORS.pink]) this.burst(x, y, 60, c, big * 3, 1 + big / 12);
    }
    if (["award", "combo", "dock", "ramp", "orbit"].includes(cue)) this.flash = Math.max(this.flash, 0.35);
  }

  /** Fits the picture to the screen. `covered` is the space that the panel hides. */
  resize(width, height, pixel, covered) {
    const [w, h] = [Math.ceil(width / pixel), Math.ceil(height / pixel)];
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.target.setSize(w, h);
    this.post.uniforms.size.value.set(w, h);
    this.camera.zoom = 1;
    this.camera.aspect = width / height;
    this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.fitCamera((width - covered.right) / width, (height - covered.top) / height);
    this.camera.setViewOffset(width, height, covered.right / 2, -covered.top / 2, width, height);
  }

  /** Moves the camera until the cabinet just fills the free part of the picture. */
  fitCamera(freeX, freeY) {
    const tilt = (60 * Math.PI) / 180;
    const corners = [[-24, -30, 48], [526, -30, 48], [-24, 1046, 26], [526, 1046, 26]].map(([x, y, z]) => new THREE.Vector3(x - 250, z, y - 500));
    let distance = 3100;
    const aim = new THREE.Vector3(1, 0, 0);
    for (let i = 0; i < 40; i++) {
      this.camera.position.set(aim.x, Math.sin(tilt) * distance, aim.z + Math.cos(tilt) * distance);
      this.camera.lookAt(aim);
      this.camera.updateMatrixWorld();
      const p = corners.map((c) => c.clone().project(this.camera));
      const [top, bottom] = [Math.max(...p.map((v) => v.y)), Math.min(...p.map((v) => v.y))];
      const wide = Math.max(...p.map((v) => Math.abs(v.x))) / freeX;
      aim.z -= ((top + bottom) / 2) * distance * 0.19;
      distance *= 0.4 + 0.6 * Math.max((top - bottom) / 2 / freeY, wide);
    }
    this.home = this.camera.position.clone();
  }

  sync(world, game, dt) {
    this.time += dt;
    const wild = game.hyper > 0;
    this.speed += ((wild ? 5 : 1 + game.tier * 0.45) - this.speed) * Math.min(1, dt * 2);
    this.flippers.forEach((mesh, i) => (mesh.rotation.y = -world.flippers[i].angle));
    this.spinners.forEach((mesh, i) => (mesh.rotation.x = -world.spinners[i].angle));
    place(this.plunger, 461, 930 + BALL_R + 38 + world.pull * 34, 12);
    this.syncBalls(world, game, dt);
    this.syncLamps(game, dt, wild);

    const level = 1 + (game.novaLevel - 1) * 0.07;
    this.novas.forEach((n, i) => {
      n.hit = Math.max(0, n.hit - dt * 5);
      n.core.scale.setScalar(level + n.hit * 0.35 + Math.sin(this.time * 5 + i * 2) * 0.03);
      n.spikes.scale.setScalar(level + n.hit * 0.3);
      n.spikes.rotation.y += dt * (0.6 + game.novaLevel * 0.7) * (i % 2 ? -1 : 1);
      n.core.rotation.y -= dt * 1.4;
      n.core.material.map.offset.y = Math.floor(this.time * 14) / 64;
    });
    for (const [id, mesh] of this.parts) {
      const c = world.byId.get(id);
      mesh.position.y += ((c.kind === "drop" && !c.active ? -WALL_H - 3 : 0) - mesh.position.y) * Math.min(1, dt * 20);
      const hit = this.hits.get(id) ?? 0;
      mesh.material.emissive.setRGB(hit, hit * 0.8, hit * 0.4);
      this.hits.set(id, Math.max(0, hit - dt * 6));
    }
    this.vortex.rotation.y += dt * (game.roulette ? 14 : game.holeOpen() ? 5 : 1.5);
    this.crystal.children[0].rotation.y += dt * 2;
    this.rings.forEach((r, i) => r.rotation.set(this.time * (1.3 + i), this.time * (0.9 - i * 1.7), 0));
    this.pool.material.map.offset.set(Math.floor(this.time * 12) / 64, Math.floor(this.time * 5) / 64);
    this.look("lava").map.offset.y = Math.floor(this.time * 40) / 64;
    this.pop.intensity *= Math.exp(-dt * 12);
    this.glow.intensity = 260 + Math.sin(this.time * 4) * 90;
    this.moveSpace(this.time, dt, this.speed);
    this.syncSparks(dt);
    this.syncCamera(dt, wild);
  }

  syncCamera(dt, wild) {
    this.flash *= Math.exp(-dt * 5);
    const f = this.flashes ? this.flash : this.flash * 0.15;
    this.post.uniforms.flash.value.setRGB(f * 0.26 + (wild ? 0.05 : 0), f * 0.17, f * 0.12 + (wild ? 0.09 : 0));
    this.shake.multiplyScalar(Math.exp(-dt * 9));
    this.rumble *= Math.exp(-dt * 7);
    this.zoom *= Math.exp(-dt * 5);
    const r = this.flashes ? this.rumble : 0;
    this.camera.position.copy(this.home);
    this.camera.position.x += (Math.random() - 0.5) * r - this.shake.x;
    this.camera.position.z += (Math.random() - 0.5) * r - this.shake.y;
    this.camera.zoom = 1 + (this.flashes ? this.zoom : 0);
    this.camera.updateProjectionMatrix();
  }

  syncLamps(game, dt, wild) {
    const lit = game.lamps();
    const blink = Math.sin(this.time * 10) > 0 ? 1 : 0;
    for (const [id, lamp] of this.lamps) {
      const value = lit[id] ?? 0;
      let goal = value === 2 ? blink : value;
      // Note: in hyperdrive a wave of light runs up the table.
      if (wild && this.flashes) goal = Math.max(goal, Math.sin(this.time * 8 + lamp.y / 70) > 0.5 ? 1 : 0);
      lamp.glow += (goal - lamp.glow) * Math.min(1, dt * 25);
      lamp.material.color.copy(lamp.color).multiplyScalar(0.14 + lamp.glow * 1.5);
    }
  }

  syncBalls(world, game, dt) {
    const color = new THREE.Color(game.effects.fire > 0 ? 0xff5a10 : game.hyper > 0 ? 0xff30c0 : HEAT[game.tier]);
    const { mesh: trail, list } = this.trail;
    const seen = new Set();
    for (const ball of world.balls) {
      seen.add(ball.id);
      let mesh = this.balls.get(ball.id);
      if (!mesh) {
        mesh = new THREE.Mesh(this.ballGeometry, this.ballMaterial);
        mesh.castShadow = true;
        mesh.userData.last = new THREE.Vector3(ball.x - 250, BALL_R, ball.y - 500);
        this.scene.add(mesh);
        this.balls.set(ball.id, mesh);
      }
      place(mesh, ball.x, ball.y, BALL_R + ball.z + (ball.held ? -14 : 0));
      const { last } = mesh.userData;
      const steps = Math.min(8, Math.floor(last.distanceTo(mesh.position) / 9));
      for (let i = 0; i < steps; i++) {
        const t = list[this.trail.next];
        t.p.lerpVectors(last, mesh.position, i / steps);
        t.p.y -= 3;
        t.life = 1;
        trail.setColorAt(this.trail.next, color);
        this.trail.next = (this.trail.next + 1) % TRAIL;
      }
      if (steps) {
        last.copy(mesh.position);
        trail.instanceColor.needsUpdate = true;
      }
    }
    for (const [id, mesh] of this.balls) {
      if (seen.has(id)) continue;
      this.scene.remove(mesh);
      this.balls.delete(id);
    }
    const fade = game.tier + (game.hyper > 0 ? 3 : 0);
    list.forEach((t, i) => {
      t.life -= dt * (6 - Math.min(3.4, fade * 0.6));
      this.stamp(trail, i, t.p, Math.max(0.0001, t.life));
    });
    trail.instanceMatrix.needsUpdate = true;
  }

  stamp(mesh, i, position, scale) {
    this.dummy.position.copy(position);
    this.dummy.scale.setScalar(scale);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(i, this.dummy.matrix);
  }

  syncSparks(dt) {
    this.sparks.list.forEach((s, i) => {
      if (s.life > 0) {
        s.life -= dt;
        s.v.y -= 620 * dt;
        s.p.addScaledVector(s.v, dt);
        if (s.p.y < 2) s.v.y = Math.abs(s.v.y) * 0.4;
      }
      this.stamp(this.sparks.mesh, i, s.p, Math.max(0.0001, Math.min(1, s.life * 3)));
    });
    this.sparks.mesh.instanceMatrix.needsUpdate = true;
  }

  draw() {
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCamera);
  }
}
