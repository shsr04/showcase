import * as THREE from "three";
import { lerp, norm, qnorm } from "../sim/vec.js";
import { THEMES } from "./themes.js";
import { makeTextures } from "./textures.js";
import { buildTrackMesh } from "./trackmesh.js";
import { buildScenery } from "./scenery.js";
import { buildCarMesh } from "./carmesh.js";
import { createEffects } from "./effects.js";
import { createRig } from "./camera.js";
import { createPost } from "./post.js";
import { createWeather } from "./weather.js";

const RETRO_LINES = 480;

function between(was, car, k) {
  if (!was) return { p: car.p, q: car.q };
  const near = was.q.reduce((n, v, i) => n + v * car.q[i], 0) < 0 ? -1 : 1;
  return {
    p: lerp(was.p, car.p, k),
    q: qnorm(was.q.map((v, i) => v + (car.q[i] * near - v) * k)),
  };
}

export function createView(canvas, settings) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
  const camera = new THREE.PerspectiveCamera(68, 1, 0.2, 2600);
  const post = createPost(renderer);
  const rig = createRig(camera);
  rig.set(settings.camera);
  let textures = null;
  let scene = null;
  let sky = null;
  let models = [];
  let effects = null;
  let ghost = null;
  let lights = null;
  let weather = null;
  let beacons = null;
  let lake = null;
  let theme = null;
  let flash = 0;
  let rush = 0;
  let clock = 0;

  function clear() {
    scene?.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [o.material].flat()) {
        if (!m) continue;
        if (m.map && !m.map.userData.keep) m.map.dispose();
        m.dispose();
      }
      if (o.isInstancedMesh) o.dispose();
    });
    scene = null;
  }

  const view = {
    renderer,
    camera,
    load(race) {
      clear();
      theme = THEMES[race.track.data.side];
      textures = makeTextures(race.track.data.side);
      scene = new THREE.Scene();
      scene.fog = new THREE.Fog(theme.fog, theme.near, theme.far);
      const hemi = new THREE.HemisphereLight(...theme.hemi, 3);
      const sun = new THREE.DirectionalLight(theme.sun.color, 2.4);
      sun.position.set(...norm(theme.sun.dir));
      scene.add(hemi, sun, sun.target);
      lights = { hemi, sun };
      scene.add(buildTrackMesh(race.track, theme, textures));
      const scenery = buildScenery(race.track, race.surface, theme, textures);
      sky = scenery.getObjectByName("sky");
      beacons = scenery.getObjectByName("beacons");
      lake = scenery.getObjectByName("lake");
      weather = createWeather(scene, theme.weather);
      scene.add(scenery);
      models = race.cars.map((car) => buildCarMesh(car, textures));
      for (const m of models) scene.add(m.group);
      ghost = buildCarMesh(race.player, textures, { ghost: true });
      ghost.group.visible = false;
      scene.add(ghost.group);
      effects = createEffects(scene, theme, textures);
      rig.snap();
      view.resize();
    },
    /** Call once per simulation step, so no event is missed. */
    react(race) {
      for (const e of race.events) {
        if (!e.car) continue;
        effects.react(e);
        if (e.car !== race.player) continue;
        if (e.kind === "wreck") rig.bump(30);
        if (e.kind === "hit") rig.bump(e.force);
        if (e.kind === "land") rig.bump(e.time * 6);
        if (e.kind === "reset") rig.snap();
      }
    },
    render(race, alpha, ghostPose, dt) {
      if (!scene) return;
      const poses = race.cars.map((car) => between(car.was, car, alpha));
      race.cars.forEach((car, i) => {
        models[i].pose(poses[i].p, poses[i].q);
        models[i].update(car);
        models[i].group.visible = !car.gone;
      });
      ghost.group.visible = Boolean(ghostPose);
      if (ghostPose) ghost.pose(ghostPose.p, ghostPose.q);
      const me = race.cars.indexOf(race.player);
      const frame = race.surface.locate(poses[me].p, race.player.s);
      rig.update(poses[me], race.player, frame, dt);
      const dim = frame.frame.kind === "tunnel" ? 0.55 : 1;
      lights.sun.intensity += (2.4 * dim - lights.sun.intensity) * Math.min(1, dt * 6);
      sky.position.copy(camera.position);
      effects.update(race, poses, dt);
      clock += dt;
      if (beacons) beacons.visible = clock % 1.6 < 1;
      if (lake) lake.material.map.offset.set(Math.sin(clock * 0.2) * 0.1, clock * theme.liquid.flow);
      const indoors = frame.frame.kind === "tunnel" && race.player.onRoad;
      weather.update(camera.position.toArray(), race.player.v, dt);
      if (theme.storm) {
        if (flash < 0.01 && Math.random() < dt * 0.16) flash = 1;
        flash *= Math.exp(-dt * (Math.random() < 0.2 ? 1 : 7));
        sky.children[0].material.color.setScalar(1 + flash * 7);
        scene.fog.color.setHex(theme.fog).multiplyScalar(1 + flash * 1.6);
        lights.hemi.intensity = 3 + (indoors ? 0 : flash * 5);
      }
      const speed = Math.hypot(...race.player.v);
      const want = Math.min(1, Math.max(0, (speed - 45) / 60)) * 0.6 + (race.player.boost > 0 ? 0.6 : 0);
      rush += (want - rush) * (1 - Math.exp(-6 * dt));
      post.render(scene, camera, { rush, hurt: Math.max(0, race.player.damage - 0.6) });
    },
    /** Renders one car on its own and returns the picture. */
    portrait(car, turn = 2.5, size = [300, 170]) {
      const set = makeTextures("dusk");
      const stage = new THREE.Scene();
      const model = buildCarMesh(car, set);
      model.update(car);
      for (const [color, power, ...at] of [[0xffb27a, 4, 3, 4, 2], [0x3fc8ff, 5, -4, 1.5, -2], [0xff2f7a, 2.5, 1, 0.5, -5]]) {
        const lamp = new THREE.DirectionalLight(color, power);
        lamp.position.set(...at).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn);
        stage.add(lamp);
      }
      stage.add(model.group, new THREE.AmbientLight(0x8090b0, 1.6));
      const eye = new THREE.PerspectiveCamera(23, size[0] / size[1], 0.1, 50);
      eye.position.set(Math.sin(turn) * 8.6, 3, Math.cos(turn) * 8.6);
      eye.lookAt(0, 0.2, 0);
      renderer.setPixelRatio(1);
      renderer.setSize(...size, false);
      post.resize(...size, { retro: true });
      post.render(stage, eye, { rush: 0, hurt: 0 });
      const picture = canvas.toDataURL("image/png");
      stage.traverse((o) => {
        o.geometry?.dispose();
        for (const m of [o.material].flat()) {
          if (m?.map && !m.map.userData.keep) m.map.dispose();
          m?.dispose();
        }
      });
      view.resize();
      return picture;
    },
    setCamera(name) {
      rig.set(name);
      rig.snap();
    },
    resize() {
      const w = canvas.clientWidth || innerWidth;
      const h = canvas.clientHeight || innerHeight;
      const screen = devicePixelRatio || 1;
      // Note: whole-number steps keep all enlarged pixels the same size.
      const ratio = settings.retro ? screen / Math.max(1, Math.round((h * screen) / RETRO_LINES)) : Math.min(screen, 2);
      renderer.setPixelRatio(ratio);
      renderer.setSize(w, h, false);
      canvas.classList.toggle("is-retro", Boolean(settings.retro));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      effects?.resize(h * ratio);
      post.resize(Math.max(2, Math.round(w * ratio)), Math.max(2, Math.round(h * ratio)), settings);
    },
    dispose() {
      clear();
      post.dispose();
      renderer.dispose();
    },
  };
  return view;
}
