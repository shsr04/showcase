import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  expected, update, kFactor, loadProfile, saveProfile, recordGame, newProfile,
  loadSettings, saveSettings, loadSavedGame, saveSavedGame, clearSavedGame,
  MemoryStorage, PROFILE_KEY, SETTINGS_KEY, GAME_KEY, RATING_FLOOR,
  LEGACY_PROFILE_KEY, START_RATING, handicapEdge, migrateRating, migrateProfile, LEGACY_ANCHORS,
} from '../public/goban/js/elo.js';
import { formatRank, handicapFor } from '../public/goban/js/rank.js';
import { LEVELS } from '../public/goban/js/ai.js';

test('expected score is symmetric and 0.5 for equal ratings', () => {
  assert.equal(expected(1200, 1200), 0.5);
  assert.ok(Math.abs(expected(1400, 1000) + expected(1000, 1400) - 1) < 1e-12);
  assert.ok(Math.abs(expected(1400, 1000) - 0.909) < 0.001);
});

test('K factor: doubled for 5 provisional games, then 40, then 24, scaled by board size', () => {
  assert.equal(kFactor(0, 19), 80);
  assert.equal(kFactor(4, 19), 80);
  assert.equal(kFactor(5, 19), 40);
  assert.equal(kFactor(9, 19), 40);
  assert.equal(kFactor(10, 19), 24);
  assert.equal(kFactor(0, 9), 40);
  assert.equal(kFactor(5, 9), 20);
  assert.equal(kFactor(0, 13), 60);
  assert.equal(kFactor(20, 13), 18);
});

test('update: win/loss/draw deltas', () => {
  assert.deepEqual(update(1000, 1000, 1, 10), { rating: 1012, delta: 12 });
  assert.deepEqual(update(1000, 1000, 0, 10), { rating: 988, delta: -12 });
  assert.deepEqual(update(1000, 1000, 0.5, 10), { rating: 1000, delta: 0 });
  assert.deepEqual(update(1000, 1000, 1, 10, 9), { rating: 1006, delta: 6 });
  assert.deepEqual(update(1000, 1000, 1, 0), { rating: 1040, delta: 40 });
  // Note: upset win against a much stronger opponent gains nearly the full K.
  assert.equal(update(1000, 1700, 1, 30).delta, 24);
});

test('update: rating floor is 30k', () => {
  assert.equal(RATING_FLOOR, -900);
  assert.equal(START_RATING, -900);
  assert.equal(formatRank(START_RATING), '30k');
  const r = update(-890, -890, 0, 0);
  assert.equal(r.rating, RATING_FLOOR);
  assert.equal(r.delta, -10);
});

test('update with handicap: a fair handicap expects about 0.5', () => {
  // Note: 5 ranks on 19x19 gives 5 stones, compensation 5 ranks = 500 points.
  const h = handicapFor(19, 5);
  assert.equal(h.compensation, 5);
  const edge = handicapEdge(h.compensation, true);
  assert.equal(edge, 500);
  assert.equal(handicapEdge(h.compensation, false), -500);
  // Note: The weaker player (Black, 500 below) gains and loses symmetric amounts.
  const win = update(0, 500, 1, 20, 19, edge);
  const loss = update(0, 500, 0, 20, 19, edge);
  assert.equal(win.delta, 12);
  assert.equal(loss.delta, -12);
  // Note: Without the edge the same win would count as a big upset.
  assert.ok(update(0, 500, 1, 20, 19).delta > 20);
  // Note: The stronger side giving the handicap sees the mirror image.
  assert.equal(update(500, 0, 1, 20, 19, handicapEdge(h.compensation, false)).delta, 12);
  // Note: Partial compensation (stones capped on 9x9) leaves part of the gap.
  const capped = handicapFor(9, 25);
  assert.ok(capped.compensation < 25);
  assert.ok(update(-900, 1600, 1, 20, 9, handicapEdge(capped.compensation, true)).delta > 6);
});

test('profile: defaults, save/load round trip, broken data', () => {
  const s = new MemoryStorage();
  assert.deepEqual(loadProfile(s), newProfile());
  const p = { rating: 111, played: 3, games: [{ id: 'a', delta: 5 }] };
  assert.ok(saveProfile(p, s));
  assert.deepEqual(loadProfile(s), p);
  s.setItem(PROFILE_KEY, '{not json');
  assert.deepEqual(loadProfile(s), newProfile());
  s.setItem(PROFILE_KEY, JSON.stringify({ rating: 'x', games: 'y' }));
  assert.deepEqual(loadProfile(s), newProfile());
  assert.deepEqual(loadProfile(null), newProfile());
});

test('recordGame applies once per id', () => {
  let p = newProfile();
  const rec = { id: 'g1', size: 19, level: 2, opp: -800, result: 'win', score: 'B+3.5' };
  const a = recordGame(p, rec, 1);
  assert.ok(a.applied);
  assert.ok(a.delta > 0);
  assert.equal(a.profile.played, 1);
  assert.equal(a.profile.rating, START_RATING + a.delta);
  assert.equal(a.profile.games[0].stones, 0);
  assert.equal(a.profile.games[0].komi, 6.5);
  const b = recordGame(a.profile, rec, 2);
  assert.equal(b.applied, false);
  assert.equal(b.profile, a.profile);
  assert.equal(b.delta, a.delta);
  p = recordGame(a.profile, { ...rec, id: 'g2', result: 'loss' }).profile;
  assert.equal(p.played, 2);
  assert.equal(p.games[0].id, 'g2');
  assert.equal(p.games[0].before, a.profile.rating);
});

test('recordGame caps history but keeps counting games', () => {
  let p = newProfile();
  for (let i = 0; i < 60; i++) p = recordGame(p, { id: `g${i}`, size: 9, level: 0, opp: -900, result: 'win', score: 'B+R' }).profile;
  assert.equal(p.games.length, 50);
  assert.equal(p.played, 60);
});

test('settings: defaults, validation, round trip', () => {
  const s = new MemoryStorage();
  assert.deepEqual(loadSettings(s), { size: 9, level: 1, color: 'nigiri', handicap: 'auto', sound: true, learning: false });
  saveSettings({ size: 19, level: 4, color: 'white', handicap: 'even', sound: false }, s);
  assert.deepEqual(loadSettings(s), { size: 19, level: 4, color: 'white', handicap: 'even', sound: false, learning: false });
  s.setItem(SETTINGS_KEY, JSON.stringify({ size: 15, level: 9, color: 'red', handicap: 'max' }));
  assert.deepEqual(loadSettings(s), { size: 9, level: 1, color: 'nigiri', handicap: 'auto', sound: true, learning: false });
  // Note: Settings saved before handicap support get Auto and keep the rest.
  s.setItem(SETTINGS_KEY, JSON.stringify({ size: 13, level: 2, color: 'black', sound: false }));
  assert.deepEqual(loadSettings(s), { size: 13, level: 2, color: 'black', handicap: 'auto', sound: false, learning: false });
  s.setItem(SETTINGS_KEY, 'null');
  assert.equal(loadSettings(s).handicap, 'auto');
});

test('saved game: round trip and clear', () => {
  const s = new MemoryStorage();
  assert.equal(loadSavedGame(s), null);
  const saved = { id: 'x', level: 0, human: 1, phase: 'play', game: { size: 9, moves: [] } };
  saveSavedGame(saved, s);
  assert.deepEqual(loadSavedGame(s), saved);
  clearSavedGame(s);
  assert.equal(s.getItem(GAME_KEY), null);
  s.setItem(GAME_KEY, JSON.stringify({ nope: 1 }));
  assert.equal(loadSavedGame(s), null);
});

test('storage that throws is tolerated', () => {
  const bad = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  assert.deepEqual(loadProfile(bad), newProfile());
  assert.equal(saveProfile(newProfile(), bad), false);
  clearSavedGame(bad);
});

test('profile migration: old Elo profile maps onto the rank scale', () => {
  const s = new MemoryStorage();
  const old = {
    rating: 1100, played: 12,
    games: [
      { id: 'b', size: 9, level: 2, result: 'win', score: 'B+3.5', delta: 10, before: 1090 },
      { id: 'a', size: 9, level: 1, result: 'loss', score: 'W+R', delta: -8 },
      null,
    ],
  };
  s.setItem(LEGACY_PROFILE_KEY, JSON.stringify(old));
  const p = loadProfile(s);
  // Note: An old rating equal to a level's old Elo lands on the rating that level had when the rank scale came in.
  assert.equal(p.rating, 0);
  assert.equal(p.played, 12);
  assert.equal(p.games.length, 2);
  assert.ok(p.games.every((g) => g.legacy));
  assert.equal(p.games[0].before + p.games[0].delta, 0);
  assert.equal(p.games[1].delta, 0);
  assert.equal(p.games[1].before, undefined);
  // Note: The old key is left alone; the new key wins once saved.
  saveProfile({ ...p, rating: 42 }, s);
  assert.equal(loadProfile(s).rating, 42);
  assert.equal(JSON.parse(s.getItem(LEGACY_PROFILE_KEY)).rating, 1100);
});

test('profile migration: anchors follow the levels, ends extrapolate and clamp', () => {
  assert.deepEqual(LEGACY_ANCHORS.map(([, r]) => r), [-900, -200, 0, 300, 500]);
  for (const [o, r] of LEGACY_ANCHORS) assert.equal(migrateRating(o), r);
  assert.equal(migrateRating(-5000), RATING_FLOOR);
  assert.ok(migrateRating(1000) > -200 && migrateRating(1000) < 0);
  assert.ok(migrateRating(2000) > 500);
  assert.equal(migrateRating(1e9), 2900);
  // Note: An old profile with no rated games starts fresh at 30k.
  assert.deepEqual(migrateProfile({ rating: 1000, played: 0, games: [] }), newProfile());
  assert.deepEqual(migrateProfile('junk'), newProfile());
  const s = new MemoryStorage();
  s.setItem(LEGACY_PROFILE_KEY, '{broken');
  assert.deepEqual(loadProfile(s), newProfile());
  s.setItem(LEGACY_PROFILE_KEY, JSON.stringify({ rating: 'x', games: 7 }));
  assert.deepEqual(loadProfile(s), newProfile());
});

test('saved games from before handicap support still load', () => {
  const s = new MemoryStorage();
  const old = { id: 'old', level: 1, human: 1, phase: 'play', dead: [], game: { size: 9, komi: 6.5, board: new Array(81).fill(0), toPlay: 1, captures: { 1: 0, 2: 0 }, ko: -1, moves: [], consecutivePasses: 0, over: false } };
  s.setItem(GAME_KEY, JSON.stringify(old));
  assert.deepEqual(loadSavedGame(s), old);
});
