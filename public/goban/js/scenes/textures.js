/**
 * Procedural textures: kaya wood, slate and shell stones, soft shadows.
 * Drawn once with Canvas 2D into Phaser canvas textures; no image assets.
 */

export const STONE_PX = 160;
export const WHITE_VARIANTS = 4;

/** Small deterministic PRNG so the wood looks the same on every load. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Kaya board surface with straight grain (masame), soft figure and fine pores.
 * @param {CanvasRenderingContext2D} g
 * @param {number} w
 * @param {number} h
 */
function drawKaya(g, w, h) {
  const r = rng(7);
  const base = g.createLinearGradient(0, 0, w, h);
  base.addColorStop(0, '#e9c47e');
  base.addColorStop(0.5, '#e0b46a');
  base.addColorStop(1, '#d6a65a');
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);

  // Note: broad soft bands give the slow colour drift of real kaya.
  for (let i = 0; i < 14; i++) {
    const x = r() * w;
    const bw = 30 + r() * 120;
    const grad = g.createLinearGradient(x - bw, 0, x + bw, 0);
    const a = 0.04 + r() * 0.07;
    const tone = r() < 0.5 ? `rgba(176,112,48,${a})` : `rgba(250,220,160,${a})`;
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.5, tone);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - bw, 0, bw * 2, h);
  }

  // Note: fine straight grain lines with a slight wave.
  for (let i = 0; i < 420; i++) {
    const x0 = r() * w;
    const amp = 1 + r() * 5;
    const freq = 0.002 + r() * 0.006;
    const phase = r() * Math.PI * 2;
    const dark = r() < 0.8;
    const a = dark ? 0.03 + r() * 0.1 : 0.04 + r() * 0.06;
    g.strokeStyle = dark ? `rgba(140,82,28,${a})` : `rgba(255,236,190,${a})`;
    g.lineWidth = 0.4 + r() * (dark ? 1.8 : 1.2);
    g.beginPath();
    for (let y = -10; y <= h + 10; y += 16) {
      const x = x0 + Math.sin(y * freq + phase) * amp + Math.sin(y * 0.031 + phase) * 0.6;
      if (y === -10) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }

  // Note: pores and speckle break up the gradients.
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  for (let p = 0; p < d.length; p += 4) {
    const n = (r() - 0.5) * 9;
    d[p] += n;
    d[p + 1] += n;
    d[p + 2] += n * 0.8;
  }
  g.putImageData(img, 0, 0);

  // Note: gentle sheen from the top-left and a darker rim.
  const sheen = g.createRadialGradient(w * 0.3, h * 0.25, 10, w * 0.5, h * 0.5, w * 0.8);
  sheen.addColorStop(0, 'rgba(255,240,205,0.16)');
  sheen.addColorStop(0.6, 'rgba(255,240,205,0)');
  sheen.addColorStop(1, 'rgba(90,50,15,0.22)');
  g.fillStyle = sheen;
  g.fillRect(0, 0, w, h);
}

/** Slate stone: near-black with a soft specular highlight. */
function drawSlate(g, s) {
  const c = s / 2;
  const rad = s / 2 - 2;
  const body = g.createRadialGradient(c - rad * 0.32, c - rad * 0.38, rad * 0.05, c, c, rad);
  body.addColorStop(0, '#5f5f62');
  body.addColorStop(0.28, '#2c2c2f');
  body.addColorStop(0.75, '#141416');
  body.addColorStop(1, '#070708');
  g.fillStyle = body;
  g.beginPath();
  g.arc(c, c, rad, 0, Math.PI * 2);
  g.fill();
  const spec = g.createRadialGradient(c - rad * 0.36, c - rad * 0.42, 0, c - rad * 0.36, c - rad * 0.42, rad * 0.32);
  spec.addColorStop(0, 'rgba(255,255,255,0.32)');
  spec.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = spec;
  g.beginPath();
  g.arc(c, c, rad, 0, Math.PI * 2);
  g.fill();
  // Note: faint rim light from the board below.
  const rim = g.createRadialGradient(c, c, rad * 0.82, c, c, rad);
  rim.addColorStop(0, 'rgba(120,90,50,0)');
  rim.addColorStop(1, 'rgba(120,90,50,0.18)');
  g.fillStyle = rim;
  g.beginPath();
  g.arc(c, c, rad, 0, Math.PI * 2);
  g.fill();
}

/** Clamshell stone: warm white body with fine curved growth stripes. */
function drawShell(g, s, variant) {
  const r = rng(101 + variant * 31);
  const c = s / 2;
  const rad = s / 2 - 2;
  const body = g.createRadialGradient(c - rad * 0.3, c - rad * 0.36, rad * 0.05, c, c, rad);
  body.addColorStop(0, '#ffffff');
  body.addColorStop(0.45, '#f4f1ea');
  body.addColorStop(0.85, '#dcd6c9');
  body.addColorStop(1, '#bdb5a5');
  g.save();
  g.beginPath();
  g.arc(c, c, rad, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = body;
  g.fillRect(0, 0, s, s);
  const ang = r() * Math.PI * 2;
  const ox = c + Math.cos(ang) * rad * 2.4;
  const oy = c + Math.sin(ang) * rad * 2.4;
  for (let k = 0; k < 26; k++) {
    const rr = rad * 1.5 + k * (rad * 0.075) + r() * 2;
    g.strokeStyle = `rgba(150,140,120,${0.05 + r() * 0.07})`;
    g.lineWidth = 0.6 + r() * 1.1;
    g.beginPath();
    g.arc(ox, oy, rr, 0, Math.PI * 2);
    g.stroke();
  }
  const spec = g.createRadialGradient(c - rad * 0.34, c - rad * 0.4, 0, c - rad * 0.34, c - rad * 0.4, rad * 0.4);
  spec.addColorStop(0, 'rgba(255,255,255,0.75)');
  spec.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = spec;
  g.fillRect(0, 0, s, s);
  g.restore();
  g.strokeStyle = 'rgba(120,108,88,0.35)';
  g.lineWidth = 1;
  g.beginPath();
  g.arc(c, c, rad - 0.5, 0, Math.PI * 2);
  g.stroke();
}

function drawShadow(g, s) {
  const c = s / 2;
  const grad = g.createRadialGradient(c, c, s * 0.2, c, c, s / 2);
  grad.addColorStop(0, 'rgba(40,20,5,0.55)');
  grad.addColorStop(0.6, 'rgba(40,20,5,0.3)');
  grad.addColorStop(1, 'rgba(40,20,5,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
}

/** Soft rectangular drop shadow for the board block. */
function drawBoardShadow(g, w, h, blur) {
  g.filter = `blur(${blur}px)`;
  g.fillStyle = 'rgba(0,0,0,0.6)';
  g.fillRect(blur * 2, blur * 2, w - blur * 4, h - blur * 4);
  g.filter = 'none';
}

function canvasTex(scene, key, w, h, draw) {
  if (scene.textures.exists(key)) return;
  const t = scene.textures.createCanvas(key, w, h);
  draw(t.context, w, h);
  t.refresh();
}

/**
 * Creates every texture once per game instance.
 * @param {Phaser.Scene} scene
 */
export function makeTextures(scene) {
  canvasTex(scene, 'kaya', 1024, 1024, drawKaya);
  canvasTex(scene, 'stone1', STONE_PX, STONE_PX, (g, s) => drawSlate(g, s));
  for (let v = 0; v < WHITE_VARIANTS; v++) canvasTex(scene, `stone2_${v}`, STONE_PX, STONE_PX, (g, s) => drawShell(g, s, v));
  canvasTex(scene, 'stoneShadow', STONE_PX, STONE_PX, (g, s) => drawShadow(g, s));
  canvasTex(scene, 'boardShadow', 256, 256, (g, w, h) => drawBoardShadow(g, w, h, 14));
}
