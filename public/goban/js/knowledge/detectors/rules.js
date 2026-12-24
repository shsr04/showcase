/**
 * Detectors for the rules concepts: id to function (ctx, params) => facts.
 * See detectors.js for the contract and util.js for the helpers.
 * Every fact has the move as `key` and the mover's colour. All three are board
 * events read from the move's own captures, without readers.
 */
import { skip, fact, neighbours, chain } from './util.js';
import { rules as plans } from './plans.js';

/**
 * prisoners: the move captured stones, which become prisoners under Japanese
 * counting. Mover's colour. Points: the captured stones.
 * @param {import('./util.js').Ctx} ctx
 */
function prisoners(ctx) {
  if (skip(ctx) || !ctx.captured.length) return [];
  return [fact(ctx.color, ctx.captured, ctx.move, ctx.captured.length)];
}

/**
 * capture-before-suicide: the move captured, and without the capture its
 * stone would have had no liberty (no empty neighbour before the move, and
 * every own chain it joins had the move point as its last liberty).
 * Mover's colour. Points: the captured stones; key: the move.
 * @param {import('./util.js').Ctx} ctx
 */
function captureBeforeSuicide(ctx) {
  if (skip(ctx) || !ctx.captured.length) return [];
  const b = ctx.before;
  for (const q of neighbours(b, ctx.move)) {
    if (b.board[q] === 0) return [];
    if (b.board[q] === ctx.color && chain(b, q).liberties.length > 1) return [];
  }
  return [fact(ctx.color, ctx.captured, ctx.move, ctx.captured.length)];
}

/**
 * ko: the move took a single stone and left a ko ban, so the opponent may not
 * retake at once. Mover's colour. Points: the move and the ko point.
 * @param {import('./util.js').Ctx} ctx
 */
function ko(ctx) {
  if (skip(ctx) || ctx.captured.length !== 1 || ctx.after.ko === -1) return [];
  return [fact(ctx.color, [ctx.move, ctx.captured[0]], ctx.move, 1)];
}

export default {
  ...plans,
  prisoners,
  'capture-before-suicide': captureBeforeSuicide,
  ko,
};
