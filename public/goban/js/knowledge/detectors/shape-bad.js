/**
 * Detectors for the shape-bad concepts: id to function (ctx, params) => facts.
 * See detectors.js for the contract and util.js for the helpers.
 * Every fact is a penalty on the mover: the mover's colour, the move as `key`,
 * severity 0, no `moves`. Also exports the two pattern helpers that
 * detectors/shape-good.js uses (`shapeAny`, `matchCells`).
 */
import { skip, fact, chain, chainsTouching, neighbours, shapeFact, matchCells } from './util.js';
import { bad as shapes } from './shapes.js';

export { matchCells };

/**
 * shapeFact over `params.rows`, then over each row set of `params.alt` until
 * one matches. Rules of shapeFact apply (mover's colour, no fact on a capture).
 * @param {import('./util.js').Ctx} ctx
 * @param {{rows: string[], alt?: string[][]}} params
 * @returns {import('./util.js').RawFact[]}
 */
export function shapeAny(ctx, params) {
  for (const rows of [params.rows, ...(params.alt ?? [])]) {
    const f = shapeFact(ctx, { rows });
    if (f.length) return f;
  }
  return [];
}

/** True when the two stones belong to different chains. */
const distinct = (pos, a, b) => !chain(pos, a).stones.includes(b);

/**
 * cross-cut: the move completes a two-by-two block with one colour on each
 * diagonal (all four chains distinct), and the weaker of your two cross-cut
 * chains has fewer liberties than the weaker enemy one, so the opponent may
 * atari or extend first. Mover's colour (penalty).
 * Points: the four stones of the block.
 * @param {import('./util.js').Ctx} ctx
 * @param {{rows?: string[]}} params rows: own stone diagonal to '*', enemy stones on the other corners
 */
function crossCut(ctx, params) {
  if (skip(ctx) || ctx.captured.length || !params?.rows) return [];
  const pos = ctx.after;
  for (const at of matchCells(params.rows, pos, ctx.move, ctx.color)) {
    const mate = at(0, 2);
    const e1 = at(0, 1);
    const e2 = at(1, 2);
    if (!distinct(pos, ctx.move, mate) || !distinct(pos, e1, e2)) continue;
    const libs = (p) => chain(pos, p).liberties.length;
    if (Math.min(libs(ctx.move), libs(mate)) >= Math.min(libs(e1), libs(e2))) continue;
    return [fact(ctx.color, [ctx.move, mate, e1, e2], ctx.move, 0)];
  }
  return [];
}

/**
 * second-line-crawl: the move extends your row along the second line while an
 * enemy stone stands on the third line above your previous stone, and the
 * point above the move is not yours; the move is on the second line, not the
 * first. Mover's colour (penalty).
 * Points: the two stones of your row and the enemy stone above.
 * @param {import('./util.js').Ctx} ctx
 * @param {{rows?: string[]}} params rows: enemy over own stone, '*' beside it, two lines to the edge
 */
function secondLineCrawl(ctx, params) {
  if (skip(ctx) || ctx.captured.length || !params?.rows) return [];
  for (const at of matchCells(params.rows, ctx.after, ctx.move, ctx.color)) {
    if (at(2, 0) < 0 || ctx.after.board[at(0, 1)] === ctx.color) continue;
    return [fact(ctx.color, [ctx.move, at(1, 0), at(0, 0)], ctx.move, 0)];
  }
  return [];
}

/**
 * True when an own chain next to the move had one liberty before it and the
 * chain through the move has two or more after it.
 * @param {import('./util.js').Ctx} ctx
 */
function savesFromAtari(ctx) {
  if (!chainsTouching(ctx.before, ctx.move, ctx.color).some((c) => c.liberties.length === 1)) return false;
  return chain(ctx.after, ctx.move).liberties.length >= 2;
}

/**
 * empty-triangle: three own stones on three points of a two-by-two block, the
 * fourth point empty, the move one of the three (`params.rows` the bend,
 * `params.alt` an end). No fact when every on-board neighbour of the empty
 * point is own after the move: the move closes an eye. No fact when the move
 * captures (shapeFact skips it) or raises an own chain in atari to two or more
 * liberties: the triangle then saves stones and is no shape mistake.
 * Mover's colour (penalty). Points: the three stones and the empty point.
 * @param {import('./util.js').Ctx} ctx
 * @param {{rows?: string[], alt?: string[][]}} params
 */
function emptyTriangle(ctx, params) {
  if (!params?.rows) return [];
  const f = shapeAny(ctx, params);
  if (!f.length) return f;
  if (savesFromAtari(ctx)) return [];
  const { board } = ctx.after;
  const hole = f[0].points.find((p) => board[p] === 0);
  return neighbours(ctx.after, hole).every((q) => board[q] === ctx.color) ? [] : f;
}

export default {
  ...shapes,
  'cross-cut': crossCut,
  'empty-triangle': emptyTriangle,
  'second-line-crawl': secondLineCrawl,
};
