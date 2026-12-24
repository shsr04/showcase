/**
 * DOM comment bubble over the board canvas. Text goes in through text nodes and
 * `<em>` elements only. Placement comes from the pure `placeBubble`.
 */

import { placeBubble } from './placement.js';

const CLOSE_MS = 300;

/**
 * @param {HTMLElement} el the `#tutorBubble` element inside `.board-wrap`
 * @param {HTMLCanvasElement} canvas the Phaser canvas
 * @returns {{show: Function, hide: () => void, readonly pinned: boolean}}
 */
export function createBubble(el, canvas) {
  let pinned = false;
  let timer = 0;
  let closeTimer = 0;
  let last = null;
  let onDone = null;

  function place() {
    const { geometry, highlight, board } = last;
    const wrap = el.offsetParent || el.parentElement;
    // Attention: measure at the origin with a free width, or a stale left makes the text wrap narrower.
    el.style.left = '0px';
    el.style.top = '0px';
    el.style.width = '';
    const cr = canvas.getBoundingClientRect();
    const wr = wrap.getBoundingClientRect();
    if (!cr.width || !geometry.width) return;
    const k = geometry.width / cr.width;
    const r = el.getBoundingClientRect();
    const box = placeBubble(geometry, highlight, board, { w: r.width * k, h: r.height * k });
    // Note: a fixed width keeps the measured box true at the new position.
    el.style.width = `${r.width}px`;
    el.style.left = `${cr.left - wr.left + box.x / k}px`;
    el.style.top = `${cr.top - wr.top + box.y / k}px`;
  }

  function finish() {
    clearTimeout(timer);
    clearTimeout(closeTimer);
    pinned = false;
    last = null;
    el.dataset.closing = '';
    el.removeAttribute('tabindex');
    closeTimer = setTimeout(() => {
      delete el.dataset.closing;
      el.hidden = true;
      el.replaceChildren();
    }, CLOSE_MS);
  }

  function hide() {
    if (el.hidden || last === null) return;
    const done = onDone;
    onDone = null;
    finish();
    done?.();
  }

  function toggle() {
    if (last === null) return;
    if (!pinned) {
      pinned = true;
      clearTimeout(timer);
    } else hide();
  }

  el.addEventListener('click', toggle);
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    toggle();
  });

  window.addEventListener('resize', () => {
    if (last !== null && !el.hidden) place();
  });

  return {
    /**
     * Fills, measures, places and shows the bubble; hides it after `ms` unless pinned.
     * Showing over a bubble that is still up calls that bubble's `onDone` once.
     * Click, Enter or Space pins it; a second one hides it.
     * @param {{segments: {text: string, em: boolean}[], tone: string, ms: number,
     *   geometry: object, highlight: number[], board: ArrayLike<number>, onDone?: () => void}} o
     */
    show({ segments, tone, ms, geometry, highlight, board, onDone: done }) {
      clearTimeout(timer);
      clearTimeout(closeTimer);
      const replaced = last !== null ? onDone : null;
      onDone = done ?? null;
      pinned = false;
      last = { geometry, highlight, board };
      // Note: unhide before filling so screen readers announce the new text.
      delete el.dataset.closing;
      el.hidden = false;
      el.tabIndex = 0;
      el.dataset.tone = tone;
      el.replaceChildren(
        ...segments.map((s) => {
          if (!s.em) return document.createTextNode(s.text);
          const em = document.createElement('em');
          em.textContent = s.text;
          return em;
        }),
      );
      place();
      replaced?.();
      timer = setTimeout(() => {
        if (!pinned) hide();
      }, ms);
    },
    hide,
    get pinned() {
      return pinned;
    },
  };
}
