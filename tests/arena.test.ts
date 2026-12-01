import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createArena, findSpawn, isFree, type Arena } from "../src/arena.ts";
import { analyzeArena } from "../src/arena-connectivity.ts";
import { validateConfig } from "../src/config.ts";
import {
  circleInsidePolygon, cross, distance, distanceToSegment, edges, nearestWall, subtract, type Vector
} from "../src/geometry.ts";
import { Game } from "../src/game.ts";

const config = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));

function seeded(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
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
    const arena = createArena(config, seeded(seed));
    assert.equal(arena.obstacles.length, config.arena.obstacleCount);

    const regions = new Set(arena.obstacles.map((polygon) => {
      const x = polygon.reduce((sum, point) => sum + point.x, 0) / polygon.length;
      const y = polygon.reduce((sum, point) => sum + point.y, 0) / polygon.length;
      return `${x >= arena.width / 2},${y >= arena.height / 2}`;
    }));

    assert.ok(regions.size >= 3, `seed ${seed} clusters obstacles into fewer than three regions`);

    for (const [index, polygon] of arena.obstacles.entries()) {
      assert.ok(polygon.length >= config.arena.obstacleMinVertices);
      assert.ok(polygon.length <= config.arena.obstacleMaxVertices);

      for (let vertex = 0; vertex < polygon.length; vertex++) {
        const point = polygon[vertex];
        const next = polygon[(vertex + 1) % polygon.length];
        const after = polygon[(vertex + 2) % polygon.length];
        assert.ok(circleInsidePolygon(point, config.arena.clearance, arena.boundary));
        assert.ok(cross(subtract(next, point), subtract(after, next)) > 0);

        for (const other of arena.obstacles.slice(index + 1)) {
          for (const edge of edges(other)) {
            assert.ok(distanceToSegment(point, edge) >= config.arena.clearance * 2 - 1e-6);
          }
        }
      }
    }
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
    const arena = createArena(config, seeded(seed));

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
      obstacleCount: 0,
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
      obstacleCount: 1,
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
      obstacleCount: 1,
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
