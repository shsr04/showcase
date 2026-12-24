import { TRACKS } from "./tracks/index.js";
import { RIVALS } from "./rivals.js";

export const ROUNDS = TRACKS.length;
const DRIVERS = ["You", ...RIVALS.map((r) => r.name)];

/** A championship as plain data. `round` is the next race, `ROUNDS + 1` means finished. */
export const newSeason = () => ({ round: 1, scores: Object.fromEntries(DRIVERS.map((name) => [name, { points: 0, wins: 0 }])) });

export const isOver = (season) => season.round > ROUNDS;
export const nextTrack = (season) => TRACKS[Math.min(season.round, ROUNDS) - 1].id;

/** Adds one race. Returns a new season and leaves the old one alone. */
export function score(season, results) {
  const scores = { ...season.scores };
  for (const { car, place, points } of results) {
    const old = scores[car.name];
    scores[car.name] = { points: old.points + points, wins: old.wins + (place === 1 && points > 0 ? 1 : 0) };
  }
  return { round: season.round + 1, scores };
}

/** Best first. Wins break a tie, after that a rival stays ahead of you. */
export function standings(season) {
  return DRIVERS.map((name) => ({ name, ...season.scores[name] }))
    .sort((a, b) => b.points - a.points || b.wins - a.wins || (a.name === "You") - (b.name === "You"))
    .map((row, i) => ({ ...row, place: i + 1 }));
}

/** Checks saved data. Returns null when it cannot be used. */
export function restore(saved) {
  const count = (v) => Number.isInteger(v) && v >= 0;
  const good = Number.isInteger(saved?.round) && saved.round >= 1 && saved.round <= ROUNDS + 1 &&
    DRIVERS.every((name) => count(saved.scores?.[name]?.points) && count(saved.scores[name].wins));
  return good ? { round: saved.round, scores: Object.fromEntries(DRIVERS.map((n) => [n, { points: saved.scores[n].points, wins: saved.scores[n].wins }])) } : null;
}
