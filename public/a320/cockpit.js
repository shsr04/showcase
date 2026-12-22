import { cabin } from "./cabin.js";
import { overhead, lamps } from "./systems.js";
import { ewd, sd, pages, autoPage } from "./ecam.js";
import { nd, modes } from "./nd.js";
import { mcduPaint, pageKeys, charKeys } from "./mcdu.js";
import { finish, shell } from "./finish.js";
import * as T from "./vendor/three.module.js";
import { D, wrap, delta } from "./sim.js";
import { pfd } from "./pfd.js";
const degrees = (value) => String(wrap(Math.round(value))).padStart(3, "0");
export function cockpit(scene) {
  const controls = [],
    updates = [],
    steel = 0x51637a,
    dark = 0x20232b,
    white = "#e5eeee",
    green = "#66ff93",
    cyan = "#56ecff";
  function box(g, x, y, z, w, h, d, c = steel, shape) {
    let m = new T.Mesh(shape || shell(w, h, d), finish(c));
    m.castShadow = m.receiveShadow = true;
    g.add(m);
    m.position.set(x, y, z);
    return m;
  }
  function panel(g, x, y, z, w, h, paint, live = false) {
    let canvas = document.createElement("canvas");
    canvas.width = Math.round(w * 1800);
    canvas.height = Math.round(h * 1800);
    let ctx = canvas.getContext("2d"),
      map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    let m = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({ map }),
    );
    m.position.set(x, y, z);
    g.add(m);
    function draw(f) {
      ctx.setTransform(
        canvas.width / 360,
        0,
        0,
        canvas.height / ((360 * h) / w),
        0,
        0,
      );
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      let rect = (x, y, w, h, c) => {
          ctx.fillStyle = c;
          ctx.fillRect(x, y, w, h);
        },
        text = (s, x, y, size = 19, c = white) => {
          ctx.fillStyle = c;
          ctx.font = "bold " + size + "px monospace";
          ctx.fillText(s, x, y);
        };
      paint(f, text, rect, ctx);
      if (live) {
        const glaze = ctx.createLinearGradient(0, 0, 260, 340);
        glaze.addColorStop(0, "#a4d8ff28");
        glaze.addColorStop(0.54, "#e3ebff03");
        glaze.addColorStop(1, "#12213718");
        rect(0, 0, 360, (360 * h) / w, glaze);
      }
      map.needsUpdate = true;
    }
    if (live) updates.push(draw);
    else draw();
    return m;
  }
  function label(g, x, y, z, s, w = 0.065) {
    let m = panel(g, x, y, z, w, 0.014, (_, t) =>
      t(s, 180, 2.52 / w, Math.min(3.9 / w, 544 / s.length)),
    );
    m.material.transparent = true;
    m.raycast = () => {};
  }
  function control(g, x, y, z, key, type = 0) {
    if (key !== "FLAP" && key !== "SPLR")
      label(g, x, y + 0.027, z + 0.002, key);
    if (!type) box(g, x, y, z, 0.051, 0.041, 0.009, 0x15191e);
    let m = box(
      g,
      x,
      y,
      z + 0.012,
      0.042,
      0.032,
      0.024,
      type ? 0xe0ded3 : dark,
      type === 1 ? new T.CylinderGeometry(0.018, 0.021, 0.028, 24) : null,
    );
    if (type === 1) {
      m.rotation.x = Math.PI / 2;
      box(m, 0, 0.015, -0.009, 0.003, 0.002, 0.013, dark);
    } else box(m, 0, 0.006, 0.013, 0.024, 0.004, 0.002, 0xb9c4ca);
    if (type === 2) {
      m.material.color.setHex(0x28272a);
      box(m, 0, 0, -0.035, 0.023, 0.024, 0.066, dark);
      box(
        m,
        0,
        0,
        0.027,
        0.067,
        0.039,
        0.037,
        key === "THR" ? 0x252326 : 0xeeeecc,
      );
      if (key === "THR") {
        box(m, 0, 0.023, 0.045, 0.059, 0.009, 0.009, 0xb7b9b3);
        box(m, 0, -0.032, 0.014, 0.042, 0.054, 0.009, 0x444344);
      }
    }
    m.userData = { key, type };
    controls.push(m);
    updates.push((f) => {
      // Cylinders are mounted by rotating X, leaving local Y as the shaft.
      if (type === 1) {
        const step =
          key === "ALT" || key === "VS" ? 100 : key === "TILLER" ? 4 : 1;
        const value =
          key === "QNH"
            ? Math.round(f.BARO ?? 1013)
            : key === "RANGE"
              ? 4 * Math.log2(f.range / 10)
              : key === "ND MODE"
                ? 4 * modes.indexOf(f.ndMode ?? "ARC")
              : f[key];
        m.rotation.y = (-value / step) * (Math.PI / 24);
      } else if (type === 2)
{
        m.position.y =
          y +
          f[key] *
            (key === "THR"
              ? 0.0016
              : key === "SPLR"
                ? -0.09
                : key === "GEAR"
                  ? -0.05
                  : -0.032);
        // Note: the speed brake lever is pulled up to arm the ground spoilers.
        if (key === "SPLR") m.position.z = z + 0.012 + (f.ARM ? 0.014 : 0);
      }
      else
        m.children[0].material.color.setHex(
          f[key] && key !== "SPD MACH" && key !== "TRK/FPA"
            ? 0x48ff96
            : 0x505660,
        );
    });
  }
  box(scene, 0.32, -0.52, -1.12, 2.42, 0.8, 0.24);
  box(scene, 0.32, -0.075, -1.02, 2.48, 0.038, 0.45, dark);
  box(scene, 0.32, -0.166, -0.92, 2.4, 0.109, 0.15, 0x354357);
  box(scene, 0.32, 0.74, -0.32, 2.6, 0.16, 2);
  box(scene, 0.32, -1.08, -1.12, 2.42, 0.47, 0.24, 0x29323e);
  for (const x of [-0.85, 1.52])
    box(scene, x, -1.09, -0.25, 0.13, 0.5, 2, 0x29323e);
  box(scene, 0.32, -1.32, -0.25, 2.6, 0.12, 2, dark);
  for (let x of [-0.85, 0.35, 1.52]) {
    let m = box(scene, x, 0.29, -1.29, 0.087, 1.08, 0.12, 0x778698);
    m.rotation.x = 0.45;
  }
  for (let x of [-0.85, 1.52]) {
    box(scene, x, -0.49, -0.25, 0.13, 0.84, 2);
    box(scene, x, 0.32, -0.26, 0.1, 1, 0.1);
    box(scene, x, 0.32, 0.48, 0.1, 1, 0.1);
    box(scene, x, 0.65, -0.25, 0.16, 0.15, 2);
  }
  box(scene, -0.62, -0.61, -0.27, 0.36, 0.15, 0.78);
  for (let x of [-0.61, 1.39]) {
    box(scene, x, -0.397, -0.963, 0.19, 0.337, 0.036, 0x40516a);
    for (let i = 0; i < 3; i++) {
      let y = -0.29 - i * 0.1;
      label(
        scene,
        x,
        y + 0.035,
        -0.937,
        ["SPKR   ECAM", "PFD    ND", "FLOOD   PANEL"][i],
        0.118,
      );
      for (let j of [-1, 1]) {
        let knob = box(
          scene,
          x + j * 0.045,
          y,
          -0.929,
          0,
          0,
          0,
          0xbbbdbb,
          new T.CylinderGeometry(0.019, 0.024, 0.031, 20),
        );
        knob.rotation.x = Math.PI / 2;
        const key = ["VOL", "ECAM", "PFD", "ND", "FLOOD", "PANEL"][
          2 * i + (j > 0 ? 1 : 0)
        ];
        knob.userData = { key, type: 1 };
        controls.push(knob);
        updates.push((f) => (knob.rotation.y = 2.3 - f[key] * 0.046));
        box(knob, 0, 0.017, -0.009, 0.004, 0.002, 0.015, dark);
      }
    }
  }
  for (let x of [-0.5, 0.15, 0.61, 1.29])
    for (let y of [-0.255, -0.53]) {
      let screw = box(
        scene,
        x,
        y,
        -0.994,
        0,
        0,
        0,
        0x9ba0a3,
        new T.CylinderGeometry(0.006, 0.006, 0.007, 12),
      );
      screw.rotation.x = Math.PI / 2;
      box(screw, 0, 0.004, 0, 0.009, 0.001, 0.001, dark);
    }
  for (const x of [-0.34, -0.017, 0.78, 1.103]) {
    box(scene, x, -0.59, -0.98, 0.31, 0.069, 0.061, 0x333e50);
    for (let i = 0; i < 16; i++)
      box(
        scene,
        x + (i - 7.5) * 0.016,
        -0.59,
        -0.948,
        0.008,
        0.037,
        0.005,
        0x13181c,
      );
  }
  for (const x of [-0.7, -0.13, 0.85, 1.4]) {
    box(scene, x, -0.164, -0.844, 0.002, 0.094, 0.003, 0x17202b);
    for (const y of [-0.126, -0.204]) {
      let m = box(
        scene,
        x + 0.01,
        y,
        -0.843,
        0,
        0,
        0,
        0x929397,
        new T.CylinderGeometry(0.004, 0.004, 0.004, 12),
      );
      m.rotation.x = Math.PI / 2;
      box(m, 0, 0.002, 0, 0.006, 0.001, 0.001, dark);
    }
  }
  let joy = box(scene, -0.55, -0.37, -0.35, 0.043, 0.19, 0.06, dark);
  box(joy, 0, 0.08, 0, 0.065, 0.09, 0.078, dark);
  const joy2 = box(scene, 1.25, -0.37, -0.35, 0.043, 0.19, 0.06, dark);
  box(joy2, 0, 0.08, 0, 0.065, 0.09, 0.078, dark);
  const disc = box(joy, 0.025, 0.115, 0.04, 0.02, 0.02, 0.02, 0xff3422);
  disc.userData = { key: "AP DISC" };
  controls.push(disc);
  function screen(x, y, kind, bus) {
    box(scene, x, y, -0.974, 0.31, 0.31, 0.058, dark);
    for (let side of [-1, 1])
      for (let end of [-1, 1]) {
        let bolt = box(
          scene,
          x + side * 0.145,
          y + end * 0.145,
          -0.944,
          0,
          0,
          0,
          0x767778,
          new T.CylinderGeometry(0.004, 0.004, 0.004, 12),
        );
        bolt.rotation.x = Math.PI / 2;
        box(bolt, 0, 0.002, 0, 0.005, 0.001, 0.001, dark);
      }
    const display = panel(
      scene,
      x,
      y,
      -0.943,
      0.28,
      0.28,
      (f, t, r, c) => {
        r(0, 0, 360, 360, "#061015");
        if (kind === 0) pfd(f, t, r, c);
        else if (kind === 1) nd(f, t, r, c);
        else if (kind === 2) ewd(f, t, r, c);
        else sd(f, t, r, c);
      },
      true,
    );
    updates.push((f) =>
      display.material.color.setScalar(
        f.sys[bus] ? f[["PFD", "ND", "ECAM", "ECAM"][kind]] / 85 : 0,
      ),
    );
  }
  [-0.34, -0.017, 0.38, 0.78, 1.103].forEach((x, i) =>
    screen(x, -0.39, [0, 1, 2, 1, 0][i], i < 3 ? "acEss" : "ac2"),
  );
  screen(0.38, -0.706, 3, "ac2");
  // Flight control unit: four windows with push-pull knobs.
  const lcd = "#ffba61",
    signed = (v, text) => (v < 0 ? "-" : "+") + text;
  for (const [k, x, read] of [
    [
      "SPD",
      -0.02,
      (f) => [
        f["SPD MACH"] ? "MACH" : "SPD",
        "",
        f["SPD MAN"]
          ? "---"
          : f["SPD MACH"]
            ? f.MACH.toFixed(2).slice(1)
            : String(f.SPD).padStart(3, "0"),
        f["SPD MAN"],
      ],
    ],
    [
      "HDG",
      0.16,
      (f) => [f.TRK ? "TRK" : "HDG", "LAT", f.NAV ? "---" : degrees(f.HDG), f.NAV],
    ],
    [
      "ALT",
      0.54,
      (f) => ["ALT", "LVL/CH", String(f.ALT).padStart(5, "0"), f.ALTMAN],
    ],
    [
      "VS",
      0.72,
      (f) => [
        f.TRK ? "FPA" : "V/S",
        "",
        f.VMODE !== "VS"
          ? "-----"
          : f.TRK
            ? signed(f.FPA, Math.abs(f.FPA).toFixed(1))
            : signed(f.VS, String(Math.abs(f.VS)).padStart(4, "0")),
        false,
      ],
    ],
  ]) {
    panel(
      scene,
      x,
      -0.139,
      -0.838,
      0.115,
      0.031,
      (f, t, r, c) => {
        r(0, 0, 360, 100, "#111517");
        const [left, right, value, dot] = read(f);
        t(left, 52, 16, 22, lcd);
        if (right) t(right, 250, 16, 22, lcd);
        t(value, 165, 63, 54, lcd);
        if (dot) {
          c.beginPath();
          c.arc(328, 63, 13, 0, 7);
          c.fillStyle = lcd;
          c.fill();
        }
      },
      true,
    );
    control(scene, x, -0.194, -0.84, k, 1);
  }
  control(scene, -0.095, -0.19, -0.84, "SPD MACH");
  control(scene, 0.25, -0.145, -0.84, "TRK/FPA");
  control(scene, 0.25, -0.197, -0.84, "LOC");
  control(scene, 0.315, -0.145, -0.84, "AP1");
  control(scene, 0.385, -0.145, -0.84, "AP2");
  control(scene, 0.35, -0.197, -0.84, "A/THR");
  control(scene, 0.63, -0.19, -0.84, "EXPED");
  control(scene, 0.805, -0.19, -0.84, "APPR");
  // EFIS control panels: baro setting, FD, LS and ND range on both sides.
  for (const x of [-0.42, 1.12]) {
    panel(
      scene,
      x - 0.16,
      -0.137,
      -0.838,
      0.07,
      0.026,
      (f, t, r) => {
        r(0, 0, 360, 140, "#111517");
        t(f.STD ? "Std" : Math.round(f.BARO ?? 1013), 180, 70, 92, lcd);
      },
      true,
    );
    control(scene, x - 0.16, -0.194, -0.84, "QNH", 1);
    control(scene, x - 0.07, -0.19, -0.84, "FD");
    control(scene, x - 0.005, -0.19, -0.84, "LS");
    control(scene, x + 0.08, -0.194, -0.84, "RANGE", 1);
    control(scene, x + 0.16, -0.194, -0.84, "ND MODE", 1);
  }
  // Centre panel: gear lever with position lights, autobrake.
  for (let [i, k] of ["LO", "MED", "MAX"].entries())
    control(scene, 0.6 + i * 0.06, -0.72, -0.995, "ABRK " + k);
  box(scene, 0.66, -0.845, -0.995, 0.02, 0.1, 0.009, dark);
  control(scene, 0.66, -0.81, -0.995, "GEAR", 2);
  for (let i = 0; i < 3; i++) {
    const lamp = box(scene, 0.625 + i * 0.035, -0.655, -0.995, 0.024, 0.018, 0.008, 0x101010);
    updates.push((f) =>
      lamp.material.color.setHex(
        f.gearPos > 0.99 ? 0x30ff60 : f.gearPos > 0.01 ? 0xff3020 : 0x101010,
      ),
    );
  }
  // Rudder pedals in the footwell. The plate is dragged, the top bar is
  // the toe brake.
  const pedals = [-1, 1].map((sign) => {
    const plate = box(scene, -0.18 + sign * 0.1, -1.12, -0.9, 0.11, 0.15, 0.03, 0x2c3038);
    plate.rotation.x = -0.5;
    plate.userData = { key: "RUD", type: 3, sign };
    const toe = box(plate, 0, 0.085, 0.012, 0.11, 0.03, 0.035, 0x8a8f96);
    toe.userData = { key: "BRK" };
    controls.push(plate, toe);
    box(scene, -0.18 + sign * 0.1, -1.2, -0.96, 0.02, 0.12, 0.2, dark);
    return { plate, toe, sign };
  });
  label(scene, -0.18, -1.0, -0.99, "RUDDER   BRAKE ON TOP", 0.24);
  // Nose wheel steering tiller on the side console.
  box(scene, -0.66, -0.525, -0.58, 0.09, 0.02, 0.09, dark);
  control(scene, -0.66, -0.5, -0.58, "TILLER", 1);
  controls.at(-1).rotation.x = 0;
  let pedestal = new T.Group();
  scene.add(pedestal);
  pedestal.position.set(0.35, -0.88, -0.425);
  pedestal.rotation.x = -1.38;
  box(pedestal, 0, 0, -0.17, 0.54, 1.02, 0.34);
  // Note: both MCDUs show the same flight management computer.
  const key = (g, x, y, w, h, id, text, colour = 0x424c59) => {
    const m = box(g, x, y, 0.028, w, h, 0.012, colour);
    m.userData = { key: id };
    controls.push(m);
    if (text) label(m, 0, 0, 0.007, text, w * 0.92);
    return m;
  };
  for (let x of [-0.133, 0.133]) {
    box(pedestal, x, 0.267, 0.01, 0.245, 0.37, 0.025, dark);
    panel(pedestal, x, 0.336, 0.026, 0.2, 0.17, mcduPaint, true);
    for (let i = 0; i < 6; i++)
      for (const side of [-1, 1])
        key(
          pedestal,
          x + side * 0.111,
          0.421 - (2.5 + 2 * i) * (0.17 / 14),
          0.016,
          0.01,
          "KEY " + (side < 0 ? "L" : "R") + (i + 1),
          "",
          0x6a7480,
        );
    pageKeys.forEach((id, i) =>
      key(
        pedestal,
        x + ((i % 6) - 2.5) * 0.037,
        0.236 - Math.floor(i / 6) * 0.0195,
        0.034,
        0.016,
        "KEY " + id,
        id,
        0x2f3944,
      ),
    );
    charKeys.forEach((ch, i) =>
      key(
        pedestal,
        x + ((i % 8) - 3.5) * 0.028,
        0.197 - Math.floor(i / 8) * 0.0195,
        0.024,
        0.016,
        "KEY " + ch,
        ch,
      ),
    );
  }
  // ECAM control panel: system page keys light while their page is selected.
  ["T.O CFG", ...pages.slice(0, 6), "CLR", "ALL", ...pages.slice(6), "RCL"].forEach(
    (id, i) => {
      const m = key(
        pedestal,
        ((i % 8) - 3.5) * 0.062,
        0.064 - Math.floor(i / 8) * 0.021,
        0.056,
        0.017,
        "ECP " + id,
        id,
        0x2f3944,
      );
      updates.push((f) =>
        m.material.color.setHex(f.sdPage === id ? 0x2f8f58 : 0x2f3944),
      );
    },
  );
  for (let side of [-1, 1]) {
    let wheel = box(
      pedestal,
      side * 0.098,
      -0.105,
      0,
      0,
      0,
      0,
      0x16181d,
      new T.CylinderGeometry(0.113, 0.113, 0.025, 40),
    );
    wheel.rotation.z = Math.PI / 2;
    for (let i = 0; i < 5; i++) {
      let ang = i * 0.59 - 1.18;
      let stripe = box(
        pedestal,
        side * 0.098,
        -0.105 + 0.113 * Math.sin(ang),
        0.113 * Math.cos(ang),
        0.026,
        0.018,
        0.003,
        0xeae5d6,
      );
      stripe.rotation.x = -ang;
    }
    box(pedestal, side * 0.186, -0.094, 0.005, 0.126, 0.26, 0.009, 0x384554);
  }
  for (let [k, p] of [
    ["REV", -20],
    ["IDLE", 0],
    ["CL", 55],
    ["FLX", 80],
    ["TOGA", 100],
  ])
    label(pedestal, 0, -0.18 + p * 0.0016, 0.022, k, 0.039);
  for (let i = 0; i < 5; i++)
    label(
      pedestal,
      0.216,
      -0.058 - i * 0.032,
      0.018,
      ["0", "1", "2", "3", "FULL"][i],
      0.031,
    );
  for (let [i, k] of ["ENG 1", "IGN/START", "ENG 2"].entries()) {
    let x = (i - 1) * 0.112;
    label(pedestal, x, -0.302, 0.011, k, 0.095);
    const base = box(pedestal, x, -0.36, 0.015, 0.073, 0.084, 0.026, dark);
    base.userData = { key: k };
    const lever = box(
      pedestal,
      x,
      -0.36,
      0.044,
      0.024,
      0.054,
      0.046,
      i === 1 ? 0xd4d3c9 : 0x353639,
    );
    lever.userData = { key: k };
    controls.push(lever);
    const lamp = box(lever, 0, 0.015, 0.024, 0.017, 0.007, 0.002, white);
    label(pedestal, x, -0.421, 0.01, i === 1 ? "NORM" : "OFF", 0.063);
    updates.push((f) => {
      if (i === 1) lever.rotation.z = f[k] ? -0.78 : 0;
      else lever.position.y = f[k] ? -0.344 : -0.376;
      lamp.material.color.setHex(
        f[k]
          ? i === 1 || f.engines[i / 2].running
            ? 0x5dff9b
            : 0xffa020
          : 0x636363,
      );
    });
  }
  for (let x of [-0.04, 0.04]) {
    box(pedestal, x, -0.1, 0.01, 0.02, 0.22, 0.02, dark);
    control(pedestal, x, -0.18, 0.065, "THR", 2);
    controls.at(-1).userData.alias = "REV";
  }
  box(pedestal, 0.17, -0.122, 0.016, 0.018, 0.17, 0.009, dark);
  label(pedestal, 0.18, 0.012, 0.02, "FLAPS", 0.11);
  control(pedestal, 0.17, -0.058, 0.04, "FLAP", 2);
  // Speed brake lever: aft to extend, click to arm the ground spoilers.
  box(pedestal, -0.17, -0.1, 0.016, 0.018, 0.15, 0.009, dark);
  label(pedestal, -0.18, 0.012, 0.02, "SPEED BRAKE", 0.11);
  control(pedestal, -0.17, -0.058, 0.04, "SPLR", 2);
  controls.at(-1).userData.alias = "ARM";
  for (let [i, k] of ["RET", "1/2", "FULL"].entries())
    label(pedestal, -0.225, -0.058 - i * 0.045, 0.018, k, 0.035);
  // Parking brake handle, turned to set.
  label(pedestal, -0.19, -0.212, 0.012, "PARK BRK", 0.09);
  const park = box(pedestal, -0.19, -0.255, 0.03, 0.075, 0.022, 0.034, 0xe0ded3);
  park.userData = { key: "PARK" };
  controls.push(park);
  updates.push((f) => (park.rotation.z = f.PARK ? -Math.PI / 2 : 0));
  // Rudder trim: selector, reset and position readout.
  control(pedestal, 0.15, -0.25, 0.02, "RUD TRIM", 1);
  control(pedestal, 0.228, -0.285, 0.02, "RUD RESET");
  panel(
    pedestal,
    0.228,
    -0.215,
    0.016,
    0.07,
    0.03,
    (f, t, r) => {
      r(0, 0, 360, 160, "#0a0d08");
      const v = f["RUD TRIM"] ?? 0;
      t((v < 0 ? "L " : v > 0 ? "R " : "  ") + Math.abs(v).toFixed(1), 180, 80, 100, "#ffba61");
    },
    true,
  );
  let roof = new T.Group();
  scene.add(roof);
  roof.position.set(0.31, 0.59, -0.44);
  roof.rotation.x = 1.34;
  box(roof, 0, 0, -0.04, 0.86, 0.92, 0.08);
  // Overhead panel in the real arrangement. Buttons are dark when normal.
  const seen = new Set();
  for (const [group, id, text, x, row, kind] of overhead) {
    const y = 0.4 - row * 0.078,
      key = group + " " + id,
      title = seen.has(group + row) ? "" : group;
    seen.add(group + row);
    const tag = panel(roof, x, y + 0.031, 0.004, 0.064, 0.024, (_, t) => {
      if (title) t(title, 180, 32, Math.min(46, 560 / title.length), "#9fd4ff");
      t(text, 180, 98, Math.min(54, 560 / text.length));
    });
    tag.material.transparent = true;
    tag.raycast = () => {};
    if (kind === "sw") {
      const base = box(roof, x, y, 0.004, 0.03, 0.03, 0.008, 0x15191e);
      const lever = box(base, 0, 0, 0.016, 0.009, 0.009, 0.032, 0xd8d6cc);
      base.userData = lever.userData = { key };
      controls.push(base, lever);
      updates.push((f) => (lever.rotation.x = f[key] ? -0.5 : 0.5));
      continue;
    }
    const m = box(roof, x, y, 0.012, 0.046, 0.034, 0.022, 0x15191e);
    const bars = [0.007, -0.007].map((dy) =>
      box(m, 0, dy, 0.0115, 0.036, 0.01, 0.002, 0x101214),
    );
    m.userData = { key };
    controls.push(m);
    updates.push((f) =>
      lamps(f, group, id, kind).forEach((c, n) =>
        bars[n].material.color.setHex(c || 0x101214),
      ),
    );
  }
  cabin(scene, box, label);
  const legends = [];
  scene.traverse((m) => {
    if (m.material?.transparent) legends.push(m.material);
  });
  return {
    controls,
    draw(f, x, y) {
      joy.rotation.z = joy2.rotation.z = -x * 0.32;
      joy.rotation.x = joy2.rotation.x = y * 0.32;
      // Note: on the ground the stick roll axis also works the pedals.
      const push = Math.max(-1, Math.min(1, f.RUD / 100 + (f.ground ? x : 0)));
      for (const p of pedals) {
        p.plate.position.z = -0.9 - p.sign * push * 0.05;
        p.toe.rotation.x = f.BRK ? -0.45 : 0;
      }
      for (const m of legends)
        m.color.setScalar(0.32 + (f["SIGNS PANEL"] ? 0.68 : 0));
      updates.forEach((fn) => fn(f));
    },
  };
}
