/**
 * DictionaryScene: draws the diagram of one catalogue entry on the main canvas,
 * behind the DOM dictionary in the side panel. Restarted for every entry.
 */

import { BoardView } from './board-view.js';
import { diagramRect } from '../dictionary-data.js';

/** Note: the same red as the last-move marker in board-view.js. */
const MARK = 0xc8452c;
const MARK_EDGE = 0xf4c2a8;

export class DictionaryScene extends Phaser.Scene {
  constructor() {
    super('dictionary');
  }

  /** @param {{diagram: {size: number, board: Uint8Array, marks: number[]}}} data parsed diagram to draw */
  init(data) {
    this.diagram = data.diagram;
  }

  create() {
    const d = this.diagram;
    this.view = new BoardView(this, d.size, diagramRect(d.size, this.scale.width));
    this.view.sync(d.board);
    // Note: added after the view, so the rings sit above the stones.
    const g = this.add.graphics();
    const r = 0.3 * this.view.cell;
    const lw = Math.max(2, 0.07 * this.view.cell);
    for (const idx of d.marks) {
      const { x, y } = this.view.xy(idx);
      if (d.board[idx] === 1) g.lineStyle(lw + 2, MARK_EDGE, 0.85).strokeCircle(x, y, r);
      g.lineStyle(lw, MARK, 1).strokeCircle(x, y, r);
    }
    this.events.once('shutdown', () => {
      this.view?.destroy();
      this.view = null;
    });
  }
}
