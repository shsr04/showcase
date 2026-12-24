import { chainAt } from '../position.js';
import { createTopology } from '../../rules.js';
import { masterShape } from './master-shapes.js';

// Source is the earlier diagram ID in master-shapes.js. These are manual
// abstractions, using the existing detector vocabulary. Distances are
// Manhattan distances to the last four plays, most recent first.
const rules = [
  [23, 'atari', .28, c => c.weak && c.press && c.air >= 3, 'You gain breathing room while putting the other chain in atari.'],
  [21, 'cut', .22, c => c.has('atari') && c.enemies >= 2 && c.air >= 2, 'The cut also puts one side in atari.'],
  [24, 'capture', .16, c => c.has('cutting-stones') && c.air >= 3, 'You remove the cutting stones without leaving your new chain in atari.'],
  [12, 'solid-connection', .20, c => c.weak && c.air >= 4, 'The weaker chain gains liberties through this connection.'],
  [32, 'connect-against-peep', .17, c => c.last === 1 && c.friends >= 2, 'You answer the peep before the opponent can separate your stones.'],
  [20, 'cut', .19, c => c.has('leaning-attack') && c.friends && c.enemies >= 2 && c.air >= 3, 'The cut leans on one side while keeping support nearby.'],
  [25, 'push', .14, c => c.has('cut') && c.weak && c.air >= 2, 'The push separates the opposing chains. Watch your own liberties.'],
  [13, 'break-out-of-encirclement', .18, c => c.weak && c.air >= 3 && c.has('surround-the-opponent'), 'You gain room to escape while containing the other side.'],
  [6, 'hane-at-the-head-of-two-stones', .13, c => c.air >= 3 && !c.friends, 'The turn keeps the opposing pair from extending freely.'],
  [27, 'hane', .12, c => c.last === 1 && c.has('attack-weak-groups') && c.air >= 3, 'You turn against the last play and put pressure on a weak group.'],
  [3, 'diagonal-contact', .10, c => c.last === 1 && c.has('leaning-attack') && c.air >= 4, 'The contact play leaves several ways out.'],
  [14, 'stones-walking', .12, c => c.own === 1 && c.last === 2 && c.enemies && c.air >= 4, 'You keep advancing after the reply to your last stone.'],
  [15, 'stones-walking', .11, c => c.own === 1 && c.previous === 1 && c.last >= 5 && c.air >= 4, 'You return to strengthen the earlier contact after the opponent plays away.'],
  [22, 'cross-cut-tesuji', .17, c => c.last === 1 && c.own === 2 && c.previous === 2 && c.air >= 3, 'The crosscut follows the local exchange while your stones still have space.'],
  [34, 'one-space-jump', .08, c => c.own >= 4 && c.previous >= 5 && c.earlier <= 3 && c.last <= 3 && c.air === 4, 'You return to support the earlier stone after an exchange elsewhere.'],
  [35, 'large-knights-move', .07, c => c.last === 4 && c.own >= 5 && c.air === 4 && c.support, 'You approach the last play with a friendly stone nearby.'],
];

export const RELATIONS = rules.map(([source, concept, weight, test, reason], i) =>
  Object.freeze({ id: 37 + i, source, concept, weight, test, reason }));

const triggers = new Set(RELATIONS.map(r => r.concept));

// An immediately preceding pass, a removed stone or a colour mismatch
// ends the exchange. This never looks forward beyond the supplied move.
export function readMaster(pos, next, p, side, facts, history, skip = 0) {
  if (!facts.some(f => f.color === side && triggers.has(f.concept))) return null;
  const known = new Set(facts.filter(f => f.color === side).map(f => f.concept));
  if (!next || next.board[p] !== side || pos.board[p]) return null;
  const air = chainAt(next, p)?.liberties.length ?? 0;
  if (air < 2 || known.has('self-atari')) return null;
  const {size, board} = pos;
  const {nbr} = createTopology(size);
  const seen = new Set();
  let weak = false, press = false, friends = 0, enemies = 0, support = false;
  for (let k = p * 4; k < p * 4 + 4; k++) {
    const q = nbr[k];
    if (!board[q] || seen.has(q)) continue;
    const chain = chainAt(pos, q);
    for (const stone of chain.stones) seen.add(stone);
    if (board[q] === side) {
      friends++;
      weak ||= chain.liberties.length <= 2;
    } else {
      enemies++;
      press ||= chain.liberties.length === 2;
    }
  }
  const distance = q => Math.abs(q % size - p % size) + Math.abs(Math.floor(q / size) - Math.floor(p / size));
  const recent = [];
  for (let i = 1; i <= 4; i++) {
    const move = history?.at(-i);
    if (!move || move.idx < 0 || move.color !== (i % 2 ? 3 - side : side) || board[move.idx] !== move.color) break;
    recent.push(distance(move.idx));
  }
  const [last, own, previous, earlier] = recent;
  if (known.has('large-knights-move')) support = board.some((v,q) => v === side && distance(q) === 4);
  const ctx = { weak, press, friends, enemies, air, last, own, previous, earlier, support, has: id => known.has(id) };
  const hits = RELATIONS.filter(r => r.id !== skip && known.has(r.concept) && r.test(ctx));
  if (!hits.length) return null;
  // Do not encourage a quiet development while a multi-stone chain
  // can be taken immediately. Forcing moves still go to the search.
  if (!known.has('atari') && !known.has('capture')) {
    for (let q = 0; q < board.length; q++) {
      if (board[q] !== side || seen.has(q)) continue;
      const group = chainAt(pos, q);
      if (group.stones.length > 1 && group.liberties.length === 1) return null;
      for (const stone of group.stones) seen.add(stone);
    }
  }
  const shape = masterShape(board,side,p,size,pos.last,skip);
  if (shape?.weight < 0) return null;
  const best = hits.reduce((a,b) => a.weight >= b.weight ? a : b);
  // One dominant reading, a small reinforcement for agreement, and
  // a discount if the exact book shape already scores this move.
  const weight = Math.min(.30, best.weight + (hits.length > 1 ? .03 : 0)) * (shape ? .5 : 1);
  return { id: best.id, concept: best.concept, reason: best.reason, weight, ids: hits.map(r => r.id) };
}
