/**
 * Root parallelism: several workers search the same position with their own random source, and the caller sums their root
 * numbers (choose.js `addRoot`) before it picks the move. The module knows no worker API: `spawn` gives it something with
 * `postMessage`, `onmessage` and `terminate`, and `choose` is the engine's `chooseMove`.
 */

/**
 * The number of helpers for a move: `searches`, but never more than the machine's threads less one for the page.
 * @param {number} searches choose.js `SEARCHES`
 * @param {number} [threads] `navigator.hardwareConcurrency`; unknown counts as 4
 * @returns {number} at least 1
 */
export const helperCount = (searches, threads) => Math.max(1, Math.min(searches, (threads > 0 ? threads : 4) - 1));

/**
 * Answers a `root` request inside a helper: searches and returns the root numbers.
 * @param {(game: object, level: number, opts: object) => object} choose
 * @param {object} game the position
 * @param {{level: number, seed?: number, gameSeed?: number, account?: object, budget?: object}} msg
 * @returns {object|null} choose.js `rootStats`, or null when the call ended without a search (a pass, a resignation)
 */
export function answerRoot(choose, game, msg) {
  const r = choose(game, msg.level, { seed: msg.seed, gameSeed: msg.gameSeed, account: msg.account, budget: msg.budget, searches: 1, rootOut: true });
  return r.root ?? null;
}

/**
 * A pool of helpers that lives across moves, so every helper keeps its board contexts.
 * @param {() => {postMessage: Function, onmessage: Function|null, terminate: Function}} spawn
 * @returns {{search: (msg: object, count: number, timeoutMs?: number) => Promise<object[]>, stop: () => void, size: () => number, errors: () => number}}
 */
export function createPool(spawn) {
  const helpers = [];
  let job = 0;
  let settle = null;
  let errors = 0;
  let timer = null;
  /** Ends the running search with what has come in so far. */
  const finish = () => {
    if (settle) settle();
    settle = null;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    /**
     * Lets `count` helpers search `msg` (a `root` request without `id` and `seed`) and resolves with the root numbers that
     * came back; a helper that fails or ends without a search gives none. A new call ends the one before it, and so does
     * `timeoutMs`, for a helper that never answers.
     */
    search(msg, count, timeoutMs) {
      finish();
      const id = ++job;
      errors = 0;
      while (helpers.length < count) helpers.push(spawn());
      return new Promise((resolve) => {
        const roots = [];
        let open = count;
        settle = () => resolve(roots);
        if (timeoutMs > 0) {
          timer = setTimeout(() => {
            errors += open;
            finish();
          }, timeoutMs);
        }
        const got = (root) => {
          if (id !== job) return;
          if (root) roots.push(root);
          if (--open === 0) finish();
        };
        for (let k = 0; k < count; k++) {
          const h = helpers[k];
          h.onmessage = (event) => {
            const data = event.data ?? event;
            if (data.id === id) got(data.type === 'root' ? data.root : null);
          };
          h.onerror = () => {
            if (id === job) errors++;
            got(null);
          };
          // Note: Each helper gets its own seed, so the searches differ; without a seed each draws from Math.random.
          h.postMessage({ ...msg, type: 'root', id, seed: msg.seed === undefined ? undefined : (msg.seed + 7919 * (k + 1)) >>> 0 });
        }
      });
    },
    stop() {
      finish();
      job++;
      for (const h of helpers) h.terminate();
      helpers.length = 0;
    },
    size: () => helpers.length,
    /** The helpers of the last search that failed or did not answer in time. */
    errors: () => errors,
  };
}
