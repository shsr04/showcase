'use strict';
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
