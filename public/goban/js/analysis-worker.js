/**
 * Module worker running the tutor's position analysis off the main thread.
 * In:  {type:'analyse', id, game, moveNo, seed?}
 * Out: {type:'analysis', id, moveNo, winrate, ownership, seed?} (ownership buffer transferred) | {type:'error', id, message}
 */
import { Game } from './rules.js';
import { analyse } from './ai.js';

self.onmessage = (event) => {
  const msg = event.data || {};
  try {
    if (msg.type !== 'analyse') {
      self.postMessage({ type: 'error', id: msg.id, message: `unknown type ${msg.type}` });
      return;
    }
    const game = Game.fromJSON(msg.game);
    const r = analyse(game, msg.seed === undefined ? {} : { seed: msg.seed });
    self.postMessage(
      { type: 'analysis', id: msg.id, moveNo: msg.moveNo, winrate: r.winrate, ownership: r.ownership, seed: msg.seed },
      [r.ownership.buffer],
    );
  } catch (err) {
    self.postMessage({ type: 'error', id: msg.id, message: String((err && err.message) || err) });
  }
};
