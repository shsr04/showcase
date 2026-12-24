/*
 * The playout of the goban engine for WebAssembly: a port of `makePlayout` in public/goban/js/engine/chains.js and of what it
 * uses there and in playout.js. Both draw the same random numbers in the same order and play the same games, so a change to one
 * needs the same change in the other; the test "wasm: ... plays the very games of the JavaScript playout" checks it.
 *
 * Build with `node scripts/goban-build-wasm.mjs`, which writes public/goban/js/engine/playout-wasm.js.
 */
typedef unsigned char u8;
typedef unsigned int u32;
typedef int i32;
#define MAXN 361
#define MAXMOVES (2 * MAXN + 40)
#define EXPORT(name) __attribute__((export_name(#name)))
#define AROUND(k, p) for (i32 k = (p) * 4, k##_end = k + 4; k < k##_end; k++)

/* Set by the caller: the board size and its tables, the shapes, the chains, the board and the mask. */
static i32 n, nbr[MAXN * 4], diag[MAXN * 4], n8[MAXN * 8];
static u8 shapes[65536], b[MAXN], masked[MAXN];
/* The chains as in chains.js, per point or at the head of the chain. */
static struct { i32 id[MAXN], next[MAXN], libs[MAXN], sum[MAXN], sq[MAXN], cnt[MAXN]; } S;
/* Read by the caller: the moves of the playout. */
static i32 seq[MAXMOVES];
static u8 seqColor[MAXMOVES];
static i32 seqLen;

static u32 mark[MAXN], gen, rngState;
static i32 stack[MAXN], captured[MAXN], capturedCount, empties[MAXN], epos[MAXN], ecount, koPoint;

EXPORT(init) void init(i32 points) { n = points; }
EXPORT(at) void *at(i32 what) {
  switch (what) {
    case 0: return nbr;
    case 1: return diag;
    case 2: return n8;
    case 3: return shapes;
    case 4: return b;
    case 5: return masked;
    case 6: return &S;
    case 7: return seq;
    case 8: return seqColor;
    default: return &seqLen;
  }
}

/* The random source of ai.js `makeRng`. */
static inline double rng(void) {
  rngState += 0x6d2b79f5u;
  u32 t = rngState;
  t = (t ^ (t >> 15)) * (t | 1);
  t ^= t + (t ^ (t >> 7)) * (t | 61);
  return (double)(t ^ (t >> 14)) / 4294967296.0;
}
static inline i32 below(i32 count) { return (i32)(rng() * count); }

static inline u32 nextMark(void) {
  if (gen == 0xffffffffu) {
    __builtin_memset(mark, 0, sizeof mark);
    gen = 0;
  }
  return ++gen;
}

static inline i32 touches(i32 e, i32 g) {
  AROUND(k, e) if (nbr[k] >= 0 && S.id[nbr[k]] == g) return 1;
  return 0;
}

static void removeChain(i32 q0) {
  u8 color = b[q0];
  i32 sp = 0;
  stack[sp++] = q0;
  b[q0] = 0;
  while (sp > 0) {
    i32 p = stack[--sp], a0 = -1, a1 = -1, a2 = -1;
    captured[capturedCount++] = p;
    S.id[p] = -1;
    AROUND(k, p) {
      i32 q = nbr[k];
      if (q < 0) continue;
      if (b[q] == color) {
        b[q] = 0;
        stack[sp++] = q;
      } else if (b[q]) {
        i32 g = S.id[q];
        if (g == a0 || g == a1 || g == a2) continue;
        a2 = a1;
        a1 = a0;
        a0 = g;
        S.libs[g]++;
        S.sum[g] += p;
        S.sq[g] += p * p;
      }
    }
  }
}

static void merge(i32 g, i32 h) {
  i32 big = g, small = h;
  if (S.cnt[g] < S.cnt[h]) {
    big = h;
    small = g;
  }
  i32 l = S.libs[big], s1 = S.sum[big], s2 = S.sq[big], left = S.libs[small], r = small;
  u32 m = nextMark();
  do {
    if (left > 0) AROUND(k, r) {
      i32 e = nbr[k];
      if (e < 0 || b[e] || mark[e] == m) continue;
      mark[e] = m;
      left--;
      if (touches(e, big)) continue;
      l++;
      s1 += e;
      s2 += e * e;
    }
    S.id[r] = big;
    r = S.next[r];
  } while (r != small);
  i32 t = S.next[big];
  S.next[big] = S.next[small];
  S.next[small] = t;
  S.cnt[big] += S.cnt[small];
  S.libs[big] = l;
  S.sum[big] = s1;
  S.sq[big] = s2;
}

static void place(i32 p, i32 c) {
  i32 empt = 0, e1 = 0, e2 = 0, own = -1, more = 0, kills = 0, g0 = -1, g1 = -1, g2 = -1;
  capturedCount = 0;
  b[p] = (u8)c;
  AROUND(k, p) {
    i32 q = nbr[k];
    if (q < 0) continue;
    if (!b[q]) {
      empt++;
      e1 += q;
      e2 += q * q;
      continue;
    }
    i32 g = S.id[q];
    if (g == g0 || g == g1 || g == g2) continue;
    g2 = g1;
    g1 = g0;
    g0 = g;
    i32 l = --S.libs[g];
    S.sum[g] -= p;
    S.sq[g] -= p * p;
    if (b[q] != c) kills |= l == 0;
    else if (own < 0) own = g;
    else more = 1;
  }
  if (own < 0) {
    S.id[p] = p;
    S.next[p] = p;
    S.cnt[p] = 1;
    S.libs[p] = empt;
    S.sum[p] = e1;
    S.sq[p] = e2;
  } else {
    if (empt > 0) AROUND(k, p) {
      i32 e = nbr[k];
      if (e < 0 || b[e] || touches(e, own)) continue;
      S.libs[own]++;
      S.sum[own] += e;
      S.sq[own] += e * e;
    }
    S.id[p] = own;
    S.next[p] = S.next[own];
    S.next[own] = p;
    S.cnt[own]++;
  }
  if (kills) AROUND(k, p) {
    i32 q = nbr[k];
    if (q >= 0 && b[q] == 3 - c && S.libs[S.id[q]] == 0) removeChain(q);
  }
  if (more) AROUND(k, p) {
    i32 q = nbr[k];
    if (q >= 0 && b[q] == c && S.id[q] != S.id[p]) merge(S.id[q], S.id[p]);
  }
  koPoint = capturedCount == 1 && own < 0 && empt == 0 ? captured[0] : -1;
}

static inline i32 isOwnEye(i32 p, i32 c) {
  i32 edge = 0, bad = 0;
  AROUND(k, p) {
    i32 q = nbr[k];
    if (q < 0) edge = 1;
    else if (b[q] != c) return 0;
  }
  AROUND(k, p) bad += diag[k] >= 0 && b[diag[k]] == 3 - c;
  return edge ? bad == 0 : bad <= 1;
}

/* Liberties after `c` plays at `p`, up to 3; 99 when the move captures. */
static i32 libsAfter(i32 p, i32 c) {
  i32 found = 0, d[3];
  AROUND(k, p) if (nbr[k] >= 0 && b[nbr[k]] == 3 - c && S.libs[S.id[nbr[k]]] == 1) return 99;
#define ADD(e) do { i32 known = 0; for (i32 i = 0; i < found; i++) known |= d[i] == (e); if (!known) { d[found++] = (e); if (found == 3) return 3; } } while (0)
  AROUND(k, p) {
    i32 q = nbr[k];
    if (q < 0) continue;
    if (!b[q]) ADD(q);
    else if (b[q] == c) {
      i32 g = S.id[q], left = S.libs[g] - 1, r = g;
      if (left >= 3) return 3;
      if (left == 1) ADD(S.sum[g] - p);
      else if (left == 2) do {
        AROUND(j, r) if (nbr[j] >= 0 && !b[nbr[j]] && nbr[j] != p) ADD(nbr[j]);
        r = S.next[r];
      } while (r != g);
    }
  }
#undef ADD
  return found;
}

static i32 acceptable(i32 p, i32 c) {
  i32 empt = 0, found = 0, d0 = -1, own = 0, two = 0, takes = 0;
  AROUND(k, p) {
    i32 q = nbr[k], e;
    if (q < 0) continue;
    if (!b[q]) {
      if (++empt == 2) return 1;
      e = q;
    } else if (b[q] == c) {
      own = 1;
      i32 l = S.libs[S.id[q]];
      two |= l > 2;
      if (l != 2) continue;
      e = S.sum[S.id[q]] - p;
    } else {
      takes |= S.libs[S.id[q]] == 1;
      continue;
    }
    if (found == 0) {
      d0 = e;
      found = 1;
    } else if (e != d0) found = 2;
  }
  if (takes || two || found == 2) return 1;
  if (found == 0) return 0;
  return !own && rng() < 0.3;
}

static inline i32 linksOf(const i32 *pts, i32 size, i32 p) {
  i32 d = 0;
  AROUND(k, p) for (i32 j = 0; j < size; j++) d += pts[j] == nbr[k];
  return d;
}

static i32 deadShape(const i32 *pts, i32 size) {
  if (size <= 3) return 1;
  if (size > 6) return 0;
  i32 links = 0, top = 0;
  for (i32 i = 0; i < size; i++) {
    i32 d = linksOf(pts, size, pts[i]);
    links += d;
    if (d > top) top = d;
  }
  links /= 2;
  if (size == 4) return top == 3 || links == 4;
  return size == 5 ? top == 4 || links == 5 : top == 4 && links == 6;
}

static i32 vitalPoint(i32 q0, i32 owner, i32 mine) {
  i32 reg[6], size = 1, stones = 0, best = -1, most = 1, links = 0;
  u32 g = nextMark();
  reg[0] = q0;
  mark[q0] = g;
  for (i32 i = 0; i < size; i++) {
    stones += b[reg[i]] != 0;
    AROUND(k, reg[i]) {
      i32 x = nbr[k];
      if (x < 0 || mark[x] == g || b[x] == owner) continue;
      if (size == 6) return -1;
      mark[x] = g;
      reg[size++] = x;
    }
  }
  if (size < 3) return -1;
  for (i32 i = 0; i < size; i++) {
    i32 d = linksOf(reg, size, reg[i]);
    links += d;
    if (!b[reg[i]] && d > most) {
      most = d;
      best = reg[i];
    }
  }
  if (stones > 0 || mine) return best;
  return deadShape(reg, size) && !(size == 4 && links == 8) ? best : -1;
}

static i32 fillsEye(i32 p, i32 c) {
  i32 shape[6], size = 1, lib = -1;
  shape[0] = p;
  AROUND(k, p) {
    i32 q = nbr[k], known = 0;
    if (q < 0 || b[q] == 3 - c) continue;
    if (!b[q]) {
      if (lib >= 0 && lib != q) return 0;
      lib = q;
      continue;
    }
    i32 g = S.id[q], r = g;
    if (S.libs[g] > 2) return 0;
    for (i32 j = 1; j < size; j++) known |= S.id[shape[j]] == g;
    if (known) continue;
    if (S.libs[g] == 2) {
      i32 e = S.sum[g] - p;
      if (lib >= 0 && lib != e) return 0;
      lib = e;
    }
    if (size + S.cnt[g] > 6) return 0;
    do {
      shape[size++] = r;
      r = S.next[r];
    } while (r != g);
  }
  if (size == 1 || lib < 0) return 0;
  AROUND(k, lib) if (nbr[k] >= 0 && nbr[k] != p && !b[nbr[k]]) return 0;
  return deadShape(shape, size);
}

static inline i32 playable(i32 p, i32 c) { return acceptable(p, c) || fillsEye(p, c); }

static inline i32 beside(i32 p, i32 c) {
  i32 own = 0, open = 0;
  AROUND(k, p) {
    if (nbr[k] < 0) continue;
    u8 v = b[nbr[k]];
    if (v == 3 - c) return 0;
    if (v) own = 1;
    else open = 1;
  }
  return own && open;
}

/* The lowest liberty of an opponent chain in atari next to the chain of `q`, but the ko point. */
static i32 counterCapture(i32 q, i32 ko) {
  i32 g = S.id[q], r = g, best = -1;
  u8 opp = 3 - b[q];
  do {
    AROUND(k, r) {
      i32 o = nbr[k];
      if (o < 0 || b[o] != opp || S.libs[S.id[o]] != 1) continue;
      i32 l = S.sum[S.id[o]];
      if (l != ko && (best < 0 || l < best)) best = l;
    }
    r = S.next[r];
  } while (r != g);
  return best;
}

static i32 snare(i32 g, i32 c) {
  if (S.libs[g] != 2) return -1;
  i32 t = S.sum[g], l0 = -1, r = g;
  do {
    AROUND(k, r) if (nbr[k] >= 0 && !b[nbr[k]]) {
      l0 = nbr[k];
      break;
    }
    r = S.next[r];
  } while (l0 < 0);
  if (l0 > t - l0) l0 = t - l0;
  for (i32 i = 0; i < 2; i++) {
    i32 at = i == 0 ? l0 : t - l0;
    if (libsAfter(t - at, 3 - c) > 2 || libsAfter(at, c) < 2) continue;
    return counterCapture(g, -1) >= 0 ? -1 : at;
  }
  return -1;
}

static i32 localAnswer(i32 last, i32 c, i32 ko) {
  i32 found = 0, resp[8];
  for (i32 k = last * 8; k < last * 8 + 8; k++) {
    i32 q = n8[k];
    if (q < 0 || b[q] || q == ko || masked[q]) continue;
    u32 code = 0;
    for (i32 i = 0; i < 8; i++) {
      i32 r = n8[q * 8 + i];
      code |= (u32)(r < 0 ? 3 : !b[r] ? 0 : b[r] == c ? 1 : 2) << (2 * i);
    }
    if (shapes[code]) resp[found++] = q;
  }
  while (found > 0) {
    i32 i = below(found), q = resp[i];
    if (!isOwnEye(q, c) && acceptable(q, c)) return q;
    resp[i] = resp[--found];
  }
  return -1;
}

static inline i32 open(i32 m, i32 ko) { return m >= 0 && m != ko && !masked[m]; }

static i32 policyMove(i32 c, i32 ko, i32 last) {
  if (last >= 0 && rng() < 0.9) {
    i32 opp = 3 - c, m;
    if (b[last] == opp && S.libs[S.id[last]] == 1) {
      m = S.sum[S.id[last]];
      if (open(m, ko) && libsAfter(m, c) > 0) return m;
    }
    AROUND(k, last) {
      i32 q = nbr[k];
      if (q < 0 || b[q] != c || S.libs[S.id[q]] != 1) continue;
      i32 take = counterCapture(q, ko);
      if (take >= 0 && !masked[take]) return take;
      m = S.sum[S.id[q]];
      if (open(m, ko) && libsAfter(m, c) >= 2) return m;
    }
    if (b[last] == opp) {
      m = snare(S.id[last], c);
      if (open(m, ko)) return m;
    }
    AROUND(k, last) {
      i32 q = nbr[k];
      if (q < 0 || b[q] != c) continue;
      m = snare(S.id[q], opp);
      if (m < 0) continue;
      i32 other = S.sum[S.id[q]] - m;
      if (open(m, ko) && libsAfter(m, c) > 2) return m;
      if (open(other, ko) && libsAfter(other, c) > 2) return other;
    }
    AROUND(k, last) {
      i32 q = nbr[k];
      if (q < 0 || b[q]) continue;
      m = vitalPoint(q, opp, 0);
      if (open(m, ko) && playable(m, c)) return m;
    }
    if (b[last] == opp && S.cnt[S.id[last]] + S.libs[S.id[last]] <= 6) {
      m = vitalPoint(last, c, 0);
      if (open(m, ko) && acceptable(m, c)) return m;
    }
    m = localAnswer(last, c, ko);
    if (m >= 0) return m;
  }
  if (ecount == 0) return -1;
  i32 start = below(ecount);
  for (i32 i = 0; i < ecount; i++) {
    i32 j = start + i;
    if (j >= ecount) j -= ecount;
    i32 p = empties[j];
    if (p == ko || masked[p] || isOwnEye(p, c) || !playable(p, c)) continue;
    i32 m = beside(p, c) ? vitalPoint(p, c, 1) : -1;
    return open(m, ko) && acceptable(m, c) ? m : p;
  }
  return -1;
}

static void commit(i32 p, i32 c) {
  place(p, c);
  i32 i = epos[p], lastE = empties[--ecount];
  empties[i] = lastE;
  epos[lastE] = i;
  for (i32 k = 0; k < capturedCount; k++) {
    epos[captured[k]] = ecount;
    empties[ecount++] = captured[k];
  }
}

/*
 * Plays to the end from the board and the chains the caller has set.
 * Leaves the end board in `b`; returns the area of Black minus that of White.
 */
EXPORT(playout) i32 playout(i32 c, i32 ko, i32 last, u32 seed) {
  rngState = seed;
  ecount = 0;
  seqLen = 0;
  for (i32 i = 0; i < n; i++) if (!b[i]) {
    epos[i] = ecount;
    empties[ecount++] = i;
  }
  i32 passes = 0, maxMoves = n * 2 + 40, score = 0;
  for (i32 i = 0; i < maxMoves && passes < 2; i++) {
    i32 m = policyMove(c, ko, last);
    if (m < 0) {
      passes++;
      ko = -1;
      last = -1;
    } else {
      commit(m, c);
      ko = koPoint;
      last = m;
      passes = 0;
      seq[seqLen] = m;
      seqColor[seqLen++] = (u8)c;
    }
    c = 3 - c;
  }
  for (i32 p = 0; p < n; p++) {
    i32 v = b[p];
    if (!v) {
      AROUND(k, p) if (nbr[k] >= 0) v |= b[nbr[k]];
      if (v == 3) v = 0;
    }
    score += v == 1 ? 1 : v == 2 ? -1 : 0;
  }
  return score;
}
