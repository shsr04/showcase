import { spiral } from "./shapes.js";

/** Cinder Works: a spiral down into the foundry pit, two loops and the climb out. */
export default {
  id: "forge",
  name: "Cinder Works",
  side: "forge",
  laps: 3,
  width: 12,
  wall: 1.3,
  grip: 1,
  nodes: [
    { p: [0, 0, 0] },
    { p: [0, 0, 130] },
    { p: [-45, -1, 225] },
    ...spiral({ at: [-150, 190], radius: 66, from: 90, sweep: 450, heights: [-3, -23], bank: 0.9, kind: "tunnel" }),
    { p: [-235, -25, 100] },
    { p: [-265, -26, 0] },
    { p: [-265, -26, -75], kind: "jump", ramp: 3.8 },
    { p: [-265, -33, -124] },
    { p: [-262, -34, -240], bank: 1 },
    { p: [-195, -32, -318] },
    { p: [-90, -30, -325], kind: "loop", dir: [1, 0], length: 170, shift: 20 },
    { p: [12, -30, -311.7], kind: "loop", dir: [1, 0], length: 170, shift: 20 },
    { p: [120, -28, -297] },
    { p: [215, -18, -285], bank: 1.1 },
    { p: [262, -7, -205] },
    { p: [225, 2, -125], bank: 0.9 },
    { p: [135, 2, -98] },
    { p: [55, 0, -155], kind: "repair" },
    { p: [4, 0, -78] },
  ],
  boosts: [
    { node: 0, d: 80, x: -2 },
    { node: 14, d: 50, x: 0 },
    { node: 17, d: 30, x: 0 },
    { node: 24, d: 40, x: 0 },
  ],
};
