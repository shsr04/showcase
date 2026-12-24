# Goban engine: quick strength proposals

State of 24 December 2026. Goal: beat GNU Go 3.8 level 10 on 19×19, without machine learning. Items 1 to 4, 6 and 8 are built.

## Result

1. Items 1 to 4 and 8 together won 8 of 36 games (22%) against GNU Go level 10; the engine before won 10 of 72 (14%). That is not proof (one-sided p about 0.2).
2. Item 6 is built to save time: levels 3 to 5 run four searches with half the budget each. They won 7 of 19 self-play games against one search with the full budget. `docs/goban-engine.md`, section 5, has the numbers.
3. The other items are not built.

## 1. Summary

1. Today: 10 wins in 72 games (14%), about 2 kyu below GNU Go.
2. The tree is almost flat below the root. The best move gets thousands of visits, the opponent's best reply about 14% of them (section 4.1).
3. The playouts never kill groups that are dead by shape. Seven textbook cases, six dead: White survives 97–100% of playouts in all six (section 4.2).
4. In 11 of the 25 confirmed late blunders the better move was not in the root's candidate set. They cost 427 of 946 points (section 4.3).
5. Recommendation: build 1 to 4 of the table first. My guess for them together is 1 to 2 kyu, which means 27–45% wins.
6. No proposal has been proven in a match. The ladder run was using the machine, so I tested parts only.

## 2. Ranking

Order: expected gain against effort. Gains are for each item alone and do not add up.

| # | Proposal | Gain (kyu) | Best guess | Confidence | Claude's work | Tokens | Test games |
|---|----------|-----------|------------|------------|---------------|--------|------------|
| 1 | Exploration constant 0 below the root | 0.3–1.0 | 0.7 | medium | 5 min | 20k | A |
| 2 | Locality prior and widening at every node | 0.5–1.5 | 0.8 | medium | 15 min | 80k | A, with 1 |
| 3 | Playouts that kill dead shapes | 0.2–1.0 | 0.5 | medium | 20 min | 100k | B |
| 4 | Two-liberty rule in playouts | 0.2–0.9 | 0.5 | medium | 15 min | 80k | B, with 3 |
| 5 | AMAF moves join the root's candidates | 0.1–0.6 | 0.3 | low | 5 min | 30k | A |
| 6 | Four searches in workers (exists, switched off) | 0.1–0.6 | 0.3 | low | 5 min | 20k | B, 4 times the CPU |
| 7 | Criticality in the RAVE term | 0.2–0.7 | 0.4 | medium | 20 min | 100k | A |
| 8 | Playout in WebAssembly | 0.2–0.6 | 0.4 | high for speed, low for kyu | 45 min | 250k | golden test, then B |
| 9 | Tune `RAVE_K`, `expandAt`, answers to the last two moves | 0.1–0.4 | 0.2 | low | 10 min | 40k | A, one run per value |
| 10 | Tree reuse between moves | 0.0–0.4 | 0.2 | low | 30 min | 150k | A, only after 1 and 2 |

How to read it:

1. **Kyu.** I count 140 Elo as one kyu (about 69% wins). This is a rule of thumb. The handicap ladder will give a better number.
2. **Claude's work.** Coding plus unit tests, without match time. Tokens are rough guesses.
3. **Test A.** 100 self-play games, new against old, 8,000 simulations, 10 at once: about 2 hours. Standard error 5 percentage points, about 0.25 kyu.
4. **Test B.** 36 games against GNU Go, paired with `p-max`: 83 and 105 minutes in the last two runs. The win rate alone has a standard error of 6–8 points, so compare the paired estimates at ply 80 and 160 as well.
5. Match time dominates. One heavy run at a time.

## 3. Proposals

### 3.1 Exploration constant 0 below the root

1. Change: `select` in `engine/search.js` uses 0 instead of `UCT_C` = 0.08. `selectAmong` (the root) keeps 0.08.
2. Why: an unvisited move gets a bonus of about 0.2, more than most real value differences. So 170–340 replies share the visits.
3. Evidence, Pachi against GNU Go level 10 on 19×19 [S1, table 3.1]: 22.5% wins at c = 0.2, 49.4% at 0.05, 57.2% at 0. Interpolated from 0.08 to 0: about 97 Elo.
4. Evidence here: the main line grows from 3.5 to 6.7 plies.
5. Risk: Pachi has richer priors to steer a search without exploration. Without item 2 the gain may be smaller.
6. No earlier note in the archive shows a test of this constant.

### 3.2 Locality prior and widening at every node

1. Change A: in `expand`, moves near the last move get extra won visits: 24, 22 and 8 at distance 1, 2 and 3. A connected chain counts as distance 0. These are michi's numbers [S3].
2. Change B: a new node opens its 8 best moves, then more as visits grow. The root does this already.
3. Evidence, locality: Pachi falls from 58.5% to 49.1% without it [S1, table 3.2], about 66 Elo.
4. Evidence, widening: Crazy Stone on 19×19 won 0% with patterns only and 37.5% with widening added [S2, table 2]. Its move order was fitted on game records, ours is not.
5. Evidence here, with item 1: main line 8.0 plies, best reply 53% of the visits (from 14%).
6. Different from what failed before: `shape` was a pattern prior, and the pins were at the root only.
7. Risk: widening hides a good reply that the prior ranks low. Test A alone if A plus B loses.

### 3.3 Playouts that kill dead shapes

1. Cause: `acceptable` in `engine/chains.js` refuses every self-atari of two or more stones. Killing a group with a dead eye shape needs exactly such a move.
2. Change A: allow the self-atari when the stones fill an enemy eye and leave a dead shape: 2 or 3 stones, square, pyramid, bulky five, crossed five, rabbity six.
3. Change B: `nakadePoint` also finds the vital point of eyes with 4 to 6 points. Today it knows 3.
4. Evidence here: section 4.2. On 26 recorded end positions, dead stones rated alive fall from 126 to 93 of 803. Live stones are judged as before.
5. Cost: playouts 11% slower in the prototype.
6. Must be fixed first: my prototype also kills a living four-in-a-row in 30% of playouts (1% before). The defender needs the matching answer at the second vital point.
7. Self-play cannot judge this item, because both sides share the blind spot. Test against GNU Go.

### 3.4 Two-liberty rule in playouts

1. Change: when the last move leaves its own chain two liberties, put it in atari. When it leaves one of our chains two liberties, extend or put a neighbour in atari.
2. Evidence: Pachi falls from 59.5% to 47.2% without it [S1, table 3.3], about 86 Elo.
3. Fits our losses: late groups die in capturing races that the playouts play at random.
4. Cost: small, because `chains.js` already keeps the liberty counts.
5. Risk: stronger playout rules can bias the result. Pattern-weighted random moves failed here before.

### 3.5 AMAF moves join the root's candidates

1. Change: at 1,000 and 3,000 simulations, the 8 unopened moves with the best AMAF value join the active set. The search collects these values already.
2. Evidence here: 5 of the 11 missed moves rank in the AMAF top 13 after 3,000 simulations. They cost 176 of the 427 points.
3. Against it: on the 25 blunders the prototype found no more right moves than the current engine (section 4.4).
4. Risk: `nearLast` added up to 20 moves and lost 37 points at ply 160. Keep the number small.

### 3.6 Four searches in workers

1. Change: `SEARCHES` from 1 to 4 in `engine/choose.js`. The pool is built.
2. Speed measured earlier: 9,155 simulations per second with 4 helpers, 2,576 with 1.
3. Weak evidence for strength: 57,700 simulations won 1 of 20, and Pachi's author reports poor results from summed searches [S1, 3.3.4].
4. A flat tree wastes extra simulations. Measure this after items 1 and 2.
5. Costs the player four cores. It has never run in a browser.

### 3.7 Criticality

1. Change: count per move how often owning that point goes with winning, and add it to the RAVE term in nodes with 250 visits or more.
2. Evidence: Pachi rises from 57.6% to 66.9% [S1, 5.3], about 69 Elo.
3. Cost: ownership counts for the few nodes above 250 visits.

### 3.8 Playout in WebAssembly

1. Measured with a C port of the full playout policy: 1.8 to 2.1 times faster per playout, same mean score within the noise and same length. The file has 14 KB.
2. I expect 1.6 to 1.7 times more simulations per move, because the tree stays in JavaScript.
3. No new dependency: one `.wasm` file in the app. `clang` and `wasm-ld` are on this machine.
4. It also shortens every later simulation match.
5. Do it after items 3 and 4, or their rules must be written twice.
6. This corrects the plan of 19 December, which put it at 5+ days with low confidence.

### 3.9 Constants

1. `RAVE_K` is 1,500. Pachi found 2,500 by tuning, michi uses 3,500.
2. `expandAt` is 4 on 19×19. Pachi and michi use 8.
3. Local answers look at the last move only. Pachi and michi also look at the move before it.

### 3.10 Tree reuse

1. Today a kept tree carries almost nothing, since the reply holds few visits.
2. With items 1 and 2 the reply holds about half of them.
3. The moving winning line must be stored with the kept values, or they mislead.

## 4. What I measured today

All on a copy of the engine. The machine was busy with the audit and the ladder, so I report no absolute speeds.

### 4.1 Shape of the tree

Six positions from `p-max` (plies 60, 120, 180), 12,000 simulations.

| # | Variant | Main line (10+ visits) | Best reply's share |
|---|---------|------------------------|--------------------|
| 1 | Today | 3.5 plies | 14% |
| 2 | Item 1 | 6.7 | 30% |
| 3 | Locality only | 3.7 | 11% |
| 4 | Item 1 plus locality | 6.2 | 33% |
| 5 | Items 1 and 2 | 8.0 | 53% |

### 4.2 Dead shapes

Share of 1,000 playouts in which the White group survives, Black moving first.

| # | White's eye | Truth | Today | Prototype |
|---|-------------|-------|-------|-----------|
| 1 | Four in a row, empty | alive | 99% | 70% |
| 2 | Three in a row, middle taken | dead | 100% | 4% |
| 3 | Square four, empty | dead | 98% | 11% |
| 4 | Square four, one stone inside | dead | 100% | 10% |
| 5 | Pyramid four, centre taken | dead | 100% | 5% |
| 6 | Bulky five, vital point taken | dead | 100% | 12% |
| 7 | Bulky five, three stones inside | dead | 100% | 10% |

### 4.3 Late blunders

From your audit (`tmp/goban-gnugo/runs/p-max/audit.log`): 25 confirmed blunders, judged by GNU Go playing both sides.

| # | Class | Blunders | Points lost |
|---|-------|----------|-------------|
| 1 | Better move not in the candidate set | 11 | 427 |
| 2 | Searched, not picked | 11 | 388 |
| 3 | Found by a second search | 3 | 131 |

The judge is noisy: in 14 of 61 comparable suspects GNU Go's own move did worse by 8 points or more.

### 4.4 A test that showed nothing

The same 25 positions, 8,000 simulations, new seeds.

| # | Variant | Runs | GNU Go's move | Same blunder again |
|---|---------|------|---------------|--------------------|
| 1 | Today | 50 | 5 (10%) | 11 (22%) |
| 2 | Item 1 | 25 | 3 | 3 |
| 3 | Items 1 and 2 | 25 | 1 | 7 |
| 4 | Item 3 | 25 | 2 | 4 |
| 5 | Item 5 | 25 | 3 | 2 |
| 6 | Items 1, 3 and 5 | 25 | 2 | 3 |

All differences are within the noise. The test neither supports nor refutes a proposal.

## 5. Suggested order

1. Items 1 and 2 as one stack: about 20 minutes of work, then test A (2 hours).
2. Items 3 and 4 as one stack: about 35 minutes, then test B (1.5 hours).
3. Item 5 on top: 5 minutes, then test A.
4. Item 8: about 45 minutes, checked first by speed and equal playout statistics.
5. Items 6, 7, 9 and 10 by what the matches show.
6. Total for steps 1 to 4: about 2 hours of work and 7 to 8 hours of matches, so one night.
7. Take a stack apart only when it loses.

## 6. Left out

1. Already tried and dropped: section 5 of `goban-engine.md`.
2. Move weights fitted on game records, and small networks: ruled out by "without ML".
3. Endgame solver: the late points go in group deaths, not in small endgame moves.
4. Liberty maps: +3.4 points for Pachi at equal time [S1, table 6.1], too little for the work.

## 7. Sources

1. [S1] Petr Baudiš, *MCTS with Information Sharing*, thesis, 2011: https://dspace.cuni.cz/handle/20.500.11956/49475. Its GNU Go tests used no komi with GNU Go as Black, 500 s per game and version 3.7.12. That is easier for Pachi than our even games, so only the differences carry over.
2. [S2] Rémi Coulom, *Computing Elo Ratings of Move Patterns in the Game of Go*, 2007: https://www.remi-coulom.fr/Amsterdam2007/icgaj.pdf. GNU Go 3.6 level 8, 32 minutes per game.
3. [S3] michi: https://github.com/pasky/michi, MIT licence. Its README says a C version seems even with GNU Go at 3.3 s per move. That version uses most of the parts listed here, plus large pattern files.
