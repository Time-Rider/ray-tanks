import { MIN_LEVEL } from "./level.ts";

/** Seconds of recent play that adaptive difficulty judges the player by. */
export const ADAPTIVE_WINDOW = 60;
/** Seconds between adjustments. */
export const ADAPTIVE_INTERVAL = 12;

/**
 * Adaptive difficulty: lowers bot levels while the player is losing badly, and restores them
 * step by step as the player recovers. It never raises bots above their chosen level.
 * Every `ADAPTIVE_INTERVAL` seconds it looks at the player's kills and deaths in the last
 * `ADAPTIVE_WINDOW` seconds: at least 3 deaths with fewer than half as many kills lowers the
 * bots by one level; at least 2 kills and no more deaths than kills raises them by one.
 */
export class AdaptiveDifficulty {
  /** Levels currently taken off every bot's chosen level. */
  reduction = 0;
  readonly playerId: number;
  private readonly highestLevel: number;
  private readonly events: { time: number; kill: boolean }[] = [];
  private nextCheck = ADAPTIVE_INTERVAL;

  /**
   * @param highestLevel The highest level chosen for any bot; the reduction never exceeds what
   *   it takes to bring that bot down to level 1, so recovery never has to climb back from below it.
   */
  constructor(playerId: number, highestLevel: number) {
    this.playerId = playerId;
    this.highestLevel = highestLevel;
  }

  /** Records a destroyed tank; only events involving the player count. */
  record(time: number, shooterId: number, victimId: number): void {
    if (shooterId === this.playerId || victimId === this.playerId) {
      this.events.push({ time, kill: shooterId === this.playerId });
    }
  }

  update(time: number): void {
    while (this.events.length && this.events[0].time < time - ADAPTIVE_WINDOW) {
      this.events.shift();
    }

    if (time < this.nextCheck) {
      return;
    }

    this.nextCheck = time + ADAPTIVE_INTERVAL;
    const kills = this.events.filter((event) => event.kill).length;
    const deaths = this.events.length - kills;

    if (deaths >= 3 && kills < deaths / 2) {
      this.reduction = Math.min(this.reduction + 1, Math.max(0, this.highestLevel - MIN_LEVEL));
    } else if (kills >= 2 && kills >= deaths && this.reduction > 0) {
      this.reduction--;
    }
  }

  /** The level a bot plays at, given the level chosen for it. */
  level(chosen: number): number {
    return Math.max(MIN_LEVEL, chosen - this.reduction);
  }
}
