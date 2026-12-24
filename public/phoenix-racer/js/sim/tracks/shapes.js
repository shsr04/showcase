/**
 * Nodes of a spiral around [x, z]. It starts at `from` degrees and covers `sweep` degrees
 * while the height goes from `low` to `high`. At 0 degrees it heads to +z, at 90 to -x.
 */
export function spiral({ at, radius, from, sweep, heights: [low, high], ...rest }) {
  const count = Math.round(Math.abs(sweep) / 45);
  return [...Array(count + 1)].map((_, i) => {
    const a = ((from + (sweep * i) / count) * Math.PI) / 180;
    const p = [at[0] + radius * Math.cos(a), low + ((high - low) * i) / count, at[1] + radius * Math.sin(a)];
    return { p, ...rest };
  });
}
