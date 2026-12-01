import type { Arena } from "./arena.ts";
import { isFree, isPathClear } from "./arena-collision.ts";
import { distance, type Vector } from "./geometry.ts";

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

export function findPath(arena: Arena, start: Vector, goal: Vector, radius: number): Vector[] | null {
  if (!isFree(arena, start, radius) || !isFree(arena, goal, radius)) {
    return null;
  }

  if (isPathClear(arena, start, goal, radius)) {
    return [goal];
  }

  const cellSize = Math.max(28, radius * 2.5, arena.width / 35, arena.height / 35);
  const columns = Math.ceil(arena.width / cellSize);
  const rows = Math.ceil(arena.height / cellSize);
  const count = columns * rows;
  const points = Array.from({ length: count }, (_, index) => ({
    x: (index % columns + 0.5) * cellSize,
    y: (Math.floor(index / columns) + 0.5) * cellSize
  }));
  const open = new MinQueue();
  const costs = new Float64Array(count).fill(Infinity);
  const previous = new Int32Array(count).fill(-1);
  const visited = new Uint8Array(count);
  const clear = new Int8Array(count);

  function isCellFree(index: number): boolean {
    if (clear[index] === 0) {
      clear[index] = isFree(arena, points[index], radius) ? 1 : -1;
    }

    return clear[index] === 1;
  }

  // Connect arbitrary tank positions to nearby visible grid cells.
  function nearestCell(position: Vector): number {
    let best = -1;
    let bestDistance = Infinity;

    for (let index = 0; index < count; index++) {
      const candidateDistance = distance(position, points[index]);

      if (candidateDistance >= bestDistance || !isCellFree(index)) {
        continue;
      }

      if (isPathClear(arena, position, points[index], radius)) {
        best = index;
        bestDistance = candidateDistance;
      }
    }

    return best;
  }

  const first = nearestCell(start);
  const last = nearestCell(goal);

  if (first < 0 || last < 0) {
    return null;
  }

  costs[first] = 0;
  open.push({
    index: first,
    priority: distance(points[first], points[last])
  });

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
        result.push(points[cursor]);
        cursor = previous[cursor];
      }

      result.reverse();
      return result;
    }

    const column = current % columns;
    const row = Math.floor(current / columns);

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) {
          continue;
        }

        const x = column + dx;
        const y = row + dy;

        if (x < 0 || x >= columns || y < 0 || y >= rows) {
          continue;
        }

        const next = y * columns + x;

        if (visited[next] || !isCellFree(next) || !isPathClear(arena, points[current], points[next], radius)) {
          continue;
        }

        const cost = costs[current] + distance(points[current], points[next]);

        if (cost >= costs[next]) {
          continue;
        }

        costs[next] = cost;
        previous[next] = current;
        open.push({
          index: next,
          priority: cost + distance(points[next], points[last])
        });
      }
    }
  }
}
