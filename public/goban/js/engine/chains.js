/**
 * Incremental chains for the search: every stone knows its chain, every chain its stones and its
 * liberties, kept up to date move by move, so the liberty and capture questions of the tree and the playouts need no flood fill.
 *
 * Per chain, at the index of its head stone: `libs` the number of distinct liberties, `sum` and `sq` the sum of their points and of
 * their squares, `cnt` the number of stones. Per point: `id` the head of its chain (-1 on an empty point) and `next`, the ring of
 * the chain's stones. A chain with one liberty has it at `sum`; with two, the other one is `sum` minus the first; with three, the
 * other two follow from `sum` and `sq`. So `libsAfter` up to 3 lists the liberties it needs by arithmetic.
 *
 * Walks that remain: a capture walks the taken chain (in the order of rules.js `removeChain`, since that order shapes the playout's
 * empty list), and joining two chains walks the smaller one to find the liberties they share.
 *
 * The functions here are twins of ai.js (`libsAfter`, `prior`, `acceptable`, `policyMove`, `playout`) and of rules.js
 * (`playOnBoard`). They draw the same random numbers in the same order and return the same values as those would on the same board.
 */
import { vitalPoint, deadShape, localAnswer, counterCapture, counterScratch } from './playout.js';
import { wasmPlayout, WASM_STRIDE } from './wasm.js';

/** What ai.js `libsAfter` returns for a move that captures. */
const CAPTURE = 99;

/** @type {WeakMap<object, {kit: object, board: ReturnType<typeof createBoard>}>} */
const BOARDS = new WeakMap();

/**
 * The incremental board of a search context, built once per context and kit.
 * One board owns its buffers, so searches must not run in parallel on the same context.
 * @param {object} kit the helpers of ai.js (`KIT`)
 * @param {object} ctx the shared search context (`kit.getContext(size)`)
 * @returns {ReturnType<typeof createBoard>}
 */
export function chainBoard(kit, ctx) {
  const hit = BOARDS.get(ctx);
  if (hit && hit.kit === kit) return hit.board;
  const board = createBoard(kit, ctx);
  BOARDS.set(ctx, { kit, board });
  return board;
}

/**
 * Builds the chain state of a context and the twins that read it.
 * Every twin takes the board `b` as the functions of ai.js do, and `b` must be the board the chains were kept for: `reset(b)`,
 * then only `play` changes it, and `restore` goes with setting `b` back to the board of the last `reset`.
 * @param {object} kit
 * @param {object} ctx
 */
function createBoard(kit, ctx) {
  const { EMPTY, PASS, BLACK, WHITE, isOwnEye } = kit;
  const { n, nbr } = ctx;
  // Note: with WebAssembly the chains live in its memory, so the playout starts from the tree's position without a copy.
  const wasm = wasmPlayout(ctx);
  const stride = wasm ? WASM_STRIDE : n;
  const state = wasm ? wasm.state : new Int32Array(n * 6);
  const saved = new Int32Array(stride * 6);
  const [id, next, libs, sum, sq, cnt] = [0, 1, 2, 3, 4, 5].map((i) => state.subarray(i * stride, i * stride + n));
  const mark = new Uint32Array(n);
  const stack = new Int32Array(n);
  let gen = 0;

  const nextMark = () => {
    if (++gen >= 0xfffffff0) {
      mark.fill(0);
      gen = 1;
    }
    return gen;
  };

  /**
   * Counts the chains of `b` from scratch and keeps the result for `restore`.
   * @param {Uint8Array} b
   */
  const reset = (b) => {
    id.fill(-1);
    for (let p0 = 0; p0 < n; p0++) {
      if (b[p0] === EMPTY || id[p0] >= 0) continue;
      const color = b[p0];
      const g = nextMark();
      let sp = 0;
      let l = 0;
      let s1 = 0;
      let s2 = 0;
      let size = 0;
      stack[sp++] = p0;
      id[p0] = p0;
      next[p0] = p0;
      while (sp > 0) {
        const p = stack[--sp];
        size++;
        for (let k = p * 4, end = k + 4; k < end; k++) {
          const q = nbr[k];
          if (q < 0) continue;
          const v = b[q];
          if (v === EMPTY) {
            if (mark[q] !== g) {
              mark[q] = g;
              l++;
              s1 += q;
              s2 += q * q;
            }
          } else if (v === color && id[q] < 0) {
            id[q] = p0;
            next[q] = next[p0];
            next[p0] = q;
            stack[sp++] = q;
          }
        }
      }
      libs[p0] = l;
      sum[p0] = s1;
      sq[p0] = s2;
      cnt[p0] = size;
    }
    saved.set(state);
  };

  /** Brings back the chains of the last `reset`. */
  const restore = () => {
    state.set(saved);
  };

  /** Removes the chain at `q0` in the order of rules.js `removeChain` and gives its points to the chains around as liberties. */
  const remove = (b, s, q0) => {
    const color = b[q0];
    const stk = s.stack;
    const captured = s.captured;
    let sp = 0;
    stk[sp++] = q0;
    b[q0] = EMPTY;
    while (sp > 0) {
      const p = stk[--sp];
      captured[s.capturedCount++] = p;
      id[p] = -1;
      let a0 = -1;
      let a1 = -1;
      let a2 = -1;
      for (let k = p * 4, end = k + 4; k < end; k++) {
        const q = nbr[k];
        if (q < 0) continue;
        const v = b[q];
        if (v === color) {
          b[q] = EMPTY;
          stk[sp++] = q;
        } else if (v !== EMPTY) {
          const g = id[q];
          if (g !== a0 && g !== a1 && g !== a2) {
            a2 = a1;
            a1 = a0;
            a0 = g;
            libs[g]++;
            sum[g] += p;
            sq[g] += p * p;
          }
        }
      }
    }
  };

  /** True when the empty point `e` is a liberty of chain `g`. */
  const touches = (e, g) => {
    const j = e * 4;
    const x0 = nbr[j];
    const x1 = nbr[j + 1];
    const x2 = nbr[j + 2];
    const x3 = nbr[j + 3];
    return (x0 >= 0 && id[x0] === g) || (x1 >= 0 && id[x1] === g) || (x2 >= 0 && id[x2] === g) || (x3 >= 0 && id[x3] === g);
  };

  /**
   * Joins the chains `g` and `h` of one colour: the larger one takes the liberties of the smaller one that it lacks, then the
   * smaller one's stones. One or two liberties of the smaller chain follow from its sums; three or more are found by walking its
   * stones until all are seen.
   */
  const merge = (b, g, h) => {
    let big = g;
    let small = h;
    if (cnt[g] < cnt[h]) {
      big = h;
      small = g;
    }
    const ls = libs[small];
    let l = libs[big];
    let s1 = sum[big];
    let s2 = sq[big];
    let r = small;
    if (ls <= 2) {
      if (ls === 1) {
        const e = sum[small];
        if (!touches(e, big)) {
          l++;
          s1 += e;
          s2 += e * e;
        }
      } else if (ls === 2) {
        const t = sum[small];
        const d = Math.sqrt(2 * sq[small] - t * t);
        const e = (t - d) / 2;
        const f = (t + d) / 2;
        if (!touches(e, big)) {
          l++;
          s1 += e;
          s2 += e * e;
        }
        if (!touches(f, big)) {
          l++;
          s1 += f;
          s2 += f * f;
        }
      }
      do {
        id[r] = big;
        r = next[r];
      } while (r !== small);
    } else {
      const m = nextMark();
      let left = ls;
      do {
        if (left > 0) {
          for (let k = r * 4, end = k + 4; k < end; k++) {
            const e = nbr[k];
            if (e < 0 || b[e] !== EMPTY || mark[e] === m) continue;
            mark[e] = m;
            left--;
            // Note: a stone of the small chain next to `e` is relabelled only after `e` got its mark, so this test sees the old big chain.
            if (touches(e, big)) continue;
            l++;
            s1 += e;
            s2 += e * e;
          }
        }
        id[r] = big;
        r = next[r];
      } while (r !== small);
    }
    const t = next[big];
    next[big] = next[small];
    next[small] = t;
    cnt[big] += cnt[small];
    libs[big] = l;
    sum[big] = s1;
    sq[big] = s2;
  };

  /**
   * Places `c` at `p`, a move known to be legal: removes captured chains, sets `s.ko` and `s.captured`, keeps the chains in step.
   * @returns {number} captured stone count
   */
  const place = (b, s, p, c) => {
    const opp = 3 - c;
    const k0 = p * 4;
    const end = k0 + 4;
    s.capturedCount = 0;
    b[p] = c;
    let empt = 0;
    let e1 = 0;
    let e2 = 0;
    let own = -1;
    let more = false;
    let kills = false;
    let g0 = -1;
    let g1 = -1;
    let g2 = -1;
    for (let k = k0; k < end; k++) {
      const q = nbr[k];
      if (q < 0) continue;
      const v = b[q];
      if (v === EMPTY) {
        empt++;
        e1 += q;
        e2 += q * q;
        continue;
      }
      const g = id[q];
      if (g === g0 || g === g1 || g === g2) continue;
      g2 = g1;
      g1 = g0;
      g0 = g;
      // Note: `p` stops being a liberty of every chain around it, once per chain.
      const l = --libs[g];
      sum[g] -= p;
      sq[g] -= p * p;
      if (v !== c) {
        if (l === 0) kills = true;
      } else if (own < 0) own = g;
      else more = true;
    }
    if (own < 0) {
      id[p] = p;
      next[p] = p;
      cnt[p] = 1;
      libs[p] = empt;
      sum[p] = e1;
      sq[p] = e2;
    } else {
      // Note: the stone joins its first own neighbour chain without a walk; `id[p]` is still -1 here, so `p` does not count as that chain.
      if (empt > 0) {
        for (let k = k0; k < end; k++) {
          const e = nbr[k];
          if (e < 0 || b[e] !== EMPTY) continue;
          if (touches(e, own)) continue;
          libs[own]++;
          sum[own] += e;
          sq[own] += e * e;
        }
      }
      id[p] = own;
      next[p] = next[own];
      next[own] = p;
      cnt[own]++;
    }
    if (kills) {
      for (let k = k0; k < end; k++) {
        const q = nbr[k];
        if (q >= 0 && b[q] === opp && libs[id[q]] === 0) remove(b, s, q);
      }
    }
    if (more) {
      for (let k = k0; k < end; k++) {
        const q = nbr[k];
        if (q >= 0 && b[q] === c && id[q] !== id[p]) merge(b, id[q], id[p]);
      }
    }
    const count = s.capturedCount;
    s.ko = count === 1 && own < 0 && empt === 0 ? s.captured[0] : -1;
    return count;
  };

  /**
   * The twin of rules.js `playOnBoard`: places `c` at `p`, removes captured chains, sets `s.ko` and `s.captured`, and keeps the
   * chains in step. The board and the chains are unchanged when the move is illegal.
   * @param {Uint8Array} b
   * @param {object} s the scratch of the context (`ctx.s`)
   * @param {number} p
   * @param {1|2} c
   * @param {number} ko forbidden point or -1
   * @returns {number} captured stone count, or -1 when illegal
   */
  const play = (b, s, p, c, ko) => {
    if (b[p] !== EMPTY || p === ko) return -1;
    let open = false;
    for (let k = p * 4, end = k + 4; k < end && !open; k++) {
      const q = nbr[k];
      if (q < 0) continue;
      const v = b[q];
      // Note: an empty neighbour, an own chain with a second liberty or an opponent chain in atari makes the move legal.
      open = v === EMPTY || (v === c ? libs[id[q]] > 1 : libs[id[q]] === 1);
    }
    if (!open) {
      s.capturedCount = 0;
      return -1;
    }
    return place(b, s, p, c);
  };

  /**
   * The twin of ai.js `libsAfter`: liberties the chain would have after `c` plays at empty `p` (stops at `max`), ignoring ko.
   * Returns 99 when the move captures; 0 means suicide. Sets `x.chainSize` when below `max`.
   * @param {{chainSize: number}} x the context
   * @param {Uint8Array} b
   * @param {number} p
   * @param {1|2} c
   * @param {number} max 1, 2 or 3; a larger `max` falls back to the walk of ai.js
   * @returns {number}
   */
  const libsAfter = (x, b, p, c, max) => {
    if (max > 3) return kit.libsAfter(x, b, p, c, max);
    const opp = 3 - c;
    const k0 = p * 4;
    const end = k0 + 4;
    for (let k = k0; k < end; k++) {
      const q = nbr[k];
      if (q >= 0 && b[q] === opp && libs[id[q]] === 1) return CAPTURE;
    }
    // Note: at most two distinct liberties are ever held, the third one reaches `max`.
    let found = 0;
    let d0 = -1;
    let d1 = -1;
    let size = 1;
    let g0 = -1;
    let g1 = -1;
    let g2 = -1;
    for (let k = k0; k < end; k++) {
      const q = nbr[k];
      if (q < 0) continue;
      const v = b[q];
      if (v === EMPTY) {
        if (q !== d0 && q !== d1) {
          if (++found >= max) return found;
          d1 = d0;
          d0 = q;
        }
      } else if (v === c) {
        const g = id[q];
        if (g === g0 || g === g1 || g === g2) continue;
        g2 = g1;
        g1 = g0;
        g0 = g;
        // Note: `p` is one of the chain's liberties, the others stay after the move.
        const l = libs[g] - 1;
        if (l >= max) return max;
        size += cnt[g];
        if (l === 1) {
          const e = sum[g] - p;
          if (e !== d0 && e !== d1) {
            if (++found >= max) return found;
            d1 = d0;
            d0 = e;
          }
        } else if (l === 2) {
          const t1 = sum[g] - p;
          const d = Math.sqrt(2 * (sq[g] - p * p) - t1 * t1);
          const e = (t1 - d) / 2;
          const f = (t1 + d) / 2;
          if (e !== d0 && e !== d1) {
            if (++found >= max) return found;
            d1 = d0;
            d0 = e;
          }
          if (f !== d0 && f !== d1) {
            if (++found >= max) return found;
            d1 = d0;
            d0 = f;
          }
        }
      }
    }
    x.chainSize = size;
    return found;
  };

  /**
   * The stones of the largest chain in atari that `c` captures or saves at `p`, 0 when there is none or when the saved chain
   * is still in atari afterwards.
   */
  const atStake = (x, b, p, c) => {
    let taken = 0;
    let own = 0;
    for (let k = p * 4, end = k + 4; k < end; k++) {
      const q = nbr[k];
      if (q < 0 || b[q] === EMPTY || libs[id[q]] !== 1) continue;
      if (b[q] === c) own = Math.max(own, cnt[id[q]]);
      else taken = Math.max(taken, cnt[id[q]]);
    }
    return own > taken && (taken > 0 || libsAfter(x, b, p, c, 2) >= 2) ? own : taken;
  };

  /**
   * The twin of ai.js `prior`: the heuristic prior for `c` playing `p`, as `[value, weight]`.
   * @returns {[number, number]}
   */
  const prior = (x, b, p, c, last, crowded) => {
    let v = 0.5;
    let w = 8;
    const la = libsAfter(x, b, p, c, 3);
    if (la === CAPTURE) {
      v = 0.85;
      w = 24;
    } else if (la === 1) {
      v = x.chainSize >= 2 ? 0.1 : 0.3;
      w = 24;
    } else {
      for (let k = p * 4, end = k + 4; k < end; k++) {
        const q = nbr[k];
        if (q >= 0 && b[q] === c && libs[id[q]] === 1 && la >= 2) {
          v = 0.8;
          w = 24;
          break;
        }
      }
      if (la === 2 && v === 0.5) v = 0.45;
    }
    const { line, xs, ys, size } = ctx;
    const px = xs[p];
    const py = ys[p];
    let near = false;
    for (let dy = -2; dy <= 2 && !near; dy++) {
      const y = py + dy;
      if (y < 0 || y >= size) continue;
      const r = 2 - Math.abs(dy);
      for (let dx = -r; dx <= r; dx++) {
        const xx = px + dx;
        if (xx >= 0 && xx < size && b[y * size + xx] !== EMPTY) {
          near = true;
          break;
        }
      }
    }
    const ln = line[p];
    if (!near) {
      if (ln === 1) v -= 0.25;
      else if (ln === 2) v -= 0.1;
      else if (!crowded && (ln === 3 || ln === 4)) v += 0.1;
    } else if (ln === 1 && v === 0.5) v -= 0.05;
    if (last >= 0 && Math.abs(xs[last] - px) + Math.abs(ys[last] - py) <= 2) v += 0.05;
    return [Math.min(0.95, Math.max(0.05, v)), w];
  };

  /**
   * The twin of ai.js `acceptable`: true when `c` may play `p` without a self-atari that matters; also rejects illegal moves.
   * One pass over the neighbours answers what ai.js asks of `emptyNeighbors` and `libsAfter` with max 2.
   */
  const acceptable = (x, b, p, c) => {
    let empt = 0;
    let found = 0;
    let d0 = -1;
    let own = false;
    let two = false;
    let takes = false;
    for (let k = p * 4, end = k + 4; k < end; k++) {
      const q = nbr[k];
      if (q < 0) continue;
      const v = b[q];
      if (v === EMPTY) {
        if (++empt === 2) return true;
        if (found === 0) {
          d0 = q;
          found = 1;
        } else if (q !== d0) found = 2;
      } else if (v === c) {
        own = true;
        const g = id[q];
        const l = libs[g];
        if (l > 2) two = true;
        else if (l === 2) {
          // Note: `p` is one of the two liberties, so the other one is what stays.
          const e = sum[g] - p;
          if (found === 0) {
            d0 = e;
            found = 1;
          } else if (e !== d0) found = 2;
        }
      } else if (libs[id[q]] === 1) takes = true;
    }
    if (takes || two || found === 2) return true;
    if (found === 0) return false;
    // Note: a lone stone in self-atari is played three times in ten, as `chainSize === 1 && rng() < 0.3` in ai.js.
    return !own && x.rng() < 0.3;
  };

  const shape = new Int32Array(6);
  const counter = counterScratch(n);

  /**
   * True when `c` at `p` is a self-atari of 2 to 6 stones that fills an eye of the other side but one point, and the stones have
   * a dead shape: after the capture the eye can be killed. `acceptable` refuses such moves, as ai.js does.
   * @param {Uint8Array} b
   * @param {number} p
   * @param {1|2} c
   */
  const fillsEye = (b, p, c) => {
    let size = 1;
    let lib = -1;
    shape[0] = p;
    for (let k = p * 4, end = k + 4; k < end; k++) {
      const q = nbr[k];
      if (q < 0 || b[q] === 3 - c) continue;
      if (b[q] === EMPTY) {
        if (lib >= 0 && lib !== q) return false;
        lib = q;
        continue;
      }
      const g = id[q];
      if (libs[g] > 2) return false;
      let known = false;
      for (let j = 1; j < size && !known; j++) known = id[shape[j]] === g;
      if (known) continue;
      if (libs[g] === 2) {
        const e = sum[g] - p;
        if (lib >= 0 && lib !== e) return false;
        lib = e;
      }
      if (size + cnt[g] > 6) return false;
      let r = g;
      do {
        shape[size++] = r;
        r = next[r];
      } while (r !== g);
    }
    if (size === 1 || lib < 0) return false;
    // Note: a liberty that leads on to another empty point is a way out, so the stones are in no closed eye.
    for (let k = lib * 4, end = k + 4; k < end; k++) if (nbr[k] >= 0 && nbr[k] !== p && b[nbr[k]] === EMPTY) return false;
    return deadShape(nbr, shape, size);
  };

  /** True when `p` has a stone of `c` next to it, an empty point, and no stone of the other side: it may lie in a small eye of `c`. */
  const beside = (b, p, c) => {
    let own = 0;
    let open = 0;
    for (let k = p * 4, end = k + 4; k < end; k++) {
      const q = nbr[k];
      if (q < 0) continue;
      const v = b[q];
      if (v === EMPTY) open++;
      else if (v === c) own++;
      else return false;
    }
    return own > 0 && open > 0;
  };

  const answer = { chainSize: 0 };

  /**
   * Where `c` catches the chain `g` of the other side that has two liberties: an atari after which extending at the other
   * liberty gives it no second one, while the catching stone is not in atari itself. One move is read, no ladder.
   * @param {Uint8Array} b
   * @param {number} g head of the chain
   * @param {1|2} c the catcher
   * @returns {number} the lower point when both catch, -1 when none does or when the chain can capture a neighbour in atari
   */
  const snare = (b, g, c) => {
    if (libs[g] !== 2) return -1;
    const t = sum[g];
    const d = Math.sqrt(2 * sq[g] - t * t);
    for (let i = 0; i < 2; i++) {
      const at = (i === 0 ? t - d : t + d) / 2;
      // Note: `at` still counts as a liberty of the extended chain here, so two found mean one after the atari.
      if (libsAfter(answer, b, t - at, 3 - c, 3) > 2 || libsAfter(answer, b, at, c, 2) < 2) continue;
      return counterCapture(nbr, b, g, -1, counter) >= 0 ? -1 : at;
    }
    return -1;
  };

  /** What the playout may play: an acceptable move, or a self-atari that kills an eye. */
  const playable = (x, b, p, c) => acceptable(x, b, p, c) || fillsEye(b, p, c);

  /**
   * The playout on the incremental board. The chains must be those of `ctx.board` at the call.
   * The policy, in this order: capture the last move's chain in atari; save an own chain in atari next to the last move, by
   * capturing a neighbour chain in atari or by extending; catch the last move's chain with two liberties, or give an own one
   * next to it that could be caught a third; play the vital
   * point of a small eye of the last mover, or of an own one the last move went into; answer the last move by 3x3 shape; else
   * a random playable move, which inside a small own eye goes to its best point.
   * @param {Uint8Array|null} [mask] points the playout never plays (the root's unconditional territory, `bensonMask`)
   * @param {boolean} [fast] run it in WebAssembly when there is one; the games are the same
   * @returns {(ctx: object, c: 1|2, ko: number, last: number, own: boolean) => number} the area score of the end position from
   *   Black's view minus komi; with `own` the ownership counts of the context grow
   */
  const makePlayout = (mask = null, fast = true) => {
    const masked = mask ? mask : null;
    const scratch = counterScratch(n);
    const respP = new Int32Array(8);
    const reg = new Int32Array(6);

    const policyMove = (x, b, c, ko, last) => {
      const rng = x.rng;
      if (last >= 0 && rng() < 0.9) {
        const opp = 3 - c;
        if (b[last] === opp && libs[id[last]] === 1) {
          const m = sum[id[last]];
          if (m !== ko && !(masked && masked[m]) && libsAfter(x, b, m, c, 1) > 0) return m;
        }
        for (let k = last * 4, end = k + 4; k < end; k++) {
          const q = nbr[k];
          if (q < 0 || b[q] !== c) continue;
          const g = id[q];
          if (libs[g] !== 1) continue;
          const m = sum[g];
          const take = counterCapture(nbr, b, q, ko, scratch);
          if (take >= 0 && !(masked && masked[take])) return take;
          if (m !== ko && !(masked && masked[m]) && libsAfter(x, b, m, c, 3) >= 2) return m;
        }
        if (b[last] === opp) {
          const m = snare(b, id[last], c);
          if (m >= 0 && m !== ko && !(masked && masked[m])) return m;
        }
        for (let k = last * 4, end = k + 4; k < end; k++) {
          const q = nbr[k];
          if (q < 0 || b[q] !== c) continue;
          const m = snare(b, id[q], opp);
          if (m < 0) continue;
          const other = sum[id[q]] - m;
          if (m !== ko && !(masked && masked[m]) && libsAfter(answer, b, m, c, 3) > 2) return m;
          if (other !== ko && !(masked && masked[other]) && libsAfter(answer, b, other, c, 3) > 2) return other;
        }
        for (let k = last * 4, end = k + 4; k < end; k++) {
          const q = nbr[k];
          if (q < 0 || b[q] !== EMPTY) continue;
          const m = vitalPoint(nbr, b, q, opp, reg);
          if (m >= 0 && m !== ko && !(masked && masked[m]) && playable(x, b, m, c)) return m;
        }
        if (b[last] === opp && cnt[id[last]] + libs[id[last]] <= 6) {
          // Note: the last move may stand inside an own eye, with its chain and all of its liberties.
          const m = vitalPoint(nbr, b, last, c, reg);
          if (m >= 0 && m !== ko && !(masked && masked[m]) && acceptable(x, b, m, c)) return m;
        }
        const m = localAnswer(x, b, last, c, ko, masked, respP, isOwnEye, acceptable);
        if (m >= 0) return m;
      }
      const count = x.ecount;
      if (count === 0) return PASS;
      const empties = x.empties;
      const start = (rng() * count) | 0;
      for (let i = 0; i < count; i++) {
        let j = start + i;
        if (j >= count) j -= count;
        const p = empties[j];
        if (p === ko || (masked && masked[p]) || isOwnEye(x, b, p, c)) continue;
        if (!playable(x, b, p, c)) continue;
        // Note: a random move into a small own eye would often ruin it, so it goes to the point that makes two eyes.
        const m = beside(b, p, c) ? vitalPoint(nbr, b, p, c, reg, true) : -1;
        return m >= 0 && m !== ko && !(masked && masked[m]) && acceptable(x, b, m, c) ? m : p;
      }
      return PASS;
    };

    /** Plays a known-legal move on the playout board and keeps the empty list in sync. */
    const commit = (x, b, p, c) => {
      const s = x.s;
      place(b, s, p, c);
      const { empties, epos } = x;
      const i = epos[p];
      const lastE = empties[--x.ecount];
      empties[i] = lastE;
      epos[lastE] = i;
      for (let k = 0; k < s.capturedCount; k++) {
        epos[s.captured[k]] = x.ecount;
        empties[x.ecount++] = s.captured[k];
      }
      return s.ko;
    };

    /** Area score of a playout end position (black minus white minus komi); accumulates ownership when `own` is set. */
    const areaScore = (x, b, own) => {
      const { ownB, ownW } = x;
      let score = 0;
      for (let p = 0; p < n; p++) {
        let v = b[p];
        if (v === EMPTY) {
          let m = 0;
          for (let k = p * 4, end = k + 4; k < end; k++) {
            const q = nbr[k];
            if (q >= 0) m |= b[q];
          }
          v = m === BLACK || m === WHITE ? m : EMPTY;
        }
        if (v === BLACK) {
          score++;
          if (own) ownB[p]++;
        } else if (v === WHITE) {
          score--;
          if (own) ownW[p]++;
        }
      }
      if (own) x.ownCount++;
      return score - x.komi;
    };

    const playOut = (x, c, ko, last, own) => {
      const b = x.board;
      const { empties, epos, seqIdx, seqColor } = x;
      let e = 0;
      for (let i = 0; i < n; i++) {
        if (b[i] === EMPTY) {
          epos[i] = e;
          empties[e++] = i;
        }
      }
      x.ecount = e;
      const maxMoves = n * 2 + 40;
      let passes = 0;
      for (let i = 0; i < maxMoves && passes < 2; i++) {
        const m = policyMove(x, b, c, ko, last);
        if (m === PASS) {
          passes++;
          ko = -1;
          last = -1;
        } else {
          ko = commit(x, b, m, c);
          last = m;
          passes = 0;
          if (x.seqLen < seqIdx.length) {
            seqIdx[x.seqLen] = m;
            seqColor[x.seqLen++] = c;
          }
        }
        c = 3 - c;
      }
      return areaScore(x, b, own);
    };

    /**
     * Every playout has a random source of its own, seeded from the context's.
     * With `own` the ownership counts of the context grow by the end board.
     */
    if (fast && wasm) {
      return (x, c, ko, last, own) => {
        const area = wasm.run(x, c, ko, last, masked, (x.rng() * 4294967296) >>> 0);
        if (own) areaScore(x, x.board, true);
        return area - x.komi;
      };
    }
    return (x, c, ko, last, own) => {
      const { rng } = x;
      x.rng = kit.makeRng((rng() * 4294967296) >>> 0);
      const score = playOut(x, c, ko, last, own);
      x.rng = rng;
      return score;
    };
  };

  return {
    wasm: wasm !== null, snare, fillsEye, id, next, libs, sum, sq, cnt, reset, restore, play, libsAfter, prior, acceptable, makePlayout,
    /** The kit of the tree: the helpers of ai.js with the three that walked chains replaced by their twins, and `atStake`. */
    kit: Object.freeze({ ...kit, playOnBoard: play, libsAfter, prior, atStake }),
  };
}
