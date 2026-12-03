import type { GameConfig } from "./config.ts";
import {
  circleInsidePolygon, distance, distanceToSegment, edges, pointInPolygon, type Segment, type Vector
} from "./geometry.ts";
import { isFree, polygonDistance, segmentsFarApart } from "./arena-collision.ts";
import { analyzeArena } from "./arena-connectivity.ts";
import { createObstacle } from "./obstacle-shapes.ts";

export { isFree } from "./arena-collision.ts";

export interface Arena {
  boundary: Vector[];
  obstacles: Vector[][];
  walls: Segment[];
  width: number;
  height: number;
  spawnPoints?: Vector[];
}

export type Random = () => number;

export function randomBetween(random: Random, min: number, max: number): number {
  return min + random() * (max - min);
}

function openSpaceSamples(arena: Arena, tankRadius: number): { point: Vector; distance: number }[] {
  const step = Math.max(24, tankRadius * 2, arena.width / 30, arena.height / 30);
  const limit = tankRadius * 6;
  const samples: { point: Vector; distance: number }[] = [];

  for (let y = step / 2; y < arena.height; y += step) {
    for (let x = step / 2; x < arena.width; x += step) {
      const point = {
        x,
        y
      };

      if (!isFree(arena, point, 0)) {
        continue;
      }

      const probe = {
        a: point,
        b: point
      };
      let nearest = limit;

      for (const wall of arena.walls) {
        // Walls beyond the limit cannot change the capped distance.
        if (!segmentsFarApart(probe, wall, limit)) {
          nearest = Math.min(nearest, distanceToSegment(point, wall));
        }
      }

      if (nearest > tankRadius * 2) {
        samples.push({
          point,
          distance: nearest
        });
      }
    }
  }

  return samples;
}

function openSpaceReduction(
  polygon: Vector[], center: Vector, radius: number,
  samples: { point: Vector; distance: number }[], tankRadius: number
): number {
  const walls = edges(polygon);
  let score = 0;

  for (const sample of samples) {
    if (distance(sample.point, center) >= radius + sample.distance) {
      continue;
    }

    const nearest = pointInPolygon(sample.point, polygon)
      ? 0
      : Math.min(...walls.map((wall) => distanceToSegment(sample.point, wall)));
    const before = Math.max(0, sample.distance - tankRadius * 2);
    const after = Math.max(0, Math.min(sample.distance, nearest) - tankRadius * 2);
    score += before - after;
  }

  return score;
}

export function createArena(config: GameConfig, random: Random = Math.random): Arena {
  const { width, height, obstacleMinCount, obstacleMaxCount, obstacleMinRadius, obstacleMaxRadius,
    obstacleMinVertices, obstacleMaxVertices, placementAttempts, clearance } = config.arena;
  const boundary = [
    {
      x: width * randomBetween(random, 0.07, 0.13),
      y: height * 0.045
    },
    {
      x: width * randomBetween(random, 0.87, 0.93),
      y: height * 0.045
    },
    {
      x: width * 0.97,
      y: height * randomBetween(random, 0.13, 0.22)
    },
    {
      x: width * 0.97,
      y: height * randomBetween(random, 0.78, 0.87)
    },
    {
      x: width * randomBetween(random, 0.87, 0.93),
      y: height * 0.955
    },
    {
      x: width * randomBetween(random, 0.07, 0.13),
      y: height * 0.955
    },
    {
      x: width * 0.03,
      y: height * randomBetween(random, 0.78, 0.87)
    },
    {
      x: width * 0.03,
      y: height * randomBetween(random, 0.13, 0.22)
    }
  ];
  const obstacles: Vector[][] = [];
  const occupied: { center: Vector; radius: number }[] = [];
  const arena: Arena = {
    boundary,
    obstacles,
    width,
    height,
    walls: edges(boundary)
  };
  let analysis = analyzeArena(arena, config.tank.radius, config.bots.count + 1, random);

  if (!analysis) {
    throw new Error("Could not create a connected arena with enough spawn space. Reduce tank size or bot count in settings.");
  }

  let attempts = 0;
  const obstacleCount = Math.floor(randomBetween(random, obstacleMinCount, obstacleMaxCount + 1));
  // Obstacles stay at least a tank's width plus the clearance away from each other
  // and from the arena edge, so every gap between them is wide enough to drive through.
  // Parts of one obstacle may still reach into the notches of another.
  const gap = config.tank.radius * 2 + clearance;
  const boundaryWalls = edges(boundary);

  function keepsGap(polygon: Vector[], center: Vector, radius: number): boolean {
    // Vertices suffice for the edge because the boundary is convex.
    if (!circleInsidePolygon(center, radius + gap, boundary) &&
      !polygon.every((vertex) => pointInPolygon(vertex, boundary) &&
        boundaryWalls.every((wall) => distanceToSegment(vertex, wall) >= gap))) {
      return false;
    }

    // Enclosing circles that keep the gap need no exact check.
    return obstacles.every((other, index) =>
      distance(center, occupied[index].center) >= radius + occupied[index].radius + gap ||
      polygonDistance(polygon, other) >= gap);
  }

  // Open space only changes when an obstacle is accepted, so samples are reused until then.
  let samples: { point: Vector; distance: number }[] | null = null;

  while (attempts < placementAttempts && obstacles.length < obstacleCount) {
    const candidates: { center: Vector; radius: number; polygon: Vector[]; score: number }[] = [];
    samples ??= openSpaceSamples(arena, config.tank.radius);
    const remainingObstacles = obstacleCount - obstacles.length;
    const batchSize = Math.max(1, Math.min(5, placementAttempts - attempts - remainingObstacles + 1));

    for (let index = 0; index < batchSize && attempts < placementAttempts; index++, attempts++) {
      const radius = randomBetween(random, obstacleMinRadius, obstacleMaxRadius);
      const center = {
        x: randomBetween(random, radius, width - radius),
        y: randomBetween(random, radius, height - radius)
      };

      // The center of an obstacle's enclosing circle lies within its convex hull, and
      // inside a convex boundary the distance to the edge is smallest at a hull vertex,
      // so a center closer than the gap rules out the candidate before it is built.
      if (!circleInsidePolygon(center, gap, boundary)) {
        continue;
      }

      const polygon = createObstacle(center, radius, random, obstacleMinVertices, obstacleMaxVertices);

      if (!keepsGap(polygon, center, radius)) {
        continue;
      }

      const score = openSpaceReduction(polygon, center, radius, samples, config.tank.radius);
      candidates.push({
        center,
        radius,
        polygon,
        score
      });
    }

    candidates.sort((a, b) => b.score - a.score);

    for (const candidate of candidates) {
      const nextObstacles = [
        ...obstacles,
        candidate.polygon
      ];
      const nextArena: Arena = {
        ...arena,
        obstacles: nextObstacles,
        walls: [
          boundary,
          ...nextObstacles
        ].flatMap(edges)
      };
      const nextAnalysis = analyzeArena(nextArena, config.tank.radius, config.bots.count + 1, random);

      if (!nextAnalysis) {
        continue;
      }

      obstacles.push(candidate.polygon);
      samples = null;
      occupied.push({
        center: candidate.center,
        radius: candidate.radius
      });
      arena.walls = nextArena.walls;
      analysis = nextAnalysis;
      break;
    }
  }

  // Any count within the configured range is acceptable, so a crowded arena that
  // runs out of attempts keeps the obstacles it placed if they reach the minimum.
  if (obstacles.length < obstacleMinCount) {
    throw new Error(`Could only place ${obstacles.length} of ${obstacleCount} obstacles. Reduce their size or count in settings.`);
  }

  arena.spawnPoints = analysis.spawnPoints;
  return arena;
}

export function findSpawn(
  arena: Arena,
  radius: number,
  occupied: Vector[],
  random: Random = Math.random,
  attempts = 500
): Vector | null {
  if (arena.spawnPoints) {
    const available = arena.spawnPoints.filter((point) =>
      isFree(arena, point, radius) && occupied.every((other) => distance(point, other) >= radius * 3));

    if (available.length) {
      return { ...available[Math.floor(random() * available.length)] };
    }
  }

  for (let index = 0; index < attempts; index++) {
    const point = {
      x: randomBetween(random, 0, arena.width),
      y: randomBetween(random, 0, arena.height)
    };

    if (isFree(arena, point, radius) && occupied.every((other) => distance(point, other) >= radius * 3)) {
      return point;
    }
  }

  return null;
}
