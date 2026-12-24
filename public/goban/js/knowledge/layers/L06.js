/**
 * Layer L06, Bouzy's dilation and erosion map (approach #6 of the road to 95; kind: point feature).
 * Every stone is a source of its colour, scaled by the life of its chain from the stack: `SOURCE * max(0, 2 * life - 1)`, so a safe
 * stone is a full source and an unsettled or dead one is none. Then `DILATIONS` dilations (a point not opposed by any neighbour of
 * the other sign adds the number of its neighbours of its own sign; a zero point takes the sign of the neighbours that agree) and
 * `EROSIONS` erosions (a non-zero point loses one per neighbour that is not of its sign, down to zero) give the territory map.
 * All updates are synchronous; neighbours off the board do not count.
 * Features per point, Black-positive: the map value over `VALUE_SCALE`, clipped to -1..1; the zone flag (the sign of the map where it
 * is non-zero); the signed distance in steps to the boundary of the point's zone over `DIST_CAP` (a zone is the connected region of
 * one sign, stones included; the boundary is the nearest point outside it); the dilated influence (the map before the erosions, the
 * text's Influence_D5) over `INFLUENCE_SCALE`, clipped; the signed size of the point's zone over `REGION_CAP`, clipped.
 * Readings the text leaves open:
 * - the classic 5 dilations and 21 erosions belong to 19x19; on 9x9 they stay, because on the train error of sets A-E (mean squared
 *   error of the fitted owner of empty points) they tie with 5 and 12 and with 6 and 21 and beat 2 and 4 (0.00570 against 0.00599);
 * - the sources are real valued, scaled by life; counting a dead stone as a source of the other colour was worse on the train error
 *   (0.00567 against 0.00561 for dropping it), the sign tests use the tolerance `EPS`;
 * - the stack's judgement `ctx.life` stands for the text's dead-block and meta-group filters (#1 to #5);
 * - the move gradient of the text belongs to a move prior and is not built here.
 * The map is a pure function of the stones and their life; the colour swap negates every feature, a board symmetry permutes them.
 */
const SOURCE = 128;
const DILATIONS = 5;
const EROSIONS = 21;
const VALUE_SCALE = 48;
const INFLUENCE_SCALE = 48;
const DIST_CAP = 4;
const EPS = 1e-9;
const REGION_CAP = 40;

export const L06 = Object.freeze({
  id: 'L06',
  kind: 'point',
  create(ctx) {
    const { n, nbr, chainOf, life } = ctx;
    const names = ['Bouzy map', 'Bouzy zone', 'zone boundary distance', 'dilated influence', 'zone size'];
    const width = names.length;
    let cur = new Float64Array(n);
    let nxt = new Float64Array(n);
    const influence = new Float64Array(n);
    const sign = new Int8Array(n);
    const dist = new Int16Array(n);
    const queue = new Int16Array(n);
    const region = new Int16Array(n);

    // Note: around() leaves the numbers of positive and negative neighbours of p in count[0] and count[1].
    const count = new Int8Array(2);
    function around(v, p) {
      let pos = 0, neg = 0;
      for (let k = p * 4; k < p * 4 + 4; k++) {
        const q = nbr[k];
        if (q < 0) continue;
        if (v[q] > EPS) pos++;
        else if (v[q] < -EPS) neg++;
      }
      count[0] = pos;
      count[1] = neg;
    }

    function dilate() {
      for (let p = 0; p < n; p++) {
        around(cur, p);
        const v = cur[p];
        let w = v;
        if (v >= -EPS && count[1] === 0) w = v + count[0];
        else if (v <= EPS && count[0] === 0) w = v - count[1];
        nxt[p] = w;
      }
      const t = cur; cur = nxt; nxt = t;
    }

    function erode() {
      for (let p = 0; p < n; p++) {
        const v = cur[p];
        let w = 0;
        if (v > EPS || v < -EPS) {
          // Note: a neighbour of the point's own sign protects it; every other neighbour on the board eats one.
          let same = 0, real = 0;
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0) continue;
            real++;
            if (v > 0 ? cur[q] > EPS : cur[q] < -EPS) same++;
          }
          w = v > 0 ? Math.max(0, v - (real - same)) : Math.min(0, v + (real - same));
        }
        nxt[p] = w;
      }
      const t = cur; cur = nxt; nxt = t;
    }

    /** Steps from each point of zone s to the nearest point outside it; DIST_CAP for a zone that fills the board. */
    function zoneDistance(s) {
      let head = 0, tail = 0;
      for (let p = 0; p < n; p++) {
        if (sign[p] === s) dist[p] = -1;
        else { dist[p] = 0; queue[tail++] = p; }
      }
      while (head < tail) {
        const p = queue[head++];
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q < 0 || dist[q] >= 0) continue;
          dist[q] = dist[p] + 1;
          queue[tail++] = q;
        }
      }
    }

    function fill(board, toMove, out, stride, offset) {
      for (let p = 0; p < n; p++) {
        // Note: a life that is not above one half, or not a number (a position without liberties), is no source.
        const l = board[p] ? life[chainOf[p]] : 0;
        cur[p] = l > 0.5 ? (board[p] === 1 ? SOURCE : -SOURCE) * (2 * l - 1) : 0;
      }
      for (let i = 0; i < DILATIONS; i++) dilate();
      for (let p = 0; p < n; p++) influence[p] = cur[p];
      for (let i = 0; i < EROSIONS; i++) erode();
      for (let p = 0; p < n; p++) {
        const v = cur[p];
        sign[p] = v > EPS ? 1 : v < -EPS ? -1 : 0;
        const f = p * stride + offset;
        out[f] = Math.max(-1, Math.min(1, v / VALUE_SCALE));
        out[f + 1] = sign[p];
        out[f + 2] = 0;
        out[f + 3] = Math.max(-1, Math.min(1, influence[p] / INFLUENCE_SCALE));
        out[f + 4] = 0;
      }
      // Note: the zones are the connected regions of one sign; region[p] holds the size of the region that p belongs to.
      region.fill(0);
      for (let p = 0; p < n; p++) {
        if (!sign[p] || region[p]) continue;
        let head = 0, tail = 0;
        queue[tail++] = p;
        region[p] = -1;
        while (head < tail) {
          const a = queue[head++];
          for (let k = a * 4; k < a * 4 + 4; k++) {
            const q = nbr[k];
            if (q < 0 || region[q] || sign[q] !== sign[p]) continue;
            region[q] = -1;
            queue[tail++] = q;
          }
        }
        for (let i = 0; i < tail; i++) region[queue[i]] = tail;
      }
      for (let p = 0; p < n; p++) out[p * stride + offset + 4] = (sign[p] * Math.min(region[p], REGION_CAP)) / REGION_CAP;
      for (let s = -1; s <= 1; s += 2) {
        zoneDistance(s);
        for (let p = 0; p < n; p++) {
          if (sign[p] !== s) continue;
          out[p * stride + offset + 2] = (s * Math.min(dist[p] < 0 ? DIST_CAP : dist[p], DIST_CAP)) / DIST_CAP;
        }
      }
    }

    return { width, names, fill };
  },
});
