type ReflectionCase = readonly [
  dx: number, dy: number, nx: number, ny: number,
  expectedXNumerator: number, expectedYNumerator: number, denominator: number
];

// Integer arithmetic provides an independent exact-rational oracle.
export function* reflectionCases(): Generator<ReflectionCase> {
  for (let nx = -5; nx <= 5; nx++) {
    for (let ny = -5; ny <= 5; ny++) {
      if (nx === 0 && ny === 0) {
        continue;
      }

      for (let dx = -4; dx <= 4; dx++) {
        for (let dy = -4; dy <= 4; dy++) {
          if (dx === 0 && dy === 0) {
            continue;
          }

          const denominator = nx * nx + ny * ny;
          const projection = dx * nx + dy * ny;
          yield [
            dx,
            dy,
            nx,
            ny,
            dx * denominator - 2 * projection * nx,
            dy * denominator - 2 * projection * ny,
            denominator
          ];
        }
      }
    }
  }
}
