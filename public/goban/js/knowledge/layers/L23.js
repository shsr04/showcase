/**
 * Layer L23, Physarum hubs (approach #23 of the road to 95; kind: move prior). The strong friends of the mover (groups whose
 * chains reach a life of `LIFE_MIN` or more) are the sources and sinks of a slime-mould network: the conductances D of the
 * edges between empty points, and between a group and the empty points next to it, adapt to the flux through them by the
 * Tero-Nakagaki rule D += DT * (Q^2 / (1 + Q^2) - D), where Q is the flux of a unit current between two groups. Every
 * unordered pair of strong groups that is at most `PAIR_MAX` steps apart sends its current in turn, so the update averages over
 * the pairs. After `ROUNDS` rounds the flux has gathered on the few corridors that connect the groups, and a point that many
 * pairs route through is a hub.
 * Features per empty point (all in the frame of the mover, so colour-invariant): the flux through the point (half the sum of
 * the flux on its edges, averaged over the pairs), the hub flag (flux at least `HUB_SHARE` of the largest flux on the board),
 * the connection value, the flux weighted by how unsettled the weaker group of each pair is (1 minus its life), and the neck: the connection value over the flux, large where the potential falls in a narrow place.
 * Readings the text leaves open:
 * - the text speaks of 3 or more unsettled meta-groups on 19x19; here the nodes are the groups of `quick.group` (chains tied by two
 *   shared liberties) with life from `LIFE_MIN`, two are enough for a flux, and more than `MAX_GROUPS` of them give all zeros;
 * - the network is the empty points only, without those that `quick.own` gives to the opponent beyond `OWN_BLOCK`, every edge has length 1, and each pair works on its own corridor: the empty points
 *   whose two step counts to the groups sum to at most the shortest connection plus `SLACK`;
 * - the potentials come from a conjugate gradient solve of at most `CG_ITERS` steps, started from the distance ramp; the exponent
 *   of the text (1.8) is replaced by 2 so that no power function is needed, and 6 rounds replace its 12;
 * - the connection value is the fraction of the pair's effective resistance that a stone on the point would remove to first
 *   order: the energy that the point's edges dissipate around their conductance-weighted mean potential, over the total energy.
 *   It stands in for the flux through the point when the mover occupies it, which would need one solve per candidate move.
 * The features are pure functions of the position and use no colour labels, so they are colour and board symmetric.
 */
const LIFE_MIN = 0.5;
const MAX_GROUPS = 8;
const PAIR_MAX = 5;
const SLACK = 1;
const ROUNDS = 4;
const DT = 0.5;
const D_START = 1;
const D_MIN = 0.01;
const HUB_SHARE = 0.8;
const CG_ITERS = 30;
const CG_STOP = 1e-24;
const OWN_BLOCK = 0.6;
const UNREACHED = 255;

export const L23 = Object.freeze({
  id: 'L23',
  kind: 'prior',
  create(ctx) {
    const { size, n, nbr } = ctx;
    const names = ['flux through the point', 'hub', 'connection value', 'flux of the pairs with an unsettled group', 'neck: connection value over flux'];
    const width = names.length;
    const maxPairs = (MAX_GROUPS * (MAX_GROUPS - 1)) / 2;
    const pointEdges = 4 * n;
    const edgeCount = pointEdges + MAX_GROUPS * n;
    const gSlot = new Int8Array(n);
    const gTop = new Float64Array(n);
    const open = new Uint8Array(n);
    const adj = new Uint8Array(MAX_GROUPS * n);
    const dist = new Uint8Array(MAX_GROUPS * n);
    const queue = new Int16Array(n);
    const member = new Int32Array(n);
    let gen = 0;
    const local = new Int16Array(n);
    // Note: the corridor of each pair is built once per call and kept in flat buffers with fixed offsets.
    const pairA = new Int8Array(maxPairs);
    const pairB = new Int8Array(maxPairs);
    const nodeCount = new Int16Array(maxPairs);
    const ppCount = new Int16Array(maxPairs);
    const termCount = new Int16Array(maxPairs);
    const nodeAt = new Int16Array(maxPairs * n);
    const ppA = new Int16Array(maxPairs * 2 * n);
    const ppB = new Int16Array(maxPairs * 2 * n);
    const ppE = new Int16Array(maxPairs * 2 * n);
    const termNode = new Int16Array(maxPairs * 2 * n);
    const termE = new Int16Array(maxPairs * 2 * n);
    const termSource = new Uint8Array(maxPairs * 2 * n);
    const edgeSeen = new Int32Array(edgeCount);
    let egen = 0;
    const used = new Int16Array(edgeCount);
    const D = new Float64Array(edgeCount);
    const G = new Float64Array(edgeCount);
    const cpp = new Float64Array(2 * n);
    const phi = new Float64Array(n);
    const res = new Float64Array(n);
    const dir = new Float64Array(n);
    const pre = new Float64Array(n);
    const Ap = new Float64Array(n);
    const rhs = new Float64Array(n);
    const diag = new Float64Array(n);
    const sumC = new Float64Array(n);
    const sumCP = new Float64Array(n);
    const sumCPP = new Float64Array(n);
    const through = new Float64Array(n);
    const flux = new Float64Array(n);
    const share = new Float64Array(n);
    const crowd = new Float64Array(n);
    const urgent = new Float64Array(n);
    const slotTop = new Float64Array(MAX_GROUPS);

    function multiply(o, m, v, w) {
      for (let i = 0; i < m; i++) w[i] = diag[i] * v[i];
      for (let j = 0, e = ppCount[o]; j < e; j++) {
        const f = o * 2 * n + j;
        const a = ppA[f];
        const b = ppB[f];
        const c = cpp[j];
        w[a] -= c * v[b];
        w[b] -= c * v[a];
      }
    }

    /** Solves the potentials of pair `s` (group A at 1, group B at 0); returns the current, or 0 when the solve failed. */
    function solve(s) {
      const m = nodeCount[s];
      const base = s * 2 * n;
      const a = pairA[s];
      const b = pairB[s];
      diag.fill(0, 0, m);
      rhs.fill(0, 0, m);
      for (let j = 0, e = ppCount[s]; j < e; j++) {
        const c = D[ppE[base + j]];
        cpp[j] = c;
        diag[ppA[base + j]] += c;
        diag[ppB[base + j]] += c;
      }
      for (let j = 0, e = termCount[s]; j < e; j++) {
        const c = D[termE[base + j]];
        diag[termNode[base + j]] += c;
        if (termSource[base + j]) rhs[termNode[base + j]] += c;
      }
      for (let i = 0; i < m; i++) {
        const p = nodeAt[s * n + i];
        const sa = dist[a * n + p];
        const sb = dist[b * n + p];
        phi[i] = sb / (sa + sb);
      }
      multiply(s, m, phi, Ap);
      // Note: conjugate gradients with the diagonal as preconditioner; the stop is tight so that the result does not depend on the point order.
      let rz = 0;
      let rr = 0;
      for (let i = 0; i < m; i++) { res[i] = rhs[i] - Ap[i]; pre[i] = res[i] / diag[i]; dir[i] = pre[i]; rz += res[i] * pre[i]; rr += res[i] * res[i]; }
      for (let it = 0; it < CG_ITERS && rr > CG_STOP; it++) {
        multiply(s, m, dir, Ap);
        let pap = 0;
        for (let i = 0; i < m; i++) pap += dir[i] * Ap[i];
        if (!(pap > 1e-300)) break;
        const alpha = rz / pap;
        let next = 0;
        let nextR = 0;
        for (let i = 0; i < m; i++) { phi[i] += alpha * dir[i]; res[i] -= alpha * Ap[i]; pre[i] = res[i] / diag[i]; next += res[i] * pre[i]; nextR += res[i] * res[i]; }
        const beta = next / rz;
        for (let i = 0; i < m; i++) dir[i] = pre[i] + beta * dir[i];
        rz = next;
        rr = nextR;
      }
      let current = 0;
      for (let j = 0, e = termCount[s]; j < e; j++) {
        if (termSource[base + j]) current += D[termE[base + j]] * (1 - phi[termNode[base + j]]);
      }
      return current > 1e-12 ? current : 0;
    }

    function fill(board, toMove, quick, last, out, stride, offset) {
      const { chainOf, group, life, own } = quick;
      for (let p = 0; p < n; p++) out.fill(0, p * stride + offset, p * stride + offset + width);
      // Note: the strength of a group is the largest life among its chains.
      gTop.fill(0);
      gSlot.fill(-1);
      for (let p = 0; p < n; p++) {
        if (board[p] !== toMove) continue;
        const c = chainOf[p];
        if (life[c] > gTop[group[c]]) gTop[group[c]] = life[c];
      }
      let groups = 0;
      for (let p = 0; p < n; p++) {
        if (board[p] !== toMove) continue;
        const g = group[chainOf[p]];
        if (gSlot[g] >= 0 || gTop[g] < LIFE_MIN) continue;
        if (groups === MAX_GROUPS) return;
        slotTop[groups] = gTop[g];
        gSlot[g] = groups++;
      }
      if (groups < 2) return;
      // Note: an empty point that the judgement gives to the opponent beyond OWN_BLOCK is closed to the network.
      const sign = toMove === 1 ? 1 : -1;
      for (let p = 0; p < n; p++) open[p] = !board[p] && sign * own[p] > -OWN_BLOCK ? 1 : 0;
      adj.fill(0, 0, groups * n);
      dist.fill(UNREACHED, 0, groups * n);
      for (let p = 0; p < n; p++) {
        if (board[p] !== toMove) continue;
        const s = gSlot[group[chainOf[p]]];
        if (s < 0) continue;
        for (let k = p * 4; k < p * 4 + 4; k++) {
          const q = nbr[k];
          if (q >= 0 && open[q]) adj[s * n + q] = 1;
        }
      }
      for (let s = 0; s < groups; s++) {
        let end = 0;
        const at = s * n;
        for (let p = 0; p < n; p++) if (adj[at + p]) { dist[at + p] = 1; queue[end++] = p; }
        for (let i = 0; i < end; i++) {
          const p = queue[i];
          for (let k = p * 4; k < p * 4 + 4; k++) {
            const q = nbr[k];
            if (q >= 0 && open[q] && dist[at + q] === UNREACHED) { dist[at + q] = dist[at + p] + 1; queue[end++] = q; }
          }
        }
      }
      // Note: one corridor per pair of groups that are at most PAIR_MAX steps apart.
      egen++;
      let pairs = 0;
      let nUsed = 0;
      for (let a = 0; a < groups; a++) {
        for (let b = a + 1; b < groups; b++) {
          let best = 2 * UNREACHED;
          for (let p = 0; p < n; p++) {
            if (!open[p]) continue;
            const t = dist[a * n + p] + dist[b * n + p];
            if (t < best) best = t;
          }
          if (best > PAIR_MAX) continue;
          const s = pairs++;
          pairA[s] = a;
          pairB[s] = b;
          gen++;
          let m = 0;
          for (let p = 0; p < n; p++) {
            if (!open[p] || dist[a * n + p] + dist[b * n + p] > best + SLACK) continue;
            member[p] = gen;
            local[p] = m;
            nodeAt[s * n + m++] = p;
          }
          nodeCount[s] = m;
          const base = s * 2 * n;
          let pp = 0;
          let tt = 0;
          for (let i = 0; i < m; i++) {
            const p = nodeAt[s * n + i];
            for (let k = p * 4; k < p * 4 + 4; k++) {
              const q = nbr[k];
              if (q <= p || member[q] !== gen) continue;
              ppA[base + pp] = i;
              ppB[base + pp] = local[q];
              ppE[base + pp++] = k;
              if (edgeSeen[k] !== egen) { edgeSeen[k] = egen; D[k] = D_START; used[nUsed++] = k; }
            }
            for (let side = 0; side < 2; side++) {
              const g = side ? b : a;
              if (!adj[g * n + p]) continue;
              const e = pointEdges + g * n + p;
              termNode[base + tt] = i;
              termE[base + tt] = e;
              termSource[base + tt++] = side ? 0 : 1;
              if (edgeSeen[e] !== egen) { edgeSeen[e] = egen; D[e] = D_START; used[nUsed++] = e; }
            }
          }
          ppCount[s] = pp;
          termCount[s] = tt;
        }
      }
      if (!pairs) return;
      flux.fill(0);
      share.fill(0);
      crowd.fill(0);
      urgent.fill(0);
      const inv = 1 / pairs;
      for (let r = 0; r < ROUNDS; r++) {
        const final = r === ROUNDS - 1;
        for (let u = 0; u < nUsed; u++) G[used[u]] = 0;
        for (let s = 0; s < pairs; s++) {
          const current = solve(s);
          if (!current) continue;
          const m = nodeCount[s];
          const base = s * 2 * n;
          const scale = 1 / current;
          if (final) {
            through.fill(0, 0, m);
            sumC.fill(0, 0, m);
            sumCP.fill(0, 0, m);
            sumCPP.fill(0, 0, m);
          }
          for (let j = 0, e = ppCount[s]; j < e; j++) {
            const ia = ppA[base + j];
            const ib = ppB[base + j];
            const c = D[ppE[base + j]];
            const q = Math.abs(c * (phi[ia] - phi[ib])) * scale;
            G[ppE[base + j]] += (q * q) / (1 + q * q) * inv;
            if (final) {
              through[ia] += 0.5 * q;
              through[ib] += 0.5 * q;
              sumC[ia] += c; sumCP[ia] += c * phi[ib]; sumCPP[ia] += c * phi[ib] * phi[ib];
              sumC[ib] += c; sumCP[ib] += c * phi[ia]; sumCPP[ib] += c * phi[ia] * phi[ia];
            }
          }
          for (let j = 0, e = termCount[s]; j < e; j++) {
            const i = termNode[base + j];
            const c = D[termE[base + j]];
            const fixed = termSource[base + j] ? 1 : 0;
            const q = Math.abs(c * (phi[i] - fixed)) * scale;
            G[termE[base + j]] += (q * q) / (1 + q * q) * inv;
            if (final) {
              through[i] += 0.5 * q;
              sumC[i] += c; sumCP[i] += c * fixed; sumCPP[i] += c * fixed * fixed;
            }
          }
          if (final) {
            for (let i = 0; i < m; i++) {
              const p = nodeAt[s * n + i];
              flux[p] += through[i] * inv;
              crowd[p] += inv;
              urgent[p] += (1 - Math.min(slotTop[pairA[s]], slotTop[pairB[s]])) * through[i] * inv;
              if (sumC[i] > 0) share[p] += Math.max(0, sumCPP[i] - (sumCP[i] * sumCP[i]) / sumC[i]) * scale * inv;
            }
          }
        }
        if (final) break;
        for (let u = 0; u < nUsed; u++) {
          const e = used[u];
          const d = D[e] + DT * (G[e] - D[e]);
          D[e] = d > D_MIN ? d : D_MIN;
        }
      }
      let top = 0;
      for (let p = 0; p < n; p++) if (flux[p] > top) top = flux[p];
      for (let p = 0; p < n; p++) {
        if (board[p] || !crowd[p]) continue;
        const f = p * stride + offset;
        out[f] = flux[p];
        out[f + 1] = top > 0 && flux[p] >= HUB_SHARE * top ? 1 : 0;
        out[f + 2] = share[p];
        out[f + 3] = urgent[p];
        out[f + 4] = flux[p] > 1e-9 ? Math.min(1, share[p] / flux[p]) : 0;
      }
    }

    return { width, names, fill };
  },
});
