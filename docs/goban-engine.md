# Goban engine

State of 24 December 2026. One engine plays every level and every board size. It uses no machine learning.

## 1. Parts

| # | Part | File | What it does |
|---|------|------|--------------|
| 1.1 | Entry | `public/goban/js/ai.js` | Levels, board context, plain playouts, node priors, Japanese-count readings, `chooseMove`, `estimateDead`, `analyse` |
| 1.2 | Move choice | `engine/choose.js` | Pass and endgame by the Japanese count, root priors, search, pick, resign |
| 1.3 | Tree search | `engine/search.js` | Mean value plus RAVE, exploration at the root only, widening at every node, moving winning line |
| 1.4 | Chains | `engine/chains.js` | Incremental chains and liberties; the playout runs on them |
| 1.4a | Playout in WebAssembly | `engine/wasm.js`, `engine/playout-wasm.js` | The same playout, built from `scripts/goban-playout.c`; the JavaScript one is the fallback |
| 1.5 | Playout helpers | `engine/playout.js` | Local 3×3 answers, counter-capture, nakade, mask of unconditional territory |
| 1.6 | Root priors | `engine/rootwork.js` | Merges knowledge, field and opening priors |
| 1.7 | Field | `engine/field.js`, `engine/potential.js` | Territory gain of a quiet move from a screened potential |
| 1.8 | Opening | `engine/opening.js` | Corners, then sides, for the first 60 plies |
| 1.9 | Time | `engine/time.js` | Budget per level, game account, stop rule |
| 1.10 | Workers | `engine/pool.js`, `ai-worker.js` | Four searches side by side on levels 3 to 5, each with half the level's budget; the pick is the best pooled value less `1 / sqrt(visits)` |
| 1.11 | Root knowledge | `cpu-priors.js`, `cpu-knowledge.js`, `knowledge/` | Facts of the position as root priors; shared with the tutor |

## 2. One move

1. After the opening (40% of the points played) the Japanese count is read with playouts. A settled board where no point changes the count is passed.
2. Root priors: the knowledge step, then the field, then the opening rule. Each entry is a value and a number of virtual visits.
3. The search expands the root and orders its moves by prior. It searches the best 16 at first and adds moves as simulations grow (about 39 at 15,000).
4. Below the root the replies are ordered by distance to the last move and opened one by one as visits grow. Capturing or saving a chain in atari gets won visits anywhere on the board.
5. A playout answers the last move in this order: capture it, save an own chain in atari (by capturing a neighbour, else by extending), catch a chain with two liberties or give an own one a third, play the vital point of a small eye, answer by 3×3 shape, else a random acceptable move. A self-atari that kills an eye is allowed. Points of unconditional territory are never played.
6. Every 200 simulations the winning line moves when the mover's mean value leaves 38%–62%. It may move 120 points when behind and 30 when ahead (19×19; other sizes by area). Win counts stay on the real komi.
7. The most visited move is played. A level with a `temperature` draws among the well-visited moves.

## 3. Levels

| # | Level name | Budget per move | Pick | Rating rank |
|---|-------|-----------------|------|-----------|
| 3.1 | Beginner | 1,200 simulations | draw by visits, temperature 0.3 | 22 kyu |
| 3.2 | Novice | 2,500 simulations | draw by visits, temperature 0.15 | 17 kyu |
| 3.3 | Improver | 6,000 simulations | most visited | 13 kyu |
| 3.4 | Club Player | 12,000 simulations | most visited | 11 kyu |
| 3.5 | Strong Club Player | clock: 3.0 s, 4.1 s, 5.25 s nominal on 9×9, 13×13, 19×19, at most 9.5 s | most visited | 9 kyu |

1. The root knowledge is the top level's on every level; the weight of the priors follows the level's budget.
2. The ranks are estimates, not measurements. GNU Go 3.8 level 10 is taken as 6 kyu.
3. Level 5 against GNU Go on 19×19 with handicap: 2 wins in 29 even games, 3 in 21 with one stone, 7 in 23 with two stones. The ladder was stopped there and the rank set to 9 kyu.
4. Level 3's setting (6,000 simulations) won 0 of 48 games with four to seven stones against GNU Go, so 13 kyu is its upper bound.
5. Levels 1, 2 and 4 are interpolated.
6. All of these estimates come from the engine before the changes of row 4.4.
7. Levels 3 to 5 split the move over four helpers with half the budget each. Median time per move on 19×19 in Chrome, one search and four: level 3 1.7 s and 1.1 s, level 4 3.4 s and 2.2 s, level 5 4.6 s and 2.8 s.

## 4. Measured strength

Opponent: GNU Go 3.8 level 10, 19×19, even games, about 24,000 simulations per move (the app's clock).

| # | Run | Games | Wins | Estimate at ply 40 / 80 / 160 |
|---|-----|-------|------|-------------------------------|
| 4.1 | This engine (`p-max`) | 36 | 4 | −6.0 / −4.4 / −17.6 |
| 4.2 | Same with an extra pin of short chains (`p-urg`, dropped) | 36 | 6 | −9.4 / −13.1 / −18.4 |
| 4.3 | Field prior only, before the playout work | 10 | 0 | −30.6 / −56.7 / −119.8 |
| 4.4 | Tree and playout changes of `docs/goban-strength-proposals.md`, items 1 to 4 and 8 (`play-3`) | 36 | 8 | not measured this way |

1. Rows 4.1 and 4.2 do not differ beyond noise; pooled they give 10 wins in 72 games (14%).
2. Seven of the 36 games of row 4.1 led by 10 points or more at ply 160; three of them were won.
3. From ply 160 to the end the engine loses 43 ± 8 points on average.
4. Row 4.4 (22%) is better than the pooled 14%, but 36 games do not prove it (one-sided p about 0.2).
5. 9×9 and 13×13 run the same engine; no full match was played there.

## 5. Tried and dropped

Each lost or showed no gain in a match or a paired late-game test on 19×19:

1. Pattern-weighted random playout moves.
2. Last-good-reply playout memory.
3. A score term in the stored value.
4. A winning line that may move 100 points when ahead.
5. Rescue priors for weak chains at the root.
6. Shape priors at every tree node.
7. Pinning the points around the last move into the root set (wide and narrow).
8. Picking among near-equal moves by mean playout score (always, or only in decided games).
9. Tree reuse and pondering, leaf judgement by static evaluation, reads of groups in doubt: older parts that were off in the best stack.
10. Four summed searches picked by most visits: 1 win in 20 self-play games against one search with the simulations shared, 4 in 19 with all of them each. The pick by pooled value replaced it. On 52 positions judged by a long search, four searches of 6,000 simulations then lose 0.023 per move, one of 12,000 loses 0.020 and four of 3,000 lose 0.028. In self-play at level 3 four searches of 3,000 won 7 of 19 games against one of 6,000 (37%, 95% range 19–59%), so they save time and may cost some strength. `SEARCHES = 1` in `engine/choose.js` switches them off.
11. Capturing races in the playout: 52 wins in 100 self-play games, 3 wins in 16 games against GNU Go (3 in the same games without it). On 3,964 positions of 375 finished games it moves the win rate towards GNU Go in won and lost games alike and tells them apart no better.

## 6. Tests and tools

1. `scripts/goban-engine-golden.test.mjs`: 32 fixed positions with fixed seeds; a change meant to keep the engine as it is must keep every answer. `scripts/goban-engine-golden-capture.mjs` rewrites the answers after an intended change. After a change of `scripts/goban-playout.c` run `scripts/goban-build-wasm.mjs` (needs clang and wasm-ld).
2. `scripts/goban-engine.test.mjs`, `scripts/goban-engine-slow.test.mjs`: unit tests of the parts.
3. `tmp/goban-gnugo/`: match tools against GNU Go and two recorded runs (`p-max`, `p-urg`).
4. `tmp/goban-archive/`: the app, scripts, docs and research folder as they were before the consolidation.
5. The session's memory is capped at 8 GB. Start matches through `tmp/goban-gnugo/guarded.sh 6 COMMAND`, which stops the command above 6 GB.
