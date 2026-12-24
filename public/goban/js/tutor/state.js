/**
 * Per-game comment state: mute, which moves were commented on, and the rule that
 * late comments are dropped. Pure; the controller saves `toJSON()` with the game.
 */

/**
 * @param {{human: number, saved?: unknown}} opts `human` is the player's colour;
 *   `saved` is the `tutor` field of the saved game, if any
 * @returns {{
 *   muted: boolean,
 *   setMuted: (on: boolean) => void,
 *   noteMove: (moveNo: number, color: number) => {clear: boolean},
 *   accept: (moveNo: number) => boolean,
 *   fresh: (moveNo: number) => boolean,
 *   toJSON: () => {commented: number[], muted: boolean},
 * }}
 */
export function createTutorState({ human, saved }) {
  const commented = new Set();
  let muted = false;
  if (saved && typeof saved === 'object') {
    if (Array.isArray(saved.commented)) {
      for (const n of saved.commented) if (Number.isInteger(n) && n >= 0) commented.add(n);
    }
    muted = saved.muted === true;
  }
  let newest = commented.size ? Math.max(...commented) : -1;
  let humanLatest = -1;

  return {
    get muted() { return muted; },
    setMuted(on) { muted = !!on; },
    /** The player's move ends the current bubble (`clear`). */
    noteMove(moveNo, color) {
      if (color !== human) return { clear: false };
      humanLatest = Math.max(humanLatest, moveNo);
      return { clear: true };
    },
    /** True, and records the move, when a comment for it may be shown now. */
    accept(moveNo) {
      if (muted || commented.has(moveNo) || moveNo < humanLatest || moveNo < newest) return false;
      commented.add(moveNo);
      newest = Math.max(newest, moveNo);
      return true;
    },
    /** True when an analysis result for the move is still useful. */
    fresh(moveNo) {
      return moveNo >= humanLatest;
    },
    toJSON() {
      return { commented: [...commented].sort((a, b) => a - b), muted };
    },
  };
}
