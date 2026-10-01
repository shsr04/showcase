// Note: test-only page instrumentation installed before the game scripts: worker/WebGL counters (window.__probe), a worker barrier and a game-time performance clock (window.__fast).
// Note: nothing here writes game state; it only observes messages and, in unpaced mode, makes performance.now() read game time instead of wall time.
module.exports = function PAGE_INIT(opts) {
  opts = opts || {};
  const realNow = performance.now.bind(performance);
  const probe = (window.__probe = { workers: 0, jumps: [], advances: [], textures: 0, programs: 0, marker: 'first-page' });
  const F = (window.__fast = { opts, realNow, virtual: false, hold: false, game: 0, anchorGame: 0, anchorReal: 0, last: 0, offset: 0, frames: 0, workers: [], waiters: new Set(), barrierTimeouts: 0, manualAtReady: !!opts.manualAtReady, readyAt: null });

  // Note: in unpaced mode the clock jumps by dt at every H.render.update, runs at real speed inside a frame and stands still between frames.
  performance.now = function () {
    let v;
    if (F.virtual) v = F.hold ? F.last : F.anchorGame + (realNow() - F.anchorReal);
    else v = realNow() + F.offset;
    if (v < F.last) v = F.last;
    F.last = v;
    return v;
  };
  F.setVirtual = (on) => {
    on = !!on;
    if (on === F.virtual) return;
    const now = performance.now();
    if (on) {
      F.game = now; F.anchorGame = now; F.anchorReal = realNow(); F.hold = true;
      const R = window.H && window.H.render;
      if (R && !R.__fastWrapped) {
        const up = R.update;
        R.update = function (dt) {
          if (F.virtual) { F.game = Math.max(F.game + (+dt || 0) * 1000, F.last); F.anchorGame = F.game; F.anchorReal = realNow(); F.hold = false; }
          F.frames++;
          try { return up.apply(this, arguments); } finally { if (F.virtual) F.hold = true; }
        };
        R.__fastWrapped = true;
      }
    } else { F.offset = now - realNow(); }
    F.virtual = on;
  };

  // Note: worker accounting: frame-advance posts against frame-done replies, and request ids against their replies, per worker.
  const kickChannel = new MessageChannel();
  kickChannel.port1.onmessage = () => { for (const w of [...F.waiters]) w(); };
  // Note: the kick runs one task later, so the game's own message handler has already applied the message.
  F.kick = () => kickChannel.port2.postMessage(0);
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      probe.workers++;
      const rec = { fa: 0, fd: 0, req: new Set(), dead: false };
      F.workers.push(rec);
      const post = this.postMessage.bind(this);
      this.postMessage = (message, transfer) => {
        if (message && message.type === 'jump') probe.jumps.push(message.seconds);
        if (message && message.type === 'advance') probe.advances.push(message.dt);
        if (message && message.type === 'frame-advance') rec.fa++;
        // Attention: the id is counted only if the native post succeeds; a DataCloneError would otherwise leave it pending forever.
        const id = message && message.requestId;
        if (id) rec.req.add(id);
        try { return post(message, transfer); } catch (e) { if (id) rec.req.delete(id); throw e; }
      };
      super.addEventListener('message', (event) => {
        const d = event.data || {};
        if (d.type === 'frame-done') rec.fd++;
        if (d.requestId) rec.req.delete(d.requestId);
        F.kick();
      });
      const terminate = this.terminate.bind(this);
      this.terminate = () => { rec.dead = true; F.kick(); return terminate(); };
    }
  };
  F.idle = () => F.workers.every((w) => w.dead || (w.fa === w.fd && w.req.size === 0));
  F.pending = () => F.workers.filter((w) => !w.dead).map((w) => ({ frames: w.fa - w.fd, requests: w.req.size }));
  // Note: resolves once every live worker has answered every frame and request posted so far (true), or after the timeout (false).
  F.barrier = (timeoutMs) => new Promise((resolve) => {
    const t0 = realNow(), limit = timeoutMs || 10000;
    let timer = null;
    const check = () => {
      if (F.idle()) { F.waiters.delete(check); clearTimeout(timer); resolve(true); return; }
      if (realNow() - t0 > limit) { F.waiters.delete(check); F.barrierTimeouts++; resolve(false); }
    };
    F.waiters.add(check);
    timer = setTimeout(check, limit + 5);
    F.kick();
  });

  const tex = WebGL2RenderingContext.prototype.createTexture;
  WebGL2RenderingContext.prototype.createTexture = function (...a) { probe.textures++; return tex.apply(this, a); };
  const prog = WebGL2RenderingContext.prototype.createProgram;
  WebGL2RenderingContext.prototype.createProgram = function (...a) { probe.programs++; return prog.apply(this, a); };

  // Note: manualAtReady stops the free-running render loop in the same task that marks the page ready, so no wall-clock frames run before the harness steps.
  if (F.manualAtReady) {
    const mo = new MutationObserver(() => {
      if (document.body && document.body.classList.contains('ready') && window.H && window.H.app) {
        window.H.app.manual = true; F.readyAt = realNow(); mo.disconnect();
      }
    });
    mo.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  }
};
