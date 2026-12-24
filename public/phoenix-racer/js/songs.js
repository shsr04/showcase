/**
 * The PHOENIX RACER theme, eight bars long: [start, degree, length] in sixteenths and steps of the scale.
 * Every track plays this melody with its own scale, beat, instruments and rhythm.
 */
export const THEME = [
  [0, 0, 6], [6, 2, 2], [8, 4, 8], [16, 5, 6], [22, 4, 2], [24, 2, 8],
  [32, 3, 6], [38, 2, 2], [40, 1, 4], [44, 2, 4], [48, 0, 12], [60, 4, 4],
  [64, 8, 6], [70, 6, 2], [72, 4, 8], [80, 5, 6], [86, 6, 2], [88, 7, 8],
  [96, 9, 4], [100, 7, 4], [104, 5, 4], [108, 4, 4], [112, 6, 8], [120, 4, 4], [124, 1, 4],
];
/** One chord per bar, named by the scale step of its lowest note. */
export const CHORDS = [0, 5, 6, 0, 4, 3, 5, 4];

const SCALES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dark: [0, 1, 3, 5, 7, 8, 10],
  east: [0, 1, 4, 5, 7, 8, 10],
  cold: [0, 2, 3, 5, 7, 8, 11],
  bright: [0, 2, 3, 5, 7, 9, 10],
};

/** Ways to play one long note of the theme. Each returns [delay, degree, length, loudness]. */
export const SHAPES = {
  straight: (d, n) => [[0, d, n, 1]],
  gallop: (d, n) => [...Array(n).keys()].filter((i) => i % 4 !== 1).map((i) => [i, d, i % 4 ? 1 : 2, i % 4 ? 0.7 : 1]),
  stabs: (d, n) => [0, 3, 6].filter((i) => i < n).map((i) => [i, d, 2, i ? 0.7 : 1]),
  echo: (d, n) => [[0, d, n, 1], ...(n > 5 ? [[3, d + 7, 3, 0.45], [6, d, 2, 0.3]] : [])],
  octaves: (d, n) => [...Array(Math.ceil(n / 2)).keys()].map((i) => [i * 2, d + (i % 2) * 7, 2, 1 - (i % 2) * 0.3]),
  run: (d, n, chord) => [...Array(n).keys()].map((i) => [i, [d, chord + 4, chord + 7, chord + 2][i % 4], 1, i % 4 ? 0.6 : 1]),
};

/**
 * `rate` 0.5 plays the theme at half speed. Drum lines: x is a hit, o a soft one.
 * Bass digits are steps above the chord. `lead` carries the theme, `side` answers it.
 */
export const SONGS = {
  menu: {
    tempo: 96, root: 36, scale: SCALES.minor, rate: 1, swing: 0, gain: 1.3,
    drums: { kick: "x.......x.......", hat: "....o.......o..." },
    bass: { voice: "sub", line: "0.....0.0......." },
    lead: { voice: "choir", shape: "straight", octave: 2 }, side: { voice: "bell", shape: "octaves", octave: 2 }, pad: 0.8,
  },
  // Note: a driving beat with an eastern scale and a guitar, dust and heat.
  desert: {
    tempo: 152, root: 36, scale: SCALES.east, rate: 1, swing: 0, gain: 1,
    drums: { kick: "x...x...x...x...", snare: "....x.......x..o", hat: "..x...x...x...x." },
    bass: { voice: "saw", line: "0.00..0.0.00.070" },
    lead: { voice: "guitar", shape: "straight", octave: 1 }, side: { voice: "pluck", shape: "run", octave: 2 }, pad: 0.5,
  },
  // Note: broken beats and hard stabs for the city in the rain.
  canyon: {
    tempo: 168, root: 34, scale: SCALES.minor, rate: 0.5, swing: 0, gain: 1.2,
    drums: { kick: "x..o......x.....", snare: "....x..o.o..x...", hat: "x.x.x.x.x.x.x.xo" },
    bass: { voice: "saw", line: "0.....0..0..7.4." },
    lead: { voice: "square", shape: "stabs", octave: 2 }, side: { voice: "choir", shape: "straight", octave: 2 }, pad: 0.9,
  },
  // Note: wide and slow, bells over ice.
  ice: {
    tempo: 140, root: 38, scale: SCALES.cold, rate: 0.5, swing: 0, gain: 1.2,
    drums: { kick: "x.....x...x.....", snare: "........x.......", hat: "..o.x.o...o.x.oo" },
    bass: { voice: "sub", line: "0..0..0...0..7.." },
    lead: { voice: "bell", shape: "echo", octave: 2 }, side: { voice: "glass", shape: "run", octave: 2 }, pad: 1.1,
  },
  // Note: a swinging, slimy groove with a wobbling bass.
  mire: {
    tempo: 124, root: 33, scale: SCALES.dark, rate: 1, swing: 0.36, gain: 1,
    drums: { kick: "x...x...x...x..o", snare: "....x.......x...", hat: "x.xxx.xxx.xxx.xx", tom: "......o....x..o." },
    bass: { voice: "wobble", line: "0..0.0.70..0.04." },
    lead: { voice: "reed", shape: "straight", octave: 2 }, side: { voice: "pluck", shape: "stabs", octave: 1 }, pad: 0.4,
  },
  // Note: hammers on steel and a galloping guitar.
  forge: {
    tempo: 162, root: 31, scale: SCALES.dark, rate: 1, swing: 0, gain: 0.8,
    drums: { kick: "x.xxx.xxx.xxx.xx", snare: "....x.......x...", hat: "x...x...x...x...", anvil: "..x..o....x..x.." },
    bass: { voice: "saw", line: "0.000.000.000.00" },
    lead: { voice: "guitar", shape: "gallop", octave: 1 }, side: { voice: "horn", shape: "straight", octave: 1 }, pad: 0.3,
  },
  // Note: war drums and horns between the ribs.
  bone: {
    tempo: 146, root: 37, scale: SCALES.dark, rate: 0.5, swing: 0, gain: 1,
    drums: { kick: "x.....x.x.......", snare: "............x...", tom: "x..x..x.x.xx.x.o", hat: "....o.......o..." },
    bass: { voice: "sub", line: "0.....0.0....0.." },
    lead: { voice: "horn", shape: "straight", octave: 1 }, side: { voice: "reed", shape: "octaves", octave: 2 }, pad: 0.7,
  },
  // Note: weightless, a glass melody that never stops turning.
  orbit: {
    tempo: 132, root: 40, scale: SCALES.bright, rate: 0.5, swing: 0, gain: 1.1,
    drums: { kick: "x...x...x...x...", hat: "..x...x...x...xo", snare: "............o..." },
    bass: { voice: "sub", line: "0..0..0.0..0..7." },
    lead: { voice: "glass", shape: "octaves", octave: 2 }, side: { voice: "bell", shape: "run", octave: 2 }, pad: 1.3,
  },
  // Note: the final brings the voices of all other tracks together.
  zero: {
    tempo: 176, root: 35, scale: SCALES.cold, rate: 0.5, swing: 0, gain: 0.85,
    drums: { kick: "x...x..xx.x.x...", snare: "....x..o.o..x..o", hat: "x.x.x.x.x.x.x.xx", anvil: "..............x." },
    bass: { voice: "saw", line: "0.0070000.007.40" },
    lead: { voice: "guitar", shape: "straight", octave: 1 }, side: { voice: "choir", shape: "straight", octave: 2 }, pad: 0.9, spark: { voice: "glass", shape: "run", octave: 2 },
  },
};

/** What plays in each group of eight bars. The race starts in the middle of the first. */
export const PARTS = [
  { drums: 1, bass: 1, side: 0.6 },
  { drums: 1, bass: 1, lead: 1 },
  { drums: 1, bass: 1, lead: 1, pad: 1 },
  { side: 1.5, pad: 2.2, rise: 1 },
  { drums: 1, bass: 1, lead: 1, side: 0.7, pad: 0.8, spark: 1 },
  { drums: 1, bass: 1, side: 0.8, pad: 0.8, spark: 1 },
];

/** All notes of one voice, sorted by the step of the theme they start on. */
export function arrange({ shape }) {
  const steps = [...Array(128)].map(() => []);
  for (const [start, degree, length] of THEME) {
    for (const [delay, d, n, loud] of SHAPES[shape](degree, length, CHORDS[Math.floor(start / 16)])) steps[(start + delay) % 128].push([d, n, loud]);
  }
  return steps;
}

/** Turns a step of the scale into a note number. */
export const pitch = (song, degree, octave = 0) => song.root + song.scale[((degree % 7) + 7) % 7] + 12 * (Math.floor(degree / 7) + octave);
