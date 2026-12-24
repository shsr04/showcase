/**
 * Rating, player profile, settings and the saved in-progress game.
 * Pure math plus small storage adapters; every adapter takes a Storage-like
 * object (`getItem`/`setItem`/`removeItem`) so node tests can pass a fake.
 *
 * Ratings use the kyu/dan scale of rank.js (100 points per rank, new player 30k = -900).
 * Additions beyond the plan contract:
 * - `update` takes the board size (K scaling) and the handicap edge in rating points.
 * - `profile.played` counts all rated games (the history list is capped).
 * - `recordGame` applies a result once per game id (reload guard).
 * - Saved game key 'goban.game.v1' with `loadSavedGame` / `saveSavedGame` / `clearSavedGame`.
 * - Profile key 'goban.profile.v2'; a 'goban.profile.v1' profile (old Elo scale) is migrated on load.
 */
import { MIN_RATING, MAX_RATING, RANK_POINTS } from './rank.js';

export const PROFILE_KEY = 'goban.profile.v2';
export const LEGACY_PROFILE_KEY = 'goban.profile.v1';
export const SETTINGS_KEY = 'goban.settings.v1';
export const GAME_KEY = 'goban.game.v1';

export const START_RATING = MIN_RATING;
export const RATING_FLOOR = MIN_RATING;
export const HISTORY_LIMIT = 50;
/** Games played with doubled K (provisional rating). */
export const PROVISIONAL_GAMES = 5;

/**
 * Old Elo anchors (CPU level Elo before ranks) and the ratings those levels had when the rank scale came in.
 * Used only to migrate 'goban.profile.v1'.
 */
export const LEGACY_ANCHORS = Object.freeze([
  [500, -900], [800, -200], [1100, 0], [1400, 300], [1700, 500],
]);

export const DEFAULT_SETTINGS = Object.freeze({ size: 9, level: 1, color: 'nigiri', handicap: 'auto', sound: true, learning: false });

/**
 * Expected score of A against B.
 * @param {number} ra rating of A
 * @param {number} rb rating of B
 * @returns {number} in (0, 1)
 */
export function expected(ra, rb) {
  return 1 / (1 + 10 ** ((rb - ra) / 400));
}

/**
 * K factor: 40 for the first 10 games, then 24; doubled for the first 5 (provisional);
 * scaled 0.5 on 9x9 and 0.75 on 13x13.
 * @param {number} games rated games played before this one
 * @param {number} [size=19]
 * @returns {number}
 */
export function kFactor(games, size = 19) {
  const base = (games < 10 ? 40 : 24) * (games < PROVISIONAL_GAMES ? 2 : 1);
  const scale = size === 9 ? 0.5 : size === 13 ? 0.75 : 1;
  return base * scale;
}

/**
 * Rating points of handicap in the player's favour: positive when the player took Black
 * with stones or reduced komi, negative when the player gave them.
 * @param {number} compensation ranks of compensation (rank.js `compensationRanks`)
 * @param {boolean} humanBlack
 * @returns {number}
 */
export function handicapEdge(compensation, humanBlack) {
  const pts = (Number(compensation) || 0) * RANK_POINTS;
  return humanBlack ? pts : -pts;
}

/**
 * New rating after one game. The expected score uses the effective gap: the rating
 * difference minus what the handicap makes up (`edge`), so a fair handicap expects about 0.5.
 * @param {number} rating current rating
 * @param {number} opp opponent rating
 * @param {number} score 1 win, 0.5 draw, 0 loss
 * @param {number} games rated games played before this one
 * @param {number} [size=19] board size
 * @param {number} [edge=0] handicap in the player's favour, rating points (`handicapEdge`)
 * @returns {{rating: number, delta: number}}
 */
export function update(rating, opp, score, games, size = 19, edge = 0) {
  const raw = rating + kFactor(games, size) * (score - expected(rating + edge, opp));
  const next = Math.min(MAX_RATING, Math.max(RATING_FLOOR, Math.round(raw)));
  return { rating: next, delta: next - rating };
}

/** @returns {Storage|null} localStorage when available */
function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readJSON(storage, key) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJSON(storage, key, value) {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** @returns {{rating: number, played: number, games: object[]}} a fresh profile */
export function newProfile() {
  return { rating: START_RATING, played: 0, games: [] };
}

/**
 * Maps a rating from the old Elo scale (levels 500..1700) to the rank scale, piecewise
 * linear through `LEGACY_ANCHORS` and extended at both ends.
 * @param {number} old
 * @returns {number}
 */
export function migrateRating(old) {
  const a = LEGACY_ANCHORS;
  let i = 0;
  while (i < a.length - 2 && old > a[i + 1][0]) i++;
  const [x0, y0] = a[i];
  const [x1, y1] = a[i + 1];
  const v = y0 + ((old - x0) * (y1 - y0)) / (x1 - x0);
  return Math.min(MAX_RATING, Math.max(RATING_FLOOR, Math.round(v)));
}

/** Repairs a stored profile object; null when it is unusable. */
function cleanProfile(p) {
  if (!p || typeof p !== 'object' || !Number.isFinite(p.rating)) return null;
  const games = Array.isArray(p.games) ? p.games.filter((g) => g && typeof g === 'object') : [];
  const rating = Math.min(MAX_RATING, Math.max(RATING_FLOOR, p.rating));
  const played = Number.isFinite(p.played) ? p.played : games.length;
  return { rating, played, games };
}

/**
 * Converts a 'goban.profile.v1' profile (Elo scale) to the rank scale.
 * A profile without rated games starts fresh at 30k; history entries get migrated
 * `before` / `delta` values and `legacy: true`.
 * @param {object} old parsed v1 profile
 * @returns {{rating: number, played: number, games: object[]}}
 */
export function migrateProfile(old) {
  const p = cleanProfile(old);
  if (!p || (p.played === 0 && p.games.length === 0)) return newProfile();
  const games = p.games.map((g) => {
    const out = { ...g, legacy: true };
    if (Number.isFinite(g.before) && Number.isFinite(g.delta)) {
      out.before = migrateRating(g.before);
      out.delta = migrateRating(g.before + g.delta) - out.before;
    } else {
      delete out.before;
      out.delta = 0;
    }
    return out;
  });
  return { rating: migrateRating(p.rating), played: p.played, games };
}

/**
 * Loads the profile, repairing missing or broken fields. Falls back to migrating the
 * old Elo profile when no rank profile is stored yet.
 * @param {Storage} [storage]
 * @returns {{rating: number, played: number, games: object[]}}
 */
export function loadProfile(storage = defaultStorage()) {
  const p = cleanProfile(readJSON(storage, PROFILE_KEY));
  if (p) return p;
  const legacy = readJSON(storage, LEGACY_PROFILE_KEY);
  return legacy ? migrateProfile(legacy) : newProfile();
}

/**
 * @param {{rating: number, played: number, games: object[]}} profile
 * @param {Storage} [storage]
 * @returns {boolean} true when written
 */
export function saveProfile(profile, storage = defaultStorage()) {
  return writeJSON(storage, PROFILE_KEY, profile);
}

/**
 * Applies one finished game to the profile, once per game id.
 * `edge` is the handicap in the player's favour in rating points (`handicapEdge`);
 * `stones` and `komi` are kept in the history entry for display.
 * @param {{rating: number, played: number, games: object[]}} profile
 * @param {{id: string, size: number, level: number, opp: number, result: 'win'|'loss'|'draw', score: string, color?: number, edge?: number, stones?: number, komi?: number}} rec
 * @param {number} [at] timestamp
 * @returns {{profile: object, delta: number, before: number, applied: boolean}}
 */
export function recordGame(profile, rec, at = Date.now()) {
  const prior = profile.games.find((g) => g.id === rec.id);
  if (prior) return { profile, delta: prior.delta, before: prior.before ?? profile.rating - prior.delta, applied: false };
  const score = rec.result === 'win' ? 1 : rec.result === 'draw' ? 0.5 : 0;
  const { rating, delta } = update(profile.rating, rec.opp, score, profile.played, rec.size, rec.edge ?? 0);
  const entry = {
    id: rec.id, at, size: rec.size, level: rec.level, color: rec.color, result: rec.result, score: rec.score,
    delta, before: profile.rating, opp: rec.opp, stones: rec.stones ?? 0, komi: rec.komi ?? 6.5,
  };
  const games = [entry, ...profile.games].slice(0, HISTORY_LIMIT);
  return { profile: { rating, played: profile.played + 1, games }, delta, before: profile.rating, applied: true };
}

/**
 * @param {Storage} [storage]
 * @returns {{size: number, level: number, color: 'black'|'white'|'nigiri', handicap: 'auto'|'even', sound: boolean, learning: boolean}}
 */
export function loadSettings(storage = defaultStorage()) {
  const raw = readJSON(storage, SETTINGS_KEY);
  const s = raw && typeof raw === 'object' ? raw : {};
  const size = [9, 13, 19].includes(s.size) ? s.size : DEFAULT_SETTINGS.size;
  const level = Number.isInteger(s.level) && s.level >= 0 && s.level <= 4 ? s.level : DEFAULT_SETTINGS.level;
  const color = ['black', 'white', 'nigiri'].includes(s.color) ? s.color : DEFAULT_SETTINGS.color;
  // Note: Settings saved before handicap support have no handicap field and get Auto.
  const handicap = ['auto', 'even'].includes(s.handicap) ? s.handicap : DEFAULT_SETTINGS.handicap;
  return { size, level, color, handicap, sound: s.sound !== false, learning: s.learning === true };
}

/** @param {object} settings @param {Storage} [storage] @returns {boolean} */
export function saveSettings(settings, storage = defaultStorage()) {
  return writeJSON(storage, SETTINGS_KEY, settings);
}

/**
 * Saved in-progress game: `{id, level, human, game: Game#toJSON(), phase, dead?: idx[], setup?: {stones, komi, compensation}}`.
 * Games saved before handicap support have no `setup` and count as even games.
 * @param {Storage} [storage]
 * @returns {object|null}
 */
export function loadSavedGame(storage = defaultStorage()) {
  const s = readJSON(storage, GAME_KEY);
  return s && typeof s.id === 'string' && s.game ? s : null;
}

/** @param {object} saved @param {Storage} [storage] @returns {boolean} */
export function saveSavedGame(saved, storage = defaultStorage()) {
  return writeJSON(storage, GAME_KEY, saved);
}

/** @param {Storage} [storage] */
export function clearSavedGame(storage = defaultStorage()) {
  try {
    storage?.removeItem(GAME_KEY);
  } catch {
    // Note: storage can be unavailable in private modes; nothing to clear then.
  }
}

/** In-memory Storage stand-in for tests and the self-test hook. */
export class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}
