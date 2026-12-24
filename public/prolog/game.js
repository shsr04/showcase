import { assist } from "./editor.js";
import { studio } from "./audio.js";
let synth;

import * as T from "./vendor/three.module.js";
const key = "roomZero.v1",
  s = JSON.parse(localStorage.getItem(key) || "null") || {
    seen: [],
    done: [],
    program: "",
    x: 0,
    z: 3,
    yaw: 0,
    ends: [],
    vol: 0.25,
    sens: 1,
  };
const save = () => localStorage.setItem(key, JSON.stringify(s));
s.music ??= 0.75;
s.effects ??= 1;
s.notes ??= [];
const complete = (i) => [0, 1, 2].every((j) => s.done.includes(4 * i + j));
const open = (i) =>
  [
    true,
    complete(0),
    complete(0),
    complete(1) && complete(2),
    complete(3),
    complete(4),
    complete(5),
  ][i];
const scene = new T.Scene(),
  r = new T.WebGLRenderer({ antialias: true }),
  camera = new T.PerspectiveCamera(70, 1, 0.04, 65);
document.body.prepend(r.domElement);
scene.background = new T.Color(0x111814);
scene.fog = new T.FogExp2(0x162420, 0.043);
scene.add(new T.HemisphereLight(0xffefd5, 0xa7b8ab, 0.84), camera);
const lamp = new T.PointLight(0xffe6be, 6, 6);
camera.add(lamp);
function resize() {
  r.setPixelRatio(s.low ? 0.75 : Math.min(devicePixelRatio, 1.5));
  r.setSize(innerWidth, innerHeight);
  camera.fov = innerWidth < innerHeight ? 102 : 70;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
onresize = () => {
  resize();
  painted = false;
};
resize();
const walls = [],
  targets = [],
  doors = [],
  lights = [],
  metal = 0x293533,
  cream = 0xb6b39a;
function box(x, y, z, w, h, d, c, solid = false, lit = false) {
  let b = new T.Mesh(
    new T.BoxGeometry(w, h, d),
    c.isMaterial
      ? c
      : new (lit ? T.MeshBasicMaterial : T.MeshLambertMaterial)({ color: c }),
  );
  b.position.set(x, y, z);
  scene.add(b);
  if (solid) walls.push({ x, z, w, d, b });
  return b;
}
function surface(w, h, draw) {
  let a = document.createElement("canvas");
  a.width = w;
  a.height = h;
  draw(a.getContext("2d"));
  let t = new T.CanvasTexture(a);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}
function sign(x, y, z, w, h, text, color = "#ffbf5d", angle = 0) {
  let map = surface(768, 128, (g) => {
    g.fillStyle = "#18221f";
    g.fillRect(0, 0, 768, 128);
    g.fillStyle = color;
    g.font = "bold 80px monospace";
    g.textAlign = "center";
    g.fillText(text, 384, 94, 728);
  });
  let b = box(x, y, z, w, h, 0.03, new T.MeshBasicMaterial({ map }));
  b.rotation.y = angle;
  return b;
}
const floor = surface(256, 256, (g) => {
  g.fillStyle = "#62665e";
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6000; i++) {
    g.fillStyle = Math.random() > 0.5 ? "#fff2" : "#0002";
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  g.strokeStyle = "#272e29";
  g.lineWidth = 5;
  g.strokeRect(0, 0, 256, 256);
});
floor.wrapS = floor.wrapT = T.RepeatWrapping;
floor.repeat.set(24, 38);
box(0, -0.1, -13, 24, 0.2, 38, new T.MeshLambertMaterial({ map: floor }));
box(0, 3.8, -13, 24, 0.2, 38, metal);
for (let z of [4.5, -32]) box(0, 1.8, z, 24, 4, 0.2, cream, true);
for (let a of [-1, 1]) {
  box(a * 11.8, 1.8, -13, 0.3, 4, 38, cream, true);
  box(a * 1.65, 0.005, -13, 0.08, 0.01, 36, 0xe29b39);
  for (let j = 0; j < 4; j++)
    box(
      a * (1 + j * 0.21),
      3.42,
      -13,
      0.14,
      0.15,
      37,
      j === 0 ? 0x96472e : 0x606966,
    );
}
function light(x, z, c) {
  box(x, 3.51, z, 1.9, 0.05, 0.32, c, false, true);
  let l = new T.PointLight(c, 13, 9);
  l.position.set(x, 3.25, z);
  scene.add(l);
  return l;
}
for (let j = 0; j < 7; j++) light(0, 2 - j * 5, 0xe2ffe7);
sign(0, 2, -31.85, 4, 0.72, "I A M   /   1987");
for (let i = 0; i < 7; i++) {
  let a = i % 2 ? 1 : -1,
    z = -Math.floor(i / 2) * 9,
    x = a * 7;
  let hue = [
    0xf1ad52, 0x88c4aa, 0xabc6dd, 0xc58b66, 0xe8c456, 0xbbafda, 0xeae3cf,
  ][i];
  box(x, 1.8, z - 4.45, 9.5, 4, 0.2, cream, true);
  box(x, 1.05, z - 4.32, 9.5, 2.1, 0.12, 0x415951);
  for (let k of [-1, 1])
    box(a * 2.35, 1.8, z + k * 2.8, 0.22, 4, 3.45, cream, true);
  box(a * 2.35, 3, z, 0.25, 1.4, 2.4, metal);
  doors.push(box(a * 2.35, 1.16, z, 0.19, 2.35, 2.22, 0x734932, true));
  sign(
    a * 2.18,
    2.72,
    z,
    3,
    0.43,
    i === 6 ? "— — —" : "0" + (i + 1) + " " + rooms[i].toUpperCase(),
    "#ffdb93",
    (-a * Math.PI) / 2,
  );
  sign(
    a * 2.15,
    1.65,
    z + 1.68,
    0.78,
    0.47,
    "0" + (i + 1),
    "#faaf50",
    (-a * Math.PI) / 2,
  );
  sign(x, 2.75, z - 4.2, 5, 0.65, rooms[i].toUpperCase());
  lights.push(light(x, z - 1, hue));
  box(x, 0.72, z - 2.8, 4, 0.14, 1.4, 0x674832, true);
  for (let k of [-1, 1])
    box(x + k * 1.8, 0.35, z - 2.8, 0.14, 0.7, 1.25, metal);
  box(x, 1.27, z - 2.9, 1.25, 0.98, 0.85, cream);
  box(x, 1.3, z - 2.45, 1.1, 0.78, 0.06, 0x121e18);
  const display = surface(512, 320, (g) => {
    const glow = g.createRadialGradient(256, 160, 20, 256, 160, 300);
    glow.addColorStop(0, "#422c12");
    glow.addColorStop(1, "#100e08");
    g.fillStyle = glow;
    g.fillRect(0, 0, 512, 320);
    g.fillStyle = g.shadowColor = "#ffbf5d";
    g.shadowBlur = 8;
    g.font = "bold 30px monospace";
    g.fillText("IAM   /   NODE 0" + (i + 1), 28, 52);
    g.fillRect(28, 78, 456, 3);
    g.font = "bold 50px monospace";
    g.fillText("?- _", 28, 160);
    g.font = "24px monospace";
    g.fillText("SWI-PROLOG       READY", 28, 292);
    g.fillStyle = "#0004";
    for (let j = 0; j < 320; j += 4) g.fillRect(0, j, 512, 1);
  });
  const terminal = box(
    x,
    1.3,
    z - 2.41,
    0.99,
    0.67,
    0.03,
    new T.MeshBasicMaterial({ map: display }),
  );
  box(x + 0.47, 0.855, z - 2.47, 0.065, 0.028, 0.03, 0x77ff91, false, true);
  const keyboard = surface(512, 192, (g) => {
    g.fillStyle = "#958870";
    g.fillRect(0, 0, 512, 192);
    for (let row = 0; row < 5; row++)
      for (let col = 0; col < 14; col++) {
        g.fillStyle = col === 13 ? "#c75421" : "#d7cdb3";
        g.fillRect(6 + col * 36, 7 + row * 36, 31, 30);
      }
  });
  box(
    x,
    0.84,
    z - 2.17,
    1,
    0.09,
    0.38,
    new T.MeshLambertMaterial({ map: keyboard }),
  );
  let paper = box(
    x + 1.27,
    0.84,
    z - 2.46,
    0.65,
    0.1,
    0.76,
    0xffbd50,
    false,
    true,
  );
  box(x + 1.27, 0.898, z - 2.47, 0.54, 0.012, 0.63, 0xffe6a1, false, true);
  const label = sign(
    x + 1.27,
    0.912,
    z - 2.55,
    0.46,
    0.13,
    "IAM / 0" + (i + 1),
  );
  label.rotation.x = -Math.PI / 2;
  for (let line = 0; line < 5; line++)
    box(x + 1.27, 0.908, z - 2.43 + line * 0.04, 0.43, 0.005, 0.009, metal);
  targets.push({ i, b: terminal }, { i, b: paper, paper: true });
  for (let j = 0; j < 6; j++) {
    let zz = z - 3 + j * 1.19;
    box(a * 11, 1.4, zz, 1, 2.8, 1.15, metal, true);
    for (let k = 0; k < 5; k++) {
      box(
        a * 10.47,
        0.34 + k * 0.53,
        zz,
        0.07,
        0.48,
        1.05,
        i === 5 ? 0x856545 : 0x54645d,
      );
      box(
        a * 10.41,
        0.34 + k * 0.53,
        zz,
        0.08,
        0.07,
        0.38,
        k === i % 5 ? hue : metal,
        false,
        true,
      );
    }
  }
  for (let j = 0; j < 4; j++) {
    let xx = x - 2.7 + j * 1.8;
    if (i < 6 && (j === 1 || j === 2)) {
      const note = i * 2 + j - 1;
      let b = sign(
        xx,
        1.42,
        z + 2.86,
        1.38,
        0.47,
        "DOC / " + (note + 1),
        "#fff2bb",
        Math.PI,
      );
      targets.push({ i, b, note });
    }
    box(xx, 0.55, z + 3.45, 1.65, 1.1, 1, metal, true);
    for (let k = 0; k < 3; k++) {
      let b = new T.Mesh(
        i === 3
          ? new T.TorusGeometry(0.23, 0.065, 8, 24)
          : i === 2 || i === 4
            ? new T.CylinderGeometry(0.17, 0.18, 1.2, 16)
            : new T.BoxGeometry(0.37, 1.4, 0.6),
        new T.MeshStandardMaterial({ color: k === 1 ? hue : cream }),
      );
      b.position.set(xx + (k - 1) * 0.49, 1.8, z + 3.4);
      scene.add(b);
    }
  }
}
box(7, 1.8, -27, 9.5, 4, 8.9, metal, true);
sign(-1.9, 2, -1.96, 2.7, 0.45, "← RECEPTION", "#ffd686", 0.68);
const screen = document.querySelector("#screen"),
  keys = {},
  journal = () => menu(false);
let audio,
  gain,
  active = -1,
  target,
  pitch = 0,
  worker,
  timer,
  history = [],
  idx = 0,
  draft = "",
  rows = [],
  output = "",
  drag;
function sound(freq, dur = 0.35) {
  synth?.tone(freq, dur);
}
function stop() {
  worker?.terminate();
  worker = null;
  clearTimeout(timer);
}
function play() {
  stop();
  screen.hidden = true;
  active = -1;
  if (!audio) {
    audio = new AudioContext();
    gain = audio.createGain();
    gain.connect(audio.destination);
    gain.gain.value = s.vol;
    synth = studio(audio, gain, s);
  }
  audio.resume();
  if (matchMedia("(pointer:fine)").matches)
    r.domElement.requestPointerLock()?.catch(() => {});
}
function page(html) {
  stop();
  document.exitPointerLock();
  screen.hidden = false;
  panel.innerHTML = html;
  panel.scrollTop = 0;
  for (let k in keys) keys[k] = false;
}
function btn(label, fn, on = false) {
  let b = document.createElement("button");
  b.textContent = label;
  b.onclick = fn;
  b.classList.toggle("active", on);
  panel.append(b);
  return b;
}
function line(t) {
  let p = document.createElement("pre");
  p.textContent = t;
  panel.append(p);
  return p;
}
function menu(first) {
  active = -1;
  page(
    "<small>ISTITUTO DI MEMORIA ACUSTICA　 /　 1987</small><h1>ROOM ZERO</h1>Six departments. Seven doors. Someone is still on the night shift.<p>Walk into Reception on the left. Inspect the amber dossier beside the monitor, then use the terminal.</p><pre>WASD move · Mouse look · E inspect · F lamp · Tab journal · Esc return</pre>",
  );
  btn(first ? "Enter facility" : "Resume", play);
  btn("Journal · " + s.done.length + "/24", () => tab(3));
  btn("Settings", () => {
    page("OPERATOR SETTINGS");
    for (let [n, k, m] of [
      ["Master volume", "vol", 1],
      ["Music", "music", 1],
      ["Effects", "effects", 1],
      ["Sensitivity", "sens", 3],
    ]) {
      line(n);
      let el = document.createElement("input");
      el.type = "range";
      el.max = m;
      el.step = 0.05;
      el.value = s[k];
      el.oninput = () => {
        s[k] = +el.value;
        if (gain) gain.gain.setTargetAtTime(s.vol, audio.currentTime, 0.02);
        synth?.mix();
        save();
      };
      panel.append(el);
    }
    for (let k of ["low", "reduced motion", "large text"])
      btn(
        k,
        () => {
          s[k] = !s[k];
          save();
          resize();
          style();
          menu(false);
        },
        s[k],
      );
    btn("Back", journal);
  });
  if (s.ends.length) line("Endings recorded · " + s.ends.join(" / "));
}
function style() {
  panel.style.fontSize = s["large text"] ? "19px" : "";
}
style();
function record(id) {
  return files[id >> 2][(id % 4) + 1].split("|");
}
let id = 0;
function tab(n = 0) {
  page(
    "<small>IAM / " +
      (rooms[active] || "Journal") +
      "　 •　 SWI–PROLOG</small><hr>",
  );
  ["Console", "Knowledge", "Program", "Archive", "Reference", "Exit"].forEach(
    (t, i) => {
      if (active >= 0 || (i > 0 && i !== 2))
        btn(t, () => (i === 5 ? play() : tab(i)), n === i);
    },
  );
  if (n === 1) {
    for (let i of s.seen)
      line(rooms[i] + "\n" + files[i][0].replaceAll(". ", ".\n"));
    return;
  }
  if (n === 2) {
    line("Persistent clauses · auto-saved and consulted on each run");
    let el = document.createElement("textarea");
    el.spellcheck = false;
    el.value = s.program;
    el.oninput = () => {
      s.program = el.value;
      save();
    };
    panel.append(el);
    el.setAttribute("aria-label", "Prolog rules");
    el.autocapitalize = "off";
    assist(
      el,
      files[active][0],
      () => {},
      () => synth?.cue("key"),
      true,
    );
    el.focus();
    btn("Console", () => tab());
    return;
  }
  if (n === 3) {
    for (let k of s.notes) line(notes[k].join("\n"));
    for (let i of s.seen) {
      line(rooms[i] + " / " + (complete(i) ? "ONLINE" : "PENDING"));
      for (let j of [0, 1, 2, 3]) {
        let k = i * 4 + j;
        if (s.done.includes(k)) line((j === 3 ? "◆ " : "") + record(k)[2]);
        else if (j === 3 || j === 0 || s.done.includes(k - 1))
          line(j === 3 ? "◇ Unindexed · " + record(k)[0] : record(k)[0]);
      }
    }
    if (!s.seen.length) line("No dossiers recovered. Start in Reception.");
    return;
  }
  if (n === 4) {
    line(`Choose the variable that holds the requested answer before pressing Prove. Run explores, Alt+; steps, Prove checks the entire set. For Define tasks write the named predicate in Program and press Prove. No query required for these. Select ◇ for optional records.

atom · Variable · _ anonymous · [Head|Tail]
head(X) :- condition(X), other(X).
, and    ; or    \\+ negation    \\= unequal
is   =:=   >   <   >=   =<   +   -   *   /
member/2 append/3 reverse/2 sort/2 length/2
setof(X,Y^relation(X,Y),List) · ^ hides Y
Plain unquoted terms only. No directives or comments.
Enter run · ↑ ↓ history · Ctrl+Enter prove`);
    return;
  }
  let next = [0, 1, 2]
    .map((j) => active * 4 + j)
    .find((k) => !s.done.includes(k));
  if (next !== undefined)
    btn(
      "Main",
      () => {
        id = next;
        tab();
      },
      id === next,
    );
  btn(
    "◇ Unindexed",
    () => {
      id = active * 4 + 3;
      tab();
    },
    id % 4 === 3,
  );
  const rule = record(id)[0].startsWith("Define");
  panel.append(document.createElement("hr"));
  const task = line((s.done.includes(id) ? "✓ " : "") + record(id)[0]);
  task.className = "objective";
  if (rule) line("Write the rule in Program. Prove tests it automatically.");
  panel.append("?- ");
  const q = document.createElement("input");
  q.className = "goal";
  q.setAttribute("aria-label", "Prolog query");
  q.spellcheck = false;
  q.autocapitalize = "off";
  q.autocomplete = "off";
  q.value = draft;
  panel.append(q);
  const editor = assist(
    q,
    files[active][0],
    (value) => {
      draft = value;
      rows = [];
      stop();
    },
    () => synth?.cue("key"),
  );
  const log = line(output);
  log.setAttribute("role", "status");
  log.scrollTop = log.scrollHeight;
  q.focus();
  const print = (t) => {
    output = (output ? output + "\n" + t : t).slice(-6000);
    log.textContent = output;
    log.scrollIntoView({ block: "nearest" });
    log.scrollTop = log.scrollHeight;
  };
  function more() {
    print(rows.shift() || "No more answers.");
    nextAnswer.hidden = !rows.length;
    nextAnswer.textContent = "Next match (" + rows.length + ")";
  }
  function run(check) {
    stop();
    rows = [];
    nextAnswer.hidden = true;
    output = "";
    if (!(rule && check)) {
      if (editor.fix()) print("Converted to Prolog syntax.");
      if (!draft.trim()) return print("Type a query using the records above.");
      if (check && !answer.value)
        return print(
          "Use a named variable for the answer. Start its name with a capital letter.",
        );
    }
    history.push(draft);
    idx = history.length;
    print(check && rule ? "Testing your rule…" : "?- " + draft);
    worker = new Worker("worker.js");
    timer = setTimeout(() => {
      stop();
      print("Interrupted · time limit");
    }, 5000);
    worker.onerror = (e) => {
      stop();
      print(e.message);
    };
    worker.onmessage = ({ data: { error, result, detail } }) => {
      stop();
      if (error) {
        synth?.cue("deny");
        return print(error.replace(/^Error: /, ""));
      }
      if (!check) {
        rows = result.map((t) =>
          t === "[]" ? "true." : t.slice(1, -1).replaceAll("'", ""),
        );
        if (!rows.length)
          return print(
            "No matches. Try replacing a fixed value with a capital letter or running one condition at a time.",
          );
        print(
          (rows.length > 100 ? "100+" : rows.length) +
            " match" +
            (rows.length === 1 ? "" : "es") +
            " found",
        );
        more();
        return;
      }
      if (!result) synth?.cue("deny");
      if (!result) return print(detail);
      const before = doors.map((_, i) => open(i));
      if (!s.done.includes(id)) s.done.push(id);
      if (before.some((b, i) => !b && open(i))) synth?.cue("door");
      save();
      sound(330);
      setTimeout(() => sound(495), 170);
      print("✓ " + record(id)[2]);
      if (id % 4 < 2) {
        id++;
        draft = "";
        tab();
      } else if (complete(active))
        print(
          "Online · " +
            [
              "Personnel + Laboratory accessible",
              "Both research wings required for Communications",
              "Both research wings required for Communications",
              "Infrastructure accessible",
              "Archive accessible",
              "Room Zero accessible",
            ][active],
        );
    };
    worker.postMessage({
      id,
      seen: s.seen,
      query: draft,
      answer: rule ? "X" : answer.value || "X",
      program: s.program,
      check,
    });
  }
  q.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      run(e.ctrlKey || e.metaKey);
    }
    if (e.key === ";" && e.altKey && rows.length) {
      e.preventDefault();
      more();
    }
    if (["ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      idx = Math.max(
        0,
        Math.min(history.length, idx + (e.key === "ArrowUp" ? -1 : 1)),
      );
      q.value = history[idx] || "";
      q.dispatchEvent(new Event("input"));
    }
  };
  btn("Run", () => run(false));
  const nextAnswer = btn("Next match", more);
  nextAnswer.hidden = true;
  q.addEventListener("input", () => (nextAnswer.hidden = true));
  const answer = document.createElement("select");
  answer.setAttribute("aria-label", "Answer");
  if (!rule) {
    const label = document.createElement("label");
    label.append(" Answer ", answer);
    panel.append(label);
    const sync = () => {
      const prev = answer.value;
      const names = [...new Set(q.value.match(/\b[A-Z]\w*/g) || [])];
      answer.replaceChildren(...names.map((name) => new Option(name, name)));
      if (names.includes(prev)) answer.value = prev;
      else if (names.includes("X")) answer.value = "X";
      label.hidden = !names.length;
    };
    q.addEventListener("input", sync);
    answer.onchange = () => {
      stop();
      synth?.cue("key");
    };
    sync();
  }
  btn("Prove", () => run(true)).className = "prove";
  btn("Stop", () => {
    stop();
    print("Stopped");
  });
  panel.append(log);
}
function interact() {
  if (!target || !screen.hidden) return;
  active = target.i;
  if (target.paper || target.note !== undefined) synth?.cue("paper");
  else sound(180);
  if (active === 6) {
    page(
      "<h2>SUBJECT　/　ECHO</h2>You were inferred from the missing records. The last process running here is you.<p>Choose the fate of the reconstructed staff.</p>",
    );
    ["Shutdown", "Preservation", "Release"].forEach((name, j) => {
      if (j === 2 && s.done.length < 24)
        return line("Release requires all six unindexed records.");
      btn(name, () => {
        if (!s.ends.includes(name)) s.ends.push(name);
        save();
        sound([55, 220, 660][j], 4);
        page("<h1>" + name + "</h1>");
        panel.style.color = ["#bbb", "#ffce78", "#8fffd9"][j];
        line(
          [
            "The hum dies. For the first time in forty years, nobody answers roll call.",
            "You restart the night shift. At Reception, Iva asks if you have seen her keys.",
            "Six voices ride the carrier out beyond the valley. You hear the sea.",
          ][j],
        );
        btn("Return to checkpoint", () => {
          panel.style.color = "";
          play();
        });
      });
    });
    btn("Leave", play);
    return;
  }
  if (target.note !== undefined) {
    let k = target.note;
    if (!s.notes.includes(k)) s.notes.push(k);
    save();
    page("<small>FIELD RECORD / " + rooms[active] + "</small>");
    line(notes[k].join("\n\n"));
    btn("Return", play);
    return;
  }
  if (target.paper) {
    if (!s.seen.includes(active)) s.seen.push(active);
    save();
    tab(1);
    return;
  }
  if (!s.seen.includes(active)) {
    page("Inspect the amber dossier first.");
    btn("Return", play);
    return;
  }
  id =
    [0, 1, 2, 3].map((j) => active * 4 + j).find((k) => !s.done.includes(k)) ??
    active * 4 + 3;
  draft = output = "";
  tab();
}
use.onclick = interact;
book.onclick = journal;
onkeydown = (e) => {
  if (e.key === "Escape") {
    screen.hidden ? journal() : play();
    return;
  }
  if (!screen.hidden) return;
  keys[e.code] = true;
  if (e.code === "KeyE") {
    e.preventDefault();
    if (!e.repeat) interact();
  }
  if (e.code === "KeyF" && !e.repeat) {
    lamp.visible = !lamp.visible;
    synth?.cue("relay");
  }
  if (e.code === "Tab") {
    e.preventDefault();
    journal();
  }
};
onkeyup = (e) => (keys[e.code] = false);
for (let b of document.querySelectorAll("[data-key]")) {
  b.onpointerdown = (e) => {
    b.setPointerCapture(e.pointerId);
    keys[b.dataset.key] = true;
  };
  b.onlostpointercapture = () => (keys[b.dataset.key] = false);
}
r.domElement.onpointerdown = (e) => (drag = e.pointerId);
onpointerup = () => (drag = null);
onpointermove = (e) => {
  if (screen.hidden && (document.pointerLockElement || drag === e.pointerId)) {
    s.yaw -= e.movementX * 0.003 * s.sens;
    pitch = T.MathUtils.clamp(
      pitch - e.movementY * 0.003 * s.sens,
      -1.45,
      1.45,
    );
  }
};
const motes = new T.BufferGeometry();
motes.setAttribute(
  "position",
  new T.Float32BufferAttribute(
    Array.from({ length: 4500 }, (_, i) =>
      i % 3 === 0
        ? Math.random() * 22 - 11
        : i % 3 === 1
          ? Math.random() * 3.5
          : Math.random() * 36 - 32,
    ),
    3,
  ),
);
const dust = new T.Points(
  motes,
  new T.PointsMaterial({
    color: 0xffe6aa,
    size: 0.013,
    transparent: true,
    opacity: 0.38,
  }),
);
scene.add(dust);
let last = 0,
  painted = false;
function frame(t) {
  if (!s["reduced motion"]) dust.position.y = 0.12 * Math.sin(t * 0.00065);
  let dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  doors.forEach((b, i) => {
    b.position.y = T.MathUtils.damp(
      b.position.y,
      open(i) ? 4 : 1.16,
      12,
      s["reduced motion"] ? 1 : dt,
    );
    lights[i].color.set(complete(i) ? 0x72ffcf : 0xffe6ba);
  });
  if (screen.hidden) {
    const ox = s.x,
      oz = s.z;
    let f = (!!keys.KeyW - !!keys.KeyS) * dt * 3.6,
      d = (!!keys.KeyD - !!keys.KeyA) * dt * 3.6;
    let c = Math.cos(s.yaw),
      a = Math.sin(s.yaw);
    for (let [k, v] of [
      ["x", d * c - f * a],
      ["z", -f * c - d * a],
    ]) {
      s[k] += v;
      if (
        walls.some(
          ({ x, z, w, d, b }) =>
            b.position.y < 3 &&
            Math.abs(s.x - x) < w / 2 + 0.26 &&
            Math.abs(s.z - z) < d / 2 + 0.26,
        )
      )
        s[k] -= v;
    }
    synth?.walk(Math.hypot(s.x - ox, s.z - oz));
  }
  camera.position.set(s.x, 1.56, s.z);
  camera.rotation.set(pitch, s.yaw, 0, "YXZ");
  let dir = camera.getWorldDirection(new T.Vector3());
  target = targets.find(
    ({ b, i }) =>
      open(i) &&
      b.position.distanceTo(camera.position) < 2.9 &&
      b.position.clone().sub(camera.position).normalize().dot(dir) > 0.94,
  );
  let i = Math.round(-s.z / 9) * 2 + (s.x > 0 ? 1 : 0);
  loc.textContent =
    "IAM   /   " +
    (Math.abs(s.x) > 2.35 ? rooms[i] : "Access hall") +
    "   •   " +
    s.done.length +
    " / 24";
  msg.textContent = target
    ? "E   /   " +
      (target.note !== undefined
        ? "Read record"
        : target.paper
          ? "Inspect dossier"
          : "Access terminal")
    : !open(i) && Math.abs(s.x) > 1 && Math.abs(s.z % 9) < 2
      ? "Sealed · " +
        [
          "",
          "Reception",
          "Reception",
          "Personnel + Laboratory",
          "Communications",
          "Infrastructure",
          "Archive",
        ][i] +
        " required"
      : !s.seen.length
        ? "Reception · amber dossier beside terminal"
        : "";
  msg.hidden = !msg.textContent;
  if (screen.hidden || !painted) {
    r.render(scene, camera);
    painted = true;
  }
  requestAnimationFrame(frame);
}
setInterval(save, 2500);
onpagehide = save;
menu(true);
requestAnimationFrame(frame);

document.addEventListener("keydown", (e) => {
  if (!screen.hidden && e.key.length === 1) synth?.cue("key");
});
document.addEventListener("visibilitychange", () => {
  if (audio) document.hidden ? audio.suspend() : audio.resume();
});
