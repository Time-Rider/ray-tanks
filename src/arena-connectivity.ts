import type { Arena, Random } from "./arena.ts";
import { isFree, pathClearsWalls } from "./arena-collision.ts";
import { distance, type Vector } from "./geometry.ts";

export interface ArenaAnalysis {
  spawnPoints: Vector[];
  reachableCells: number;
}

export function analyzeArena(
  arena: Arena,
  radius: number,
  spawnCount: number,
  random: Random
): ArenaAnalysis | null {
  const cellSize = Math.max(24, radius * 1.5, arena.width / 40, arena.height / 40);
  const columns = Math.ceil(arena.width / cellSize);
  const rows = Math.ceil(arena.height / cellSize);
  const points = Array.from({ length: columns * rows }, (_, index) => ({
    x: (index % columns + 0.5) * cellSize,
    y: (Math.floor(index / columns) + 0.5) * cellSize
  }));
  const free = points.map((point) => isFree(arena, point, radius));
  const freeCount = free.filter(Boolean).length;
  const first = free.indexOf(true);

  if (first < 0 || freeCount < spawnCount) {
    return null;
  }

  const visited = new Uint8Array(points.length);
  const queue = [first];
  visited[first] = 1;

  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor];
    const x = current % columns;
    const y = Math.floor(current / columns);
    const neighbors = [
      [
        x - 1,
        y
      ],
      [
        x + 1,
        y
      ],
      [
        x,
        y - 1
      ],
      [
        x,
        y + 1
      ]
    ];

    for (const [nextX, nextY] of neighbors) {
      if (nextX < 0 || nextX >= columns || nextY < 0 || nextY >= rows) {
        continue;
      }

      const next = nextY * columns + nextX;

      if (!free[next] || visited[next]) {
        continue;
      }

      if (!pathClearsWalls(arena, points[current], points[next], radius)) {
        continue;
      }

      visited[next] = 1;
      queue.push(next);
    }
  }

  if (queue.length !== freeCount) {
    return null;
  }

  const firstSpawn = queue[Math.floor(random() * queue.length)];
  const spawnPoints = [points[firstSpawn]];

  while (spawnPoints.length < spawnCount) {
    let bestPoint: Vector | null = null;
    let bestDistance = radius * 3;

    for (const index of queue) {
      const point = points[index];
      const nearest = Math.min(...spawnPoints.map((spawn) => distance(spawn, point)));

      if (nearest >= bestDistance) {
        bestDistance = nearest;
        bestPoint = point;
      }
    }

    if (!bestPoint) {
      return null;
    }

    spawnPoints.push(bestPoint);
  }

  return {
    spawnPoints,
    reachableCells: queue.length
  };
}
