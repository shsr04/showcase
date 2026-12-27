// Note: Parametric lines plan of a mid-16th-century Portuguese galleon (model frame: z forward, y up from keel, x to port).
export const HULL = {
  beam: 10.6,
  draft: 4.5,
  maxBeamY: 4.3,
  tuckY: 4.95,
  keelHalf: 0.2,
  keelDepth: 0.45,
  mainDeckRise: 1.1,
  sterncastleFront: -4.6,
  poopFront: -11.2,
  forecastleBack: 10.4,
  tolda: 12.0,      // Note: Top of sterncastle sides (quarterdeck rail).
  poop: 14.3,       // Note: Top of the poop (chapitéu) sides.
  forecastle: 11.5, // Note: Top of the forecastle sides.
};

// Note: Lower-tier gunports sit with their sills only about 1.1 m above the design waterline.
export const LOWER_PORTS = { y: 5.95, size: 0.62, s: [-9.2, -6.4, -3.6, -0.8, 2.0, 4.8, 7.6] };
export const UPPER_PORTS = { size: 0.5, s: [-3.0, -0.4, 2.2, 4.8, 7.4] };

export function sStern(y) { return -15.3 - 0.24 * Math.max(0, y); }
export function sStem(y) { return 13.4 + 6.4 * Math.pow(Math.max(0, Math.min(y, 13)) / 9.5, 1.55); }

function smooth(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Note: Main deck sheer: rail height rising strongly aft and moderately forward.
export function railY(s) {
  const t = (s + 16) / 36;
  return 8.55 + 1.25 * Math.pow(Math.max(0, 1 - t * 1.7), 2) + 1.35 * Math.pow(Math.max(0, t - 0.55) / 0.45, 2.4);
}
export function mainDeckY(s) { return railY(s) - HULL.mainDeckRise; }

// Note: Topside height including the castles.
export function topY(s) {
  if (s <= HULL.poopFront) return HULL.poop + (HULL.poopFront - s) * 0.04;
  if (s <= HULL.sterncastleFront) return HULL.tolda + (HULL.sterncastleFront - s) * 0.03;
  if (s >= HULL.forecastleBack) return HULL.forecastle + (s - HULL.forecastleBack) * 0.06;
  return railY(s);
}

function transomRatio(y) { return 0.7 * smooth(HULL.tuckY - 0.2, HULL.tuckY + 1.9, y); }

// Note: Section fullness exponent: full midship sections with a round bilge, sharp rise of floor at the ends.
function sectionShape(y, n) {
  const ym = HULL.maxBeamY;
  if (y <= ym) {
    const r = (ym - y) / ym;
    return Math.pow(Math.max(0, 1 - Math.pow(r, n)), 1 / n);
  }
  // Note: Tumblehome above the maximum breadth.
  const t = (y - ym) / (9.2 - ym);
  return 1 - 0.165 * Math.pow(t, 1.45);
}

// Note: Half-breadth at longitudinal station s and height y.
export function halfBreadth(s, y) {
  const a = sStern(y), b = sStem(y);
  const u = Math.max(0, Math.min(1, (s - a) / (b - a)));
  const x = 2 * u - 1;
  const endness = Math.abs(x);
  const n = 3.3 - 2.0 * Math.pow(endness, 1.8);
  let w;
  if (x >= 0) {
    // Note: Bow waterlines, finer low down and flaring above the waterline.
    const p = 2.0 + 0.16 * Math.min(y, 10);
    w = Math.pow(Math.max(0, 1 - Math.pow(x, p)), 0.62 + 0.02 * y);
  } else {
    const tw = transomRatio(y);
    const base = Math.pow(Math.max(0, 1 - Math.pow(-x, 2.3)), 0.72);
    w = tw + (1 - tw) * base;
  }
  const hb = (HULL.beam / 2) * w * sectionShape(Math.max(0, y), n);
  return Math.max(HULL.keelHalf, hb);
}

// Note: Outward surface normal estimated by finite differences of the half-breadth function (port side).
export function hullNormal(s, y) {
  const e = 0.05;
  const dbs = (halfBreadth(s + e, y) - halfBreadth(s - e, y)) / (2 * e);
  const dby = (halfBreadth(s, y + e) - halfBreadth(s, y - e)) / (2 * e);
  const nx = 1, ny = -dby, nz = -dbs;
  const l = Math.hypot(nx, ny, nz);
  return [nx / l, ny / l, nz / l];
}

// Note: GLSL twin of the lines above, so shaders can test points against the exact hull (model frame, metres).
export const HULL_GLSL = /* glsl */`
float hullSmooth(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float hullStern(float y) { return -15.3 - 0.24 * max(0.0, y); }
float hullStem(float y) { return 13.4 + 6.4 * pow(clamp(y, 0.0, 13.0) / 9.5, 1.55); }
float hullRailY(float s) {
  float t = (s + 16.0) / 36.0;
  return 8.55 + 1.25 * pow(max(0.0, 1.0 - t * 1.7), 2.0) + 1.35 * pow(max(0.0, t - 0.55) / 0.45, 2.4);
}
float hullDeckY(float s) { return hullRailY(s) - ${HULL.mainDeckRise.toFixed(3)}; }
float hullSection(float y, float n) {
  const float ym = ${HULL.maxBeamY.toFixed(3)};
  if (y <= ym) { float r = (ym - y) / ym; return pow(max(0.0, 1.0 - pow(r, n)), 1.0 / n); }
  float t = (y - ym) / (9.2 - ym);
  return 1.0 - 0.165 * pow(t, 1.45);
}
float hullHalfBreadth(float s, float y) {
  float a = hullStern(y), b = hullStem(y);
  float u = clamp((s - a) / (b - a), 0.0, 1.0);
  float x = 2.0 * u - 1.0;
  float n = 3.3 - 2.0 * pow(abs(x), 1.8);
  float w;
  if (x >= 0.0) {
    float p = 2.0 + 0.16 * min(y, 10.0);
    w = pow(max(0.0, 1.0 - pow(x, p)), 0.62 + 0.02 * y);
  } else {
    float tw = 0.7 * hullSmooth(${(HULL.tuckY - 0.2).toFixed(3)}, ${(HULL.tuckY + 1.9).toFixed(3)}, y);
    float base = pow(max(0.0, 1.0 - pow(-x, 2.3)), 0.72);
    w = tw + (1.0 - tw) * base;
  }
  return max(${HULL.keelHalf.toFixed(3)}, ${(HULL.beam / 2).toFixed(3)} * w * hullSection(max(0.0, y), n));
}
// Note: True when a model-frame point lies within the hull's outline at any height above the keel: the hull is solid,
// Note: so no sea surface may show inside it, on deck or below (water coming aboard would need its own simulation).
bool insideHull(vec3 m, float shrink) {
  if (m.y < -${HULL.keelDepth.toFixed(3)}) return false;
  float y = clamp(m.y, 0.0, 12.0);
  if (m.z > hullStem(y) || m.z < hullStern(y)) return false;
  return abs(m.x) < hullHalfBreadth(m.z, y) - shrink;
}
// Note: Signed inset of a model-frame point into the hull's outline, positive inside the planking; -1 beyond the ends,
// Note: below the keel or above the main rail, so sprites straddling the side can fade softly into the hull.
float hullInset(vec3 m) {
  if (m.y < -${HULL.keelDepth.toFixed(3)}) return -1.0;
  float y = clamp(m.y, 0.0, 12.0);
  if (m.z > hullStem(y) || m.z < hullStern(y) || m.y > hullRailY(m.z) + 0.3) return -1.0;
  return hullHalfBreadth(m.z, y) - abs(m.x);
}
`;
