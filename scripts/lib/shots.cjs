// Note: screenshot helpers; the game renders only here (one __halcyon.render), and files go to the directory the evidence rules pick (dev/ for dev-loop runs).
const fs = require('fs');
const path = require('path');

// Note: renders one frame with the current state, optionally after turning to yaw (one step frame, as in the old route probe), then waits for the compositor.
exports.renderAt = (page, yaw) => page.evaluate(async (yaw) => {
  const X = window.__halcyon;
  if (yaw !== undefined && yaw !== null) { X.look(yaw, 0); X.step(1); }
  if (window.__walk) window.__walk.frames += 1;
  X.render();
  const q = window.__walk ? window.__walk.cur() : null, a = H.player.snapshot();
  return { at: q, yawDeg: a.yaw !== undefined ? Math.round(((a.yaw * 180) / Math.PI) * 10) / 10 : null, gameT: Math.round(H.ops.clock.t * 100) / 100, clock: H.ops.clock.fmt() };
}, yaw);

// Note: realtime mode keeps the old fixed 500 ms settle; unpaced mode waits for two animation frames, which is when the drawn canvas has been presented.
exports.present = (page, pace) => (pace === 'realtime' ? page.waitForTimeout(500) : page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));

// Note: shot = render + present + PNG; capture=false renders only (fixture capture keeps the same frame sequence without writing files).
exports.shot = async (page, { dir, file, yaw, pace, capture = true }) => {
  const info = await exports.renderAt(page, yaw);
  if (!capture) return Object.assign({ file: null }, info);
  await exports.present(page, pace);
  fs.mkdirSync(dir, { recursive: true });
  const full = path.join(dir, file);
  await page.screenshot({ path: full, timeout: 180000 });
  return Object.assign({ file: full }, info);
};
