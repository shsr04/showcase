/**
 * Phaser marks layer for the tutor: rings on stones, squares on empty points and
 * a triangle on the key point. Draws above BoardView without touching it.
 */

/** Mark colours by comment tone; the CSS bubble borders use the same values. */
export const TONES = { praise: 0x3f8f45, miss: 0xc8452c, event: 0x2d6db5 };

export class TutorLayer {
  /**
   * @param {Phaser.Scene} scene
   * @param {import('./board-view.js').BoardView} view
   */
  constructor(scene, view) {
    this.scene = scene;
    this.view = view;
    this.g = scene.add.graphics().setDepth(5);
    this.tween = null;
  }

  /**
   * Draws the marks, replacing any shown before.
   * @param {{tone: 'praise'|'miss'|'event', points: number[], key: number, board: ArrayLike<number>}} m
   */
  show({ tone, points, key, board }) {
    this.clear();
    const { cell, size } = this.view;
    const g = this.g;
    g.lineStyle(Math.max(2, cell * 0.06), TONES[tone] ?? TONES.event, 1);
    const valid = (p) => Number.isInteger(p) && p >= 0 && p < size * size;
    for (const p of new Set(points.filter(valid))) {
      const { x, y } = this.view.xy(p);
      if (board[p]) g.strokeCircle(x, y, cell * 0.47);
      else {
        const s = cell * 0.42;
        g.strokeRect(x - s / 2, y - s / 2, s, s);
      }
    }
    if (valid(key)) {
      const { x, y } = this.view.xy(key);
      const r = cell * 0.3;
      // Note: Apex up; the base sits a little below the centre so the triangle looks centred.
      g.strokeTriangle(x, y - r, x + r * 0.87, y + r * 0.5, x - r * 0.87, y + r * 0.5);
    }
  }

  /** Fades the marks out, then clears them. @param {number} [ms] */
  fade(ms = 400) {
    this.tween?.remove();
    this.tween = this.scene.tweens.add({
      targets: this.g,
      alpha: 0,
      duration: ms,
      onComplete: () => this.clear(),
    });
  }

  /** Removes the marks at once. */
  clear() {
    this.tween?.remove();
    this.tween = null;
    this.g.clear();
    this.g.setAlpha(1);
  }

  /** @returns {{gx: number, gy: number, cell: number, size: number, width: number, height: number}} */
  geometry() {
    const { gx, gy, cell, size } = this.view;
    return { gx, gy, cell, size, width: this.scene.scale.width, height: this.scene.scale.height };
  }
}
