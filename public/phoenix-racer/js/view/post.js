import * as THREE from "three";

const VERTEX = "varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

function pass(uniforms, body) {
  return new THREE.ShaderMaterial({
    uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])),
    vertexShader: VERTEX,
    fragmentShader: `varying vec2 at; ${body}`,
    depthTest: false,
    depthWrite: false,
  });
}

/** Glow, speed blur, color fringes, grain and dark corners. */
export function createPost(renderer) {
  const target = (options) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, ...options });
  const main = target({ depthBuffer: true, samples: 4 });
  let retro = null;
  const glow = [target(), target(), target(), target()];
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const scene = new THREE.Scene().add(quad);

  const bright = pass({ map: null }, `uniform sampler2D map; void main() {
    vec3 c = min(texture2D(map, at).rgb, vec3(6.0)); float l = max(c.r, max(c.g, c.b));
    gl_FragColor = vec4(c * smoothstep(0.55, 1.3, l), 1.0); }`);
  const blur = pass({ map: null, dir: new THREE.Vector2() }, `uniform sampler2D map; uniform vec2 dir; void main() {
    vec3 c = texture2D(map, at).rgb * 0.227;
    c += (texture2D(map, at + dir * 1.385).rgb + texture2D(map, at - dir * 1.385).rgb) * 0.316;
    c += (texture2D(map, at + dir * 3.23).rgb + texture2D(map, at - dir * 3.23).rgb) * 0.0703;
    gl_FragColor = vec4(c, 1.0); }`);
  const mix = pass({ map: null, near: null, wide: null, rush: 0, time: 0, hurt: 0, retro: 0 }, `
    uniform sampler2D map; uniform sampler2D near; uniform sampler2D wide;
    uniform float rush; uniform float time; uniform float hurt; uniform float retro;
    float bayer(vec2 p) { vec2 a = mod(floor(p), 2.0), b = mod(floor(p / 2.0), 2.0);
      return (4.0 * (2.0 * a.x + 3.0 * a.y - 4.0 * a.x * a.y) + 2.0 * b.x + 3.0 * b.y - 4.0 * b.x * b.y) / 16.0; }
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + time) * 43758.5453); }
    void main() {
      vec2 d = at - vec2(0.5, 0.52); float r = dot(d, d);
      vec3 c = vec3(0.0); float jitter = hash(at) * 0.5;
      for (int i = 0; i < 7; i++) {
        float k = 1.0 - rush * r * 0.16 * (float(i) + jitter) / 7.0;
        vec2 q = vec2(0.5, 0.52) + d * k;
        c += texture2D(map, q).rgb;
      }
      c /= 7.0;
      c += texture2D(near, at).rgb * 0.24 + texture2D(wide, at).rgb * 0.26;
      c *= 1.75;
      c = c * (1.0 + c * 0.12) / (1.0 + c * 0.5);
      c *= 1.0 - smoothstep(0.14, 0.62, r) * 0.55;
      c.r += hurt * smoothstep(0.1, 0.5, r) * 0.25;
      gl_FragColor = vec4(max(c, 0.0), 1.0);
      #include <colorspace_fragment>
      vec3 steps = vec3(31.0, 63.0, 31.0);
      if (retro > 0.5) gl_FragColor.rgb = floor(gl_FragColor.rgb * steps + bayer(gl_FragCoord.xy)) / steps;
    }`);

  const draw = (material, to) => {
    quad.material = material;
    renderer.setRenderTarget(to);
    renderer.render(scene, camera);
  };
  function soften(from, a, b, spread) {
    blur.uniforms.map.value = from.texture;
    blur.uniforms.dir.value.set(spread / a.width, 0);
    draw(blur, a);
    blur.uniforms.map.value = a.texture;
    blur.uniforms.dir.value.set(0, spread / b.height);
    draw(blur, b);
  }

  return {
    resize(w, h, options) {
      if (retro !== Boolean(options.retro)) {
        retro = Boolean(options.retro);
        mix.uniforms.retro.value = retro ? 1 : 0;
        main.samples = retro ? 0 : 4;
        main.dispose();
      }
      main.setSize(w, h);
      for (const [i, t] of glow.entries()) {
        const k = i < 2 ? 3 : 8;
        t.setSize(Math.max(2, Math.round(w / k)), Math.max(2, Math.round(h / k)));
      }
    },
    render(world, eye, { rush, hurt }) {
      renderer.setRenderTarget(main);
      renderer.render(world, eye);
      bright.uniforms.map.value = main.texture;
      draw(bright, glow[0]);
      soften(glow[0], glow[1], glow[0], 1);
      soften(glow[0], glow[3], glow[2], 1);
      soften(glow[2], glow[3], glow[2], 1.8);
      Object.assign(mix.uniforms.map, { value: main.texture });
      mix.uniforms.near.value = glow[0].texture;
      mix.uniforms.wide.value = glow[2].texture;
      mix.uniforms.rush.value = rush;
      mix.uniforms.hurt.value = hurt;
      mix.uniforms.time.value = (performance.now() / 1000) % 60;
      draw(mix, null);
    },
    dispose() {
      for (const t of [main, ...glow]) t.dispose();
      for (const m of [bright, blur, mix]) m.dispose();
      quad.geometry.dispose();
    },
  };
}
