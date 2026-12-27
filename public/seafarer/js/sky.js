import * as THREE from 'three';

// Note: Preetham-style daylight with a drifting broken cumulus deck, shared by sky dome, water and environment.
export const SKY_GLSL = /* glsl */`
uniform vec3 uSunDir;
uniform vec2 uCloudShift;
uniform float uCloudCover;
uniform float uTurbidity;

const float SKY_PI = 3.141592653589793;
const vec3 SKY_UP = vec3(0.0, 1.0, 0.0);
const vec3 TOTAL_RAYLEIGH = vec3(5.804542996261093E-6, 1.3562911419845635E-5, 3.0265902468824876E-5);
const vec3 MIE_CONST = vec3(1.8399918514433978E14, 2.7798023919660528E14, 4.0790479543861094E14);
const float CLOUD_ALT = 1700.0;

float skyHash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float skyNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(skyHash(i), skyHash(i + vec2(1, 0)), u.x), mix(skyHash(i + vec2(0, 1)), skyHash(i + vec2(1, 1)), u.x), u.y);
}
float cloudField(vec2 p, int oct) {
  p = (p + uCloudShift) / 2000.0;
  float a = 0.5, s = 0.0;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    s += a * skyNoise(p);
    p = rot * p * 2.07 + 17.3;
    a *= 0.5;
  }
  return s;
}
float cloudCoverage(vec2 p, int oct) {
  float f = cloudField(p, oct);
  return smoothstep(uCloudCover, uCloudCover + 0.22, f);
}

// Note: Terms that depend on the sun alone; skyPrepare() must run once at the start of main().
vec3 skyBetaR;
vec3 skyBetaM;
float skySunE;
float skyDusk;
float skyGamma;
void skyPrepare() {
  float sunY = uSunDir.y;
  float sunfade = 1.0 - clamp(1.0 - exp(sunY * 450000.0 / 450000.0), 0.0, 1.0);
  float rayleighCoef = 1.6 - (1.0 - sunfade);
  skyBetaR = TOTAL_RAYLEIGH * rayleighCoef;
  skyBetaM = 0.434 * (0.2 * uTurbidity) * 10E-18 * MIE_CONST * 0.0045;
  float zc = clamp(sunY, -1.0, 1.0);
  skySunE = 1000.0 * max(0.0, 1.0 - exp(-((1.6110731556870734 - acos(zc)) / 1.5)));
  skyDusk = clamp(pow(1.0 - sunY, 5.0), 0.0, 1.0);
  skyGamma = 1.0 / (1.2 + 1.2 * sunfade);
}

vec3 skyAtmosphere(vec3 dir, out vec3 sunTerm) {
  vec3 betaR = skyBetaR, betaM = skyBetaM;
  float sunE = skySunE;
  vec3 d = dir;
  d.y = max(d.y, 0.0);
  d = normalize(d + vec3(0.0, 0.0001, 0.0));
  float zenith = acos(max(0.0, d.y));
  float inv = 1.0 / (cos(zenith) + 0.15 * pow(93.885 - zenith * 180.0 / SKY_PI, -1.253));
  vec3 Fex = exp(-(betaR * 8.4E3 * inv + betaM * 1.25E3 * inv));
  float cosT = dot(d, uSunDir);
  float rPhase = 0.05968310365946075 * (1.0 + pow(cosT * 0.5 + 0.5, 2.0));
  float g = 0.8, g2 = g * g;
  float mPhase = 0.07957747154594767 * (1.0 - g2) / pow(1.0 - 2.0 * g * cosT + g2, 1.5);
  vec3 bt = (betaR * rPhase + betaM * mPhase) / (betaR + betaM);
  vec3 Lin = pow(sunE * bt * (1.0 - Fex), vec3(1.5));
  Lin *= mix(vec3(1.0), pow(sunE * bt * Fex, vec3(0.5)), skyDusk);
  vec3 L0 = vec3(0.1) * Fex;
  float sundisk = smoothstep(0.99996, 0.99999, cosT);
  sunTerm = sunE * 19000.0 * Fex * sundisk * 0.04;
  vec3 col = (Lin + L0) * 0.04 + vec3(0.0, 0.0003, 0.00075);
  return pow(col, vec3(skyGamma));
}

// Note: Full sky radiance with clouds; origin is the viewer position used for the cloud plane intersection.
// Note: base returns the cloudless atmosphere in the same direction, for callers that need it too.
vec3 skyRadiance(vec3 dir, vec3 origin, bool withSun, int oct, out vec3 base) {
  vec3 sunTerm;
  base = skyAtmosphere(dir, sunTerm);
  vec3 col = base + (withSun ? sunTerm : vec3(0.0));
  if (dir.y > 0.003) {
    float t = (CLOUD_ALT - origin.y) / dir.y;
    vec2 p = origin.xz + dir.xz * t;
    float dens = cloudField(p, oct);
    float c = smoothstep(uCloudCover, uCloudCover + 0.22, dens);
    // Note: Cheap self-shadowing: density sampled toward the sun darkens the cloud base.
    float toward = cloudField(p + uSunDir.xz / max(uSunDir.y, 0.15) * 300.0, max(oct - 2, 2));
    float shadowing = clamp((toward - uCloudCover) * 3.0, 0.0, 1.0);
    vec3 sunCol = vec3(1.0, 0.88, 0.74) * (0.7 + 0.3 * smoothstep(0.0, 0.5, uSunDir.y));
    float mu = dot(dir, uSunDir);
    float silver = pow(max(mu, 0.0), 10.0) * (1.0 - c) * 3.0 + pow(max(mu, 0.0), 3.0) * 0.4;
    float thick = clamp((dens - uCloudCover) * 4.0, 0.0, 1.0);
    vec3 baseCol = vec3(0.42, 0.46, 0.54) * (1.0 - 0.35 * thick);
    vec3 cloudCol = mix(sunCol * 1.55, baseCol, shadowing * 0.85) + sunCol * silver;
    cloudCol *= 0.9 + 0.2 * smoothstep(0.0, 0.3, dir.y);
    float fade = smoothstep(0.003, 0.09, dir.y);
    float a = c * fade;
    col = mix(col, cloudCol, a);
    // Note: Distant cloud layer merges into the horizon haze.
    col = mix(col, base * 0.95 + 0.05, (1.0 - fade) * 0.35 * smoothstep(0.0, 0.01, dir.y));
  }
  return col;
}
vec3 skyRadiance(vec3 dir, vec3 origin, bool withSun, int oct) {
  vec3 base;
  return skyRadiance(dir, origin, withSun, oct, base);
}

// Note: Fraction of direct sun reaching a sea-level point through the cloud layer.
float cloudShadow(vec3 p) {
  vec2 q = p.xz + uSunDir.xz / max(uSunDir.y, 0.1) * (CLOUD_ALT - p.y);
  return 1.0 - 0.75 * cloudCoverage(q, 3);
}
`;

export function skyUniforms() {
  return {
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uCloudShift: { value: new THREE.Vector2() },
    uCloudCover: { value: 0.5 },
    uTurbidity: { value: 3.2 },
  };
}

export class SkyDome {
  constructor(uniforms) {
    this.material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vDir = position;
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: /* glsl */`
        varying vec3 vDir;
        uniform vec3 uOrigin;
        uniform float uNoSun;
        ${SKY_GLSL}
        void main() {
          skyPrepare();
          vec3 d = normalize(vDir);
          vec3 c = skyRadiance(d, uOrigin, uNoSun < 0.5, 6);
          if (d.y < 0.0) c = mix(c, vec3(0.025, 0.05, 0.07), (1.0 - smoothstep(-0.08, 0.0, d.y)));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.material.uniforms.uOrigin = { value: new THREE.Vector3() };
    this.material.uniforms.uNoSun = { value: 0 };
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), this.material);
    this.mesh.scale.setScalar(90000);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }
}

// Note: CPU twin of the sun transmittance used to colour the directional light.
export function sunTransmittance(sunY, turbidity) {
  const sunfade = 1 - Math.min(1, Math.max(0, 1 - Math.exp(sunY)));
  const rc = 1.6 - (1 - sunfade);
  const TR = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
  const MC = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];
  const zenith = Math.acos(Math.max(0, sunY));
  const inv = 1 / (Math.cos(zenith) + 0.15 * Math.pow(93.885 - zenith * 180 / Math.PI, -1.253));
  return TR.map((t, i) => Math.exp(-(t * rc * 8.4e3 * inv + 0.434 * 0.2 * turbidity * 10e-18 * MC[i] * 0.0045 * 1.25e3 * inv)));
}
