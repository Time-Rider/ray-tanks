import { cross, subtract, type Vector } from "./geometry.ts";

/** The arena wall is inset from the canvas edges by these fractions of the arena width and height. */
const INSET_X = 0.03;
const INSET_Y = 0.045;

/**
 * Where each corner cut starts, as fractions of the arena size, going clockwise from the top-left corner:
 * x of the top-left and top-right cuts, y of the right side's top and bottom cuts, x of the bottom-right and
 * bottom-left cuts, and y of the left side's bottom and top cuts.
 */
export type CornerCuts = readonly [number, number, number, number, number, number, number, number];

/** The range each corner cut is picked from, in the order of `CornerCuts`. */
export const CORNER_CUT_RANGES: readonly (readonly [min: number, max: number])[] = [
  [0.07, 0.13],
  [0.87, 0.93],
  [0.13, 0.22],
  [0.78, 0.87],
  [0.87, 0.93],
  [0.07, 0.13],
  [0.78, 0.87],
  [0.13, 0.22]
];

/** Cuts in the middle of every range; maps saved before each map had its own cuts use these. */
export const MEDIUM_CORNER_CUTS: CornerCuts = [0.1, 0.9, 0.175, 0.825, 0.9, 0.1, 0.825, 0.175];

/** Random cuts, as generated arenas and new editor maps get. `random` is called once per cut, in order. */
export function randomCornerCuts(random: () => number): CornerCuts {
  const [a, b, c, d, e, f, g, h] = CORNER_CUT_RANGES.map(([min, max]) => min + random() * (max - min));
  return [a, b, c, d, e, f, g, h];
}

/** True when `value` is a list of cuts that are each within their range. */
export function isCornerCuts(value: unknown): value is CornerCuts {
  return Array.isArray(value) && value.length === CORNER_CUT_RANGES.length &&
    value.every((cut, index) => typeof cut === "number" && Number.isFinite(cut) &&
      cut >= CORNER_CUT_RANGES[index][0] && cut <= CORNER_CUT_RANGES[index][1]);
}

/**
 * The arena's outer wall: a rectangle inset from the canvas edges with its four corners cut off, which makes a
 * convex octagon. Generated arenas and new editor maps pick random cuts (see `randomCornerCuts`).
 */
export function arenaBoundary(width: number, height: number, cuts: CornerCuts): Vector[] {
  const [topLeft, topRight, rightTop, rightBottom, bottomRight, bottomLeft, leftBottom, leftTop] = cuts;
  const left = width * INSET_X;
  const right = width * (1 - INSET_X);
  const top = height * INSET_Y;
  const bottom = height * (1 - INSET_Y);
  return [
    { x: width * topLeft, y: top },
    { x: width * topRight, y: top },
    { x: right, y: height * rightTop },
    { x: right, y: height * rightBottom },
    { x: width * bottomRight, y: bottom },
    { x: width * bottomLeft, y: bottom },
    { x: left, y: height * leftBottom },
    { x: left, y: height * leftTop }
  ];
}

/** True when `point` is inside the convex polygon `polygon` or on its edge. */
export function insideConvex(point: Vector, polygon: readonly Vector[]): boolean {
  let side = 0;

  for (const [index, a] of polygon.entries()) {
    const b = polygon[(index + 1) % polygon.length];
    const turn = Math.sign(cross(subtract(b, a), subtract(point, a)));

    if (turn !== 0) {
      if (side !== 0 && turn !== side) {
        return false;
      }

      side = turn;
    }
  }

  return true;
}
