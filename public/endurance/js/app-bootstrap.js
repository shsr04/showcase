'use strict';
window.__HALCYON_SCRIPT_FILES = ["00-namespace.js", "01-math.js", "02-gl.js", "03-glsl.js", "04-material.js", "05-time.js", "06-camera.js", "07-input.js", "08-physics.js", "09-render.js", "10-sky.js", "15-post.js", "20-structure.js", "30-ring.js", "35-props.js", "36-screens.js", "40-veg.js", "50-garden.js", "55-water.js", "60-elevators.js", "61-level-lifts.js", "70-ui.js", "71-shipmap.js", "80-audio.js", "81-ops-core.js", "82-ops-lang.js", "83-ops-plant.js", "84-ops-services.js", "85-ops-flight.js", "86-ops-content.js", "87-ops-ui.js", "88-ops-save.js", "89-ops-bind.js", "89a-ops-belts.js", "90-ops-cw.js", "91-ops-fx.js", "92-ops-damage.js", "93-ops-dmgfx.js", "94-ops-campaign.js", "95-ops-controls.js", "96-ops-sim-host.js", "99-main.js"];
const H = (window.H = window.H || {});
window.__halcyonBootErrors = window.__halcyonBootErrors || [];
function __halcyonFileError(file, e) { const msg = file + ": " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e)); window.__halcyonBootErrors.push(msg); console.error("[halcyon] " + msg); }
// Resource error events do not bubble; capture them before module loading starts.
window.addEventListener('error', (event) => {
  const target = event && event.target;
  if (!target || String(target.tagName).toLowerCase() !== 'script' || !target.src) return;
  const message = 'script load failed: ' + target.src;
  if (typeof H.error === 'function') H.error(message);
  else __halcyonFileError(target.src, new Error(message));
}, true);
