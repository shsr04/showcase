/**
 * The engine's tests that take more than about two seconds each (the others are in goban-engine.test.mjs).
 * Run: node --no-warnings --test scripts/goban-engine-slow.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, KIT, chooseMove } from '../public/goban/js/ai.js';
import { Game, PASS } from '../public/goban/js/rules.js';
import { chainBoard } from '../public/goban/js/engine/chains.js';
import { bensonMask } from '../public/goban/js/engine/playout.js';
import { DYNKOMI } from '../public/goban/js/engine/search.js';
import {
  randomGame, realGame, goldenGame, koGame, searchWith, chainPlayout, assertChains, twinGame, assertQueries, assertReplay,
} from './goban-engine-fixtures.mjs';

test('winning line: far ahead, it moves against the mover, by at most `ahead` points', () => {
  const g = goldenGame('suite 19x19 1');
  g.komi = g.toPlay === 1 ? -150.5 : 150.5;
  const r = searchWith(g, { sims: 4000 }, 5);
  assert.equal(r.shift, -DYNKOMI.ahead);
  g.komi = -g.komi;
  const behind = searchWith(g, { sims: 4000 }, 5);
  assert.ok(behind.shift > 60 && behind.shift <= DYNKOMI.behind, `shift ${behind.shift}`);
});

test('chains: on every size the chains equal a recount after every move, and the queries equal the walks of ai.js', () => {
  const seen = { captures: 0, big: 0, kos: 0, illegal: 0 };
  for (const [size, moves, seeds] of [[9, 500, [11, 12, 13, 14]], [13, 900, [21, 22]], [19, 1800, [31, 32]]]) {
    const cb = chainBoard(KIT, KIT.getContext(size));
    for (const seed of seeds) {
      const s = twinGame(cb, size, moves, seed, (b, c, ko, last, i) => {
        assertChains(cb, b, size, `size ${size} seed ${seed} move ${i}`);
        if (i % 11 === 0) assertQueries(cb, b, size, ko, last, `size ${size} seed ${seed} move ${i}`);
      });
      for (const k of Object.keys(seen)) seen[k] += s[k];
    }
  }
  assert.ok(seen.captures > 100 && seen.big > 20 && seen.kos > 5 && seen.illegal > 100, JSON.stringify(seen));
});

test('chains: the playouts are legal games on a few hundred positions of every size, with the root mask and without', () => {
  let positions = 0;
  let captures = 0;
  const legal = (game, seed, count, what) => {
    for (const mask of [null, bensonMask(game)]) {
      const { ctx, cb, play } = chainPlayout(game, mask);
      ctx.komi = game.komi;
      ctx.rng = KIT.makeRng(seed);
      for (let k = 0; k < count; k++) {
        assert.ok(Number.isFinite(play()), `${what} playout ${k}`);
        captures += assertReplay(game, ctx, cb, `${what} playout ${k}`);
        if (mask) for (let i = 0; i < ctx.seqLen; i++) assert.equal(mask[ctx.seqIdx[i]], 0, `${what} playout ${k}: masked point ${ctx.seqIdx[i]}`);
      }
      ctx.rng = Math.random;
    }
    positions++;
  };
  for (let i = 0; i < 160; i++) legal(randomGame(9, 5 + (i * 7) % 75, 1000 + i), 50 + i, 6, `9x9 random ${i}`);
  for (let i = 0; i < 80; i++) legal(randomGame(13, 10 + (i * 13) % 150, 2000 + i), 60 + i, 3, `13x13 random ${i}`);
  for (let i = 0; i < 60; i++) legal(randomGame(19, 20 + (i * 29) % 330, 3000 + i), 70 + i, 2, `19x19 random ${i}`);
  for (let plies = 5; plies <= 73; plies += 4) legal(realGame(plies), plies, 10, `real game ply ${plies}`);
  for (const name of ['suite 19x19 1', 'suite 19x19 3', 'suite 19x19 4', 'suite 13x13 1']) legal(goldenGame(name), 7, 4, name);
  legal(koGame(), 9, 30, 'ko');
  assert.ok(positions > 300 && captures > 3000, `${positions} positions, ${captures} captures`);
});

test('self-play: a 9x9 game at level 2 ends by two passes or a resignation, without an illegal move', () => {
  for (const gameSeed of [9, 10]) {
    const game = new Game(9);
    const account = { moves: 0, used: 0 };
    let resigned = false;
    for (let k = 0; !game.over && !resigned; k++) {
      assert.ok(k < 81 * 3 + 2, `game ${gameSeed}: no end after ${k} moves`);
      const r = chooseMove(game, 2, { seed: gameSeed * 1000 + k, gameSeed, account });
      assert.ok(r.playouts <= LEVELS[1].playouts, `game ${gameSeed} move ${k}: ${r.playouts} simulations`);
      account.moves += 1;
      account.used += r.used;
      if (r.move === 'resign') {
        resigned = true;
        continue;
      }
      assert.ok(r.move === PASS || game.isLegal(r.move), `game ${gameSeed} move ${k}: ${r.move} is illegal`);
      assert.ok(game.play(r.move).ok, `game ${gameSeed} move ${k}`);
    }
    assert.ok(resigned || game.consecutivePasses === 2, `game ${gameSeed}`);
    assert.ok(game.moves.length > 30, `game ${gameSeed}: ${game.moves.length} moves`);
    // Note: The account never runs into debt at a fixed number of simulations, so no move was cut short.
    assert.ok(account.used <= account.moves * LEVELS[1].playouts);
  }
});
