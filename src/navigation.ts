import type { Arena } from "./arena.ts";
import { isFree, isPathClear } from "./arena-collision.ts";
import { distance, type Segment, type Vector } from "./geometry.ts";

export { isPathClear } from "./arena-collision.ts";

interface QueueItem {
  index: number;
  priority: number;
}

class MinQueue {
  private readonly items: QueueItem[] = [];

  push(item: QueueItem): void {
    this.items.push(item);
    let child = this.items.length - 1;

    while (child > 0) {
      const parent = Math.floor((child - 1) / 2);

      if (this.items[parent].priority <= this.items[child].priority) {
        break;
      }

      [
        this.items[parent],
        this.items[child]
      ] = [
          this.items[child],
          this.items[parent]
        ];
      child = parent;
    }
  }

  pop(): QueueItem | undefined {
    const first = this.items[0];
    const last = this.items.pop();

    if (!first || !last || this.items.length === 0) {
      return first;
    }

    this.items[0] = last;
    let parent = 0;

    while (true) {
      const left = parent * 2 + 1;
      const right = left + 1;
      let smallest = parent;

      if (left < this.items.length && this.items[left].priority < this.items[smallest].priority) {
        smallest = left;
      }

      if (right < this.items.length && this.items[right].priority < this.items[smallest].priority) {
        smallest = right;
      }

      if (smallest === parent) {
        break;
      }

      [
        this.items[parent],
        this.items[smallest]
      ] = [
          this.items[smallest],
          this.items[parent]
        ];
      parent = smallest;
    }

    return first;
  }
}

/**
 * A grid of tank-sized waypoints over an arena. Building it tests every cell and every link
 * between neighbouring cells once; routes then only search the prepared links.
 */
interface NavGrid {
  cellSize: number;
  columns: number;
  rows: number;
  points: Vector[];
  free: Uint8Array;
  /** Indexes of reachable neighbouring cells, per cell. */
  links: Int32Array[];
}

// Arena geometry does not change after generation, so grids are cached per wall list and
// tank radius. A new wall list (as produced while an arena is generated) gets a new grid.
const grids = new WeakMap<Segment[], Map<number, NavGrid>>();

function buildGrid(arena: Arena, radius: number): NavGrid {
  const cellSize = Math.max(28, radius * 2.5, arena.width / 35, arena.height / 35);
  const columns = Math.ceil(arena.width / cellSize);
  const rows = Math.ceil(arena.height / cellSize);
  const count = columns * rows;
  const points = Array.from({ length: count }, (_, index) => ({
    x: (index % columns + 0.5) * cellSize,
    y: (Math.floor(index / columns) + 0.5) * cellSize
  }));
  const free = new Uint8Array(count);

  for (let index = 0; index < count; index++) {
    free[index] = isFree(arena, points[index], radius) ? 1 : 0;
  }

  const links: Int32Array[] = [];

  for (let index = 0; index < count; index++) {
    const found: number[] = [];

    if (free[index]) {
      const column = index % columns;
      const row = Math.floor(index / columns);

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = column + dx;
          const y = row + dy;
          const next = y * columns + x;

          if ((dx || dy) && x >= 0 && x < columns && y >= 0 && y < rows && free[next] &&
            isPathClear(arena, points[index], points[next], radius)) {
            found.push(next);
          }
        }
      }
    }

    links.push(Int32Array.from(found));
  }

  return { cellSize, columns, rows, points, free, links };
}

function gridFor(arena: Arena, radius: number): NavGrid {
  let byRadius = grids.get(arena.walls);

  if (!byRadius) {
    byRadius = new Map();
    grids.set(arena.walls, byRadius);
  }

  let grid = byRadius.get(radius);

  if (!grid) {
    grid = buildGrid(arena, radius);
    byRadius.set(radius, grid);
  }

  return grid;
}

/** The closest grid waypoint that a tank at `position` can drive to in a straight line. */
function nearestCell(arena: Arena, grid: NavGrid, position: Vector, radius: number): number {
  const candidates: { index: number; distance: number }[] = [];

  for (let index = 0; index < grid.points.length; index++) {
    if (grid.free[index]) {
      candidates.push({ index, distance: distance(position, grid.points[index]) });
    }
  }

  candidates.sort((a, b) => a.distance - b.distance);

  for (const candidate of candidates) {
    if (isPathClear(arena, position, grid.points[candidate.index], radius)) {
      return candidate.index;
    }
  }

  return -1;
}

export function findPath(arena: Arena, start: Vector, goal: Vector, radius: number): Vector[] | null {
  if (!isFree(arena, start, radius) || !isFree(arena, goal, radius)) {
    return null;
  }

  if (isPathClear(arena, start, goal, radius)) {
    return [goal];
  }

  const grid = gridFor(arena, radius);
  const first = nearestCell(arena, grid, start, radius);
  const last = nearestCell(arena, grid, goal, radius);

  if (first < 0 || last < 0) {
    return null;
  }

  const count = grid.points.length;
  const open = new MinQueue();
  const costs = new Float64Array(count).fill(Infinity);
  const previous = new Int32Array(count).fill(-1);
  const visited = new Uint8Array(count);
  costs[first] = 0;
  open.push({ index: first, priority: distance(grid.points[first], grid.points[last]) });

  while (true) {
    const item = open.pop();

    if (!item) {
      return null;
    }

    const current = item.index;

    if (visited[current]) {
      continue;
    }

    visited[current] = 1;

    if (current === last) {
      const result: Vector[] = [goal];
      let cursor = current;

      while (cursor !== -1) {
        result.push(grid.points[cursor]);
        cursor = previous[cursor];
      }

      result.reverse();
      return result;
    }

    for (const next of grid.links[current]) {
      if (visited[next]) {
        continue;
      }

      const cost = costs[current] + distance(grid.points[current], grid.points[next]);

      if (cost >= costs[next]) {
        continue;
      }

      costs[next] = cost;
      previous[next] = current;
      open.push({ index: next, priority: cost + distance(grid.points[next], grid.points[last]) });
    }
  }
}

/**
 * Removes waypoints that can be skipped: from each point the route jumps to the furthest later
 * waypoint reachable in a straight line ("string pulling"). This keeps tanks from first
 * driving to a grid point behind them.
 */
export function smoothPath(arena: Arena, start: Vector, path: readonly Vector[], radius: number): Vector[] {
  const result: Vector[] = [];
  let anchor = start;
  let index = 0;

  while (index < path.length) {
    let furthest = index;

    for (let candidate = path.length - 1; candidate > index; candidate--) {
      if (isPathClear(arena, anchor, path[candidate], radius)) {
        furthest = candidate;
        break;
      }
    }

    result.push(path[furthest]);
    anchor = path[furthest];
    index = furthest + 1;
  }

  return result;
}

/** Length of a route from `start` through `path`. */
export function pathLength(start: Vector, path: readonly Vector[]): number {
  let total = 0;
  let previous = start;

  for (const point of path) {
    total += distance(previous, point);
    previous = point;
  }

  return total;
}
