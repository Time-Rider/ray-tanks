import { randomBetween } from "../../arena.ts";
import { findBotShot } from "../../bot-aim.ts";
import { distance, type Vector } from "../../geometry.ts";
import { angleDifference, headingTo, turnToward } from "../controls.ts";
import type { BotContext, BotControls, Brain, BrainModule } from "../types.ts";
import { classicSkill, DECISION_SECONDS } from "./classic-skill.ts";

/** How long a bot keeps turning toward a planned shot before giving up on it. */
const AIM_TIMEOUT = 1.5;
/** Heading error small enough to fire a planned shot. */
const AIM_TOLERANCE = 0.01;

/**
 * The original "tactical" bot: it chases the nearest opponent along an A* route and, at each
 * decision, either fires a calculated direct or single-bounce shot or fires straight ahead.
 */
class PursuitBrain implements Brain {
  private decisionIn = 0;
  private aiming = false;
  private path: Vector[] = [];
  private drive = 1;
  private turn = 0;
  private shot: { angle: number; until: number } | null = null;

  update(context: BotContext): BotControls {
    const { self, dt, random, config } = context;
    const radius = config.tank.radius;
    this.decisionIn -= dt;
    const decisionDue = this.decisionIn <= 0;
    let fire = false;

    if (!self.moved && this.path.length) {
      this.decisionIn = Math.min(this.decisionIn, 0.1);
    }

    if (decisionDue) {
      const { aimChance, aimError } = classicSkill(context.level);
      this.decisionIn = randomBetween(random, ...DECISION_SECONDS);
      this.aiming = random() < aimChance;
      const target = context.enemies.reduce<typeof context.enemies[number] | null>((nearest, candidate) =>
        !nearest || distance(self.position, candidate.position) < distance(self.position, nearest.position)
          ? candidate : nearest, null);
      const path = target ? context.services.route(self.position, target.position, false) : null;
      this.path = path ?? [];

      if (!path) {
        this.drive = -1;
        this.turn = random() < 0.5 ? -1 : 1;
      }

      if (self.cooldown <= 0) {
        if (this.aiming) {
          const targets = context.enemies.filter((enemy) => enemy.visible && !enemy.protected)
            .map((enemy) => ({ id: enemy.id, position: enemy.position, radius }));
          const plan = findBotShot(self.position, self.id, targets, context.arena.walls, config.laser.maxBounces);

          if (plan) {
            this.shot = {
              angle: Math.atan2(plan.direction.y, plan.direction.x) + randomBetween(random, -aimError, aimError),
              until: context.time + AIM_TIMEOUT
            };
          }
        } else {
          fire = true;
        }
      }
    }

    if (this.shot) {
      // Turn on the spot toward the planned shot, then fire.
      if (context.time > this.shot.until) {
        this.shot = null;
      } else {
        const aligned = Math.abs(angleDifference(self.angle, this.shot.angle)) < AIM_TOLERANCE;
        const turn = turnToward(self.angle, this.shot.angle, config.tank.turnSpeed, dt);

        if (aligned && self.cooldown <= 0) {
          this.shot = null;
          return { drive: 0, turn: 0, fire: true };
        }

        return { drive: 0, turn, fire };
      }
    }

    while (this.path.length > 1 && distance(self.position, this.path[0]) < Math.max(4, radius * 0.4)) {
      this.path.shift();
    }

    const waypoint = this.path[0];

    if (!waypoint) {
      return { drive: this.drive, turn: this.turn, fire };
    }

    if (this.path.length === 1 && distance(self.position, waypoint) < radius * 2.2) {
      return { drive: 0, turn: 0, fire };
    }

    const heading = headingTo(self.position, waypoint);
    const turn = turnToward(self.angle, heading, config.tank.turnSpeed, dt);
    const drive = Math.abs(angleDifference(self.angle, heading)) < 0.6 ? 1 : 0;
    return { drive, turn, fire };
  }

  reset(): void {
    this.decisionIn = 0;
    this.path = [];
    this.shot = null;
  }
}

export const pursuit: BrainModule = {
  id: "pursuit",
  name: "A* pursuit",
  description: "Chases the nearest opponent along an A* route and fires direct or single-bounce shots.",
  usesPersonality: false,
  create: () => new PursuitBrain()
};
