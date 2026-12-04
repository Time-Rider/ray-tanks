import { randomBetween } from "../../../arena.ts";
import { distance, type Vector } from "../../../geometry.ts";
import { angleDifference, headingTo, turnToward } from "../../controls.ts";
import { hitChance, type ShotPlan } from "../../services/index.ts";
import type { BotContext, BotControls, Brain, BrainState, KnownTank } from "../../types.ts";
import { choose } from "./choose.ts";
import { candidateSpots, dwellSeconds, spotJudge } from "./positions.ts";
import { utilitySkill, type UtilitySkill } from "./skill.ts";

/** Seconds before the gun is ready when the bot starts lining up a shot. */
const LINE_UP_SECONDS = 0.35;
/** Heading error small enough to fire. */
const AIM_TOLERANCE = 0.004;
/** Seconds a planned shot stays valid without being confirmed by a new decision. */
const AIM_TIMEOUT = 1.2;
/** Seconds without moving, while trying to, before the bot backs out. */
const STUCK_SECONDS = 0.4;
const UNSTICK_SECONDS = 0.45;
/** Distance at which a waypoint counts as reached. */
const WAYPOINT_REACHED = 8;

interface Attack {
  targetId: number;
  /** Heading to fire at, including the bot's aiming error. */
  angle: number;
  until: number;
}

interface Goal {
  point: Vector;
  route: Vector[];
}

/**
 * Utility AI: at every decision the bot scores its options and takes the best one (weaker
 * levels are sloppier). It picks a target, fires when it has a shot that is likely enough to
 * hit, and otherwise moves to the best-scoring position, weighing attack chances against the
 * danger from opponents whose guns will be ready. Between decisions it carries out the plan.
 */
export class UtilityBrain implements Brain {
  private nextThink = 0;
  private targetId: number | null = null;
  /** Where, within its aiming error, this bot's next shot will land (-1 to 1). */
  private aimOffset = 0;
  private attack: Attack | null = null;
  private goal: Goal | null = null;
  private facing: number | null = null;
  private stuckFor = 0;
  private unstickUntil = -1;
  private unstickTurn = 1;
  private lastDrive = 0;
  private activity = "thinking";
  /** When the bot's heading last came into line with its planned shot. */
  private alignedAt: number | null = null;
  /** When the bot last reached its goal, for the Activity setting's dwell time. */
  private arrivedAt = -Infinity;

  update(context: BotContext): BotControls {
    const { self, time, dt } = context;

    if (time < this.unstickUntil) {
      this.activity = "backing out";
      return this.remember({ drive: -1, turn: this.unstickTurn, fire: false });
    }

    this.stuckFor = this.lastDrive !== 0 && !self.moved ? this.stuckFor + dt : 0;

    if (this.stuckFor > STUCK_SECONDS) {
      // Blocked by a wall corner or another tank: back out while turning, then rethink.
      this.stuckFor = 0;
      this.unstickUntil = time + UNSTICK_SECONDS;
      this.unstickTurn = context.random() < 0.5 ? -1 : 1;
      this.goal = null;
      this.nextThink = this.unstickUntil;
      return this.remember({ drive: -1, turn: this.unstickTurn, fire: false });
    }

    const skill = utilitySkill(context.level, context.config.laser.maxBounces);

    if (time >= this.nextThink) {
      this.think(context, skill);
      this.nextThink = time + skill.thinkSeconds * randomBetween(context.random, 0.8, 1.2);
    }

    return this.remember(this.execute(context, skill));
  }

  describe(): BrainState {
    return { activity: this.activity, targetId: this.targetId, goal: this.goal?.point ?? null };
  }

  reset(): void {
    this.nextThink = 0;
    this.arrivedAt = -Infinity;
    this.targetId = null;
    this.attack = null;
    this.goal = null;
    this.facing = null;
    this.stuckFor = 0;
    this.unstickUntil = -1;
  }

  private remember(controls: BotControls): BotControls {
    this.lastDrive = controls.drive;
    return controls;
  }

  private think(context: BotContext, skill: UtilitySkill): void {
    const { self, enemies, random } = context;
    const target = this.chooseTarget(context, skill);
    this.facing = target ? headingTo(self.position, target.position) : null;
    const wantsShot = self.cooldown <= LINE_UP_SECONDS || (skill.preAims && self.cooldown <= 1.2);
    const shot = enemies.length && wantsShot ? this.chooseShot(context, skill, target) : null;

    if (shot && self.cooldown <= LINE_UP_SECONDS) {
      this.attack = {
        targetId: shot.targetId,
        angle: shot.angle + this.aimOffset * skill.aimError,
        until: context.time + AIM_TIMEOUT
      };
      return;
    }

    this.attack = null;

    if (shot) {
      // Reloading: face the coming shot so it can be fired sooner.
      this.facing = shot.angle;
    }

    this.chooseGoal(context, skill, target, random);
  }

  private chooseTarget(context: BotContext, skill: UtilitySkill): KnownTank | null {
    const { self, enemies, random } = context;
    const target = choose(enemies, (enemy) =>
      1 / (1 + distance(self.position, enemy.position) / 350) +
      (enemy.visible ? 0.25 : 0) -
      (enemy.protected ? 0.6 : 0) +
      skill.timing * (enemy.readyIn > 1 ? 0.25 : 0) +
      (enemy.id === this.targetId ? 0.15 : 0),
    skill.sloppiness, random);

    if (target?.id !== this.targetId) {
      this.aimOffset = randomBetween(random, -1, 1);
    }

    this.targetId = target?.id ?? null;
    return target;
  }

  private chooseShot(context: BotContext, skill: UtilitySkill, target: KnownTank | null): ShotPlan | null {
    const { self, enemies, config, services, random } = context;
    const known = new Map(enemies.map((enemy) => [enemy.id, enemy]));
    const targets = enemies.filter((enemy) => !enemy.protected)
      .map((enemy) => ({ id: enemy.id, position: enemy.position, radius: config.tank.radius }));
    const worthIt = (plan: ShotPlan) => {
      const enemy = known.get(plan.targetId);
      return enemy !== undefined && this.shotChance(plan, enemy, skill, context.time) >= skill.minHitChance;
    };
    const plans = services.shots(self.position, self.id, targets, skill.plannedBounces).filter(worthIt);

    if (!plans.length && skill.plannedBounces >= 2) {
      // Only search for costlier bank shots when no simple shot is good enough.
      plans.push(...(services.bankShots(self.position, self.id, targets, skill.plannedBounces) ?? []).filter(worthIt));
    }

    return choose(plans, (plan) => {
      const enemy = known.get(plan.targetId) as KnownTank;
      const turnTime = Math.abs(angleDifference(self.angle, plan.angle)) / config.tank.turnSpeed;
      return this.shotChance(plan, enemy, skill, context.time) -
        0.25 * turnTime +
        skill.timing * (enemy.readyIn > turnTime + 0.3 ? 0.15 : 0) +
        (plan.targetId === target?.id ? 0.1 : 0);
    }, skill.sloppiness, random);
  }

  /** Chance to hit, lower for opponents that are only remembered (they may have moved). */
  private shotChance(plan: ShotPlan, enemy: KnownTank, skill: UtilitySkill, time: number): number {
    const freshness = enemy.visible ? 1 : Math.max(0, 0.6 - (time - enemy.seenAt) * 0.2);
    return hitChance(plan, skill.aimError) * freshness;
  }

  private chooseGoal(context: BotContext, skill: UtilitySkill, target: KnownTank | null, random: () => number): void {
    const { self, services } = context;

    if (!context.enemies.length) {
      // Nobody in sight or memory: search by roaming to random places.
      if (!this.goal || !this.goal.route.length) {
        this.goal = this.wander(context);
      }

      return;
    }

    const travelling = this.goal?.route.length ? this.goal.point : null;
    const settled = !travelling && context.time - this.arrivedAt < dwellSeconds(context.profile.activity);
    const judge = spotJudge(context, skill, target, travelling, settled);
    const spots = candidateSpots(context, skill, target, travelling);

    for (let attempt = 0; attempt < 3 && spots.length; attempt++) {
      const spot = choose(spots, (candidate) => judge.score(candidate), skill.sloppiness, random) as Vector;

      if (distance(spot, self.position) < context.config.tank.radius) {
        if (travelling) {
          this.arrivedAt = context.time;
        }

        this.goal = { point: spot, route: [] };
        return;
      }

      const route = services.route(self.position, spot);

      if (route) {
        this.goal = { point: spot, route };
        return;
      }

      spots.splice(spots.indexOf(spot), 1);
    }
  }

  private wander(context: BotContext): Goal | null {
    const { arena, services, random, self } = context;

    for (let attempt = 0; attempt < 8; attempt++) {
      const point = { x: random() * arena.width, y: random() * arena.height };
      const route = services.route(self.position, point);

      if (route) {
        return { point, route };
      }
    }

    return null;
  }

  private execute(context: BotContext, skill: UtilitySkill): BotControls {
    const { self, time, dt, config } = context;
    const turnSpeed = config.tank.turnSpeed;

    if (this.attack && time > this.attack.until) {
      this.attack = null;
    }

    if (this.attack) {
      const aligned = Math.abs(angleDifference(self.angle, this.attack.angle)) < AIM_TOLERANCE;
      this.activity = "aiming";
      this.alignedAt = aligned ? this.alignedAt ?? time : null;

      if (aligned && self.cooldown <= 0 && time - (this.alignedAt ?? time) >= skill.fireDelay) {
        // Fired: pick a new aim point for the next shot and reconsider the position at once.
        this.attack = null;
        this.alignedAt = null;
        this.aimOffset = randomBetween(context.random, -1, 1);
        this.nextThink = time;
        return { drive: 0, turn: 0, fire: true };
      }

      return { drive: 0, turn: turnToward(self.angle, this.attack.angle, turnSpeed, dt), fire: false };
    }

    const route = this.goal?.route;

    while (route?.length && distance(self.position, route[0]) < WAYPOINT_REACHED) {
      route.shift();

      if (!route.length) {
        this.arrivedAt = time;
      }
    }

    if (route?.length) {
      this.activity = "moving";
      return this.drive(context, route[0]);
    }

    this.activity = this.facing === null ? "waiting" : "watching";

    return {
      drive: 0,
      turn: this.facing === null ? 0 : turnToward(self.angle, this.facing, turnSpeed, dt),
      fire: false
    };
  }

  /** Drives toward a waypoint, reversing to short ones behind the tank instead of turning around. */
  private drive(context: BotContext, waypoint: Vector): BotControls {
    const { self, dt, config } = context;
    const heading = headingTo(self.position, waypoint);
    const ahead = angleDifference(self.angle, heading);
    const reverse = Math.abs(ahead) > 2.2 && distance(self.position, waypoint) < config.tank.radius * 5;
    const facing = reverse ? heading + Math.PI : heading;
    const off = Math.abs(angleDifference(self.angle, facing));
    const speed = off < 0.5 ? 1 : off < 1.2 ? 0.35 : 0;
    return {
      drive: reverse ? -speed : speed,
      turn: turnToward(self.angle, facing, config.tank.turnSpeed, dt),
      fire: false
    };
  }
}
