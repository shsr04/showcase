import { add, clamp, cross, dot, flatten, len, lerp, mad, norm, qrot, scale } from "../sim/vec.js";

const VIEWS = {
  chase: { back: 5.1, high: 1.65, ahead: 9, look: 0.95, fov: 72 },
  far: { back: 8.4, high: 3.1, ahead: 9, look: 0.9, fov: 68 },
  nose: { back: -0.9, high: 0.72, ahead: 14, look: 0.5, fov: 80 },
};
export const CAMERAS = Object.keys(VIEWS);

/** Camera that keeps the road's up direction, so loops stay readable. */
export function createRig(camera) {
  let name = "chase";
  let dir = null;
  let up = null;
  let shake = 0;
  let roll = 0;
  return {
    set(next) {
      name = VIEWS[next] ? next : "chase";
    },
    snap() {
      dir = null;
    },
    bump(force) {
      shake = Math.min(1, shake + force * 0.035);
    },
    update(pose, car, frame, dt) {
      const view = VIEWS[name];
      const forward = qrot(pose.q, [0, 0, 1]);
      const carUp = qrot(pose.q, [0, 1, 0]);
      const speed = len(car.v);
      const wantUp = name === "nose" ? carUp : car.onRoad && frame.height < 6 ? frame.frame.up : [0, 1, 0];
      const way = speed > 6 && name !== "nose" ? norm(lerp(forward, scale(car.v, 1 / speed), 0.45)) : forward;
      if (!dir) {
        dir = way;
        up = wantUp;
      }
      const quick = name === "nose" ? 40 : 11;
      dir = norm(lerp(dir, way, 1 - Math.exp(-quick * dt)));
      up = norm(lerp(up, wantUp, 1 - Math.exp(-(name === "nose" ? 40 : 9) * dt)));
      const level = norm(flatten(dir, up));
      const pull = view.back * (name === "nose" ? 1 : 1 + (car.boost > 0 ? 0.32 : clamp(speed / 400, 0, 0.2)));
      const jitter = scale([Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5], shake * 0.5 + clamp(speed / 110, 0, 1) ** 3 * 0.035 + (car.boost > 0 ? 0.03 : 0));
      const eye = add(mad(mad(pose.p, level, -pull), up, view.high), jitter);
      const target = mad(mad(pose.p, level, view.ahead), up, view.look);
      shake *= Math.exp(-7 * dt);
      camera.position.set(...eye);
      const side = cross(level, up);
      roll += (clamp(dot(car.w, up) * 0.11, -0.2, 0.2) - roll) * (1 - Math.exp(-6 * dt));
      camera.up.set(...mad(up, side, name === "nose" ? 0 : -roll));
      camera.lookAt(...target);
      const fov = view.fov + clamp(speed / 100, 0, 1.2) ** 1.5 * 22 + (car.boost > 0 ? 12 : 0);
      camera.fov += (fov - camera.fov) * (1 - Math.exp(-5 * dt));
      camera.updateProjectionMatrix();
    },
  };
}
