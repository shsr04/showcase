/**
 * Analysis client: one request in flight, the newest waiting request wins, no main-thread fallback.
 * Pure module: the worker comes from `makeWorker`, so node tests can pass a fake.
 */

/**
 * @typedef {{moveNo: number, winrate: number, ownership: Float32Array, seed?: number}} AnalysisResult
 */

/**
 * @param {() => Worker} [makeWorker] creates the module worker; called once, on the first request
 * @returns {{request: (game: object, moveNo: number, opts?: {seed?: number}) => Promise<AnalysisResult|null>, dispose: () => void}}
 */
export function createAnalyst(makeWorker = () => new Worker(new URL('../analysis-worker.js', import.meta.url), { type: 'module' })) {
  let worker = null;
  let broken = false;
  let disposed = false;
  let nextId = 1;
  /** @type {{id: number, game: object, moveNo: number, seed?: number, resolve: Function}|null} */
  let inflight = null;
  /** @type {{game: object, moveNo: number, seed?: number, resolve: Function}|null} */
  let waiting = null;
  /** Note: re-analyses wait apart, so one never replaces a plain request and runs after it. */
  let waitingSeeded = null;

  function fail() {
    broken = true;
    const open = [inflight, waiting, waitingSeeded];
    inflight = null;
    waiting = null;
    waitingSeeded = null;
    if (worker) {
      try { worker.terminate(); } catch { /* Note: a dead worker may refuse to stop. */ }
      worker = null;
    }
    for (const r of open) if (r) r.resolve(null);
  }

  function pump() {
    if (inflight || !(waiting || waitingSeeded) || broken || disposed) return;
    const next = waiting ?? waitingSeeded;
    if (next === waiting) waiting = null;
    else waitingSeeded = null;
    inflight = { id: nextId++, game: next.game, moveNo: next.moveNo, seed: next.seed, resolve: next.resolve };
    try {
      const msg = { type: 'analyse', id: inflight.id, game: next.game, moveNo: next.moveNo };
      if (next.seed !== undefined) msg.seed = next.seed;
      worker.postMessage(msg);
    } catch {
      inflight.resolve(null);
      inflight = null;
      fail();
    }
  }

  function onMessage(event) {
    const msg = event.data || {};
    if (!inflight || msg.id !== inflight.id) return;
    const cur = inflight;
    inflight = null;
    if (msg.type === 'analysis') {
      cur.resolve(msg.groups ? msg : { moveNo: msg.moveNo, winrate: msg.winrate, ownership: msg.ownership, seed: msg.seed ?? cur.seed });
      pump();
    } else {
      // Note: A reported error ends the worker for good, like a load failure.
      cur.resolve(null);
      fail();
    }
  }

  function start() {
    try {
      worker = makeWorker();
      worker.onmessage = onMessage;
      worker.onerror = () => fail();
      worker.onmessageerror = () => fail();
    } catch {
      worker = null;
      broken = true;
    }
  }

  return {
    request(game, moveNo, opts = {}) {
      if (broken || disposed) return Promise.resolve(null);
      if (!worker) start();
      if (broken) return Promise.resolve(null);
      return new Promise((resolve) => {
        const entry = { game, moveNo, seed: opts.seed, resolve };
        if (opts.seed === undefined) {
          if (waiting) waiting.resolve(null);
          waiting = entry;
        } else {
          if (waitingSeeded) waitingSeeded.resolve(null);
          waitingSeeded = entry;
        }
        pump();
      });
    },
    dispose() {
      disposed = true;
      const open = [inflight, waiting, waitingSeeded];
      inflight = null;
      waiting = null;
      waitingSeeded = null;
      if (worker) {
        try { worker.terminate(); } catch { /* Note: nothing left to stop. */ }
        worker = null;
      }
      for (const r of open) if (r) r.resolve(null);
    },
  };
}
