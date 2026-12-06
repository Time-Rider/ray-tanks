import type { Segment, Vector } from "./geometry.ts";
import type { Random } from "./arena.ts";
import {
  traceLaser, type BounceRule, type LaserBend, type LaserDeflection, type LaserTarget, type LaserTrace
} from "./laser.ts";

/** Everything a shot needs to know when a tank fires. */
export interface ShotContext {
  shooterId: number;
  /** Where the beam starts: the shooter's center. */
  origin: Vector;
  /** Unit vector the shooter's barrel points along. */
  direction: Vector;
  walls: Segment[];
  /**
   * Tanks the shot can reach: living, unprotected ones (the shooter may be among them; beams skip it). Tanks
   * with a mirror or a shield turn beams aside instead of stopping them.
   */
  targets: LaserTarget[];
  maxBounces: number;
  tankRadius: number;
  /** Changes each wall bounce, if the shooter's modifier bends them. */
  bounce?: BounceRule;
  /** The game's random numbers, for shots that vary. */
  random: Random;
}

/** A tank a shot destroys, and the tank credited with it: the shooter, or a mirror that turned the beam. */
export interface Hit {
  id: number;
  by: number;
}

/** One beam of a shot: its path and the tanks it destroys. */
export interface ShotBeam {
  points: Vector[];
  hits: Hit[];
  /** Half the beam's width: how far from its path it reaches. 0 for the normal, thin beam. */
  radius: number;
  /** Drawn thinner and flickering: a feeble beam. */
  thin?: boolean;
  /** Wall bounces that went off their proper angle, to show where. */
  bends?: LaserBend[];
  /** Tanks that turned the beam aside (mirrors and shields). */
  deflections?: LaserDeflection[];
}

/** An explosion: where it is, how far it reaches, and the tanks it destroys. */
export interface ShotBlast {
  position: Vector;
  radius: number;
  hits: Hit[];
  /** Seconds it shows for; the game's default if missing. */
  seconds?: number;
}

/** What one press of the trigger does: usually one beam, but crates can add beams and explosions. */
export interface Volley {
  beams: ShotBeam[];
  blasts: ShotBlast[];
}

/** How a shot is fired. The normal laser, unless a crate's modifier changes it. */
export type Firing = (context: ShotContext) => Volley;

/**
 * The normal laser: one thin beam that bounces off walls (and mirrors) and stops at the first tank it hits.
 * `targets` may be changed, such as widened for a wide beam.
 */
export function standardBeam(
  context: ShotContext, origin = context.origin, targets = context.targets, radius = 0
): ShotBeam {
  return beamFrom(traceLaser(origin, context.direction, context.walls, targets, context.shooterId, context.maxBounces,
    context.bounce), radius);
}

/** A shot's beam from a traced path: the tank it hit, credited to the beam's owner there, and any bent bounces. */
export function beamFrom(trace: LaserTrace, radius = 0): ShotBeam {
  return {
    points: trace.points,
    hits: trace.hitId === null ? [] : [{ id: trace.hitId, by: trace.ownerId }],
    radius,
    ...(trace.bends.length ? { bends: trace.bends } : {}),
    ...(trace.deflections.length ? { deflections: trace.deflections } : {})
  };
}

export const standardFiring: Firing = (context) => ({ beams: [standardBeam(context)], blasts: [] });

/** Every tank a volley destroys, each once (the first hit counts), in the order they were hit. */
export function volleyVictims(volley: Volley): Hit[] {
  const seen = new Set<number>();
  return [...volley.beams, ...volley.blasts].flatMap((part) => part.hits).filter((hit) => {
    const first = !seen.has(hit.id);
    seen.add(hit.id);
    return first;
  });
}
