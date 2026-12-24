/**
 * Time rules of the engine: the clock budget per board size,
 * the game bank and the stop rule. Pure module: no clock, no state.
 */
/** Size bucket of the budgets. @param {number} size @returns {9|13|19} */
export const bucket = (size) => (size <= 9 ? 9 : size <= 13 ? 13 : 19);

/**
 * The move budget of the top level per size bucket: player-like time. `max` stays under 10 seconds, the longest wait a player
 * takes without a sign of progress; the baseline games used 2% more than nominal on average, so the lost extension is small.
 */
export const CLOCK = Object.freeze({
  9: Object.freeze({ unit: 'ms', nominal: 3000, max: 9500 }),
  13: Object.freeze({ unit: 'ms', nominal: 4125, max: 9500 }),
  19: Object.freeze({ unit: 'ms', nominal: 5250, max: 9500 }),
});

/**
 * @param {number} size board size
 * @returns {{unit: 'ms', nominal: number, max: number}} the clock budget of its size bucket
 */
export const clockFor = (size) => CLOCK[bucket(size)];

/**
 * The move budget of a level: the clock for a level with `clock` set, else its `playouts` as a fixed number of simulations.
 * @param {{clock?: boolean, playouts: number}} lvl
 * @param {number} size board size
 * @returns {{unit: 'ms'|'sims', nominal: number, max: number}}
 */
export const levelBudget = (lvl, size) => (lvl.clock ? clockFor(size) : { unit: 'sims', nominal: lvl.playouts, max: lvl.playouts });

/**
 * The budget of each of `count` helpers that search a move side by side: the level's budget over the square root of `count`, so
 * four helpers take half the time. On 52 positions four searches of 6,000 simulations chose about as well as one of 12,000;
 * four of 3,000 chose worse.
 * @returns {{unit: 'ms'|'sims', nominal: number, max: number}}
 */
export function helperBudget(lvl, size, count) {
  const { unit, nominal, max } = levelBudget(lvl, size);
  const part = (v) => Math.ceil(v / Math.sqrt(count));
  return { unit, nominal: part(nominal), max: part(max) };
}

/**
 * This move's budget from the game bank.
 * The bank is what the moves so far were entitled to (`moves * nominal`) minus what they used:
 * a debt shrinks this move's nominal, never below half, and while it is past two nominals the move gets no extension.
 * @param {{nominal: number, max: number}} budget
 * @param {{moves: number, used: number}|null} [account] the game's moves so far and the budget units they used
 * @returns {{nominal: number, max: number, floor: number}} `floor` is the share of nominal no stop rule may cut
 */
export function moveBudget(budget, account = null) {
  const bank = account ? account.moves * budget.nominal - account.used : 0;
  const nominal = bank < 0 ? Math.max(budget.nominal / 2, budget.nominal + bank) : budget.nominal;
  const max = bank < -2 * budget.nominal ? nominal : budget.max;
  return { nominal, max, floor: 0.25 * nominal };
}

/**
 * Go on or stop at a check.
 * @param {{used: number, nominal: number, max: number, floor: number, topN: number, secondN: number, rate: number, unclear: boolean}} s
 *   `rate` is simulations per budget unit; `topN` and `secondN` are the two highest root visit counts
 * @returns {'go'|'stop'}
 */
export function decide({ used, nominal, max, floor, topN, secondN, rate, unclear }) {
  if (used >= max) return 'stop';
  if (used < floor) return 'go';
  if (used < nominal) return topN - secondN > (nominal - used) * rate ? 'stop' : 'go';
  return unclear ? 'go' : 'stop';
}
