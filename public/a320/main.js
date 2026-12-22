import { checklist } from "./checklist.js";
import * as T from "./vendor/three.module.js";
import {
  D,
  clamp,
  step,
  init,
  runway,
  selectLateral,
  speedTarget,
} from "./sim.js";
import { world } from "./world.js";
import { cockpit } from "./cockpit.js";
import { mcduKey } from "./mcdu.js";
import { pages, autoPage } from "./ecam.js";
import { modes } from "./nd.js";
const $ = (id) => document.getElementById(id);
const response = await fetch(new URL("./ports.json", import.meta.url));
if (!response.ok)
  throw new Error(
    "Airport data failed to load (HTTP " + response.status + ").",
  );
const ports = await response.json();
$("ports").innerHTML = Object.entries(ports)
  .map(([k, p]) => '<option value="' + k + '">' + p[0] + "</option>")
  .join("");
const canvas = document.createElement("canvas");
const context =
  canvas.getContext("webgl2", { antialias: true }) ||
  canvas.getContext("webgl2", {
    antialias: false,
    powerPreference: "low-power",
  });
if (!context)
  throw new Error(
    "WebGL 2 is unavailable. Enable graphics acceleration or try a WebGL 2 browser.",
  );
const r = new T.WebGLRenderer({ canvas, context }),
  sky = new T.Scene(),
  deck = new T.Scene(),
  cam = new T.PerspectiveCamera(60, 1, 0.01, 5),
  eye = new T.PerspectiveCamera(60, 1, 1, 90000);
document.body.append(canvas);
r.autoClear = false;
function resize() {
  r.setPixelRatio(
    Math.min(
      1.5,
      devicePixelRatio,
      Math.sqrt(2073600 / Math.max(1, innerWidth * innerHeight)),
    ),
  );
  r.setSize(innerWidth, innerHeight);
  for (let c of [cam, eye]) {
    c.aspect = innerWidth / innerHeight;
    c.fov = cam.fov;
    c.updateProjectionMatrix();
  }
}
onresize = resize;
resize();
// Note: one map position per airport, taken from its first runway.
const airports = Object.entries(ports).map(([code, p]) => [
  code,
  p[2][0][2],
  p[2][0][3],
]);
const terrain = world(sky, ports),
  pit = cockpit(deck),
  sun = new T.DirectionalLight(0xffeed8, 2),
  ambient = new T.HemisphereLight(0xffffff, 0x8995be, 1.35);
sky.add(sun, ambient);
sun.position.set(-1, 1, 0.4);
const taxiLight = new T.SpotLight(0xffedcc, 0, 500, 0.4, 0.6, 1);
sky.add(taxiLight, taxiLight.target);
const fill = ambient.clone(),
  keyLight = sun.clone();
deck.add(fill, keyLight);
keyLight.position.set(-0.7, 0.5, 0.75);
r.shadowMap.enabled = true;
keyLight.castShadow = true;
keyLight.shadow.autoUpdate = false;
keyLight.shadow.needsUpdate = true;
Object.assign(keyLight.shadow.camera, {
  left: -1.6,
  right: 1.6,
  top: 1.6,
  bottom: -1.6,
  near: 0.01,
  far: 5,
});
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.normalBias = 0.001;
keyLight.shadow.bias = -0.0002;
let dome = new T.Mesh(
  new T.SphereGeometry(80000, 48, 32),
  new T.ShaderMaterial({
    side: T.BackSide,
    uniforms: {
      coverage: { value: 0 },
      offset: { value: new T.Vector2() },
      low: { value: new T.Color() },
      high: { value: new T.Color() },
    },
    vertexShader:
      "varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
    fragmentShader: `varying vec3 v;uniform vec3 high,low;
uniform float coverage;
uniform vec2 offset;
float hash(vec2 p){return fract(sin(dot(p,vec2(12.71,31.7)))*43758.54);}
float noise(vec2 p){
 vec2 a=floor(p),u=fract(p);u=u*u*(3.-2.*u);
 return mix(mix(hash(a),hash(a+vec2(1,0)),u.x),mix(hash(a+vec2(0,1)),hash(a+1.),u.x),u.y);
}
void main(){vec3 d=normalize(v);vec2 p=d.xz/max(.01,d.y)*2.+offset;
 float v=0.,amp=.51;
 for(int i=0;i<6;i++){v+=amp*noise(p);p=p*2.08+17.;amp*=.5;}
 vec3 sky=mix(low,high,sqrt(max(0.,d.y)))+vec3(1.,.8,.5)*pow(max(0.,dot(d,normalize(vec3(-.4,.25,-1.)))),600.);
 gl_FragColor=vec4(mix(sky,low*(.67+v*.63-coverage*.72),smoothstep(.59-coverage,.75-coverage,v)*smoothstep(.01,.19,d.y)),1.);\n#include <colorspace_fragment>\n}`,
  }),
);
sky.add(dome);
const rain = document.createElement("canvas");
Object.assign(rain.style, {
  position: "fixed",
  inset: "0",
  width: "100%",
  height: "100%",
  pointerEvents: "none",
});
rain.width = 1400;
rain.height = 800;
document.body.append(rain);
const drops = rain.getContext("2d");
function rainfall(now) {
  drops.clearRect(0, 0, 1400, 800);
  drops.strokeStyle = "#e7f6ff70";
  for (let i = 0; i < 350; i++) {
    let x = (i * 751) % 1400,
      y = (i * 93 + now * 0.36) % 312;
    drops.beginPath();
    drops.moveTo(x, y);
    drops.lineTo(x - 3, y + 10);
    drops.stroke();
  }
}
let notice = "",
  until = 0;
let f,
  yaw = 0,
  pitch = -0.176,
  x = 0,
  y = 0,
  mode = 0,
  drag,
  speed = 1,
  pause = true,
  wind = 0,
  audio,
  engineFilter,
  clickBuffer,
  gain;
function enableAudio() {
  if (audio || !window.AudioContext) return;
  audio = new AudioContext();
  function noise(seconds, decay) {
    const buffer = audio.createBuffer(
      1,
      Math.floor(audio.sampleRate * seconds),
      audio.sampleRate,
    );
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++)
      samples[i] =
        (Math.random() * 2 - 1) * Math.exp((-decay * i) / samples.length);
    return buffer;
  }
  clickBuffer = noise(0.028, 7);
  const engine = audio.createBufferSource();
  engine.buffer = noise(2, 0);
  engine.loop = true;
  engineFilter = audio.createBiquadFilter();
  engineFilter.frequency.value = 80;
  gain = audio.createGain();
  gain.gain.value = 0;
  engine.connect(engineFilter).connect(gain).connect(audio.destination);
  engine.start();
}
function sound() {
  if (!audio || !f.VOL) return;
  const click = audio.createBufferSource(),
    level = audio.createGain();
  click.buffer = clickBuffer;
  level.gain.value = (0.022 * f.VOL) / 100;
  click.connect(level).connect(audio.destination);
  click.start();
  navigator.vibrate?.(8);
}
document.addEventListener("pointerdown", enableAudio, { once: true });
function view(a = 0, b = -0.176, fov = 60) {
  yaw = a;
  pitch = b;
  cam.fov = fov;
  resize();
}
let quickLook = false,
  preset = [false, false];
let leaving = false;
// Note: a failed lock request leaves the unlocked mouse working as before.
function lock() {
  if (document.pointerLockElement !== canvas)
    canvas.requestPointerLock?.()?.catch?.(() => {});
}
function unlock() {
  if (document.pointerLockElement) {
    leaving = true;
    document.exitPointerLock();
  }
}
document.addEventListener("pointerlockchange", () => {
  // Note: the browser ends the lock on Esc, which pauses like Esc elsewhere.
  if (!document.pointerLockElement && !leaving && (mode === 2 || quickLook))
    setPause(true);
  if (!document.pointerLockElement) leaving = false;
});
function zoom(step) {
  cam.fov = clamp(cam.fov + step * 4, 22, 82);
  eye.fov = cam.fov;
  eye.updateProjectionMatrix();
  cam.updateProjectionMatrix();
}
function setPause(v) {
  pause = v;
  $("paused").hidden = !v;
  $("pause").textContent = v ? "Resume · Esc" : "Pause · Esc";
  $("pause").classList.toggle("on", v);
  if (v) manual(0);
}
function manual(v) {
  quickLook = false;
  mode = v;
  if (v === 2) lock();
  else unlock();
  drag = null;
  $("stick").textContent = (mode ? "YOKE" : "STATIC") + " · M";
  x = y = 0;
  $("stick").classList.toggle("on", !!v);
  if (v === 2) {
    f.AP1 = f.AP2 = false;
    speed = 1;
  }
}
function menu(v) {
  setPause(v);
  $("setup").hidden = !v;
  $("menu").classList.toggle("on", v);
  if (v) $("card").hidden = true;
}
$("pause").onclick = $("paused").onclick = () =>
  pause ? menu(false) : setPause(true);
function reset(app, cold = false) {
  let a = $("origin").value.toUpperCase(),
    b = $("dest").value.toUpperCase();
  if (!ports[a] || !ports[b] || a === b) {
    $("info").textContent = "Choose two different listed airports";
    return;
  }
  preset = [app, cold];
  $("card").hidden = true;
  $("phase").selectedIndex = app ? 6 : cold ? 0 : 4;
  until = 0;
  f = {
    ...init(ports[a], ports[b], app, cold),
    from: a,
    to: b,
    origin: { ...runway(ports[a]), elev: ports[a][1] },
    airports,
  };
  for (let k of ["BRK", "REV", "SPLR", "NAV", "AP1", "AP2", "APPR", "LOC"])
    f[k] = false;
  let l = $("light").selectedIndex,
    w = $("weather").selectedIndex;
  sky.fog = new T.FogExp2(
    [0xdaf0ff, 0xffbb88, 0x192138][l],
    w === 2 ? 0.00018 : 0.000035,
  );
  dome.material.uniforms.low.value.copy(sky.fog.color);
  dome.material.uniforms.high.value.setHex([0x136bba, 0x49517c, 0x020614][l]);
  sun.intensity = [2, 1.1, 0.04][l];
  ambient.intensity = [1.35, 0.85, 0.14][l];
  fill.intensity = ambient.intensity;
  keyLight.intensity = sun.intensity;
  dome.material.uniforms.coverage.value = [0, 0.18, 0.44][w];
  rain.hidden = w !== 2;
  const setting = (id) =>
    clamp(Number($(id).value), Number($(id).min), Number($(id).max));
  wind = {
    knots: setting("windSpeed"),
    from: setting("direction"),
    gust: setting("gust"),
    qnh: setting("qnh"),
    // Note: rain lowers tyre friction on the runway.
    wet: w === 2,
  };
  $("info").textContent =
    ports[a][0] + " → " + ports[b][0] + " · RWY " + f.target.id;
  manual(0);
  view();
  menu(false);
  speed = 1;
}
$("weather").onchange = () => {
  const preset = $("weather").selectedIndex;
  $("windSpeed").value = [0, 10, 17][preset];
  $("gust").value = [0, 4, 9][preset];
  $("qnh").value = [1013.25, 1008, 998][preset];
};
$("aft").onclick = () => {
  manual(0);
  view(Math.PI, 0);
};
$("cold").onclick = () => {
  reset(false, true);
  if (!pause) $("deck").click();
};
$("start").onclick = () => reset(false);
$("final").onclick = () => reset(true);
$("menu").onclick = () => menu($("setup").hidden);
$("stick").onclick = () => {
  menu(false);
  if (!quickLook) manual(mode ? 0 : 2);
};
$("front").onclick = () => {
  manual(0);
  view();
};
$("deck").onclick = () => {
  manual(0);
  view(-0.76, -1.04, 68);
};
$("topview").onclick = () => {
  manual(0);
  view(-0.54, 0.9);
};
$("rate").onclick = () => {
  if (f.agl > 900 && f.dist > 25 && mode !== 2 && (f.AP1 || f.AP2))
    speed = speed === 1 ? 4 : speed === 4 ? 16 : 1;
  else notify("Cruise speed requires AP1, 900 m clearance and 25 NM remaining");
};
reset(false);
menu(true);
function locate(key) {
  const target =
    pit.controls.find((m) => m.userData.key === key) ||
    pit.controls.find((m) => m.userData.alias === key);
  if (!target) return;
  manual(0);
  const p = target.getWorldPosition(new T.Vector3());
  yaw = Math.atan2(-p.x, -p.z);
  pitch = Math.atan2(p.y, Math.hypot(p.x, p.z));
  cam.fov = key === "FLAP" ? 32 : 44;
  resize();
  cam.rotation.set(pitch, yaw, 0, "YXZ");
  cam.updateMatrixWorld();
  if (innerWidth < 790) $("card").hidden = true;
}
$("flaps").onclick = () => {
  menu(false);
  locate("FLAP");
};
function drawChecks() {
  if ($("card").hidden) return;
  const rows = checklist(f)[$("phase").value];
  rows.forEach(([title, key, value, ok], i) => {
    let el = $("items").children[i];
    if (!el) {
      el = document.createElement("button");
      el.append(document.createElement("span"), document.createElement("b"));
      $("items").append(el);
    }
    el.onclick = () => locate(key);
    el.firstChild.textContent = title;
    el.lastChild.textContent = value;
    el.lastChild.className = ok ? "ok" : "";
  });
  while ($("items").children.length > rows.length)
    $("items").lastChild.remove();
}
for (const phase of Object.keys(checklist(f)))
  $("phase").add(new Option(phase, phase));
$("checks").onclick = () => {
  menu(false);
  $("card").hidden = !$("card").hidden;
  drawChecks();
};
$("close").onclick = () => ($("card").hidden = true);
$("phase").onchange = () => {
  drawChecks();
  $("phase").blur();
};
for (const [id, direction] of [
  ["prev", -1],
  ["next", 1],
])
  $(id).onclick = () => {
    const sel = $("phase");
    sel.selectedIndex =
      (sel.selectedIndex + direction + sel.length) % sel.length;
    drawChecks();
  };
$("retry").onclick = () => {
  $("impact").close();
  reset(...preset);
};
$("newFlight").onclick = () => {
  $("impact").close();
  menu(true);
};
$("impact").oncancel = (e) => e.preventDefault();

$("phase").selectedIndex = 4;
const ray = new T.Raycaster();
function hit(e) {
  ray.setFromCamera(
    {
      x: (e.clientX / innerWidth) * 2 - 1,
      y: 1 - (e.clientY / innerHeight) * 2,
    },
    cam,
  );
  let obj = ray.intersectObjects(deck.children, true)[0]?.object;
  while (obj && !obj.userData.key) obj = obj.parent;
  return obj;
}
function notify(msg) {
  notice = msg;
  until = performance.now() + 2600;
}
function change(m, n) {
  let k = m.userData.key,
    v = f[k];
  if (k === "HDG") selectLateral(f, "HDG", n);
  else if (k === "SPD" && f["SPD MACH"])
    f.MACH = clamp(Math.round(f.MACH * 100 + n) / 100, 0.1, 0.82);
  else if (k === "VS" && f.TRK)
    f.FPA = clamp(Math.round(f.FPA * 10 + n) / 10, -9.9, 9.9);
  else if (k === "VS") f.VS = clamp(v + n * 100, -6000, 6000);
  else if (k === "QNH") f.BARO = clamp(Math.round(f.BARO) + n, 745, 1100);
  else if (k === "ND MODE") {
    const now = modes.indexOf(f.ndMode ?? "ARC");
    f.ndMode = modes[clamp(now + Math.sign(n), 0, modes.length - 1)];
  } else if (k === "RANGE") {
    const steps = [10, 20, 40, 80, 160, 320];
    f.range = steps[clamp(steps.indexOf(f.range) + Math.sign(n), 0, 5)];
  }
  // Note: pushing the right pedal is positive, each pedal drags its own way.
  else if (k === "RUD") f.RUD = clamp(v + n * 5 * m.userData.sign, -100, 100);
  else if (k === "RUD TRIM") f[k] = clamp(v + n, -20, 20);
  else if (k === "TILLER") f[k] = clamp(v + n * 4, -100, 100);
  else if (k === "SPLR") f.SPLR = clamp(+v - n * 0.5, 0, 1);
  else if (k === "GEAR") {
    if (n < 0 !== f.GEAR) press("GEAR");
    return;
  }
  // Note: reverse range exists on the ground only.
  else if (k === "THR") f.THR = clamp(v + n * 5, f.ground ? -20 : 0, 100);
  else
    f[k] = clamp(
      v + n * ({ SPD: 1, ALT: 100, VS: 100, FLAP: 1 }[k] ?? 5),
      0,
      { SPD: 345, ALT: 39000, VS: 4500, FLAP: 4 }[k] ?? 100,
    );
  keyLight.shadow.needsUpdate = true;
  if (f[k] !== v) sound();
}
canvas.oncontextmenu = (e) => e.preventDefault();
const knobs = ["SPD", "HDG", "ALT", "VS", "QNH"];
onkeydown = (e) => {
  if (f.crash) return;
  if (e.code === "Escape") {
    e.preventDefault();
    e.target.blur?.();
    if (pause) menu(false);
    else setPause(true);
    return;
  }
  if (
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    e.target.matches("input,select,textarea")
  )
    return;
  if (e.code === "Space" && !pause) {
    e.preventDefault();
    if (!e.repeat && !drag) {
      quickLook = true;
      lock();
      $("stick").textContent = "VIEW · release Space";
    }
    return;
  }
  if (e.code === "KeyM" && !e.repeat && !quickLook) $("stick").click();
  if (["+", "=", "-", "_"].includes(e.key)) {
    e.preventDefault();
    zoom(e.key === "-" || e.key === "_" ? 1 : -1);
  }
};
onkeyup = (e) => {
  if (e.code === "Space" && quickLook) {
    e.preventDefault();
    quickLook = false;
    if (mode !== 2) unlock();
    $("stick").textContent = (mode ? "YOKE" : "STATIC") + " · M";
  }
};
canvas.ondblclick = (e) => {
  if (!mode && !quickLook && !hit(e)) view();
};
/** FCU and EFIS buttons and knob pushes. Returns true when handled. */
function fcu(k) {
  const fpm = Math.round((f.vs * 196.85) / 100) * 100;
  if (k === "SPD PUSH") f["SPD MAN"] = true;
  else if (k === "SPD PULL") {
    if (f["SPD MAN"]) {
      f.SPD = Math.round(f.ias);
      f.MACH = Math.round(f.mach * 100) / 100;
    }
    f["SPD MAN"] = false;
  } else if (k === "SPD MACH") {
    const target = speedTarget(f);
    f[k] = !f[k];
    f.SPD = clamp(Math.round(target), 100, 345);
    f.MACH = Math.round((f.mach * target * 100) / Math.max(1, f.ias)) / 100;
  } else if (k === "HDG PUSH") selectLateral(f, "NAV");
  else if (k === "HDG PULL") selectLateral(f, "HDG");
  else if (k === "ALT PUSH" || k === "ALT PULL") {
    f.VMODE = "OP";
    f.ALTMAN = k === "ALT PUSH";
    f.altLatch = null;
  } else if (k === "VS PUSH" || k === "VS PULL") {
    // Note: push levels off, pull takes the present vertical speed.
    const pull = k === "VS PULL";
    f.VMODE = "VS";
    f.VS = pull ? clamp(fpm, -6000, 6000) : 0;
    f.FPA = pull
      ? Math.round((Math.atan2(f.vs, Math.max(1, f.gs)) / D) * 10) / 10
      : 0;
    f.altLatch = f.EXPED = null;
  } else if (k === "QNH PUSH") f.STD = false;
  else if (k === "QNH PULL") f.STD = true;
  else if (k === "TRK/FPA") f.TRK = !f.TRK;
  else if (k === "FD" || k === "LS") f[k] = !f[k];
  else if (k === "EXPED") {
    f.EXPED = !f.EXPED;
    if (f.EXPED) {
      f.VMODE = "OP";
      f.altLatch = null;
    }
  } else if (k === "AP1" || k === "AP2") {
    // Note: both autopilots engage together only for the approach.
    f[k] = !f[k];
    if (f[k] && !f.APPR) f[k === "AP1" ? "AP2" : "AP1"] = false;
  } else if (k === "LOC" || k === "APPR") {
    f[k] = !f[k];
    f[k === "LOC" ? "APPR" : "LOC"] = false;
    f.captured = false;
  } else return false;
  return true;
}
function press(k) {
  sound();
  if (k.startsWith("KEY ")) {
    mcduKey(f, k.slice(4), (code) => {
      const p = ports[code];
      if (!p) return false;
      f.to = code;
      f.target = runway(p);
      f.elev = p[1];
      selectLateral(f, "NAV");
      return true;
    });
    return;
  }
  if (k.startsWith("ECP ")) {
    const id = k.slice(4);
    if (id === "T.O CFG") f.toTest = f.elapsed + 4;
    else if (id === "CLR" || id === "RCL") f.sdPage = null;
    else if (id === "ALL") {
      const now = pages.indexOf(f.sdPage ?? autoPage(f));
      f.sdPage = pages[(now + 1) % pages.length];
    } else f.sdPage = f.sdPage === id ? null : id;
    return;
  }
  if (fcu(k)) return;
  if (k === "RUD RESET") {
    f["RUD TRIM"] = 0;
    return;
  }
  if (k.startsWith("ABRK ")) {
    const on = !f[k];
    for (const mode of ["LO", "MED", "MAX"]) f["ABRK " + mode] = false;
    f[k] = on;
    return;
  }
  if (k === "AP DISC") {
    f.AP1 = f.AP2 = false;
    return;
  }
  if (k === "GEAR" && (f.ground || (f.GEAR && !f.hydG)))
    return notify("Gear interlock");
  f[k] = !f[k];
  if (k === "ARM" && !f.ARM) f.GSPLR = false;
}
canvas.onpointerdown = (e) => {
  if (mode || quickLook || pause || e.button > 2 || e.button === 1) return;
  let m = hit(e);
  if (!m) return;
  // Note: the right button pulls a knob, the left button pushes it.
  if (e.button === 2) {
    if (knobs.includes(m.userData.key)) press(m.userData.key + " PULL");
    return;
  }
  canvas.setPointerCapture(e.pointerId);
  if (!m.userData.type) {
    keyLight.shadow.needsUpdate = true;
    press(m.userData.key);
    m.position.z -= 0.006;
    setTimeout(() => (m.position.z += 0.006), 120);
    return;
  }
  drag = { m, y: e.clientY };
};
canvas.onpointerup = canvas.onpointercancel = () => {
  // Note: a click on the speed brake lever without moving it arms it.
  if (drag && !drag.moved && drag.m.userData.key === "SPLR") press("ARM");
  if (drag && !drag.moved && knobs.includes(drag.m.userData.key))
    press(drag.m.userData.key + " PUSH");
  drag = null;
};
window.addEventListener("pointermove", (e) => {
  if (!quickLook) return;
  yaw = (yaw - e.movementX * 0.005) % (2 * Math.PI);
  pitch = clamp(pitch - e.movementY * 0.005, -1.55, 1.55);
  // Picking must use the last input even before the next render.
  cam.rotation.set(pitch, yaw, 0, "YXZ");
  cam.updateMatrixWorld();
});
canvas.onpointermove = (e) => {
  let m = mode || quickLook ? null : hit(e);
  canvas.style.cursor = mode === 2 ? "crosshair" : m ? "pointer" : "default";
  if (quickLook) return;
  if (mode === 2) {
    x = clamp(x + e.movementX / 180, -1, 1);
    y = clamp(y + e.movementY / 180, -1, 1);

    return;
  }
  if (drag) {
    if (drag.m) {
      const pixels = drag.m.userData.key === "FLAP" ? -24 : 6;
      let n = Math.trunc((drag.y - e.clientY) / pixels);
      if (n) {
        drag.moved = true;
        change(drag.m, n);
        drag.y -= pixels * n;
      }
    }
  }
};
canvas.onwheel = (e) => {
  if (e.ctrlKey) {
    e.preventDefault();
    zoom(Math.sign(e.deltaY));
    return;
  }
  if (mode || quickLook || pause) return;
  let m = hit(e);
  if (m?.userData.type === 1) change(m, -Math.sign(e.deltaY));
  if (m?.userData.key === "IGN/START" && f["IGN/START"] !== e.deltaY < 0)
    press("IGN/START");
};
onblur = () => setPause(true);
canvas.addEventListener("webglcontextlost", () => {
  menu(true);
  $("status").textContent = "Graphics interrupted · waiting for recovery";
});
canvas.addEventListener("webglcontextrestored", () => {
  last = performance.now();
});
let last = performance.now(),
  paint = 0;
function frame(now) {
  if (context.isContextLost() || (pause && now - last < 200)) {
    requestAnimationFrame(frame);
    return;
  }
  let dt = Math.min(pause ? 0.1 : 0.35, (now - last) / 1000);
  last = now;
  let { x: X, z: Z, contact } = terrain(f);
  const { floor } = contact(f);
  if (f.agl < 900 || f.dist < 25 || !(f.AP1 || f.AP2)) speed = 1;
  $("rate").textContent = speed + "×";
  let seconds = pause || f.end ? 0 : dt * speed;
  do {
    step(f, Math.min(seconds, 1 / 90), x, y, floor, wind, contact);
    seconds -= 1 / 90;
  } while (seconds > 0 && !f.end);
  if (f.crash && !f.reported) {
    f.reported = true;
    manual(0);
    $("card").hidden = true;
    const c = f.crash;
    $("reason").textContent =
      c.cause +
      " · " +
      c.speed +
      " kt · " +
      c.sink +
      " ft/min · bank " +
      c.bank +
      "°";
    $("impact").showModal();
    canvas.animate(
      [
        { transform: "translate(0,0)" },
        { transform: "translate(8px,-14px) rotate(1deg)" },
        { transform: "translate(-5px,8px)" },
        { transform: "none" },
      ],
      360,
    );
  }
  if (!rain.hidden) rainfall(now);
  dome.material.uniforms.offset.value.set(f.lon * 14, -f.lat * 18);
  if (engineFilter) {
    engineFilter.frequency.value = 38 + f.N1 * 1.35;
    gain.gain.value = pause || f.crash ? 0 : (0.002 * f.N1 * f.VOL) / 80;
  }
  if (now - paint > 55) {
    fill.intensity =
      0.24 +
      ambient.intensity * 0.57 +
      f.FLOOD * 0.004 +
      (f["SIGNS DOME"] ? 0.65 : 0) +
      (f["SIGNS FLOOD"] ? 0.4 : 0);
    keyLight.intensity = sun.intensity * 1.35 + f.PANEL * 0.003;
    pit.draw(f, x, y);
    drawChecks();
    paint = now;
  }
  $("cross").hidden = mode !== 2 || pause;
  if (mode === 2)
    $("cross").firstElementChild.style.transform =
      `translate(${x * 87}px, ${y * 87}px)`;
  $("status").textContent =
    f.end ||
    (pause
      ? "Paused"
      : now < until
        ? notice
        : f.engines.some((e) => !e.running)
          ? f.engines
              .map(
                (e, i) =>
                  "E" +
                  (i + 1) +
                  " " +
                  (e.running
                    ? "RUN"
                    : e.start
                      ? "START " + Math.round(e.start * 100) + "%"
                      : f["ENG " + (i + 1)]
                        ? "CHECK START"
                        : "OFF"),
              )
              .join("  ")
          : mode === 2
            ? "YOKE " + Math.round(x * 100) + " / " + Math.round(y * 100)
            : f.from + " → " + f.to + "   " + Math.round(f.dist) + " NM");
  cam.rotation.set(pitch, yaw, 0, "YXZ");
  const shake = clamp(
    Math.abs(f.flexRate) * 0.0015 + f.damage * 0.004,
    0,
    0.018,
  );
  cam.rotation.z = shake * Math.sin(f.elapsed * 29);
  cam.position.y = shake * Math.cos(f.elapsed * 22);
  eye.position.set(X, f.alt + 4.8 + cam.position.y, Z);
  dome.position.copy(eye.position);
  taxiLight.intensity =
    (f["EXT LT LAND"] ? 220 : 0) +
    (f["EXT LT TAXI"] ? 90 : 0) +
    (f["EXT LT NOSE"] ? 45 : 0) +
    (f["EXT LT RWY"] ? 80 : 0);
  taxiLight.position.copy(eye.position);
  taxiLight.target.position.set(
    X + 60 * Math.sin(f.h * D),
    f.alt - 2,
    Z - 60 * Math.cos(f.h * D),
  );

  eye.rotation.set(f.pitch * D, -f.h * D, -f.bank * D, "YXZ");
  eye.quaternion.multiply(cam.quaternion);
  r.clear();
  r.render(sky, eye);
  r.clearDepth();
  r.render(deck, cam);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
