/**
 * MenuScene: a quiet board at the chosen size where a short opening is laid
 * out stone by stone, behind the DOM menu in the side panel.
 */

import { Game, parseCoord } from '../rules.js';
import { BoardView } from './board-view.js';

/** Note: well-known opening shapes, one per board size, replayed in a loop. */
const OPENINGS = {
  9: ['E5', 'G4', 'C4', 'G6', 'F3', 'G3', 'F4', 'F5', 'E6', 'F6', 'E7', 'G7', 'D3', 'H5'],
  13: ['K10', 'D4', 'D10', 'K4', 'J3', 'C8', 'K7', 'F11', 'D6', 'C5', 'G10', 'L11', 'L5', 'G3'],
  19: ['R16', 'D4', 'Q3', 'D16', 'R5', 'C14', 'O17', 'F17', 'C10', 'K4', 'R10', 'E6', 'L17', 'P6', 'O4', 'Q7', 'J16', 'R12'],
};

export class MenuScene extends Phaser.Scene {
  constructor() {
    super('menu');
  }

  init(data) {
    this.size = data?.size ?? 9;
    this.still = !!data?.still;
  }

  create() {
    this.view = new BoardView(this, this.size, { x: 0, y: 0, w: this.scale.width });
    this.step = 0;
    this.game = new Game(this.size);
    this.moves = OPENINGS[this.size] ?? OPENINGS[19];
    if (this.still) {
      for (let i = 0; i < 10; i++) this.advance(false);
      return;
    }
    this.timer = this.time.addEvent({ delay: 1500, loop: true, callback: () => this.advance(true) });
    this.time.delayedCall(400, () => this.advance(true));
  }

  advance(animate) {
    if (this.step >= this.moves.length) {
      // Note: clear the board softly, then begin the opening again.
      this.step = 0;
      this.game = new Game(this.size);
      this.view.sync(this.game.board, { animate: true });
      return;
    }
    const idx = parseCoord(this.moves[this.step++], this.size);
    if (idx == null || !this.game.play(idx).ok) return;
    this.view.sync(this.game.board, { animate, last: idx });
  }
}
