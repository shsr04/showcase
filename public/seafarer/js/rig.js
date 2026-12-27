// Note: Four-masted galleon rig: square fore and main, lateen mizzen and bonaventure, spritsail under the bowsprit.
export const MASTS = {
  fore: { s: 12.0, rake: 0.05, lowerTop: 26.4, topY: 25.2, topR: 1.45, topmastTop: 35.2, r: 0.36 },
  main: { s: 1.6, rake: -0.02, lowerTop: 29.6, topY: 28.4, topR: 1.75, topmastTop: 40.2, r: 0.46 },
  mizzen: { s: -7.6, rake: -0.04, lowerTop: 23.6, topY: 22.4, topR: 0.95, topmastTop: 0, r: 0.28 },
  bonav: { s: -13.6, rake: -0.05, lowerTop: 21.2, topY: 0, topR: 0, topmastTop: 0, r: 0.2 },
};

export const BOWSPRIT = { s: 9.6, y: 10.4, angle: 0.44, length: 17.5, r: 0.32 };

// Note: Yard heights are above the baseline; sheet heights are where the clews sit when the sail is fully set.
export const SAILS = [
  { id: 'mainCourse', kind: 'course', type: 'square', mast: 'main', yardY: 26.4, yardL: 21.5, topW: 19.0, botW: 20.5, drop: 11.6, level: 2, maxBrace: 0.72 },
  { id: 'foreCourse', kind: 'course', type: 'square', mast: 'fore', yardY: 23.6, yardL: 17.0, topW: 15.2, botW: 16.6, drop: 10.0, level: 1, maxBrace: 0.72 },
  { id: 'mainTop', kind: 'top', type: 'square', mast: 'main', yardY: 37.6, yardL: 11.2, topW: 9.8, botW: 16.4, drop: 7.6, level: 4, maxBrace: 0.72 },
  { id: 'foreTop', kind: 'top', type: 'square', mast: 'fore', yardY: 33.0, yardL: 9.2, topW: 8.0, botW: 13.0, drop: 6.3, level: 4, maxBrace: 0.72 },
  { id: 'sprit', kind: 'sprit', type: 'sprit', mast: 'bowsprit', yardY: 0, yardL: 10.4, topW: 9.6, botW: 9.0, drop: 4.4, level: 3, maxBrace: 0.5 },
  // Note: Lateen triangles in mast-local (s, y) coordinates: tack A, peak P, clew C.
  { id: 'mizzen', kind: 'lateen', type: 'lateen', mast: 'mizzen', A: [6.6, 13.4], P: [-6.8, 26.8], C: [-5.6, 13.6], level: 1, maxBrace: 0.95 },
  { id: 'bonav', kind: 'lateen', type: 'lateen', mast: 'bonav', A: [4.0, 15.6], P: [-6.2, 25.0], C: [-5.4, 15.8], level: 3, maxBrace: 0.95 },
];

export function sailArea(sail) {
  if (sail.type === 'lateen') {
    const [ax, ay] = sail.A, [px, py] = sail.P, [cx, cy] = sail.C;
    return 0.5 * Math.abs((px - ax) * (cy - ay) - (py - ay) * (cx - ax));
  }
  return 0.5 * (sail.topW + sail.botW) * sail.drop;
}

// Note: Spritsail hangs from its yard below the bowsprit, near two thirds of its length.
export function spritYardPos() {
  const t = 0.86 * BOWSPRIT.length;
  return { s: BOWSPRIT.s + Math.cos(BOWSPRIT.angle) * t, y: BOWSPRIT.y + Math.sin(BOWSPRIT.angle) * t - 0.6 };
}
