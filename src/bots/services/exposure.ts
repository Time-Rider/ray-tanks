import type { Arena } from "../../arena.ts";
import type { Vector } from "../../geometry.ts";
import { castBeam, wallSetFor } from "./raycast.ts";

export const UNREACHABLE = 255;

/**
 * For one source position: the fewest reflections a beam fired from the source needs to reach
 * each cell. Beams are reversible, so this also tells where a tank could stand to hit the source.
 */
export interface ExposureMap {
  source: Vector;
  cellSize: number;
  columns: number;
  rows: number;
  bounces: Uint8Array;
}

/**
 * Fans `rays` beams out of `source` and marks the cells each beam passes. With cells about a
 * tank's width, a marked cell means a tank there is in (or very near) that line of fire.
 */
export function buildExposureMap(arena: Arena, source: Vector, maxBounces: number, cellSize: number, rays = 360): ExposureMap {
  const columns = Math.ceil(arena.width / cellSize);
  const rows = Math.ceil(arena.height / cellSize);
  const bounces = new Uint8Array(columns * rows).fill(UNREACHABLE);
  const mark = (x: number, y: number, value: number) => {
    const column = Math.floor(x / cellSize);
    const row = Math.floor(y / cellSize);

    if (column >= 0 && column < columns && row >= 0 && row < rows) {
      const index = row * columns + column;

      if (value < bounces[index]) {
        bounces[index] = value;
      }
    }
  };

  const walls = wallSetFor(arena.walls);
  const markSegment = (fromX: number, fromY: number, toX: number, toY: number, reflections: number) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(toX - fromX, toY - fromY) / (cellSize / 3)));

    for (let step = 0; step <= steps; step++) {
      const share = step / steps;
      mark(fromX + (toX - fromX) * share, fromY + (toY - fromY) * share, reflections);
    }
  };

  for (let ray = 0; ray < rays; ray++) {
    const angle = ray / rays * Math.PI * 2;
    castBeam(walls, source.x, source.y, Math.cos(angle), Math.sin(angle), maxBounces, [], markSegment);
  }

  return { source, cellSize, columns, rows, bounces };
}

/** Fewest reflections needed between the map's source and `point`, or UNREACHABLE. */
export function exposureAt(map: ExposureMap, point: Vector): number {
  const column = Math.floor(point.x / map.cellSize);
  const row = Math.floor(point.y / map.cellSize);

  if (column < 0 || column >= map.columns || row < 0 || row >= map.rows) {
    return UNREACHABLE;
  }

  return map.bounces[row * map.columns + column];
}
