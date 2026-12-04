import { isFree } from "../../../arena-collision.ts";
import { distance, type Vector } from "../../../geometry.ts";
import { traceLaser } from "../../../laser.ts";
import { exposureAt, UNREACHABLE, type ExposureMap } from "../../services/index.ts";
import type { BotContext, KnownTank } from "../../types.ts";
import type { UtilitySkill } from "./skill.ts";

/** How good it is to be able to hit the target from a spot, by bounces needed. */
const ATTACK_VALUE = [1, 0.75, 0.5, 0.35];
/** How bad it is to be hittable at a spot, by bounces an opponent needs. */
const DANGER_VALUE = [1, 0.6, 0.35, 0.2];
/** Opponents considered when judging danger. */
const THREATS = 3;
/** How much a spot at the preferred distance from the target is worth, whatever else is going on. */
const RANGE_WEIGHT = 1;

/** Preferred distance to the target for a Distance setting between 0 (close) and 1 (far). */
export function preferredRange(distanceSetting: number, tankRadius: number): number {
  return tankRadius * (5 + 19 * distanceSetting);
}

/**
 * Places the bot could go: where it is, rings around it, a ring around its target at the
 * preferred distance, and its current goal.
 */
export function candidateSpots(context: BotContext, skill: UtilitySkill, target: KnownTank | null, goal: Vector | null): Vector[] {
  const { self, arena, config } = context;
  const radius = config.tank.radius;
  const spots: Vector[] = [{ ...self.position }];
  const turn = context.random() * Math.PI * 2;
  const rings: [Vector, number][] = [[self.position, radius * 3], [self.position, radius * 6], [self.position, radius * 10]];

  if (target) {
    rings.push([target.position, preferredRange(context.profile.distance, radius)]);
  }

  const perRing = Math.max(4, Math.round(skill.candidates / rings.length));

  for (const [centre, distanceFromCentre] of rings) {
    for (let index = 0; index < perRing; index++) {
      const angle = turn + index / perRing * Math.PI * 2;
      spots.push({
        x: centre.x + Math.cos(angle) * distanceFromCentre,
        y: centre.y + Math.sin(angle) * distanceFromCentre
      });
    }
  }

  if (goal) {
    spots.push(goal);
  }

  return spots.filter((spot) => isFree(arena, spot, radius));
}

export interface SpotJudge {
  score(spot: Vector): number;
}

/**
 * Scores spots for the Utility AI. Attack: can the bot hit its target from there, and at its
 * preferred distance? Danger: can opponents whose guns will be ready hit it there? Travel time
 * and personality (holding versus moving) adjust the result.
 */
/** Seconds a bot stays at a spot it reached before it gets restless, by Activity (0 to 1). */
export function dwellSeconds(activity: number): number {
  return 8 - 7.5 * activity;
}

/**
 * @param travelling The spot the bot is on its way to, if any; sticking to it avoids dithering.
 * @param settled Whether the bot is still within its dwell time at its current spot.
 */
export function spotJudge(
  context: BotContext, skill: UtilitySkill, target: KnownTank | null, travelling: Vector | null, settled: boolean
): SpotJudge {
  const { self, config, services } = context;
  const radius = config.tank.radius;
  const speed = config.tank.speed;
  const activity = context.profile.activity;
  const range = preferredRange(context.profile.distance, radius);
  // How far from the preferred distance still feels close enough.
  const rangeTolerance = radius * 6 + range * 0.4;
  const reloading = self.cooldown > 0.8;
  const targetMap = target && skill.readsLinesOfFire ? services.exposure(target.position) : null;
  const threats: { enemy: KnownTank; map: ExposureMap }[] = [];

  if (skill.readsLinesOfFire && skill.caution > 0) {
    const nearest = [...context.enemies]
      .sort((a, b) => distance(a.position, self.position) - distance(b.position, self.position))
      .slice(0, THREATS);

    for (const enemy of nearest) {
      const map = services.exposure(enemy.position);

      if (map) {
        threats.push({ enemy, map });
      }
    }
  }

  const attack = (spot: Vector): number => {
    if (!target) {
      return 0;
    }

    if (targetMap) {
      const bounces = exposureAt(targetMap, spot);
      return bounces <= skill.plannedBounces ? ATTACK_VALUE[bounces] ?? 0 : 0;
    }

    // Without lines of fire, only a clear straight line counts.
    const trace = traceLaser(spot, { x: target.position.x - spot.x, y: target.position.y - spot.y },
      context.arena.walls, [{ id: target.id, position: target.position, radius }], self.id, 0);
    return trace.hitId === target.id ? 1 : 0;
  };

  return {
    score(spot: Vector): number {
      const away = distance(self.position, spot);
      const eta = away / speed;
      let danger = 0;

      if (self.protection <= eta + 0.5) {
        for (const { enemy, map } of threats) {
          const bounces = exposureAt(map, spot);

          if (bounces === UNREACHABLE || bounces > config.laser.maxBounces) {
            continue;
          }

          const ready = enemy.readyIn <= eta + 0.6 ? 1 : 1 - skill.timing;
          danger += (DANGER_VALUE[bounces] ?? 0) * ready * (enemy.visible ? 1 : 0.6);
        }
      }

      const fit = target ? Math.exp(-(((distance(spot, target.position) - range) / rangeTolerance) ** 2)) : 0;
      const attackWeight = reloading ? 0.35 : 1;
      const dangerWeight = skill.caution * (reloading ? 1.4 : 0.8);
      // Distance: keep to the preferred range from the target whatever the gun is doing.
      // Activity: stay put while settled, then grow restless; active bots also like new places.
      const personality = RANGE_WEIGHT * fit + (away < radius
        ? (settled ? 0.3 : -0.3 * activity)
        : activity * 0.15 * Math.min(1, away / (radius * 6)));
      const commitment = travelling && distance(spot, travelling) < radius * 1.5 ? 0.15 : 0;
      return attackWeight * attack(spot) * (0.45 + 0.55 * fit) - dangerWeight * danger + personality + commitment - 0.12 * eta;
    }
  };
}
