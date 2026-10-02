'use strict';
/* ==== 07-input.js ==== */
window.__halcyonFile = "07-input.js";
{ try {
// Note: keyboard, mouse (pointer lock + drag fallback) and touch (virtual stick + look) input.
H.input = (() => {
  const inp = {
    keys: Object.create(null),
    enabled: false,
    move: [0, 0],
    run: false,
    sprint: false,
    sprintLatch: false,
    jumpQueued: false,
    interactQueued: false,
    pushQueued: false,
    vFwd: false,
    lookDX: 0,
    lookDY: 0,
    sensitivity: 0.0022,
    touchSensitivity: 0.0055,
    invertY: false,
    pointerLocked: false,
    virtualMove: [0, 0],
    virtualRun: false,
    lastWDown: -1,
    touchActive: false,
    // Note: true while a console workspace owns the keyboard (H.app.console set or capture(true)).
    captured: false,
  };
  // Note: a console workspace (H.app.console = terminal id) or an explicit capture takes the keyboard from the game.
  const consoleOpen = () => !!(H.app && H.app.console) || inp.captured;
  inp.consoleOpen = consoleOpen;
  // Note: tells 87-ops-ui that pointer-lock loss while a console is open never pauses (its fallback un-pause is not needed).
  if (H.app) H.app.consolePauseGuard = true;
  const MOVE_CODES = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Space: 1 };

  inp.setKey = (code, down) => {
    const was = !!inp.keys[code];
    inp.keys[code] = !!down;
    if (down && !was) onPress(code);
    if (!down && code === 'KeyW') inp.sprintLatch = false;
  };
  function onPress(code) {
    if (code === 'KeyW' || code === 'ArrowUp') {
      const now = H.time.real;
      if (now - inp.lastWDown < 0.3) inp.sprintLatch = true;
      inp.lastWDown = now;
      // Note: a fresh forward press is the zero-g push-off (physics drops it outside float mode).
      inp.pushQueued = true;
    }
    if (code === 'Space') inp.jumpQueued = true;
    else if (code === 'KeyE') inp.interactQueued = true;
    else if (code === 'KeyH') H.events.emit('help', {});
    else if (code === 'KeyM') H.events.emit('mute', {});
    // Note: Q raises or lowers the handheld Ops tablet (C-034); the tablet module owns the rules (walk mode, no console).
    else if (code === 'KeyQ') H.events.emit('tablet', {});
  }
  // Note: virtual buttons for touch UI or tests: 'jump' | 'interact'.
  inp.press = (action) => {
    if (action === 'jump') inp.jumpQueued = true;
    else if (action === 'interact') inp.interactQueued = true;
    else if (action === 'tablet') H.events.emit('tablet', {});
  };
  inp.consumeLook = (out) => {
    out[0] = inp.lookDX; out[1] = inp.lookDY;
    inp.lookDX = 0; inp.lookDY = 0;
    return out;
  };
  // Note: recomputes move/run/sprint from keys and the virtual stick; called once per frame by physics.
  inp.poll = () => {
    const k = inp.keys;
    let x = 0, y = 0;
    if (k.KeyW || k.ArrowUp) y += 1;
    if (k.KeyS || k.ArrowDown) y -= 1;
    if (k.KeyD || k.ArrowRight) x += 1;
    if (k.KeyA || k.ArrowLeft) x -= 1;
    x += inp.virtualMove[0];
    y += inp.virtualMove[1];
    // Note: touch stick pushed forward past half way counts as a forward press (zero-g push-off).
    const vf = inp.virtualMove[1] > 0.5;
    if (vf && !inp.vFwd) inp.pushQueued = true;
    inp.vFwd = vf;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    inp.move[0] = x; inp.move[1] = y;
    const shift = !!(k.ShiftLeft || k.ShiftRight), ctrl = !!(k.ControlLeft || k.ControlRight);
    inp.sprint = (shift && ctrl) || (inp.sprintLatch && y > 0.5);
    inp.run = !inp.sprint && (shift || inp.virtualRun || Math.hypot(inp.virtualMove[0], inp.virtualMove[1]) > 0.92);
    if (!inp.enabled) { inp.move[0] = inp.move[1] = 0; inp.jumpQueued = false; inp.interactQueued = false; inp.pushQueued = false; inp.lookDX = inp.lookDY = 0; }
  };
  inp.clear = () => {
    for (const c in inp.keys) inp.keys[c] = false;
    inp.virtualMove[0] = inp.virtualMove[1] = 0;
    inp.lookDX = inp.lookDY = 0;
    inp.jumpQueued = inp.interactQueued = inp.pushQueued = false;
    inp.sprintLatch = false;
  };
  // Note: capture(true) hands the keyboard to a DOM editor: held keys are released and pointer lock is exited; capture(false) returns it.
  // Warning: capture(false) does not re-lock the pointer (a lock requested inside the closing Esc keydown is revoked by Chrome and paused the game); the next canvas click locks, or pass {lock: true} from a mouse gesture.
  inp.lockGraceUntil = 0;
  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  inp.capture = (on, opts) => {
    on = !!on;
    if (inp.captured === on) return on;
    inp.captured = on;
    inp.clear();
    if (on) inp.exitLock();
    else {
      // Note: an unlock within ~1 s after a console closes is the close itself, never a reason to pause.
      inp.lockGraceUntil = nowMs() + 1000;
      if (opts && opts.lock && H.app.started && !H.app.paused && H.camera.mode === 'walk' && !(H.app && H.app.console)) inp.requestLock();
    }
    H.events.emit('input-capture', { captured: on });
    return on;
  };
  inp.requestLock = () => {
    const c = H.gl.canvas;
    if (!c || !c.requestPointerLock || inp.touchActive) return;
    // Note: a lock request inside the post-close grace window extends it (its revocation must not pause either).
    const n = nowMs();
    if (n < inp.lockGraceUntil) inp.lockGraceUntil = n + 1000;
    try {
      const r = c.requestPointerLock();
      if (r && r.catch) r.catch(() => {});
    } catch (e) { /* Note: pointer lock may be refused; drag-look still works. */ }
  };
  inp.exitLock = () => { if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock(); };

  // Note: the console state is sampled in the earliest (window capture) phase, so a console that closes itself on Esc does not also open the pause menu.
  let keyEv = null, keyEvConsole = false, keyEvPaused = false;
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('keydown', (e) => { keyEv = e; keyEvConsole = consoleOpen(); keyEvPaused = !!H.app.paused; }, true);
  inp.attach = (canvas) => {
    window.addEventListener('keydown', (e) => {
      // Note: Esc on the away pause resumes even when a console sits (hidden) behind it.
      if (e.code === 'Escape' && H.app.started && H.app.paused && (keyEv !== e || keyEvPaused) && consoleOpen()) { H.app.setPaused(false); return; }
      if ((keyEv === e && keyEvConsole) || consoleOpen()) return;
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) return;
      if (e.code === 'Escape') {
        if (!inp.pointerLocked && H.app.started) H.app.setPaused(!H.app.paused);
        return;
      }
      if (MOVE_CODES[e.code] && H.app.started) e.preventDefault();
      if (e.repeat) return;
      inp.setKey(e.code, true);
    });
    window.addEventListener('keyup', (e) => inp.setKey(e.code, false));
    window.addEventListener('blur', () => inp.clear());
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === canvas;
      const was = inp.pointerLocked;
      inp.pointerLocked = locked;
      if (was && !locked && H.app.started && !H.app.paused && H.camera.mode === 'walk' && !consoleOpen() && nowMs() >= inp.lockGraceUntil) H.app.setPaused(true);
    });
    let dragging = false;
    canvas.addEventListener('mousedown', (e) => {
      if (!H.app.started || H.app.paused || consoleOpen()) return;
      if (!inp.pointerLocked) inp.requestLock();
      dragging = true;
      e.preventDefault();
    });
    window.addEventListener('mouseup', () => { dragging = false; });
    window.addEventListener('mousemove', (e) => {
      if (!inp.enabled) return;
      if (inp.pointerLocked || dragging) {
        inp.lookDX += e.movementX || 0;
        inp.lookDY += e.movementY || 0;
      }
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    const touches = new Map();
    const layer = document.getElementById('touch');
    let stickEl = null;
    function showStick(x, y) {
      if (!layer) return;
      if (!stickEl) {
        stickEl = document.createElement('div');
        stickEl.className = 'touch-stick';
        stickEl.innerHTML = '<div class="touch-knob"></div>';
        layer.appendChild(stickEl);
      }
      stickEl.style.left = x + 'px';
      stickEl.style.top = y + 'px';
      stickEl.style.display = 'block';
    }
    canvas.addEventListener('touchstart', (e) => {
      inp.touchActive = true;
      if (!H.app.started) return;
      for (const t of e.changedTouches) {
        const isStick = t.clientX < window.innerWidth * 0.42 && ![...touches.values()].some((v) => v.kind === 'stick');
        touches.set(t.identifier, { kind: isStick ? 'stick' : 'look', x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY, t0: performance.now(), lastTap: 0 });
        if (isStick) showStick(t.clientX, t.clientY);
      }
      e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        const s = touches.get(t.identifier);
        if (!s) continue;
        if (s.kind === 'stick') {
          const dx = t.clientX - s.x0, dy = t.clientY - s.y0, R = 55;
          const l = Math.hypot(dx, dy), k = l > R ? R / l : 1;
          inp.virtualMove[0] = (dx * k) / R;
          inp.virtualMove[1] = (-dy * k) / R;
          if (stickEl) { const knob = stickEl.firstChild; knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`; }
        } else if (inp.enabled) {
          inp.lookDX += (t.clientX - s.x) * (inp.touchSensitivity / inp.sensitivity);
          inp.lookDY += (t.clientY - s.y) * (inp.touchSensitivity / inp.sensitivity);
        }
        s.x = t.clientX; s.y = t.clientY;
      }
      e.preventDefault();
    }, { passive: false });
    let lastTap = 0;
    const end = (e) => {
      for (const t of e.changedTouches) {
        const s = touches.get(t.identifier);
        if (!s) continue;
        touches.delete(t.identifier);
        if (s.kind === 'stick') {
          inp.virtualMove[0] = inp.virtualMove[1] = 0;
          if (stickEl) { stickEl.style.display = 'none'; stickEl.firstChild.style.transform = ''; }
        } else if (performance.now() - s.t0 < 250 && Math.hypot(s.x - s.x0, s.y - s.y0) < 12) {
          const now = performance.now();
          if (now - lastTap < 350) inp.press('jump');
          else if (H.interact.current) inp.press('interact');
          lastTap = now;
        }
      }
    };
    canvas.addEventListener('touchend', end);
    canvas.addEventListener('touchcancel', end);
  };
  return inp;
})();
} catch (e) { __halcyonFileError("07-input.js", e); } }
