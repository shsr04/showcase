/**
 * The playout in WebAssembly (source: scripts/goban-playout.c), about twice as fast as the one in chains.js and with the same games.
 * The module comes as base64 text and is compiled without waiting, so the engine needs no fetch and no build step.
 */
import { LOCAL, around } from './playout.js';
import { WASM_BASE64, WASM_SOURCE } from './playout-wasm.js';

export { WASM_BASE64, WASM_SOURCE };

/** Points per field of the chain state: the largest board. */
export const WASM_STRIDE = 361;

/** @type {WeakMap<object, object>} the compiled module per WebAssembly API */
const MODULES = new WeakMap();

/**
 * An instance of the playout for one board context.
 * @param {object} ctx the shared search context (`kit.getContext(size)`)
 * @param {object|null} [api] the WebAssembly API
 * @returns {{state: Int32Array, run: Function}|null} null without WebAssembly or when the browser refuses it (a content policy,
 *   or the size limit of the main thread).
 *   `state`: the chains (six fields of `WASM_STRIDE` points), which the caller keeps in step;
 *   `run(x, c, ko, last, mask, seed)`: plays `x.board` to the end, appends the moves to the sequence of `x` and returns the area
 *   of Black minus that of White
 */
export function wasmPlayout(ctx, api = globalThis.WebAssembly ?? null) {
  if (!api || ctx.n > WASM_STRIDE) return null;
  let wasm;
  try {
    let module = MODULES.get(api);
    if (!module) {
      module = new api.Module(Uint8Array.from(atob(WASM_BASE64), (ch) => ch.charCodeAt(0)));
      MODULES.set(api, module);
    }
    wasm = new api.Instance(module).exports;
  } catch {
    return null;
  }
  const { n } = ctx;
  const ints = (what, count) => new Int32Array(wasm.memory.buffer, wasm.at(what), count);
  const bytes = (what, count) => new Uint8Array(wasm.memory.buffer, wasm.at(what), count);
  wasm.init(n);
  ints(0, n * 4).set(ctx.nbr);
  ints(1, n * 4).set(ctx.diag);
  ints(2, n * 8).set(around(ctx));
  bytes(3, LOCAL.length).set(LOCAL);
  const board = bytes(4, n);
  const masked = bytes(5, n);
  const moves = ints(7, 2 * WASM_STRIDE + 40);
  const colors = bytes(8, 2 * WASM_STRIDE + 40);
  const length = ints(9, 1);
  return {
    state: ints(6, WASM_STRIDE * 6),
    run(x, c, ko, last, mask, seed) {
      board.set(x.board);
      if (mask) masked.set(mask);
      else masked.fill(0);
      const area = wasm.playout(c, ko, last, seed);
      x.board.set(board);
      const count = Math.min(length[0], x.seqIdx.length - x.seqLen);
      x.seqIdx.set(moves.subarray(0, count), x.seqLen);
      x.seqColor.set(colors.subarray(0, count), x.seqLen);
      x.seqLen += count;
      return area;
    },
  };
}
