/**
 * Detectors for the shape-good concepts: id to function (ctx, params) => facts.
 * See detectors.js for the contract and util.js for the helpers.
 * Every fact has the mover's colour and the move as `key`; all are pure shape
 * (severity 0, no `moves`). The patterns live in the catalogue as
 * `detector.params.rows`; `params.alt` lists further row sets that mean the
 * same concept (the CPU's playout table reads `rows` only).
 */
import { skip, fact, chain } from './util.js';
import { matchCells, shapeAny } from './shape-bad.js';
import { proposeNearChange } from './connection.js';
import { good as shapes } from './shapes.js';

/**
 * A pattern detector over `params.rows` and `params.alt`. With `params.lone`
 * the move must touch no own stone (a jump, not an extension). No fact without
 * rows (the smoke test calls detectors with empty params).
 * @param {import('./util.js').Ctx} ctx
 * @param {{rows?: string[], alt?: string[][], lone?: boolean}} params
 */
function shape(ctx, params) {
  if (!params?.rows || skip(ctx)) return [];
  const f = shapeAny(ctx, params);
  return f.length && params.lone && chain(ctx.after, ctx.move).stones.length > 1 ? [] : f;
}

/**
 * extend-from-crosscut: the move extends one of your cross-cut stones straight
 * away from the two-by-two block, and that chain gains liberties. Mover's colour.
 * Points: the block and the move.
 * @param {import('./util.js').Ctx} ctx
 * @param {{rows?: string[]}} params rows with the block on top, the extended stone above '*'
 */
function extendFromCrosscut(ctx, params) {
  if (skip(ctx) || ctx.captured.length || !params?.rows) return [];
  for (const at of matchCells(params.rows, ctx.after, ctx.move, ctx.color)) {
    const own = [at(0, 0), at(1, 1)];
    const enemy = [at(0, 1), at(1, 0)];
    if (!distinct(ctx.before, own) || !distinct(ctx.before, enemy)) continue;
    const was = chain(ctx.before, at(1, 1)).liberties.length;
    if (chain(ctx.after, ctx.move).liberties.length <= was) continue;
    return [fact(ctx.color, [...own, ...enemy, ctx.move], ctx.move, 0)];
  }
  return [];
}

/** True when the two stones belong to different chains. */
const distinct = (pos, [a, b]) => !chain(pos, a).stones.includes(b);

export default {
  ...shapes,
  hane: shape,
  'one-space-jump': shape,
  'diagonal-move': shape,
  'diagonal-contact': shape,
  'two-space-jump': shape,
  'get-ahead-in-contact': shape,
  'hane-at-the-head-of-two-stones': shape,
  'dogs-neck': shape,
  'extend-from-crosscut': extendFromCrosscut,
};

/**
 * Proposers of this category, id to `(model, color, params) => number[]` (see proposers.js).
 * @type {Readonly<Record<string, (model: import('../model.js').Model, color: 1|2, params: object) => number[]>>}
 */
export const PROPOSERS = Object.freeze({
  'near-change-shape': proposeNearChange,
});
