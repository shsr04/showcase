/**
 * Pure placement of the comment bubble over the canvas. No DOM, no Phaser.
 * Inputs are the grid geometry of BoardView and board points as indices.
 */

/**
 * Picks where the comment bubble goes, in scene pixels. The box never touches a
 * highlighted point when a free spot exists; it takes a free spot within two cells
 * of the highlight when there is one, and among those prefers empty board. With
 * nothing to avoid it sits at the top centre.
 * @param {{gx: number, gy: number, cell: number, size: number, width: number, height: number}} geom
 *   grid origin and cell size as in BoardView; width/height of the canvas
 * @param {number[]} highlight points the bubble must not cover (fact points and key)
 * @param {ArrayLike<number>} board stones, 0 for empty
 * @param {{w: number, h: number}} box bubble size in scene pixels
 * @returns {{x: number, y: number, w: number, h: number, fallback: boolean}}
 */
export function placeBubble(geom, highlight, board, box) {
  const { gx, gy, cell, size, width, height } = geom;
  const { w, h } = box;
  const margin = cell * 0.25;
  const step = cell / 2;
  const maxX = Math.max(margin, width - margin - w);
  const maxY = Math.max(margin, height - margin - h);
  const clampX = (x) => Math.min(Math.max(x, 0), width - w);
  const clampY = (y) => Math.min(Math.max(y, 0), height - h);

  // Note: A PASS key or any index off the board is not a point to avoid.
  highlight = highlight.filter((p) => Number.isInteger(p) && p >= 0 && p < size * size);
  if (!highlight.length) {
    return { x: clampX((width - w) / 2), y: clampY(margin), w, h, fallback: false };
  }

  const pts = [...new Set(highlight)].map((p) => ({ x: gx + (p % size) * cell, y: gy + Math.floor(p / size) * cell }));
  const reach = cell * 0.5 + cell * 0.15;
  let minX = Infinity;
  let minY = Infinity;
  let maxHx = -Infinity;
  let maxHy = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxHx = Math.max(maxHx, p.x);
    maxHy = Math.max(maxHy, p.y);
  }
  const near = cell;
  // Note: a free box this close to a highlighted point beats any box farther out, whatever its score.
  const besideGap = cell * 2;
  const toIdx = (v, o) => (v - o) / cell;
  const touches = (p, x, y) => {
    const dx = Math.max(x - p.x, 0, p.x - (x + w));
    const dy = Math.max(y - p.y, 0, p.y - (y + h));
    return dx * dx + dy * dy < reach * reach;
  };

  let best = null;
  let bestScore = Infinity;
  let beside = null;
  let besideScore = Infinity;
  let fb = null;
  let fbCount = Infinity;
  let fbScore = Infinity;
  for (let y = margin; y <= maxY + 1e-6; y += step) {
    for (let x = margin; x <= maxX + 1e-6; x += step) {
      let hit = 0;
      for (const p of pts) if (touches(p, x, y)) hit++;
      if (hit > fbCount) continue;
      const score = scoreBox(x, y);
      if (hit === 0) {
        if (score < bestScore) { best = { x, y }; bestScore = score; }
        if (score < besideScore && gapTo(x, y) <= besideGap) { beside = { x, y }; besideScore = score; }
      } else if (hit < fbCount || score < fbScore) {
        fb = { x, y }; fbCount = hit; fbScore = score;
      }
    }
  }

  /** Distance from the box edge to the nearest highlighted point. */
  function gapTo(x, y) {
    let d = Infinity;
    for (const p of pts) {
      const dx = Math.max(x - p.x, 0, p.x - (x + w));
      const dy = Math.max(y - p.y, 0, p.y - (y + h));
      d = Math.min(d, Math.hypot(dx, dy));
    }
    return d;
  }

  function scoreBox(x, y) {
    let score = 0;
    // Note: The range is one point wider so stone discs that only clip the box count.
    const x0 = Math.max(0, Math.floor(toIdx(x, gx)));
    const x1 = Math.min(size - 1, Math.ceil(toIdx(x + w, gx)));
    const y0 = Math.max(0, Math.floor(toIdx(y, gy)));
    const y1 = Math.min(size - 1, Math.ceil(toIdx(y + h, gy)));
    for (let py = y0; py <= y1; py++) {
      const sy = gy + py * cell;
      for (let px = x0; px <= x1; px++) {
        const sx = gx + px * cell;
        const inside = sx >= x && sx <= x + w && sy >= y && sy <= y + h;
        if (board[py * size + px]) {
          const ddx = Math.max(x - sx, 0, sx - (x + w));
          const ddy = Math.max(y - sy, 0, sy - (y + h));
          if (ddx * ddx + ddy * ddy < cell * cell * 0.25) score += 4;
        } else if (inside) {
          if (sx >= minX - near && sx <= maxHx + near && sy >= minY - near && sy <= maxHy + near) score += 1;
        }
      }
    }
    const cx = x + w / 2;
    const cy = y + h / 2;
    const dx = Math.max(minX - cx, 0, cx - maxHx);
    const dy = Math.max(minY - cy, 0, cy - maxHy);
    return score + (0.3 * Math.hypot(dx, dy)) / cell;
  }

  if (beside) return { x: beside.x, y: beside.y, w, h, fallback: false };
  if (best) return { x: best.x, y: best.y, w, h, fallback: false };
  const f = fb ?? { x: clampX(margin), y: clampY(margin) };
  return { x: clampX(f.x), y: clampY(f.y), w, h, fallback: true };
}
