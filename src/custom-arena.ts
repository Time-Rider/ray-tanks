import type { Arena, Random } from "./arena.ts";
import type { GameConfig } from "./config.ts";
import { edges, type Vector } from "./geometry.ts";
import { analyzePlayability, playabilityProblem } from "./map-playability.ts";
import { MEDIUM_CORNER_CUTS, type CornerCuts } from "./arena-boundary.ts";
import { MAP_HEIGHT, MAP_WIDTH, mapBoundary, type Polygon } from "./map-polygons.ts";

export interface CustomMap {
  name: string;
  polygons: readonly Polygon[];
  /** The map's wall; medium cuts if it has none. */
  cuts?: CornerCuts;
}

/** Spawn points are at least this many tank radii apart, as in generated arenas. */
const SPAWN_SPACING = 3;
/** Farthest-point sampling is greedy, so a bad first pick can miss a layout that fits; retry from other starts. */
const SPAWN_ATTEMPTS = 8;

/**
 * Picks `count` positions (x, y pairs in `positions`) at least `gap` apart: each is the position farthest
 * from those already chosen. Returns null if no attempt fits them all.
 */
function chooseSpawns(positions: Float64Array, count: number, gap: number, random: Random): Vector[] | null {
  const total = positions.length / 2;

  for (let attempt = 0; attempt < SPAWN_ATTEMPTS && total > 0; attempt++) {
    const nearest = new Float64Array(total).fill(Infinity);
    const spawns: Vector[] = [];
    let next = Math.min(total - 1, Math.floor(random() * total));

    while (spawns.length < count) {
      const spawn = { x: positions[next * 2], y: positions[next * 2 + 1] };
      spawns.push(spawn);
      let farthestDistance = -1;

      for (let index = 0; index < total; index++) {
        nearest[index] = Math.min(nearest[index],
          Math.hypot(positions[index * 2] - spawn.x, positions[index * 2 + 1] - spawn.y));

        if (nearest[index] > farthestDistance) {
          farthestDistance = nearest[index];
          next = index;
        }
      }

      if (spawns.length < count && farthestDistance < gap) {
        break;
      }
    }

    if (spawns.length === count) {
      return spawns;
    }
  }

  return null;
}

/**
 * Builds a game arena from a map made in the editor: the cut-corner wall from the map's own corner cuts (as shown
 * in the editor) is the outer wall and the map's polygons are the obstacles. The map is checked with the current settings (tank size can differ from the
 * defaults it was saved with) and one spread-out spawn point is chosen per tank.
 */
export function createCustomArena(map: CustomMap, config: GameConfig, random: Random = Math.random): Arena {
  const radius = config.tank.radius;
  const boundary = mapBoundary(map.cuts ?? MEDIUM_CORNER_CUTS);
  const report = analyzePlayability(map.polygons, radius, undefined, boundary);
  const problem = playabilityProblem(report);

  if (report.outside.length > 0) {
    throw new Error(`Map "${map.name}" cannot be played: ${problem} Fix it in the map editor.`);
  }

  if (problem) {
    throw new Error(`Map "${map.name}" is not playable with the current settings. ${problem} ` +
      "Fix it in the map editor, or use a smaller tank radius in Settings.");
  }

  const count = config.bots.count + 1;
  const spawnPoints = chooseSpawns(report.mainArea, count, radius * SPAWN_SPACING, random);

  if (!spawnPoints) {
    throw new Error(`Map "${map.name}" does not have room for ${count} tanks with the current settings. ` +
      "Reduce the bot count or tank radius in Settings.");
  }

  const obstacles = map.polygons.map((polygon) => polygon.map((point) => ({ x: point.x, y: point.y })));
  return {
    boundary,
    obstacles,
    walls: [boundary, ...obstacles].flatMap(edges),
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    spawnPoints
  };
}
