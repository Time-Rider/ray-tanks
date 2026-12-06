import type { Explosion, Game } from "../game.ts";
import type { Perception } from "../game-modes/perception.ts";
import { CRATE_COLORS } from "./colors.ts";
import { crateRadius } from "./spawner.ts";
import type { Crate, Modifier } from "./types.ts";

/**
 * Shows the mirror or shield of each tank that turned a beam aside (effects of kind "guard"), drawn as its holder
 * sees it and fading with the beam, on the tank as it moves. The player's own mirror or shield, if still held, is
 * already drawn.
 */
export function drawGuards(ctx: CanvasRenderingContext2D, game: Game, effects: readonly Explosion[]): void {
  for (const effect of effects) {
    const tank = game.tanks.find((item) => item.id === effect.followId);
    const crate = effect.guard;

    if (effect.kind !== "guard" || !crate?.drawForHolder || (tank?.id === 0 && tank.modifier?.crate === crate)) {
      continue;
    }

    const position = tank?.alive ? tank.position : effect.position;
    ctx.save();
    ctx.globalAlpha = Math.min(1, effect.life / effect.duration * 1.5);
    crate.drawForHolder(ctx, {
      id: effect.followId ?? -1,
      position,
      angle: tank?.angle ?? 0,
      color: effect.color,
      tankRadius: effect.radius,
      time: game.time,
      walls: game.arena.walls,
      maxBounces: game.config.laser.maxBounces,
      visibleTargets: []
    });
    ctx.restore();
  }
}

/** Tanks at least this visible to the player count as seen by the player's aiming aids. */
const AIM_VISIBILITY = 0.5;

/**
 * Lets the player's modifier draw what it shows the player (such as a sight ray), under the tanks. Nothing is
 * drawn for bots' modifiers, or while the player's tank is destroyed.
 */
export function drawHeldModifier(ctx: CanvasRenderingContext2D, game: Game, perception: Perception): void {
  const player = game.tanks[0];
  const crate = player?.alive ? player.modifier?.crate : null;

  if (!crate?.drawForHolder) {
    return;
  }

  const radius = game.config.tank.radius;
  ctx.save();
  crate.drawForHolder(ctx, {
    id: player.id,
    position: player.position,
    angle: player.angle,
    color: player.color,
    tankRadius: radius,
    time: game.time,
    walls: game.arena.walls,
    maxBounces: game.config.laser.maxBounces,
    visibleTargets: game.tanks
      .filter((tank) => tank !== player && tank.alive && tank.protection <= 0 &&
        perception.tankVisibility(tank) * tank.seen >= AIM_VISIBILITY)
      .map((tank) => ({ id: tank.id, position: tank.position, radius }))
  });
  ctx.restore();
}

/** Seconds a new crate takes to grow to full size. */
export const APPEAR_SECONDS = 0.35;
/** A crate blinks for its last seconds before it disappears. */
export const EXPIRY_WARNING_SECONDS = 3;
/** Crates look the same whatever they hold. */
const CRATE_COLOR = "#f5c86a";
const CRATE_FILL = "#2b2518";

/**
 * Draws the crates in the arena at game time `time`: closed boxes with a question mark, all alike, so nobody can
 * tell what is inside. A new crate grows into place, and one about to disappear blinks.
 */
export function drawCrates(
  ctx: CanvasRenderingContext2D, crates: readonly Crate[], tankRadius: number, time: number
): void {
  const half = crateRadius(tankRadius) * Math.SQRT1_2;

  for (const crate of crates) {
    const grown = Math.min(1, Math.max(0, (time - crate.spawnedAt) / APPEAR_SECONDS));
    const left = crate.expiresAt - time;
    const blink = left < EXPIRY_WARNING_SECONDS ? 0.55 + 0.45 * Math.cos(time * Math.PI * 4) : 1;
    const size = half * (1 - (1 - grown) ** 3);

    if (size <= 0) {
      continue;
    }

    ctx.save();
    ctx.translate(crate.position.x, crate.position.y);
    ctx.globalAlpha *= blink;
    ctx.shadowColor = CRATE_COLOR;
    ctx.shadowBlur = 12;
    ctx.fillStyle = CRATE_FILL;
    ctx.strokeStyle = CRATE_COLOR;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-size, -size, size * 2, size * 2, size * 0.25);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;
    // Corner braces, then the mark.
    ctx.lineWidth = 1;
    ctx.globalAlpha *= 0.55;
    ctx.beginPath();
    ctx.moveTo(-size, -size * 0.45);
    ctx.lineTo(-size * 0.45, -size);
    ctx.moveTo(size * 0.45, size);
    ctx.lineTo(size, size * 0.45);
    ctx.stroke();
    ctx.globalAlpha /= 0.55;
    ctx.fillStyle = CRATE_COLOR;
    ctx.font = `700 ${Math.round(size * 1.5)}px monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("?", 0, size * 0.08);
    ctx.restore();
  }
}

/** What is left of a modifier: shots ("×3") or whole seconds, rounded up ("3s"). */
export function modifierLeft(modifier: Modifier): string {
  return modifier.crate.lasts === "shots" ? `×${Math.max(0, Math.round(modifier.left))}`
    : `${Math.max(0, Math.ceil(modifier.left - 1e-9))}s`;
}

/** What a tank's badge says: the modifier's symbol, then what is left of it ("▲ ×3", "▼ 3s"). */
export function modifierLabel(modifier: Modifier): string {
  return `${modifier.crate.symbol} ${modifierLeft(modifier)}`;
}

/** How far below a tank's edge the middle of its badge is, in arena units: under the player's reload bar. */
export const BADGE_OFFSET = 20;

/** Draws a tank's modifier badge under it, green for a good modifier and red for a bad one, at the context's opacity. */
export function drawModifierBadge(
  ctx: CanvasRenderingContext2D, modifier: Modifier, position: { x: number; y: number }, tankRadius: number
): void {
  ctx.save();
  ctx.font = "700 10px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = CRATE_COLORS[modifier.crate.effect];
  ctx.fillText(modifierLabel(modifier), position.x, position.y + tankRadius + BADGE_OFFSET);
  ctx.restore();
}
