// Note: All physical constants and the chosen ocean site live here.
export const G = 9.81;
export const RHO_WATER = 1025;
export const RHO_AIR = 1.225;
export const NU_WATER = 1.19e-6;
export const DEG = Math.PI / 180;

// Note: Site south of the Agulhas Bank, off Cabo das Agulhas (the "Cabo das Tormentas" waters), austral winter.
export const SITE = {
  name: 'South of Cabo das Agulhas',
  lat: -36.8,
  lon: 21.0,
  year: 1535, month: 7, day: 1,     // Note: Julian calendar date, converted for the solar calculation.
  localSolarHour: 14.6,
  depth: 2600,                       // Note: Deep water, so the deep-water dispersion relation holds.
};

// Note: Wind sea driven by a post-frontal westerly gale (Beaufort 7).
export const WIND = {
  u10: 14.0,
  fromDeg: 290,
  fetch: 300e3,
  gustiness: 0.13,
  dirWobbleDeg: 7,
};

// Note: Long Southern Ocean swell arriving from the south-west.
export const SWELL = {
  hs: 4.5,
  tp: 14.0,
  fromDeg: 235,
  gamma: 5.0,
  spread: 24,
};

// Note: Agulhas Current, flowing south-west along the shelf edge, against the swell.
export const CURRENT = {
  speed: 1.3,
  towardDeg: 228,
};

// Note: Spectral cascades; each cascade owns a disjoint band of wavelengths.
export const CASCADES = [
  { L: 1536, N: 256, lambdaMax: Infinity, lambdaMin: 48 },
  { L: 223,  N: 256, lambdaMax: 48,       lambdaMin: 3.6 },
  { L: 37.3, N: 256, lambdaMax: 3.6,      lambdaMin: 0.6 },
  // Note: Ripples below the water mesh resolution; they only shape normals and sun glints.
  { L: 6.1,  N: 256, lambdaMax: 0.6,      lambdaMin: 0.06 },
];
export const CPU_N = 128;
export const CHOP = 0.85;
export const REPEAT_T = 2000;

// Note: Compass bearing to a world direction, north is -z and east is +x.
export function bearingVec(deg) {
  const r = deg * DEG;
  return { x: Math.sin(r), z: -Math.cos(r) };
}

export function windToward() { return bearingVec(WIND.fromDeg + 180); }
export function swellToward() { return bearingVec(SWELL.fromDeg + 180); }
export function currentVec() {
  const d = bearingVec(CURRENT.towardDeg);
  return { x: d.x * CURRENT.speed, z: d.z * CURRENT.speed };
}
