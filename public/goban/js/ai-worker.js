/**
 * Module worker running the CPU player off the main thread.
 * In:  {type:'move', id, game, level, seed?, gameSeed?, account?} | {type:'root', id, game, level, seed?, gameSeed?, account?}
 *      | {type:'dead', id, game, playouts?}
 *      `account` is the game's account `{moves, used}` (engine/time.js).
 * Out: {type:'move', id, move, winrate, missed, used} | {type:'root', id, root} | {type:'dead', id, dead:[idx]} | {type:'error', id, message}
 * A move of a level with a long search is searched by several helper workers (`searchesOf` in engine/choose.js) and picked
 * here from the sum (engine/pool.js). Without nested workers the move is searched here alone.
 */
import { Game } from './rules.js';
import { chooseMove, estimateDead, levelById } from './ai.js';
import { searchesOf } from './engine/choose.js';
import { helperBudget } from './engine/time.js';
import { createPool, answerRoot, helperCount } from './engine/pool.js';

/** The helpers of root parallelism, started on the first move that asks for them. */
let pool = null;
/** The id of the move the helpers are searching, or null. */
let pending = null;
/** How long the helpers get before the move goes on without them: above the longest move clock (9.5 s). */
const HELPER_TIMEOUT_MS = 25000;
/** Set once the helpers could not be started or none answered; from then on moves are searched in this thread. */
let poolBroken = false;

self.onmessage = (event) => {
  pending = null;
  const msg = event.data || {};
  try {
    const game = Game.fromJSON(msg.game);
    if (msg.type === 'move') {
      const base = { seed: msg.seed, gameSeed: msg.gameSeed, account: msg.account };
      /** Picks the move, from the helpers' root numbers when there are any, and answers. */
      const answer = (roots) => {
        const r = chooseMove(game, msg.level, roots && roots.length > 0 ? { ...base, roots } : { ...base, searches: 1 });
        self.postMessage({ type: 'move', id: msg.id, move: r.move, winrate: r.winrate, missed: r.missed, used: r.used });
      };
      const split = helperCount(searchesOf(levelById(msg.level)), self.navigator && self.navigator.hardwareConcurrency);
      let helpers = null;
      if (split > 1 && typeof Worker !== 'undefined' && !poolBroken) {
        // Note: A browser without nested module workers throws here or fails every helper; either way the move is searched in this thread.
        try {
          pool ??= createPool(() => new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' }));
          helpers = pool.search({ game: msg.game, level: msg.level, seed: msg.seed, gameSeed: msg.gameSeed, account: msg.account, budget: helperBudget(levelById(msg.level), game.size, split) }, split, HELPER_TIMEOUT_MS);
        } catch {
          poolBroken = true;
        }
      }
      if (helpers) {
        pending = msg.id;
        helpers.then((roots) => {
          // Note: A later message took the turn; its own answer follows.
          if (pending !== msg.id) return;
          pending = null;
          if (pool.errors() >= split) poolBroken = true;
          try {
            answer(roots);
          } catch (err) {
            self.postMessage({ type: 'error', id: msg.id, message: String((err && err.message) || err) });
          }
        });
      } else answer(null);
    } else if (msg.type === 'root') {
      self.postMessage({ type: 'root', id: msg.id, root: answerRoot(chooseMove, game, msg) });
    } else if (msg.type === 'dead') {
      const dead = estimateDead(game, msg.playouts ? { playouts: msg.playouts } : {});
      self.postMessage({ type: 'dead', id: msg.id, dead: [...dead] });
    } else {
      self.postMessage({ type: 'error', id: msg.id, message: `unknown type ${msg.type}` });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: msg.id, message: String((err && err.message) || err) });
  }
};
