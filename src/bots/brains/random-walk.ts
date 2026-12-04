import { randomBetween } from "../../arena.ts";
import { headingTo, turnToward } from "../controls.ts";
import type { BotContext, BotControls, Brain, BrainModule } from "../types.ts";
import { classicSkill, randomWalkDecisionSeconds } from "./classic-skill.ts";

/**
 * The original bot: at random intervals it picks a random drive and turn, and sometimes turns
 * toward a random opponent. It fires whenever its gun is ready, wherever it points.
 */
class RandomWalkBrain implements Brain {
  private decisionIn = 0;
  private drive = 1;
  private turn = 0;
  private aim: number | null = null;

  update(context: BotContext): BotControls {
    const { self, dt, random } = context;
    const turnSpeed = context.config.tank.turnSpeed;
    this.decisionIn -= dt;

    if (!self.moved) {
      // Blocked: back away while turning, and decide again soon.
      this.turn = random() < 0.5 ? -1 : 1;
      this.drive = -1;
      this.aim = null;
      this.decisionIn = Math.min(this.decisionIn, 0.6);
    }

    if (this.decisionIn <= 0) {
      const { aimChance, aimError } = classicSkill(context.level);
      this.decisionIn = randomBetween(random, ...randomWalkDecisionSeconds(context.level));
      this.drive = random() < 0.18 ? -1 : 1;
      this.turn = randomBetween(random, -1, 1);
      this.aim = null;
      const targets = context.enemies.filter((enemy) => enemy.visible && !enemy.protected);

      if (targets.length && random() < aimChance) {
        const target = targets[Math.floor(random() * targets.length)];
        this.aim = headingTo(self.position, target.position) + randomBetween(random, -aimError, aimError);
      }
    }

    const turn = this.aim === null ? this.turn : turnToward(self.angle, this.aim, turnSpeed, dt);
    return { drive: this.drive, turn, fire: true };
  }

  reset(): void {
    this.decisionIn = 0;
    this.aim = null;
  }
}

export const randomWalk: BrainModule = {
  id: "random-walk",
  name: "Random walk",
  description: "Wanders at random, sometimes turns toward an opponent, and fires whenever it can.",
  usesPersonality: false,
  create: () => new RandomWalkBrain()
};
