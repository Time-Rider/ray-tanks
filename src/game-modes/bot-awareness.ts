import type { Tank } from "../game.ts";
import { distance, type Vector } from "../geometry.ts";
import type { Perception } from "./perception.ts";

/**
 * A bot notices a tank only where it is (almost) fully visible to it. In Fog of War that is within the clear
 * vision radius, or on the clear strip of a beam path at the moment the beam is fired, not in the fade around them.
 */
export const NOTICE_VISIBILITY = 0.99;
/** A bot that comes this many tank radii from where it last saw a tank, without seeing it, forgets it. */
export const SEARCH_RADII = 3;

/** Where a bot last saw another tank. */
export interface Sighting {
  id: number;
  position: Vector;
  /** Game time of the sighting. */
  seenAt: number;
  /** Whether the tank was noticed at the latest observation, so `position` is current. */
  visible: boolean;
}

/**
 * What one bot knows of the other tanks: those it notices now, and where it last saw the others.
 * It forgets a tank after `memorySeconds`, when the tank is destroyed, or when it reaches the spot
 * where it last saw the tank without finding it there.
 */
export class BotAwareness {
  private readonly bot: Tank;
  private readonly perception: Perception;
  private readonly memorySeconds: number;
  private readonly searchDistance: number;
  private readonly sightings = new Map<number, Sighting>();

  constructor(bot: Tank, perception: Perception, memorySeconds: number, tankRadius: number) {
    this.bot = bot;
    this.perception = perception;
    this.memorySeconds = memorySeconds;
    this.searchDistance = tankRadius * SEARCH_RADII;
  }

  /** Updates what the bot knows at game time `now`. Returns whether it noticed a tank it did not know about. */
  observe(tanks: readonly Tank[], now: number): boolean {
    let noticed = false;

    // Tanks no longer there at all (a phantom that vanished) are forgotten.
    for (const id of this.sightings.keys()) {
      if (!tanks.some((tank) => tank.id === id)) {
        this.sightings.delete(id);
      }
    }

    for (const tank of tanks) {
      if (tank === this.bot) {
        continue;
      }

      const known = this.sightings.get(tank.id);

      if (!tank.alive) {
        this.sightings.delete(tank.id);
      } else if (this.perception.tankVisibility(tank) * tank.seen >= NOTICE_VISIBILITY) {
        noticed ||= !known;
        this.sightings.set(tank.id, { id: tank.id, position: { ...tank.position }, seenAt: now, visible: true });
      } else if (known) {
        known.visible = false;

        if (now - known.seenAt > this.memorySeconds || distance(this.bot.position, known.position) < this.searchDistance) {
          this.sightings.delete(tank.id);
        }
      }
    }

    return noticed;
  }

  /** Where the bot last saw tank `id`, if it still remembers. */
  sighting(id: number): Sighting | undefined {
    return this.sightings.get(id);
  }
}
