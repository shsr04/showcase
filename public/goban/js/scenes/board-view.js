/**
 * Draws one goban (wood, grid, hoshi, coordinates, stones, markers) inside a Phaser scene.
 * Holds no game logic: callers push board arrays and markers into it.
 */

import { STONE_PX, WHITE_VARIANTS } from './textures.js';

const LETTERS = 'ABCDEFGHJKLMNOPQRST';
const MARK = 0xc8452c;

/** @param {number} size @returns {number[]} hoshi coordinates on one axis */
function hoshiLines(size) {
  if (size === 9) return [2, 4, 6];
  if (size === 13) return [3, 6, 9];
  if (size === 19) return [3, 9, 15];
  const e = size < 12 ? 2 : 3;
  return [e, (size - 1) / 2, size - 1 - e].filter(Number.isInteger);
}

export class BoardView {
  /**
   * @param {Phaser.Scene} scene
   * @param {number} size board size
   * @param {{x: number, y: number, w: number}} rect square area in scene pixels
   */
  constructor(scene, size, rect) {
    this.scene = scene;
    this.size = size;
    this.rect = rect;
    this.objects = [];
    this.stones = new Map();
    this.dead = new Set();
    this.lastIdx = -1;

    const pad = Math.round(rect.w * 0.018);
    const B = rect.w - pad * 2;
    this.bx = rect.x + pad;
    this.by = rect.y + pad;
    this.B = B;
    const edge = 1.22;
    this.cell = B / (size - 1 + edge * 2);
    this.gx = this.bx + edge * this.cell;
    this.gy = this.by + edge * this.cell;
    this.stoneScale = (this.cell * 0.975) / STONE_PX;

    const add = (o) => (this.objects.push(o), o);
    add(scene.add.image(this.bx + B / 2 + pad * 0.35, this.by + B / 2 + pad * 0.7, 'boardShadow').setDisplaySize(B + pad * 2.2, B + pad * 2.2).setAlpha(0.9));
    add(scene.add.image(this.bx, this.by, 'kaya').setOrigin(0).setDisplaySize(B, B));
    this.drawGrid(add(scene.add.graphics()));
    this.drawCoords(add);
    this.territory = add(scene.add.graphics());
    this.shadowLayer = add(scene.add.container(0, 0));
    this.stoneLayer = add(scene.add.container(0, 0));
    this.overlay = add(scene.add.graphics());
    this.marker = add(scene.add.graphics());
    this.ghost = add(scene.add.image(0, 0, 'stone1').setScale(this.stoneScale).setAlpha(0).setVisible(false));
  }

  drawGrid(g) {
    const { size, cell, gx, gy, bx, by, B } = this;
    const span = cell * (size - 1);
    // Note: a hairline bevel sells the thickness of the block.
    g.lineStyle(2, 0x7a4f22, 0.35).strokeRect(bx + 1, by + 1, B - 2, B - 2);
    g.lineStyle(1, 0xffe9bd, 0.35).strokeRect(bx + 3, by + 3, B - 6, B - 6);
    const lw = Math.max(1.2, cell * 0.032);
    g.lineStyle(lw, 0x2b1a0b, 0.82);
    for (let i = 0; i < size; i++) {
      g.lineBetween(gx, gy + i * cell, gx + span, gy + i * cell);
      g.lineBetween(gx + i * cell, gy, gx + i * cell, gy + span);
    }
    g.lineStyle(lw * 1.9, 0x2b1a0b, 0.9).strokeRect(gx, gy, span, span);
    g.fillStyle(0x2b1a0b, 0.95);
    const hr = Math.max(3, cell * 0.095);
    const hs = hoshiLines(size);
    for (const hx of hs) {
      for (const hy of hs) {
        // Note: 9x9 and 13x13 boards only mark the four corner points and tengen.
        const side = (hx === hs[1]) !== (hy === hs[1]);
        if (size < 19 && side) continue;
        g.fillCircle(gx + hx * cell, gy + hy * cell, hr);
      }
    }
  }

  drawCoords(add) {
    const { size, cell, gx, gy, bx, by, B } = this;
    // Note: Labels keep at least 10 CSS pixels on small screens, up to 0.62 of a cell.
    const parent = this.scene.game.canvas?.parentElement;
    const shown = parent ? Math.min(parent.clientWidth || Infinity, parent.clientHeight || Infinity) : 0;
    const minFs = shown > 0 && shown < Infinity ? (10 * this.scene.scale.width) / shown : 0;
    const fs = Math.round(Math.max(Math.min(26, cell * 0.34), Math.min(cell * 0.62, minFs)));
    const style = { fontFamily: '"Iowan Old Style","Palatino Linotype","Hiragino Mincho ProN","Yu Mincho",Georgia,serif', fontSize: `${fs}px`, color: '#5b3b17' };
    const off = cell * 0.42;
    for (let i = 0; i < size; i++) {
      const x = gx + i * cell;
      const y = gy + i * cell;
      const L = LETTERS[i];
      const N = String(size - i);
      add(this.scene.add.text(x, by + off, L, style).setOrigin(0.5).setAlpha(0.72));
      add(this.scene.add.text(x, by + B - off, L, style).setOrigin(0.5).setAlpha(0.72));
      add(this.scene.add.text(bx + off, y, N, style).setOrigin(0.5).setAlpha(0.72));
      add(this.scene.add.text(bx + B - off, y, N, style).setOrigin(0.5).setAlpha(0.72));
    }
  }

  /** @param {number} idx @returns {{x: number, y: number}} scene coordinates of a point */
  xy(idx) {
    const x = idx % this.size;
    const y = (idx - x) / this.size;
    return { x: this.gx + x * this.cell, y: this.gy + y * this.cell };
  }

  /**
   * Nearest intersection to a scene position, or -1 when off the grid.
   * @param {number} px @param {number} py @returns {number}
   */
  pick(px, py) {
    const fx = (px - this.gx) / this.cell;
    const fy = (py - this.gy) / this.cell;
    const x = Math.round(fx);
    const y = Math.round(fy);
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return -1;
    if (Math.hypot(fx - x, fy - y) > 0.55) return -1;
    return y * this.size + x;
  }

  textureFor(color, idx) {
    return color === 1 ? 'stone1' : `stone2_${(idx * 7 + (idx >> 3)) % WHITE_VARIANTS}`;
  }

  /** Creates the sprites for one stone, optionally with the placement ease-in. */
  addStone(idx, color, animate) {
    const { x, y } = this.xy(idx);
    const s = this.stoneScale;
    const sh = this.scene.add.image(x + this.cell * 0.07, y + this.cell * 0.1, 'stoneShadow').setScale(s * 1.08).setAlpha(0.75);
    const st = this.scene.add.image(x, y, this.textureFor(color, idx)).setScale(s);
    this.shadowLayer.add(sh);
    this.stoneLayer.add(st);
    if (animate) {
      st.setScale(s * 1.14).setAlpha(0).setY(y - this.cell * 0.08);
      sh.setAlpha(0).setPosition(x + this.cell * 0.2, y + this.cell * 0.26);
      this.scene.tweens.add({ targets: st, scale: s, alpha: 1, y, duration: 170, ease: 'Quad.easeIn' });
      this.scene.tweens.add({ targets: sh, alpha: 0.75, x: x + this.cell * 0.07, y: y + this.cell * 0.1, duration: 170, ease: 'Quad.easeIn' });
    }
    this.stones.set(idx, { color, st, sh });
  }

  removeStone(idx, animate) {
    const s = this.stones.get(idx);
    if (!s) return;
    this.stones.delete(idx);
    if (!animate) {
      s.st.destroy();
      s.sh.destroy();
      return;
    }
    this.scene.tweens.add({
      targets: [s.st, s.sh],
      alpha: 0,
      scale: this.stoneScale * 0.9,
      duration: 420,
      delay: 120,
      ease: 'Sine.easeOut',
      onComplete: () => { s.st.destroy(); s.sh.destroy(); },
    });
  }

  /**
   * Brings the sprites in line with a board array.
   * @param {Uint8Array|number[]} board
   * @param {{animate?: boolean, last?: number}} [opt]
   */
  sync(board, opt = {}) {
    const animate = !!opt.animate;
    for (let i = 0; i < board.length; i++) {
      const c = board[i];
      const cur = this.stones.get(i);
      if (cur && cur.color !== c) this.removeStone(i, animate);
      if (c && (!cur || cur.color !== c)) this.addStone(i, c, animate && i === opt.last);
    }
    this.setLast(opt.last ?? -1);
    this.applyDead();
  }

  /** @param {number} idx point of the last move, or -1 */
  setLast(idx) {
    this.lastIdx = idx;
    const g = this.marker.clear();
    const s = this.stones.get(idx);
    if (idx < 0 || !s) return;
    const { x, y } = this.xy(idx);
    const r = this.cell * 0.14;
    g.fillStyle(MARK, s.color === 1 ? 0.95 : 0.9).fillCircle(x, y, r);
    g.lineStyle(Math.max(1, this.cell * 0.025), s.color === 1 ? 0xf4c2a8 : 0x7a2414, 0.6).strokeCircle(x, y, r);
  }

  /**
   * Shows or hides the hover stone.
   * @param {number} idx -1 hides it
   * @param {number} [color]
   */
  setGhost(idx, color = 1) {
    if (idx < 0) {
      this.ghost.setVisible(false);
      return;
    }
    const { x, y } = this.xy(idx);
    this.ghost.setTexture(this.textureFor(color, idx)).setPosition(x, y).setVisible(true).setAlpha(color === 1 ? 0.45 : 0.6);
  }

  /** @param {Set<number>} dead stones shown as dead (faded) */
  setDead(dead) {
    this.dead = new Set(dead);
    this.applyDead();
  }

  applyDead() {
    for (const [idx, s] of this.stones) {
      const a = this.dead.has(idx) ? 0.38 : 1;
      if (s.st.alpha !== a && !this.scene.tweens.isTweening(s.st)) {
        s.st.setAlpha(a);
        s.sh.setAlpha(a * 0.75);
      }
    }
  }

  /**
   * Territory squares from a scoring owner map; null clears them.
   * @param {Int8Array|null} owner
   */
  setTerritory(owner) {
    const g = this.territory.clear();
    this.overlay.clear();
    if (!owner) return;
    const h = this.cell * 0.17;
    for (let i = 0; i < owner.length; i++) {
      const o = owner[i];
      if (!o) continue;
      const { x, y } = this.xy(i);
      const target = this.dead.has(i) ? this.overlay : g;
      if (o === 1) {
        target.fillStyle(0x16161a, 0.92).fillRect(x - h, y - h, h * 2, h * 2);
      } else {
        target.fillStyle(0xfbf8f1, 0.96).fillRect(x - h, y - h, h * 2, h * 2);
        target.lineStyle(1.2, 0x3a2a18, 0.55).strokeRect(x - h, y - h, h * 2, h * 2);
      }
    }
  }

  destroy() {
    for (const o of this.objects) o.destroy();
    this.objects = [];
    this.stones.clear();
  }
}
