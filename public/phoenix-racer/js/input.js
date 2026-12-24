const KEYS = {
  ArrowUp: "gas", KeyW: "gas", ArrowDown: "brake", KeyS: "brake",
  ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right", Space: "drift",
  ShiftLeft: "turbo", ShiftRight: "turbo",
};
const TAPS = { KeyC: "camera", KeyR: "reset", Escape: "pause", KeyP: "pause", KeyQ: "slamLeft", KeyE: "slamRight" };
const PAD_TAPS = { 9: "pause", 3: "camera", 8: "reset", 4: "slamLeft", 5: "slamRight" };

/** Merges keyboard, gamepad and touch buttons into one set of inputs. */
export function createInput(target, touchRoot) {
  const held = new Set();
  const touched = new Map();
  const taps = new Set();
  const padWas = new Map();
  let active = false;

  target.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (TAPS[e.code] && !e.repeat) taps.add(TAPS[e.code]);
    if (!KEYS[e.code]) return;
    held.add(e.code);
    if (active) e.preventDefault();
  });
  target.addEventListener("keyup", (e) => held.delete(e.code));
  target.addEventListener("blur", () => {
    held.clear();
    touched.clear();
  });

  touchRoot?.addEventListener("pointerdown", (e) => {
    const button = e.target.closest("[data-hold],[data-tap]");
    if (!button) return;
    e.preventDefault();
    if (button.dataset.tap) taps.add(button.dataset.tap);
    else touched.set(e.pointerId, button.dataset.hold);
  });
  for (const kind of ["pointerup", "pointercancel"]) target.addEventListener(kind, (e) => touched.delete(e.pointerId));
  touchRoot?.addEventListener("contextmenu", (e) => e.preventDefault());

  function gamepad() {
    const pads = navigator.getGamepads?.() ?? [];
    const pad = [...pads].find((p) => p?.connected);
    if (!pad) {
      padWas.clear();
      return { steer: 0, gas: 0, brake: 0, drift: false, turbo: false };
    }
    for (const [i, name] of Object.entries(PAD_TAPS)) {
      const down = Boolean(pad.buttons[i]?.pressed);
      if (down && !padWas.get(i)) taps.add(name);
      padWas.set(i, down);
    }
    const x = pad.axes[0] ?? 0;
    const cross = (pad.buttons[15]?.pressed ? 1 : 0) - (pad.buttons[14]?.pressed ? 1 : 0);
    const stick = Math.abs(x) < 0.12 ? 0 : (Math.sign(x) * (Math.abs(x) - 0.12)) / 0.88;
    return {
      steer: cross || Math.sign(stick) * Math.abs(stick) ** 1.5,
      gas: pad.buttons[7]?.value ?? 0,
      brake: pad.buttons[6]?.value ?? 0,
      drift: Boolean(pad.buttons[0]?.pressed),
      turbo: Boolean(pad.buttons[2]?.pressed || pad.buttons[1]?.pressed),
    };
  }

  return {
    setActive(on) {
      active = on;
      held.clear();
      touched.clear();
      taps.clear();
    },
    read() {
      const on = new Set([...held].map((k) => KEYS[k]).concat([...touched.values()]));
      const pad = gamepad();
      const steer = (on.has("right") ? 1 : 0) - (on.has("left") ? 1 : 0);
      return {
        throttle: Math.max(on.has("gas") ? 1 : 0, pad.gas),
        brake: Math.max(on.has("brake") ? 1 : 0, pad.brake),
        steer: steer || pad.steer,
        handbrake: on.has("drift") || pad.drift,
        turbo: on.has("turbo") || pad.turbo,
      };
    },
    /** True once after each press. */
    pressed: (action) => taps.delete(action),
  };
}
