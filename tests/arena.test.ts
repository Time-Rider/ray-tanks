import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createArena, findSpawn, isFree, type Arena } from "../src/arena.ts";
import { analyzeArena } from "../src/arena-connectivity.ts";
import { polygonDistance } from "../src/arena-collision.ts";
import { validateConfig } from "../src/config.ts";
import {
  circleInsidePolygon, distance, distanceToSegment, edges, nearestWall, pointInPolygon, type Vector
} from "../src/geometry.ts";
import { Game } from "../src/game.ts";
import { minimalEnclosingCircle, signedArea } from "../src/obstacle-shapes.ts";
import { isSimplePolygon, reflexCount, segmentGap } from "./shape-helpers.ts";

const config = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
// Obstacles keep a tank's width plus the clearance from each other and from the edge.
const gap = config.tank.radius * 2 + config.arena.clearance;

function seeded(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

const defaultArenas = new Map<number, Arena>();

// Several read-only checks inspect the same default maps, so each seed is generated once.
function defaultArena(seed: number): Arena {
  let arena = defaultArenas.get(seed);

  if (!arena) {
    arena = createArena(config, seeded(seed));
    defaultArenas.set(seed, arena);
  }

  return arena;
}

function makeArena(obstacles: Vector[][]): Arena {
  const boundary = [
    {
      x: 0,
      y: 0
    },
    {
      x: 300,
      y: 0
    },
    {
      x: 300,
      y: 200
    },
    {
      x: 0,
      y: 200
    }
  ];
  return {
    width: 300,
    height: 200,
    boundary,
    obstacles,
    walls: [
      boundary,
      ...obstacles
    ].flatMap(edges)
  };
}

test("seeded generation is reproducible and varies the boundary and obstacles", () => {
  const first = createArena(config, seeded(12));
  const same = createArena(config, seeded(12));
  const different = createArena(config, seeded(13));
  assert.deepEqual(first, same);
  assert.notDeepEqual(first.boundary, different.boundary);
  assert.notDeepEqual(first.obstacles, different.obstacles);
});

test("generated layouts keep obstacles inside the boundary and separated", () => {
  for (let seed = 0; seed < 30; seed++) {
    const arena = defaultArena(seed);
    assert.ok(arena.obstacles.length >= config.arena.obstacleMinCount);
    assert.ok(arena.obstacles.length <= config.arena.obstacleMaxCount);

    const regions = new Set(arena.obstacles.map((polygon) => {
      const x = polygon.reduce((sum, point) => sum + point.x, 0) / polygon.length;
      const y = polygon.reduce((sum, point) => sum + point.y, 0) / polygon.length;
      return `${x >= arena.width / 2},${y >= arena.height / 2}`;
    }));

    assert.ok(regions.size >= 3, `seed ${seed} clusters obstacles into fewer than three regions`);

    for (const [index, polygon] of arena.obstacles.entries()) {
      assert.ok(polygon.length >= config.arena.obstacleMinVertices);
      assert.ok(polygon.length <= config.arena.obstacleMaxVertices);
      assert.ok(isSimplePolygon(polygon), `seed ${seed} obstacle ${index} intersects itself`);
      assert.ok(signedArea(polygon) > 0, `seed ${seed} obstacle ${index} has the wrong winding`);

      for (const point of polygon) {
        assert.ok(circleInsidePolygon(point, gap - 1e-6, arena.boundary), `seed ${seed} obstacle ${index} is too close to the edge`);
      }

      for (const other of arena.obstacles.slice(index + 1)) {
        // Edge gaps also catch crossings that vertex distances miss, such as two overlapping bars.
        for (const edge of edges(polygon)) {
          for (const otherEdge of edges(other)) {
            assert.ok(segmentGap(edge, otherEdge) >= gap - 1e-6, `seed ${seed} obstacle ${index} is too close to another`);
          }
        }

        assert.equal(pointInPolygon(other[0], polygon), false);
        assert.equal(pointInPolygon(polygon[0], other), false);
      }
    }
  }
});

test("each arena draws its obstacle count and obstacle sizes from the configured ranges", () => {
  const counts = new Set<number>();
  const { obstacleMinCount, obstacleMaxCount, obstacleMinRadius, obstacleMaxRadius } = config.arena;

  for (let seed = 0; seed < 30; seed++) {
    const obstacles = defaultArena(seed).obstacles;
    assert.ok(obstacles.length >= obstacleMinCount && obstacles.length <= obstacleMaxCount);
    counts.add(obstacles.length);

    for (const polygon of obstacles) {
      // Every obstacle touches the circle of its randomly chosen radius.
      const { radius } = minimalEnclosingCircle(polygon);
      assert.ok(radius >= obstacleMinRadius - 1e-6 && radius <= obstacleMaxRadius + 1e-6);
    }
  }

  assert.ok(counts.size >= 5, `only ${counts.size} different obstacle counts in 30 arenas`);
});

test("crowded arenas keep fewer obstacles within the range instead of failing", () => {
  const crowded = {
    ...config,
    arena: {
      ...config.arena,
      width: 600,
      height: 400,
      obstacleMinCount: 1,
      obstacleMaxCount: 40,
      placementAttempts: 200
    }
  };
  const counts = [
    1,
    2,
    3
  ].map((seed) => createArena(crowded, seeded(seed)).obstacles.length);
  assert.ok(counts.every((count) => count >= 1 && count < 40), `counts ${counts.join(", ")}`);

  const impossible = {
    ...crowded,
    arena: {
      ...crowded.arena,
      obstacleMinCount: 30
    }
  };
  assert.throws(() => createArena(impossible, seeded(1)), /Could only place \d+ of \d+ obstacles/);
});

test("obstacles may sit closer than their enclosing circles allow but never within a tank's width", () => {
  let closePairs = 0;

  for (let seed = 0; seed < 30; seed++) {
    const obstacles = defaultArena(seed).obstacles;
    const circles = obstacles.map(minimalEnclosingCircle);

    for (let first = 0; first < obstacles.length; first++) {
      for (let second = first + 1; second < obstacles.length; second++) {
        // Spacing by enclosing circles would have rejected these pairs.
        if (distance(circles[first].center, circles[second].center) < circles[first].radius + circles[second].radius + gap) {
          closePairs++;
          assert.ok(polygonDistance(obstacles[first], obstacles[second]) >= gap - 1e-6);
        }
      }
    }
  }

  assert.ok(gap > config.tank.radius * 2);
  assert.ok(closePairs >= 30, `only ${closePairs} obstacle pairs sit closer than their circles allow`);
});

test("every default map mixes convex and concave obstacles of different sizes and corner counts", () => {
  for (let seed = 0; seed < 30; seed++) {
    const arena = defaultArena(seed);
    const concave = arena.obstacles.filter((polygon) => reflexCount(polygon) > 0).length;
    const vertexCounts = new Set(arena.obstacles.map((polygon) => polygon.length));
    const sizes = arena.obstacles.map((polygon) => minimalEnclosingCircle(polygon).radius);
    const outlines = new Set(arena.obstacles.map((polygon) => JSON.stringify(polygon)));

    assert.ok(concave >= 2, `seed ${seed} has ${concave} concave obstacles`);
    assert.ok(concave < arena.obstacles.length, `seed ${seed} has no convex obstacle`);
    assert.ok(vertexCounts.size >= 4, `seed ${seed} uses only ${vertexCounts.size} vertex counts`);
    assert.ok(Math.max(...sizes) / Math.min(...sizes) >= 1.4, `seed ${seed} obstacles are all about the same size`);
    assert.equal(outlines.size, arena.obstacles.length);
  }
});

test("generated spawn points are spaced and connected for every tank", () => {
  for (let seed = 30; seed < 60; seed++) {
    const arena = createArena(config, seeded(seed));
    const analysis = analyzeArena(arena, config.tank.radius, config.bots.count + 1, seeded(seed));
    assert.ok(analysis);
    assert.ok(analysis.reachableCells >= config.bots.count + 1);
    assert.equal(arena.spawnPoints?.length, config.bots.count + 1);
    const game = new Game(config, seeded(seed + 100), arena);

    for (const [index, tank] of game.tanks.entries()) {
      assert.ok(isFree(arena, tank.position, config.tank.radius));

      for (const other of game.tanks.slice(index + 1)) {
        assert.ok(distance(tank.position, other.position) >= config.tank.radius * 3);
      }
    }
  }
});

test("default arenas favor corridors and limit wide open space", () => {
  let free = 0;
  let corridors = 0;
  let open = 0;
  const radius = config.tank.radius;

  for (let seed = 0; seed < 12; seed++) {
    const arena = defaultArena(seed);

    for (let y = 20; y < arena.height; y += 40) {
      for (let x = 20; x < arena.width; x += 40) {
        const point = {
          x,
          y
        };

        if (!isFree(arena, point, radius)) {
          continue;
        }

        free++;

        if (arena.walls.every((wall) => distanceToSegment(point, wall) > radius * 4)) {
          open++;
        }

        for (let axis = 0; axis < 4; axis++) {
          const angle = axis * Math.PI / 4;
          const direction = {
            x: Math.cos(angle),
            y: Math.sin(angle)
          };
          const forward = nearestWall(point, direction, arena.walls);
          const backward = nearestWall(point, {
            x: -direction.x,
            y: -direction.y
          }, arena.walls);

          if (forward && backward && forward.distance + backward.distance <= radius * 12) {
            corridors++;
            break;
          }
        }
      }
    }
  }

  assert.ok(corridors / free >= 0.5, "most sampled positions should lie between nearby opposing walls");
  assert.ok(open / free <= 0.25, "only a minority of sampled positions should be far from all walls");
});

test("polygon distance catches crossings, containment, and touching", () => {
  const rectangle = (left: number, top: number, right: number, bottom: number): Vector[] => [
    {
      x: left,
      y: top
    },
    {
      x: right,
      y: top
    },
    {
      x: right,
      y: bottom
    },
    {
      x: left,
      y: bottom
    }
  ];
  // A plus sign: the bars cross, but no vertex of either lies inside the other.
  assert.equal(polygonDistance(rectangle(0, 40, 100, 60), rectangle(40, 0, 60, 100)), 0);
  assert.equal(polygonDistance(rectangle(0, 0, 100, 100), rectangle(40, 40, 60, 60)), 0);
  assert.equal(polygonDistance(rectangle(40, 40, 60, 60), rectangle(0, 0, 100, 100)), 0);
  assert.equal(polygonDistance(rectangle(0, 0, 10, 10), rectangle(10, 0, 20, 10)), 0);
  assert.equal(polygonDistance(rectangle(0, 0, 10, 10), rectangle(25, 0, 35, 10)), 15);
  assert.equal(polygonDistance(rectangle(0, 0, 10, 10), rectangle(13, 14, 20, 20)), 5);
});

test("disconnected sampled areas and inadequate spawn space are rejected", () => {
  const barrier = [
    {
      x: 140,
      y: 0
    },
    {
      x: 160,
      y: 0
    },
    {
      x: 160,
      y: 200
    },
    {
      x: 140,
      y: 200
    }
  ];
  assert.equal(analyzeArena(makeArena([barrier]), 10, 2, seeded(1)), null);
  assert.equal(analyzeArena(makeArena([]), 60, 13, seeded(1)), null);
});

test("zero-obstacle arenas still have safe spawn points", () => {
  const empty = {
    ...config,
    arena: {
      ...config.arena,
      obstacleMinCount: 0,
      obstacleMaxCount: 0,
      placementAttempts: 1
    }
  };
  const arena = createArena(empty, seeded(2));
  assert.equal(arena.obstacles.length, 0);
  assert.equal(arena.spawnPoints?.length, config.bots.count + 1);
});

test("impossible obstacle settings fail within the placement budget", () => {
  const impossible = {
    ...config,
    arena: {
      ...config.arena,
      width: 400,
      height: 300,
      obstacleMinCount: 1,
      obstacleMaxCount: 1,
      obstacleMinRadius: 300,
      obstacleMaxRadius: 300,
      placementAttempts: 5
    }
  };
  assert.throws(() => createArena(impossible, seeded(3)), /Could only place 0 of 1 obstacles/);
});

test("a single available placement attempt can still produce one obstacle", () => {
  const single = {
    ...config,
    arena: {
      ...config.arena,
      obstacleMinCount: 1,
      obstacleMaxCount: 1,
      placementAttempts: 1
    }
  };
  let successful = 0;

  for (let seed = 0; seed < 20; seed++) {
    try {
      assert.equal(createArena(single, seeded(seed)).obstacles.length, 1);
      successful++;
    } catch (problem) {
      assert.match(String(problem), /Could only place 0 of 1 obstacles/);
    }
  }

  assert.ok(successful > 0);
});

test("spawn anchors are copied and occupied anchors fall back to another safe location", () => {
  const arena = makeArena([]);
  arena.spawnPoints = [{
    x: 50,
    y: 50
  }];
  const spawn = findSpawn(arena, 10, [], () => 0);
  assert.deepEqual(spawn, {
    x: 50,
    y: 50
  });
  assert.notEqual(spawn, arena.spawnPoints[0]);
  const fallback = findSpawn(arena, 10, [{
    x: 50,
    y: 50
  }], () => 0.5, 1);
  assert.deepEqual(fallback, {
    x: 150,
    y: 100
  });
  assert.equal(findSpawn(arena, 10, [{
    x: 50,
    y: 50
  }], () => 0, 1), null);
});
