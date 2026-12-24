/**
 * GameScene: the live board. Renders what the controller pushes and reports
 * pointer input back to it; all rules and flow stay in the controller (main.js).
 *
 * Controller interface used here (passed as `data.ctrl`):
 * - `ctrl.game` the current rules Game.
 * - `ctrl.hoverColor(idx)` colour for the ghost stone, or 0 for none.
 * - `ctrl.onPoint(idx)` click or tap on an intersection.
 * - `ctrl.onSceneReady(scene)` called once the board exists.
 */

import { BoardView } from './board-view.js';
import { TutorLayer } from './tutor-layer.js';

export class GameScene extends Phaser.Scene {
  constructor() {
    super('game');
  }

  init(data) {
    this.ctrl = data.ctrl;
  }

  create() {
    const game = this.ctrl.game;
    this.view = new BoardView(this, game.size, { x: 0, y: 0, w: this.scale.width });
    this.tutorLayer = new TutorLayer(this, this.view);
    this.view.sync(game.board, { last: game.lastMove?.idx ?? -1 });
    this.hover = -1;

    this.input.on('pointermove', (p) => this.updateHover(p));
    this.input.on('pointerout', () => this.setHover(-1));
    this.input.on('gameout', () => this.setHover(-1));
    this.input.on('pointerup', (p) => {
      const idx = this.view.pick(p.x, p.y);
      if (idx >= 0) this.ctrl.onPoint(idx);
      // Note: touch has no hover, so drop the ghost after a tap.
      if (p.wasTouch) this.setHover(-1);
      else this.updateHover(p);
    });
    this.ctrl.onSceneReady(this);
  }

  updateHover(p) {
    this.setHover(this.view.pick(p.x, p.y));
  }

  setHover(idx) {
    this.hover = idx;
    const color = idx >= 0 ? this.ctrl.hoverColor(idx) : 0;
    this.view.setGhost(color ? idx : -1, color);
    this.game.canvas.style.cursor = idx >= 0 && this.ctrl.pointerActive(idx) ? 'pointer' : 'default';
  }

  /** Re-evaluates the ghost stone after the state changed under a still pointer. */
  refreshHover() {
    this.setHover(this.hover);
  }

  /**
   * @param {{animate?: boolean}} [opt]
   */
  syncBoard(opt = {}) {
    const g = this.ctrl.game;
    this.view.sync(g.board, { animate: opt.animate, last: g.lastMove?.idx ?? -1 });
    this.refreshHover();
  }

  /**
   * Scoring overlay: faded dead stones and territory squares; null clears it.
   * @param {{dead: Set<number>, owner: Int8Array}|null} s
   */
  showScoring(s) {
    this.view.setDead(s ? s.dead : new Set());
    this.view.setTerritory(s ? s.owner : null);
  }
}
