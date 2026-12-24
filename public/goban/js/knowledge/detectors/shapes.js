/**
 * Detectors of local shapes: peeps, wedges, clamps, attachments, knight's moves and the heavy or
 * crowded shapes to avoid. Each is a pattern plus the checks that give it its meaning.
 * See detectors.js for the contract. All facts have the mover's colour and the move as `key`.
 */
import { skip, fact, chain, chainsOf, neighbours, distance, caughtWithDefenderToMove, matchCells } from './util.js';
import { strengthOf } from '../strength.js';

const line = (n, p) => Math.min(p % n, n - 1 - (p % n), Math.floor(p / n), n - 1 - Math.floor(p / n));
const touching = (ctx, color) => neighbours(ctx.before, ctx.move).filter((q) => ctx.before.board[q] === color);
const libs = (pos, p) => chain(pos, p).liberties.length;
const apart = (pos, a, b) => !chain(pos, a).stones.includes(b);
const within = (pos, p, d, color) => {
  let count = 0;
  for (let q = 0; q < pos.board.length; q++) if (q !== p && pos.board[q] === color && distance(pos.size, p, q) <= d) count++;
  return count;
};

/**
 * A pattern detector. `rows` as in patterns.js; `test(ctx, at)` gets the cell reader of a match.
 * `lone`: the move touches no own stone. The points are the pattern's stones and the move.
 */
const shape = (rows, { lone = false, test = () => true } = {}) => (ctx) => {
  if (skip(ctx) || ctx.captured.length || (lone && touching(ctx, ctx.color).length)) return [];
  for (const at of matchCells(rows, ctx.after, ctx.move, ctx.color)) {
    if (!test(ctx, at)) continue;
    const pts = [];
    rows.forEach((row, r) => [...row].forEach((s, c) => { if (s === 'X' || s === 'O') pts.push(at(r, c)); }));
    return [fact(ctx.color, [...pts, ctx.move], ctx.move, 0)];
  }
  return [];
};

/** The own stone of a peep is safe for now and the two enemy stones are not joined another way. */
const peeps = (ctx, at) => libs(ctx.after, ctx.move) >= 2 && apart(ctx.after, at(0, 0), at(0, 2)) && libs(ctx.after, at(0, 0)) > 1 && libs(ctx.after, at(0, 2)) > 1;
const opposite = (ctx, at) => {
  const n = ctx.after.size;
  const mid = at(0, 1);
  const q = 2 * mid - ctx.move;
  return q >= 0 && q < n * n && distance(n, mid, q) === 1 ? ctx.after.board[q] : -1;
};

/** forcing-move: the atari is answered only by a connection, and the forcing stone stays strong. */
function forcingMove(ctx) {
  if (skip(ctx) || ctx.captured.length || libs(ctx.after, ctx.move) < 2) return [];
  const foe = 3 - ctx.color;
  for (const q of touching(ctx, foe)) {
    const c = chain(ctx.after, q);
    if (c.liberties.length !== 1 || caughtWithDefenderToMove(ctx.after, q, ctx.color).verdict === 'yes') continue;
    const joins = neighbours(ctx.after, c.liberties[0]).some((r) => ctx.after.board[r] === foe && !c.stones.includes(r));
    if (joins) return [fact(ctx.color, [...c.stones, ctx.move], ctx.move, 0, [c.liberties[0]])];
  }
  return [];
}

/** leaning-attack: contact with one enemy group from above, while another weak enemy group across the move gets weaker. */
function leaningAttack(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const n = ctx.before.size;
  const foe = /** @type {1|2} */ (3 - ctx.color);
  const lean = touching(ctx, foe).find((q) => line(n, q) < line(n, ctx.move) && libs(ctx.before, q) >= 3);
  if (lean === undefined) return [];
  const a = strengthOf(ctx.before, foe);
  const b = strengthOf(ctx.after, foe);
  const near = chain(ctx.before, lean);
  const target = chainsOf(ctx.before, foe, (c) => !c.stones.some((s) => near.stones.some((t) => distance(n, s, t) <= 2))).find((c) => {
    const d = Math.min(...c.stones.map((s) => distance(n, s, ctx.move)));
    return d >= 3 && d <= 6 && a.life(c.stones[0]) <= 0.9 && a.life(c.stones[0]) - b.life(c.stones[0]) >= 0.02;
  });
  return target ? [fact(ctx.color, [...near.stones, ...target.stones, ctx.move], ctx.move, 0)] : [];
}

/** jump-to-separate: a one- or two-space jump lands between two enemy chains that stand on both sides. */
const between = (ctx, at, far) => {
  const n = ctx.after.size;
  const from = at(0, 0);
  const step = (ctx.move - from) / far;
  const side = Math.abs(step) === n ? 1 : n;
  const foe = 3 - ctx.color;
  const find = (dir) => {
    for (let k = 2; k <= 3; k++) {
      for (const off of [0, -step, step]) {
        const q = ctx.move + dir * k * side + off;
        if (q >= 0 && q < n * n && distance(n, q, ctx.move) <= k + 1 && ctx.after.board[q] === foe) return q;
      }
    }
    return -1;
  };
  const l = find(-1);
  const r = find(1);
  return l >= 0 && r >= 0 && apart(ctx.after, l, r) ? [l, r] : null;
};
function jumpToSeparate(ctx) {
  if (skip(ctx) || ctx.captured.length || touching(ctx, 1).length || touching(ctx, 2).length || line(ctx.after.size, ctx.move) < 2) return [];
  for (const [rows, far] of [[['X', '.', '*'], 2], [['X', '.', '.', '*'], 3]]) {
    for (const at of matchCells(rows, ctx.after, ctx.move, ctx.color)) {
      const pair = between(ctx, at, far);
      if (pair) return [fact(ctx.color, [at(0, 0), ...pair, ctx.move], ctx.move, 0)];
    }
  }
  return [];
}

/** heavy-stones: the move adds to a chain of four or more that stays weak all the same. */
function heavyStones(ctx) {
  if (skip(ctx) || ctx.captured.length) return [];
  const foe = /** @type {1|2} */ (3 - ctx.color);
  const was = touching(ctx, ctx.color).map((q) => chain(ctx.before, q)).sort((a, b) => b.stones.length - a.stones.length)[0];
  if (!was || was.stones.length < 3) return [];
  const now = chain(ctx.after, ctx.move);
  const life = strengthOf(ctx.after, foe).life(ctx.move);
  const gain = life - strengthOf(ctx.before, foe).life(was.stones[0]);
  if (life > 0.8 || gain > 0.05 || now.liberties.length - was.liberties.length > 1) return [];
  return [fact(ctx.color, now.stones, ctx.move, now.stones.length)];
}

/** overconcentration: the move is packed among own stones with no enemy near enough to need it. */
function overconcentration(ctx) {
  if (skip(ctx) || ctx.captured.length || within(ctx.after, ctx.move, 2, 3 - ctx.color)) return [];
  const n = ctx.after.size;
  const own = [];
  for (let q = 0; q < ctx.after.board.length; q++) {
    const dx = Math.abs((q % n) - (ctx.move % n));
    const dy = Math.abs(Math.floor(q / n) - Math.floor(ctx.move / n));
    if (ctx.after.board[q] === ctx.color && q !== ctx.move && Math.max(dx, dy) <= 2) own.push([q, Math.max(dx, dy)]);
  }
  if (own.length < 6 || own.filter(([, d]) => d === 1).length < 4) return [];
  return [fact(ctx.color, [...own.map(([q]) => q), ctx.move], ctx.move, 0)];
}

const weak = (ctx, p, k) => libs(ctx.after, p) <= k;

export const tesuji = {
  peep: shape(['O.O', '?*?'], { test: (ctx, at) => peeps(ctx, at) && opposite(ctx, at) !== ctx.color }),
  wedge: shape(['O*O'], { lone: true, test: (ctx, at) => apart(ctx.before, at(0, 0), at(0, 2)) && libs(ctx.after, ctx.move) >= 2 }),
  attachment: shape(['.*O'], { lone: true, test: (ctx, at) => touching(ctx, 3 - ctx.color).length === 1 && libs(ctx.before, at(0, 2)) >= 3
    && !within(ctx.before, ctx.move, 1, ctx.color) && matchCells(['?X', '*?'], ctx.after, ctx.move, ctx.color).length === 0 }),
  'forcing-move': forcingMove,
  'leaning-attack': leaningAttack,
  clamp: shape(['XO*'], { lone: true, test: (ctx, at) => apart(ctx.after, at(0, 0), ctx.move) && chain(ctx.after, at(0, 1)).stones.length <= 2 && line(ctx.after.size, ctx.move) >= 1 && libs(ctx.after, at(0, 1)) >= 2 }),
  'belly-tesuji': shape(['O.', '*O'], { test: (ctx, at) => apart(ctx.after, at(0, 0), at(1, 1)) && libs(ctx.after, ctx.move) >= 3 && libs(ctx.after, at(0, 0)) >= 2 && libs(ctx.after, at(1, 1)) >= 2
    && within(ctx.before, ctx.move, 2, ctx.color) >= 2 }),
  'nose-tesuji': shape(['?O?', '?O?', '.O.', '?*?'], { lone: true, test: (ctx) => within(ctx.before, ctx.move, 2, ctx.color) >= 1 }),
  'hitting-on-top': shape(['.*.', '.O.'], { lone: true, test: (ctx, at) => chain(ctx.after, at(1, 1)).stones.length === 1 && line(ctx.after.size, at(1, 1)) === 2 && line(ctx.after.size, ctx.move) === 3 }),
  'hitting-under': shape(['.O.', '.*.'], { lone: true, test: (ctx, at) => chain(ctx.after, at(0, 1)).stones.length === 1 && line(ctx.after.size, at(0, 1)) === 2 && line(ctx.after.size, ctx.move) === 1 }),
  'cross-cut-tesuji': shape(['*O', 'OX'], { test: (ctx, at) => apart(ctx.after, ctx.move, at(1, 1)) && apart(ctx.after, at(0, 1), at(1, 0)) && (weak(ctx, at(0, 1), 2) || weak(ctx, at(1, 0), 2)) && libs(ctx.after, ctx.move) >= 2 }),
  'one-point-jump-out': shape(['OO.?', 'XX.*'], { lone: true }),
};

export const connection = { 'jump-to-separate': jumpToSeparate };

export const good = {
  'knights-move': shape(['X..', '..*'], { lone: true, test: (ctx) => line(ctx.after.size, ctx.move) >= 1 && !touching(ctx, 3 - ctx.color).length }),
  'large-knights-move': shape(['X...', '...*'], { lone: true, test: (ctx) => !touching(ctx, 3 - ctx.color).length }),
  push: shape(['OO.', 'X*.'], { test: (ctx) => line(ctx.after.size, ctx.move) >= 2 }),
  honte: shape(['X*', 'OX'], { test: (ctx, at) => apart(ctx.before, at(0, 0), at(1, 1)) && libs(ctx.after, at(1, 0)) >= 2 }),
  'good-shape-stretch': shape(['?*?', '.XO', '?O?'], { test: (ctx, at) => chain(ctx.before, at(1, 1)).stones.length === 1 && libs(ctx.after, ctx.move) >= 4 }),
  'stones-walking': shape(['OO*', '?XX'], { test: (ctx) => libs(ctx.after, ctx.move) >= 3 }),
  'horses-neck': shape(['?*?', '?.?', '?.?', 'X.X'], { lone: true }),
};

export const bad = {
  'raw-peep': shape(['O.O', '?*?'], { test: (ctx, at) => peeps(ctx, at) && opposite(ctx, at) === ctx.color }),
  'heavy-stones': heavyStones,
  overconcentration,
};
