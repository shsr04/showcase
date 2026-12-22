// Captain eye is the origin. Positive Z faces the aft bulkhead.
export function cabin(scene, box, label) {
  const lining = 0x697784,
    trim = 0x303d49,
    fabric = 0x344454,
    frame = 0x182633;
  const part = (...args) => box(scene, ...args);
  part(0.335, 0.718, -1.38, 2.52, 0.135, 0.285, lining);
  part(0.335, -0.31, 1.76, 2.52, 2.09, 0.12, lining);
  part(0.335, 0.74, 1.16, 2.6, 0.16, 1.07);
  part(0.335, -1.32, 1.19, 2.6, 0.12, 1.09, trim);
  for (const x of [-0.85, 1.52]) {
    const side = x < 0 ? 1 : -1;
    part(x, -0.3, 1.13, 0.14, 2.06, 1.2, lining);
    part(x, 0.625, -0.3, 0.16, 0.15, 2, lining);
    part(x, -0.086, -0.36, 0.18, 0.07, 2.15, trim);
    part(x, 0.28, -1.23, 0.12, 1.02, 0.105, trim);
    part(x + side * 0.07, 0.57, 1.15, 0.22, 0.21, 1.12, lining).rotation.z =
      side * 0.7;
    part(x + side * 0.1, -0.28, 1.15, 0.15, 1.38, 0.8, trim);
    for (let row = 0; row < 5; row++) {
      const z = 1.15,
        h = 0.21 - row * 0.18;
      part(x + side * 0.185, h, z, 0.025, 0.165, 0.76, 0x405467);
      for (let col = 0; col < 10; col++)
        part(
          x + side * 0.201,
          h,
          z + (col - 4.5) * 0.069,
          0.013,
          0.082,
          0.041,
          frame,
        );
    }
    part(x + side * 0.2, -0.77, 1.15, 0.04, 0.22, 0.71, 0x936348);
    part(x + side * 0.11, 0.39, 0.87, 0.035, 0.23, 0.044, frame);
  }
  // Door, surround, inspection window and latch.
  part(0.34, -0.32, 1.68, 0.846, 1.98, 0.076, frame);
  part(0.34, -0.32, 1.615, 0.753, 1.9, 0.063, 0x586776);
  part(0.34, 0.116, 1.565, 0.12, 0.102, 0.04, trim);
  part(0.34, 0.116, 1.54, 0.046, 0.048, 0.018, frame);
  part(0.61, -0.31, 1.55, 0.075, 0.22, 0.067, trim);
  part(0.548, -0.3, 1.488, 0.184, 0.037, 0.062, 0xb3b6b9);
  part(0.34, -0.967, 1.568, 0.61, 0.31, 0.05, trim);
  for (let i = 0; i < 9; i++)
    part(0.34, -0.841 - i * 0.031, 1.535, 0.56, 0.014, 0.026, lining);
  label(scene, 0.34, 0.435, 1.57, "FLIGHT DECK", 0.31);
  for (const x of [-0.35, 1.04]) {
    part(x, -0.29, 1.57, 0.49, 1.8, 0.22, 0x495c70);
    for (let i = 0; i < 3; i++) {
      const y = 0.28 - i * 0.48;
      part(x, y, 1.448, 0.44, 0.432, 0.032, trim);
      part(x, y, 1.425, 0.408, 0.4, 0.024, lining);
      part(x, y - 0.15, 1.404, 0.141, 0.032, 0.024, frame);
    }
    part(x, 0.58, 1.43, 0.335, 0.04, 0.045, 0xffedcd);
  }
  // Seat rails, cushions, stitched backs, shoulder restraints and armrests.
  for (const x of [0, 0.83]) {
    for (const sign of [-1, 1])
      part(x + sign * 0.15, -1.23, 0.32, 0.053, 0.061, 1.22, frame);
    part(x, -0.97, x === 0 ? 0.33 : 0.2, 0.365, 0.55, 0.42, trim);
    // Keep the near cushion behind the eye-to-pedestal sightline.
    const inset = x === 0 ? 0.105 : 0;
    const offset = x === 0 ? 0.06 : 0;
    part(x, -0.676, 0.105 + inset + offset, 0.48, 0.127, 0.53 - 2 * inset, fabric);
    part(x, -0.615, 0.09 + inset + offset, 0.43, 0.04, 0.47 - 2 * inset, 0x596777);
    const back = part(x, -0.392, 0.375, 0.478, 0.646, 0.13, trim);
    back.rotation.x = 0.095;
    for (let j = 0; j < 6; j++)
      part(
        x,
        -0.606 + j * 0.094,
        0.282 + j * 0.009,
        0.386,
        0.092,
        0.076,
        fabric,
      );
    for (const sign of [-1, 1]) {
      part(
        x + sign * 0.135,
        -0.337,
        0.236,
        0.05,
        0.488,
        0.018,
        frame,
      ).rotation.z = sign * 0.12;
      if (x === 0 && sign === 1) {
        // Stow the inboard armrest upright against the seatback.
        part(0.234, -0.39, 0.26, 0.068, 0.335, 0.071, frame);
        continue;
      }
      part(x + sign * 0.234, -0.483, 0.153, 0.045, 0.244, 0.056, trim);
      part(x + sign * 0.234, -0.358, 0.047, 0.068, 0.071, 0.335, frame);
    }
    // The captain's headrest is behind the camera and cut away above shoulder height.
    if (x) {
      part(x, 0.017, 0.427, 0.32, 0.214, 0.143, fabric);
      part(x, -0.081, 0.416, 0.173, 0.1, 0.047, trim);
    }
    for (const s of [-1, 1]) {
      part(x + s * 0.11, -1.12, -0.78, 0.114, 0.29, 0.066, trim).rotation.x =
        0.34;
      for (let i = 0; i < 5; i++)
        part(
          x + s * 0.11,
          -1.22 + i * 0.045,
          -0.773 + i * 0.016,
          0.105,
          0.013,
          0.03,
          0x87919b,
        );
    }
  }
  part(1.31, -0.61, -0.27, 0.36, 0.15, 0.78);
  part(1.25, -0.37, -0.35, 0.043, 0.19, 0.06, frame);
  part(1.25, -0.29, -0.35, 0.065, 0.09, 0.078, frame);
}
