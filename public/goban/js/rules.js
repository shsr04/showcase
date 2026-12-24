/**
 * Go rules for goban: board state, legality (suicide, simple ko), captures, passes.
 * Pure module with no DOM access; runs in node, the browser and workers.
 *
 * Two layers:
 * - `Game`: the full game record used by the UI (moves, captures, passes, JSON).
 * - Low-level board helpers (`createTopology`, `playOnBoard`, `isLegalOnBoard`,
 *   `chainLiberties`) for the AI: they work on a bare Uint8Array and reusable
 *   scratch buffers, so playouts allocate nothing per move.
 *
 * Additions beyond the plan contract: `Game.resume(first?)`, `Game.lastMove`, the low-level helpers,
 * `Game.placeHandicap(points)` and `Game.handicap` (kept in toJSON/fromJSON).
 */

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;
export const PASS = -1;

/** @param {number} c BLACK or WHITE @returns {number} the other color */
export const opponent = (c) => 3 - c;

const LETTERS = 'ABCDEFGHJKLMNOPQRST';

/**
 * Formats a point as 'D4' (column letter without I, row 1 at the bottom).
 * @param {number} idx point index (y * size + x) or PASS
 * @param {number} size board size
 * @returns {string}
 */
export const coord = (idx, size) => {
  if (idx === PASS) return 'pass';
  const x = idx % size;
  const y = (idx - x) / size;
  return LETTERS[x] + (size - y);
};

/**
 * Parses 'D4' / 'd4' / 'pass' into a point index.
 * @param {string} str
 * @param {number} size
 * @returns {number|null} index, PASS, or null when invalid
 */
export const parseCoord = (str, size) => {
  const s = String(str).trim().toUpperCase();
  if (s === 'PASS') return PASS;
  const m = /^([A-HJ-T])(\d{1,2})$/.exec(s);
  if (!m) return null;
  const x = LETTERS.indexOf(m[1]);
  const row = Number(m[2]);
  if (x >= size || row < 1 || row > size) return null;
  return (size - row) * size + x;
};

const topologies = new Map();

/**
 * Shared, read-only neighbour table for a board size.
 * `nbr[idx * 4 + k]` is the k-th neighbour of idx, or -1 off the board.
 * @param {number} size
 * @returns {{size: number, n: number, nbr: Int32Array}}
 */
export function createTopology(size) {
  let t = topologies.get(size);
  if (t) return t;
  const n = size * size;
  const nbr = new Int32Array(n * 4).fill(-1);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (y > 0) nbr[i * 4] = i - size;
      if (x > 0) nbr[i * 4 + 1] = i - 1;
      if (x < size - 1) nbr[i * 4 + 2] = i + 1;
      if (y < size - 1) nbr[i * 4 + 3] = i + size;
    }
  }
  t = { size, n, nbr };
  topologies.set(size, t);
  return t;
}

/**
 * Reusable work buffers for the low-level helpers. One per thread of play;
 * not safe to share between interleaved calls.
 * After `playOnBoard`: `captured[0..capturedCount)` holds removed stones, `ko` the new ko point or -1.
 * @param {number} size
 */
export function createScratch(size) {
  const topo = createTopology(size);
  const n = topo.n;
  return {
    size,
    n,
    nbr: topo.nbr,
    mark: new Uint32Array(n),
    libMark: new Uint32Array(n),
    gen: 0,
    stack: new Int32Array(n),
    captured: new Int32Array(n),
    capturedCount: 0,
    ko: -1,
  };
}

function nextGen(s) {
  s.gen++;
  if (s.gen === 0xffffffff) {
    s.mark.fill(0);
    s.libMark.fill(0);
    s.gen = 1;
  }
  return s.gen;
}

/** True when the chain at idx has at least one liberty. Stops at the first one found. */
function hasLiberty(board, s, idx) {
  const color = board[idx];
  const g = nextGen(s);
  const { mark, stack, nbr } = s;
  let sp = 0;
  stack[sp++] = idx;
  mark[idx] = g;
  while (sp > 0) {
    const p = stack[--sp];
    for (let k = p * 4, end = k + 4; k < end; k++) {
      const q = nbr[k];
      if (q < 0) continue;
      const v = board[q];
      if (v === EMPTY) return true;
      if (v === color && mark[q] !== g) {
        mark[q] = g;
        stack[sp++] = q;
      }
    }
  }
  return false;
}

/** Removes the chain at idx, appending its stones to s.captured. */
function removeChain(board, s, idx) {
  const color = board[idx];
  const { stack, nbr, captured } = s;
  let sp = 0;
  stack[sp++] = idx;
  board[idx] = EMPTY;
  while (sp > 0) {
    const p = stack[--sp];
    captured[s.capturedCount++] = p;
    for (let k = p * 4, end = k + 4; k < end; k++) {
      const q = nbr[k];
      if (q >= 0 && board[q] === color) {
        board[q] = EMPTY;
        stack[sp++] = q;
      }
    }
  }
}

/**
 * Counts the liberties of the chain at idx, stopping early at `max`.
 * @param {Uint8Array} board
 * @param {ReturnType<typeof createScratch>} s
 * @param {number} idx an occupied point
 * @param {number} [max] stop counting once reached
 * @returns {number}
 */
export function chainLiberties(board, s, idx, max = Infinity) {
  const color = board[idx];
  const g = nextGen(s);
  const { mark, libMark, stack, nbr } = s;
  let sp = 0;
  let libs = 0;
  stack[sp++] = idx;
  mark[idx] = g;
  while (sp > 0) {
    const p = stack[--sp];
    for (let k = p * 4, end = k + 4; k < end; k++) {
      const q = nbr[k];
      if (q < 0) continue;
      const v = board[q];
      if (v === EMPTY) {
        if (libMark[q] !== g) {
          libMark[q] = g;
          if (++libs >= max) return libs;
        }
      } else if (v === color && mark[q] !== g) {
        mark[q] = g;
        stack[sp++] = q;
      }
    }
  }
  return libs;
}

/**
 * Legality check without changing the board (the board is touched and restored).
 * @param {Uint8Array} board
 * @param {ReturnType<typeof createScratch>} s
 * @param {number} idx
 * @param {number} color
 * @param {number} ko forbidden point or -1
 * @returns {null|'occupied'|'ko'|'suicide'}
 */
export function legalReasonOnBoard(board, s, idx, color, ko) {
  if (board[idx] !== EMPTY) return 'occupied';
  if (idx === ko) return 'ko';
  const nbr = s.nbr;
  // Note: An empty neighbour is the common case and proves legality at once.
  for (let k = idx * 4, end = k + 4; k < end; k++) {
    const q = nbr[k];
    if (q >= 0 && board[q] === EMPTY) return null;
  }
  const opp = 3 - color;
  board[idx] = color;
  let legal = false;
  for (let k = idx * 4, end = k + 4; k < end && !legal; k++) {
    const q = nbr[k];
    if (q >= 0 && board[q] === opp && !hasLiberty(board, s, q)) legal = true;
  }
  if (!legal) legal = hasLiberty(board, s, idx);
  board[idx] = EMPTY;
  return legal ? null : 'suicide';
}

/**
 * Boolean form of `legalReasonOnBoard`.
 * @returns {boolean}
 */
export function isLegalOnBoard(board, s, idx, color, ko) {
  return legalReasonOnBoard(board, s, idx, color, ko) === null;
}

/**
 * Fast move for the AI: places `color` at idx, removes captured chains, sets `s.ko`.
 * The board is unchanged when the move is illegal.
 * @param {Uint8Array} board
 * @param {ReturnType<typeof createScratch>} s
 * @param {number} idx
 * @param {number} color
 * @param {number} ko forbidden point or -1
 * @returns {number} captured stone count (stones in s.captured), or -1 when illegal
 */
export function playOnBoard(board, s, idx, color, ko) {
  if (board[idx] !== EMPTY || idx === ko) return -1;
  const nbr = s.nbr;
  const opp = 3 - color;
  s.capturedCount = 0;
  board[idx] = color;
  let ownNeighbor = false;
  let emptyNeighbors = 0;
  for (let k = idx * 4, end = k + 4; k < end; k++) {
    const q = nbr[k];
    if (q < 0) continue;
    const v = board[q];
    if (v === opp) {
      if (!hasLiberty(board, s, q)) removeChain(board, s, q);
    } else if (v === color) ownNeighbor = true;
    else emptyNeighbors++;
  }
  const count = s.capturedCount;
  if (count === 0 && emptyNeighbors === 0 && !hasLiberty(board, s, idx)) {
    board[idx] = EMPTY;
    return -1;
  }
  // Note: Ko arises when a lone stone takes exactly one stone and is left with that point as its only liberty.
  s.ko = count === 1 && !ownNeighbor && emptyNeighbors === 0 ? s.captured[0] : -1;
  return count;
}

/** Full game record with Japanese-rules play. */
export class Game {
  /**
   * @param {number} [size]
   * @param {number} [komi]
   */
  constructor(size = 9, komi = 6.5) {
    this.size = size;
    this.komi = komi;
    this.board = new Uint8Array(size * size);
    this.toPlay = BLACK;
    this.captures = { 1: 0, 2: 0 };
    this.ko = -1;
    /** @type {{color: number, idx: number, captured: number[]}[]} */
    this.moves = [];
    this.consecutivePasses = 0;
    this.over = false;
    /** @type {number[]} Black handicap stones placed before the first move */
    this.handicap = [];
    Object.defineProperty(this, 'scratch', { value: createScratch(size), writable: true, enumerable: false });
  }

  /**
   * Places Black handicap stones on an empty board; White then moves first.
   * @param {number[]} points point indices; fewer than 2 places nothing
   * @returns {boolean} false when the game has already started or a point is invalid
   */
  placeHandicap(points) {
    if (this.moves.length || this.handicap.length || this.board.some((v) => v !== EMPTY)) return false;
    if (points.length < 2) return true;
    if (points.some((p) => !Number.isInteger(p) || p < 0 || p >= this.board.length) || new Set(points).size !== points.length) return false;
    for (const p of points) this.board[p] = BLACK;
    this.handicap = points.slice();
    this.toPlay = WHITE;
    return true;
  }

  /** @returns {{color: number, idx: number, captured: number[]}|null} */
  get lastMove() {
    return this.moves.length ? this.moves[this.moves.length - 1] : null;
  }

  /** @param {number} idx @returns {null|'occupied'|'suicide'|'ko'|'over'} */
  legalReason(idx) {
    if (this.over) return 'over';
    if (idx === PASS) return null;
    if (idx < 0 || idx >= this.board.length) return 'occupied';
    return legalReasonOnBoard(this.board, this.scratch, idx, this.toPlay, this.ko);
  }

  /** @param {number} idx @returns {boolean} */
  isLegal(idx) {
    return this.legalReason(idx) === null;
  }

  /**
   * Plays for the side to move. PASS is accepted.
   * @param {number} idx
   * @returns {{ok: boolean, captured: number[], reason: string|null}}
   */
  play(idx) {
    if (idx === PASS) return this.pass();
    const reason = this.legalReason(idx);
    if (reason) return { ok: false, captured: [], reason };
    const color = this.toPlay;
    const s = this.scratch;
    playOnBoard(this.board, s, idx, color, this.ko);
    const captured = Array.from(s.captured.subarray(0, s.capturedCount));
    this.captures[color] += captured.length;
    this.ko = s.ko;
    this.moves.push({ color, idx, captured });
    this.consecutivePasses = 0;
    this.toPlay = 3 - color;
    return { ok: true, captured, reason: null };
  }

  /** Passes for the side to move; two consecutive passes end play. */
  pass() {
    if (this.over) return { ok: false, captured: [], reason: 'over' };
    this.moves.push({ color: this.toPlay, idx: PASS, captured: [] });
    this.ko = -1;
    this.consecutivePasses++;
    this.toPlay = 3 - this.toPlay;
    if (this.consecutivePasses >= 2) this.over = true;
    return { ok: true, captured: [], reason: null };
  }

  /**
   * Reopens play after two passes (disputed dead stones).
   * @param {number} [first] colour to move next; Japanese rules give the move to the opponent of the requester.
   */
  resume(first) {
    this.over = false;
    this.consecutivePasses = 0;
    if (first === BLACK || first === WHITE) this.toPlay = first;
  }

  /** @param {number} idx @returns {number[]} on-board neighbours */
  neighbors(idx) {
    const out = [];
    const nbr = this.scratch.nbr;
    for (let k = idx * 4; k < idx * 4 + 4; k++) if (nbr[k] >= 0) out.push(nbr[k]);
    return out;
  }

  /**
   * @param {number} idx an occupied point
   * @returns {{stones: number[], liberties: number[]}}
   */
  group(idx) {
    const color = this.board[idx];
    if (color === EMPTY) return { stones: [], liberties: [] };
    const seen = new Set([idx]);
    const libs = new Set();
    const stones = [idx];
    for (let i = 0; i < stones.length; i++) {
      for (const q of this.neighbors(stones[i])) {
        const v = this.board[q];
        if (v === EMPTY) libs.add(q);
        else if (v === color && !seen.has(q)) {
          seen.add(q);
          stones.push(q);
        }
      }
    }
    return { stones, liberties: [...libs] };
  }

  /** @returns {Game} deep copy */
  clone() {
    return Game.fromJSON(this.toJSON());
  }

  /** @returns {object} plain JSON-safe snapshot */
  toJSON() {
    return {
      size: this.size,
      komi: this.komi,
      board: Array.from(this.board),
      toPlay: this.toPlay,
      captures: { 1: this.captures[1], 2: this.captures[2] },
      ko: this.ko,
      moves: this.moves.map((m) => ({ color: m.color, idx: m.idx, captured: m.captured.slice() })),
      consecutivePasses: this.consecutivePasses,
      over: this.over,
      handicap: this.handicap.slice(),
    };
  }

  /**
   * Restores a snapshot from `toJSON`. Without a `board` field the moves are replayed.
   * @param {object} obj
   * @returns {Game}
   */
  static fromJSON(obj) {
    const g = new Game(obj.size, obj.komi);
    // Note: Snapshots from before handicap support have no handicap field.
    const handicap = Array.isArray(obj.handicap) ? obj.handicap : [];
    if (!obj.board) {
      g.placeHandicap(handicap);
      for (const m of obj.moves || []) {
        // Note: A move after the game ended means play was resumed.
        if (g.over) g.resume(m.color);
        else if (m.color && m.color !== g.toPlay) g.toPlay = m.color;
        g.play(m.idx);
      }
      return g;
    }
    g.board.set(obj.board);
    g.toPlay = obj.toPlay;
    g.captures = { 1: obj.captures[1], 2: obj.captures[2] };
    g.ko = obj.ko;
    g.moves = (obj.moves || []).map((m) => ({ color: m.color, idx: m.idx, captured: (m.captured || []).slice() }));
    g.consecutivePasses = obj.consecutivePasses || 0;
    g.over = !!obj.over;
    g.handicap = handicap.slice();
    return g;
  }
}
