/**
 * Tutor controller: joins comment state, analysis, marks and bubble, and offers
 * `showComment`, the one seam where comments come in. `?tutor=demo` turns on a
 * demo chooser that comments on every stone.
 */

import { PASS } from '../rules.js';
import { createTutorState } from './state.js';
import { renderComment, fadeMs } from './text.js';
import { loadTutorMemory, noteSeen, saveTutorMemory } from './memory.js';
import { createAnalyst } from './analysis.js';
import { createBubble } from './bubble.js';

/**
 * @typedef {{tone: 'praise'|'miss'|'event', conceptId: string|null, text: string,
 *   points: number[], key: number, moveNo?: number}} Comment
 */
/**
 * @typedef {{game: object, moveNo: number, color: 1|2, human: 1|2,
 *   analysis: (moveNo: number) => Promise<{winrate: number, ownership: Float32Array} | null>,
 *   reanalyse: () => Promise<{winrate: number, ownership: Float32Array} | null>}} ChooseCtx
 */

/** Plies of analysis kept for the judge. */
const ANALYSIS_KEEP = 6;

const DEMO = [
  { tone: 'praise', text: "Good move: the *tiger's mouth* at {move} protects {points}." },
  { tone: 'miss', text: '*Ladder*: {points} could not escape, so running out only adds to the loss.' },
  { tone: 'event', text: 'Your stones at {points} were captured by {move}.' },
];

/** Demo chooser: a comment on every stone, cycling through the three tones. */
function demoChooser() {
  let i = 0;
  return ({ game }) => {
    const last = game.lastMove;
    if (!last || last.idx === PASS) return null;
    const d = DEMO[i++ % DEMO.length];
    return { tone: d.tone, conceptId: null, text: d.text, points: game.group(last.idx).stones, key: last.idx };
  };
}

/** True when the page asks for no workers (`?worker=0`). */
function workersOff() {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get('worker') === '0';
  } catch {
    return false;
  }
}

/**
 * @param {{storage?: Storage, debug?: boolean, onChange?: () => void,
 *   choose?: (ctx: ChooseCtx) => Comment | null | Promise<Comment | null>,
 *   analyst?: {request: Function, dispose: Function}}} [opts]
 *   `analyst` replaces the worker client (node tests)
 */
export function createTutor(opts = {}) {
  const { storage, debug = false, onChange = () => {} } = opts;
  const choose = debug ? demoChooser() : (opts.choose ?? (() => null));
  const analyst = opts.analyst ?? (workersOff() ? createAnalyst(() => { throw new Error('workers off'); }) : createAnalyst());
  const doc = typeof globalThis.document?.getElementById === 'function' ? globalThis.document : null;
  const row = doc?.getElementById('tutorRow') ?? null;
  const muteBtn = doc?.getElementById('tutorMuteBtn') ?? null;

  let state = null;
  let game = null;
  let human = 1;
  let active = false;
  let ended = true;
  let gen = 0;
  let shownId = 0;
  let layer = null;
  let bubble = null;
  /** @type {Map<number, Promise<{winrate: number, ownership: Float32Array}|null>>} */
  const cache = new Map();
  /** @type {{moveNo: number, winrate: number, ownership: Float32Array}|null} */
  let latest = null;

  function renderMute() {
    if (!muteBtn) return;
    const on = !state?.muted;
    muteBtn.textContent = on ? 'Tutor on' : 'Tutor off for this game';
    muteBtn.setAttribute('aria-pressed', String(on));
  }

  function hideAll() {
    bubble?.hide();
    layer?.clear();
  }

  /** Asks the analyst for the position after `moveNo`; the cache keeps the last plies whatever `fresh` says. */
  function requestAnalysis(moveNo, json) {
    const g = gen;
    const promise = analyst.request(json, moveNo).then((r) => {
      if (!r || g !== gen) return null;
      const res = r.groups ? r : { winrate: r.winrate, ownership: r.ownership };
      // Note: only a fresh result may feed analysisAt; the judge reads the cache either way.
      if (state?.fresh(moveNo)) latest = { moveNo, ...res };
      return res;
    });
    cache.set(moveNo, promise);
    // Note: keys are move numbers; this relies on the game having no undo.
    for (const k of cache.keys()) if (k <= moveNo - ANALYSIS_KEEP) cache.delete(k);
  }

  /** Requests analysis and asks the chooser about the last move. */
  async function offer() {
    if (!active || ended || state.muted || game.over) return;
    const moveNo = game.moves.length;
    const last = game.lastMove;
    if (!last) return;
    const g = gen;
    // Note: one snapshot per offer, so a re-analysis never sees a later position.
    const json = game.toJSON();
    requestAnalysis(moveNo, json);
    const ctx = {
      game, moveNo, color: last.color, human,
      analysis: (n) => cache.get(n) ?? Promise.resolve(null),
      reanalyse: () => analyst.request(json, moveNo, { seed: 199 }).then((r) => (
        r && g === gen ? { winrate: r.winrate, ownership: r.ownership } : null)),
    };
    let comment = null;
    try {
      comment = await choose(ctx);
    } catch (err) {
      console.error('Tutor chooser failed', err);
      return;
    }
    if (!comment || g !== gen) return;
    tutor.showComment({ ...comment, moveNo: comment.moveNo ?? moveNo });
  }

  const tutor = {
    /** Starts a game. Active when Learning Mode is on or in demo mode. */
    begin({ game: gm, human: h, saved, enabled }) {
      gen++;
      game = gm;
      human = h;
      active = !!enabled || debug;
      ended = false;
      state = createTutorState({ human: h, saved });
      cache.clear();
      latest = null;
      bubble?.hide();
      // Note: the old scene's marks layer goes with its scene; attach brings the new one.
      layer = null;
      if (row) row.hidden = !active;
      renderMute();
    },

    /** Takes the scene's marks layer; makes the bubble on first use. */
    attach(scene) {
      layer = scene?.tutorLayer ?? null;
      if (!bubble && doc) {
        const el = doc.getElementById('tutorBubble');
        const canvas = scene?.game?.canvas;
        if (el && canvas) bubble = createBubble(el, canvas);
      }
      if (debug) offer();
    },

    /** Call after every move, stone or pass. */
    afterMove(gm) {
      if (!active || ended || !state) return;
      game = gm;
      const last = gm.lastMove;
      if (last && state.noteMove(gm.moves.length, last.color).clear) {
        bubble?.hide();
        layer?.fade();
      }
      if (gm.over) {
        hideAll();
        return;
      }
      offer();
    },

    /**
     * The seam: shows a comment unless it is late, repeated or muted.
     * @param {Comment} comment
     * @returns {boolean} true when shown
     */
    showComment(comment) {
      if (!active || ended || !state || !game) return false;
      const moveNo = comment.moveNo ?? game.moves.length;
      if (!state.accept(moveNo)) return false;
      const points = comment.points ?? [];
      const key = Number.isInteger(comment.key) ? comment.key : -1;
      const board = game.board;
      const { segments, plain } = renderComment(comment.text, { key, points, size: game.size, board });
      layer?.show({ tone: comment.tone, points, key, board });
      const shown = ++shownId;
      if (bubble && layer) {
        bubble.show({
          segments, tone: comment.tone, ms: fadeMs(plain), geometry: layer.geometry(),
          highlight: key >= 0 ? [...points, key] : points, board,
          // Note: a replaced bubble's onDone runs after the new marks are drawn, so only the newest may fade them.
          onDone: () => { if (shown === shownId) layer?.fade(); },
        });
      }
      if (comment.conceptId) saveTutorMemory(noteSeen(loadTutorMemory(storage), comment.conceptId), storage);
      onChange();
      return true;
    },

    /** @returns {{moveNo: number, winrate: number, ownership: Float32Array}|null} */
    analysisAt(moveNo) {
      return latest && latest.moveNo === moveNo && state?.fresh(moveNo) ? latest : null;
    },

    /** @returns {{commented: number[], muted: boolean}|undefined} */
    toJSON() {
      return active && state ? state.toJSON() : undefined;
    },

    /** Leaves the game: hides bubble and marks; late comments are dropped. */
    end() {
      gen++;
      ended = true;
      cache.clear();
      hideAll();
    },
  };

  muteBtn?.addEventListener('click', () => {
    if (!state) return;
    state.setMuted(!state.muted);
    bubble?.hide();
    layer?.fade();
    renderMute();
    onChange();
  });

  if (debug) {
    const seg = doc?.getElementById('learnSeg');
    if (seg) seg.hidden = false;
    globalThis.gobanTutor = tutor;
  }
  return tutor;
}
