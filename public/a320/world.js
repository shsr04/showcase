const fine = new Set([
  "10-162-395",
  "10-162-396",
  "10-162-397",
  "10-163-395",
  "10-163-396",
  "10-163-397",
  "10-164-395",
  "10-164-396",
  "10-164-397",
  "10-174-408",
  "10-174-409",
  "10-174-410",
  "10-175-408",
  "10-175-409",
  "10-175-410",
  "10-176-408",
  "10-176-409",
  "10-176-410",
  "10-183-400",
  "10-183-401",
  "10-183-402",
  "10-184-400",
  "10-184-401",
  "10-184-402",
  "10-185-400",
  "10-185-401",
  "10-185-402",
  "10-213-387",
  "10-213-388",
  "10-213-389",
  "10-214-387",
  "10-214-388",
  "10-214-389",
  "10-215-387",
  "10-215-388",
  "10-215-389",
  "10-282-434",
  "10-282-435",
  "10-282-436",
  "10-283-434",
  "10-283-435",
  "10-283-436",
  "10-284-434",
  "10-284-435",
  "10-284-436",
  "10-301-384",
  "10-301-385",
  "10-301-386",
  "10-302-384",
  "10-302-385",
  "10-302-386",
  "10-303-384",
  "10-303-385",
  "10-303-386",
]);
import * as T from "./vendor/three.module.js";
import { D, vector, clamp } from "./sim.js";
const cache = {},
  C = new T.Color();
let dirty = true;
function sample(a, b, z) {
  let n = 2 ** z,
    x = ((b + 180) * n) / 360,
    y = ((1 - Math.asinh(Math.tan(a * D)) / Math.PI) * n) / 2,
    key = [z, Math.floor(x), Math.floor(y)].join("-");
  if (
    (z === 10 && !fine.has(key)) ||
    (z === 6 && (x < 9 || x >= 21 || y < 21 || y >= 29))
  )
    return;
  if (!cache[key]) {
    let img = new Image();
    cache[key] = true;
    img.onload = () => {
      let c = document.createElement("canvas");
      c.width = c.height = 256;
      let g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      cache[key] = g.getImageData(0, 0, 256, 256).data;
      dirty = true;
    };
    img.src = key + ".png";
  }
  let p = cache[key];
  if (p === true) return;
  let i = 4 * ((Math.floor(y * 256) % 256) * 256 + (Math.floor(x * 256) % 256));
  return p[i] * 256 + p[i + 1] - 32768;
}
export function world(scene, ports) {
  let mesh = new T.Mesh(
      new T.PlaneGeometry(2, 2, 180, 180),
      new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }),
    ),
    geo = mesh.geometry,
    pos = geo.attributes.position,
    col = new T.BufferAttribute(new Float32Array(pos.count * 3), 3);
  geo.setAttribute("color", col);
  mesh.frustumCulled = false;
  scene.add(mesh);
  let group = new T.Group();
  scene.add(group);
  let base,
    near = [],
    pads = [],
    last = 0;
  function height(x, z) {
    for (let p of pads)
      if (
        Math.abs(x - p.x) < 3500 &&
        Math.abs(z - p.z) < 3500 &&
        Math.abs((x - p.x) * p.cos + (z - p.z) * p.sin) < 145 &&
        Math.abs((x - p.x) * p.sin - (z - p.z) * p.cos) < p.len
      )
        return p.e;
    let a = base.lat - z / 111195,
      b = base.lon + x / base.scale;
    return Math.max(0, sample(a, b, 10) ?? sample(a, b, 6) ?? 0);
  }
  let mats = {},
    cube = new T.BoxGeometry();
  function build(f) {
    base = { ...f, scale: 111195 * Math.cos(f.lat * D) };
    near = Object.entries(ports).filter(
      ([k, p]) =>
        Math.abs(p[2][0][2] - f.lat) < 0.45 &&
        Math.abs(p[2][0][3] - f.lon) < 0.65,
    );
    pads = [];
    group.clear();

    function block(parent, x, y, z, w, h, l, c, lit = false) {
      let m = new T.Mesh(
        cube,
        (mats[c] ??= lit
          ? new T.MeshBasicMaterial({ color: c })
          : new T.MeshLambertMaterial({ color: c })),
      );
      m.scale.set(w, h, l);
      m.position.set(x, y, z);
      parent.add(m);
    }
    for (let [k, [name, e, rs]] of near)
      for (let [id, j, a, b, c, d, w] of rs) {
        let p = vector(f.lat, f.lon, a, b),
          r = vector(a, b, c, d),
          g = new T.Group();
        pads.push({
          x: p.x + r.x / 2,
          z: p.z + r.z / 2,
          e,
          sin: Math.sin(r.h * D),
          cos: Math.cos(r.h * D),
          width: w,
          length: r.r,
          len: r.r / 2 + 180,
        });
        if (p.r > 20000) continue;
        group.add(g);
        g.position.set(p.x, e + 0.25, p.z);
        g.rotation.y = -r.h * D;
        block(g, 0, -0.35, -r.r / 2, w + 100, 0.25, r.r + 70, 0x878456);
        block(g, 0, 0, -r.r / 2, w, 0.2, r.r, 0x44454a);
        for (let s of [-1, 1]) {
          block(g, s * (w / 2 - 1), 0.13, -r.r / 2, 0.45, 0.05, r.r, 0xffffff);
          for (let i = 0; i < 7; i++)
            block(
              g,
              s * (2 + (i * w) / 16),
              0.15,
              -22,
              w / 22,
              0.05,
              30,
              0xffffff,
            );
          block(g, s * 10, 0.15, -310, 6, 0.05, 44, 0xffffff);
        }
        if (p.r < 9500) {
          for (let i = 55; i < r.r; i += 60) {
            block(g, 0, 0.14, -i, 1, 0.05, 30, 0xffffff);
            for (let s of [-1, 1])
              block(g, (s * w) / 2, 0.4, -i, 0.55, 0.5, 0.55, 0xffefbf, true);
          }
          if (
            "KSFO KLAX KLAS KDEN KJFK KMIA".split(" ").includes(k) &&
            rs[0][0] === id
          ) {
            for (let i = 0; i < 16; i++)
              block(
                g,
                460,
                9,
                -500 - i * 100,
                120 + (i % 3) * 35,
                18,
                95,
                0xbcc4cc,
              );
            block(g, 300, 36, -850, 14, 72, 14, 0x858688);
            block(g, 300, 74, -850, 30, 10, 30, 0x384858);
          }
        }
      }
  }
  function contact(f) {
    const { x, z } = vector(base.lat, base.lon, f.lat, f.lon);
    for (const p of pads) {
      const cross = Math.abs((x - p.x) * p.cos + (z - p.z) * p.sin);
      const along = Math.abs((x - p.x) * p.sin - (z - p.z) * p.cos);
      if (cross <= p.width / 2 && along <= p.length / 2)
        return { floor: p.e, runway: true };
    }
    return { floor: height(x, z), runway: false };
  }
  function update(f) {
    if (!base || vector(base.lat, base.lon, f.lat, f.lon).r > 5500) {
      build(f);
      dirty = true;
    }
    let { x, z } = vector(base.lat, base.lon, f.lat, f.lon);
    if (
      ((dirty || Math.hypot(x - mesh.position.x, z - mesh.position.z) > 320) &&
        performance.now() - last > 200) ||
      !last
    ) {
      dirty = false;
      last = performance.now();
      mesh.position.set(x, 0, z);
      for (let i = 0; i < pos.count; i++) {
        let u = (i % 181) - 90,
          v = Math.floor(i / 181) - 90,
          X = u * 42 + u ** 3 * 0.102,
          Z = v * 42 + v ** 3 * 0.102,
          h = height(x + X, z + Z);
        pos.setXYZ(i, X, h - (X * X + Z * Z) / 12742000, Z);
        C.setHex(
          h === 0
            ? 0x226885
            : h > 3100
              ? 0xe0ded8
              : h > 1300
                ? 0x997e62
                : h > 250
                  ? 0x69734a
                  : 0x858757,
        ).multiplyScalar(
          0.9 + 0.16 * Math.sin((x + X) * 0.004) * Math.sin((z + Z) * 0.003),
        );
        col.setXYZ(i, C.r, C.g, C.b);
      }
      pos.needsUpdate = col.needsUpdate = true;
      geo.computeVertexNormals();
    }
    return { x, z, contact };
  }
  return update;
}
