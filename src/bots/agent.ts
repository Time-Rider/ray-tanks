import type { Random } from "../arena.ts";
import type { GameConfig } from "../config.ts";
import { byLevel } from "./level.ts";
import { Perception, type ShotEvent, type TankState, type VisionRules } from "./perception.ts";
import { brainModule } from "./registry.ts";
import type { BotServices } from "./services/index.ts";
import {
  IDLE, type BotControls, type BotProfile, type Brain, type BrainState, type KnownTank, type SelfState
} from "./types.ts";

/** The world as the game shows it to a bot agent; the agent filters it through its eyes. */
export interface BotWorld {
  time: number;
  config: GameConfig;
  tanks: readonly TankState[];
  shots: readonly ShotEvent[];
  services: BotServices;
}

/**
 * One computer-controlled tank: its profile, eyes and memory, and the algorithm ("brain") that
 * turns what it knows into gamepad input.
 */
export class BotAgent {
  private readonly brain: Brain;
  private readonly perception: Perception;
  private known: KnownTank[] = [];
  readonly tankId: number;
  readonly profile: Readonly<BotProfile>;
  private readonly random: Random;
  private readonly memorySeconds: number | undefined;

  constructor(
    tankId: number, profile: Readonly<BotProfile>, random: Random, vision: VisionRules, memorySeconds?: number
  ) {
    this.tankId = tankId;
    this.profile = profile;
    this.random = random;
    this.memorySeconds = memorySeconds;
    this.brain = brainModule(profile.algorithm).create();
    this.perception = new Perception(tankId, vision);
  }

  /** Records what the bot can see. Call every step, even while its tank is destroyed. */
  observe(world: BotWorld, position: SelfState["position"], level: number): void {
    // Stronger bots remember unseen opponents for longer (this only matters with limited vision).
    const memorySeconds = this.memorySeconds ?? byLevel(level, [3, 8, 20]);
    this.known = this.perception.update(position, world.tanks, world.shots, world.time,
      world.config.laser.cooldownSeconds, memorySeconds);
  }

  /** Gamepad input for this step. `level` is the effective level (adaptive difficulty may lower it). */
  act(world: BotWorld, self: SelfState, level: number, dt: number): BotControls {
    const controls = this.brain.update({
      time: world.time,
      dt,
      level,
      profile: this.profile,
      self,
      enemies: this.known,
      config: world.config,
      arena: world.services.arena,
      services: world.services,
      random: this.random
    });

    if (!Number.isFinite(controls.drive) || !Number.isFinite(controls.turn)) {
      return IDLE;
    }

    return {
      drive: Math.max(-1, Math.min(1, controls.drive)),
      turn: Math.max(-1, Math.min(1, controls.turn)),
      fire: controls.fire
    };
  }

  respawned(): void {
    this.brain.reset?.();
  }

  describe(): BrainState | null {
    return this.brain.describe?.() ?? null;
  }
}
