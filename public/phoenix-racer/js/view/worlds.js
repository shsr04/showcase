/**
 * What the surfaces of each world look like. Colors run from dark to light.
 * `soil` shapes the ground: cracks, stones, ripples and glowing veins.
 * `liquid` paints a lake, `ads` picks the signs beside the road.
 */
export const WORLDS = {
  day: {
    road: [0x1c181a, 0x3a3334, 0x5b4f4c, 0x75655c], line: "214,150,70", dirt: "96,44,20",
    metal: [0x2a2220, 0x54443c, 0x7a6352, 0x94806c], rust: "138,58,20", stripe: "#c8781c",
    rock: [0x1e1210, 0x4a2a20, 0x7c4830, 0xa06a48], strata: 5,
    ground: [0x24140f, 0x55301f, 0x83502f, 0xa87248], soil: { cracks: 26, stones: 34 },
    env: [0x0a0404, 0x5a1a0c, 0xff8a3c, 0x140808], ads: [0, 1, 4, 3],
  },
  dusk: {
    road: [0x14161c, 0x2b2e37, 0x444851, 0x5f636c], line: "196,204,214", dirt: "14,18,26",
    metal: [0x1d2028, 0x3a3f4c, 0x585f6e, 0x767e8c], rust: "96,52,34", stripe: "#b8bcc4",
    rock: [0x12131a, 0x2a2c38, 0x454856, 0x62667a], strata: 2,
    ground: [0x101218, 0x24262e, 0x3c3e48, 0x565a62], soil: { cracks: 10, stones: 90 },
    env: [0x05060c, 0x1c2a4c, 0x6cdcff, 0x0a0a12], ads: [0, 1, 2, 3], city: true,
  },
  night: {
    road: [0x1a2228, 0x3a4850, 0x5e707a, 0x90a4ae], line: "220,96,70", dirt: "200,226,238", icy: true,
    metal: [0x1e2a30, 0x3e4f58, 0x62767e, 0x8b9ea6], rust: "110,56,36", stripe: "#c2401f",
    rock: [0x16222a, 0x35484f, 0x66808a, 0xa9c2cc], strata: 3,
    ground: [0x33464f, 0x6d8791, 0xa6bec8, 0xdcecf2], soil: { cracks: 3, stones: 34, ripple: 0.1 },
    env: [0x02060a, 0x123a44, 0xc4f4ff, 0x081014], ads: [1, 4, 5, 3],
  },
  mire: {
    road: [0x12160f, 0x2a3122, 0x474f38, 0x66704e], line: "206,214,90", dirt: "34,52,12",
    metal: [0x182018, 0x36442e, 0x566648, 0x7e8c62], rust: "124,70,22", stripe: "#a8b82a",
    rock: [0x0e140c, 0x28341c, 0x465430, 0x6e7c4a], strata: 2,
    ground: [0x0c1208, 0x202c12, 0x3c4a1e, 0x66742e], soil: { cracks: 4, stones: 20, ripple: 0.05, blots: "150,220,40" },
    env: [0x040804, 0x20400c, 0xc8ff50, 0x0a1206], ads: [5, 4, 1, 6],
    liquid: [0x0a1a08, 0x1c4a10, 0x4e9a1c, 0xb4f040],
  },
  forge: {
    road: [0x100c0c, 0x272020, 0x403534, 0x5c4c48], line: "232,150,40", dirt: "20,8,6",
    metal: [0x181212, 0x3a2c28, 0x5e4840, 0x86685a], rust: "150,54,14", stripe: "#d8901c",
    rock: [0x0a0606, 0x201414, 0x3a2422, 0x5c3a32], strata: 1,
    ground: [0x080505, 0x1a100e, 0x302020, 0x4a302a], soil: { cracks: 14, stones: 40, veins: ["rgba(255,70,10,0.5)", "#ffb030"] },
    env: [0x080202, 0x4c0c04, 0xffa030, 0x1a0604], ads: [6, 4, 7, 2],
    liquid: [0x3a0600, 0xb42800, 0xff7a10, 0xfff0a0],
  },
  bone: {
    road: [0x262220, 0x4c4640, 0x746c60, 0x9a9080], line: "240,236,220", dirt: "150,132,98",
    metal: [0x2c2824, 0x5a5248, 0x887c6a, 0xb4a68e], rust: "128,72,34", stripe: "#a83a22",
    rock: [0x4a4236, 0x867a64, 0xb8aa8c, 0xe6dcc2], strata: 7,
    ground: [0x5c503c, 0x8c7c5e, 0xb4a480, 0xd8caa6], soil: { cracks: 20, stones: 26, ripple: 0.14 },
    env: [0x1c1610, 0x7a6444, 0xfff0c8, 0x2c241a], ads: [1, 6, 4, 0],
  },
  orbit: {
    road: [0x16181e, 0x323640, 0x545a66, 0x7c8492], line: "255,196,70", dirt: "10,12,18",
    metal: [0x30343c, 0x6a707c, 0x9ca2ae, 0xd0d4dc], rust: "90,80,74", stripe: "#e0a020",
    rock: [0x1a1c22, 0x3a3e48, 0x62687a, 0x9298a8], strata: 1,
    ground: [0x101218, 0x24262e, 0x3c3e48, 0x565a62], soil: { cracks: 2, stones: 10 },
    env: [0x020204, 0x0c1430, 0xfff2d8, 0x2a1408], ads: [4, 7, 6, 3],
  },
  zero: {
    road: [0x0c0a12, 0x1e1a2a, 0x342e46, 0x504866], line: "244,238,255", dirt: "12,6,24",
    metal: [0x14101e, 0x2c263c, 0x4a4262, 0x746a92], rust: "70,34,80", stripe: "#e8e2ff",
    rock: [0x06040c, 0x14101e, 0x282238, 0x443a5c], strata: 2,
    ground: [0x07050e, 0x161022, 0x2a2140, 0x443660], soil: { cracks: 12, stones: 24, veins: ["rgba(130,50,255,0.4)", "#d8b4ff"] },
    env: [0x06020e, 0x3a1070, 0xf0d8ff, 0x0c0616], ads: [7, 4, 0, 6],
  },
};
