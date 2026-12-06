import type { Beam, Explosion, Game, Tank } from "./game.ts";
import type { Vector } from "./geometry.ts";
import { FULL_VISIBILITY, type Perception } from "./game-modes/perception.ts";
import { CachedPicture, copyPosition, type CanvasFactory } from "./cached-picture.ts";
import { applyView, arenaView, viewScale, type Camera, type Display, type Rect, type View } from "./game-modes/view.ts";
import { drawCrates, drawGuards, drawHeldModifier, drawModifierBadge } from "./crates/render.ts";
import { normalBarrel } from "./crates/guns.ts";

function polygon(ctx: CanvasRenderingContext2D, points: readonly Vector[]): void {
  ctx.beginPath();

  points.forEach((point, index) => {
    if (index === 0) {
      ctx.moveTo(point.x, point.y);
    } else {
      ctx.lineTo(point.x, point.y);
    }
  });

  ctx.closePath();
}

/** How visible the player's own cloaked tank is on the player's screen. */
export const PLAYER_CLOAK_OPACITY = 0.4;

/** Opacities below this round to nothing on an 8-bit canvas, so such tanks are not drawn at all. */
const INVISIBLE = 1 / 255;

/** Colors of a tank's tracks: light enough to show on the dark floor, at any zoom. */
const TRACK_FILL = "#2a3e4c";
const TRACK_EDGE = "#8fa8b6";
const TREAD = "#101b24";

/**
 * The tank's two tracks, under its body and showing on each side, in tank space (the tank faces +x). Their tread
 * bars roll back as the tank drives forward (`tread` is how far it has driven).
 */
function drawTracks(ctx: CanvasRenderingContext2D, radius: number, tread: number): void {
  const left = -radius * 0.88;
  const length = radius * 1.76;
  const width = radius * 0.44;
  const spacing = radius * 0.26;
  const offset = ((-tread % spacing) + spacing) % spacing;

  for (const top of [-radius, radius - width]) {
    ctx.fillStyle = TRACK_FILL;
    ctx.strokeStyle = TRACK_EDGE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(left, top, length, width, width * 0.4);
    ctx.fill();
    ctx.stroke();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = TREAD;
    const bar = Math.max(1, radius * 0.07);

    for (let x = left + offset; x < left + length; x += spacing) {
      ctx.fillRect(x - bar / 2, top + 1, bar, width - 2);
    }

    ctx.restore();
  }
}

function drawTank(ctx: CanvasRenderingContext2D, tank: Tank, radius: number, opacity: number, time = 0): void {
  ctx.save();
  ctx.translate(tank.position.x, tank.position.y);
  ctx.rotate(tank.angle);
  ctx.globalAlpha = opacity * (tank.protection > 0 ? 0.6 + Math.sin(tank.protection * 20) * 0.25 : 1);
  drawTracks(ctx, radius, tank.tread ?? 0);
  ctx.shadowColor = tank.color;
  ctx.shadowBlur = 16;
  ctx.fillStyle = tank.color;
  ctx.beginPath();
  ctx.roundRect(-radius * 0.72, -radius * 0.66, radius * 1.4, radius * 1.32, 5);
  ctx.fill();
  ctx.shadowBlur = 0;
  // The player's crate may change the gun; others' crates stay secret.
  const gun = tank.id === 0 ? tank.modifier?.crate.drawGun : undefined;

  if (gun) {
    ctx.save();
    gun(ctx, radius, time);
    ctx.restore();
  } else {
    normalBarrel(ctx, radius);
  }

  ctx.fillStyle = "#172a35";
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.font = "700 10px monospace";
  ctx.textAlign = "center";
  ctx.fillStyle = tank.color;
  ctx.fillText(tank.id === 0 ? "▾ YOU" : tank.name, tank.position.x, tank.position.y - radius - 13);
  ctx.restore();
}

const TEXTURE_SPACING = 12;

function boundsOf(points: readonly Vector[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Draws obstacles as the game shows them: a drop shadow, fill, outline, and a faint diagonal texture.
 * Sizes are in arena units and the texture is anchored to the arena, so an obstacle looks the same wherever
 * it is drawn. Shared with the map editor.
 */
export function drawObstacles(
  ctx: CanvasRenderingContext2D, obstacles: readonly (readonly Vector[])[], width: number, height: number
): void {
  for (const obstacle of obstacles) {
    ctx.save();
    ctx.translate(4, 6);
    polygon(ctx, obstacle);
    ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
    ctx.fill();
    ctx.restore();
    polygon(ctx, obstacle);
    ctx.fillStyle = "#263b47";
    ctx.fill();
    ctx.strokeStyle = "#638087";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = "rgba(148, 198, 196, 0.08)";
    ctx.lineWidth = 1;
    const bounds = boundsOf(obstacle);
    // Texture lines are the diagonals x - y = start, with starts every 12 units from -height to width + height.
    // Only the ones crossing the obstacle's bounds are drawn, and only across those bounds.
    const first = Math.max(0, Math.ceil((bounds.x - bounds.y - bounds.height + height) / TEXTURE_SPACING));
    const last = Math.min(Math.ceil((width + 2 * height) / TEXTURE_SPACING) - 1,
      Math.floor((bounds.x + bounds.width - bounds.y + height) / TEXTURE_SPACING));

    for (let index = first; index <= last; index++) {
      const start = -height + index * TEXTURE_SPACING;
      ctx.beginPath();
      ctx.moveTo(start + bounds.y, bounds.y);
      ctx.lineTo(start + bounds.y + bounds.height, bounds.y + bounds.height);
      ctx.stroke();
    }

    ctx.restore();
  }
}

/** The arena's background color, outside its outer wall and beyond its edges. */
export const OUTSIDE = "#0a121d";

/** Spacing of the floor grid, in arena units. */
export const GRID_SIZE = 40;

/** Draws the arena floor and outer wall. Shared with the map editor. */
export function drawArenaFloor(
  ctx: CanvasRenderingContext2D, boundary: readonly Vector[], width: number, height: number
): void {
  ctx.fillStyle = OUTSIDE;
  ctx.fillRect(0, 0, width, height);
  polygon(ctx, boundary);
  ctx.fillStyle = "#101d29";
  ctx.fill();
  ctx.save();
  ctx.clip();
  const glow = ctx.createRadialGradient(width * 0.5, height * 0.5, 0, width * 0.5, height * 0.5, width * 0.65);
  glow.addColorStop(0, "#152b35");
  glow.addColorStop(1, "#101c28");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(107, 175, 177, 0.065)";
  ctx.lineWidth = 1;

  for (let x = 0; x <= width; x += GRID_SIZE) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }

  for (let y = 0; y <= height; y += GRID_SIZE) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(99, 240, 218, 0.10)";
  ctx.setLineDash([
    6,
    9
  ]);
  ctx.beginPath();
  ctx.arc(width / 2, height / 2, 110, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "rgba(120, 209, 201, 0.15)";
  ctx.font = "11px monospace";
  ctx.fillText("+", width / 2 - 3, height / 2 + 3);
  ctx.restore();

  polygon(ctx, boundary);
  ctx.strokeStyle = "#5fddcf";
  ctx.lineWidth = 3;
  ctx.shadowColor = "#33d8c6";
  ctx.shadowBlur = 12;
  ctx.stroke();
  ctx.shadowBlur = 0;
}

/** Draws the arena floor, its outer wall, and its obstacles. `area` is the part of the world being shown. */
export function drawArena(ctx: CanvasRenderingContext2D, arena: Game["arena"], area: Rect): void {
  const { width, height, boundary, obstacles } = arena;
  ctx.fillStyle = OUTSIDE;
  ctx.fillRect(area.x, area.y, area.width, area.height);
  drawArenaFloor(ctx, boundary, width, height);
  drawObstacles(ctx, obstacles, width, height);
}

/**
 * Canvas pixels kept around the arena in an arena layer. The outer wall's line and glow reach past the arena's
 * edges when the wall runs along them; its glow fades out within about 20 pixels, whatever the zoom.
 */
const LAYER_MARGIN = 48;
/**
 * The largest arena layer, in pixels: the largest canvas Safari allows (4096 × 4096, about 64 MB). Bigger layers,
 * for very large arenas seen up close, are not made; the arena is then drawn directly every frame.
 */
export const MAX_LAYER_PIXELS = 4096 * 4096;

/**
 * The arena as a view shows it (floor, outer wall, and obstacles), drawn once and copied onto each frame. Nothing
 * in it changes during a match, so it is only drawn again for another arena or another zoom (canvas size).
 *
 * A view showing the whole arena, as in Clear Sight and Fog of War, places the copy on whole pixels, so it looks
 * exactly as if the arena were drawn directly. A camera that follows a tank places it between pixels; it is then
 * smoothed slightly, which is as close to drawing it directly as a copy gets, and keeps it gliding with the tanks.
 */
export class ArenaLayer {
  private readonly picture: CachedPicture;

  constructor(createCanvas?: CanvasFactory) {
    this.picture = new CachedPicture(createCanvas);
  }

  /**
   * Draws the arena in the view's screen rectangle, as `drawArena` would. Returns false without drawing if the
   * layer would be too large or no canvas can be made for it; the caller then draws the arena directly.
   */
  draw(ctx: CanvasRenderingContext2D, arena: Game["arena"], view: View): boolean {
    const scale = viewScale(view);
    const width = Math.ceil(arena.width * scale.x) + LAYER_MARGIN * 2;
    const height = Math.ceil(arena.height * scale.y) + LAYER_MARGIN * 2;

    if (width * height > MAX_LAYER_PIXELS) {
      return false;
    }

    const layer = this.picture.get([arena, scale.x, scale.y], width, height, (layerContext) => {
      layerContext.fillStyle = OUTSIDE;
      layerContext.fillRect(0, 0, width, height);
      layerContext.setTransform(scale.x, 0, 0, scale.y, LAYER_MARGIN, LAYER_MARGIN);
      drawArenaFloor(layerContext, arena.boundary, arena.width, arena.height);
      drawObstacles(layerContext, arena.obstacles, arena.width, arena.height);
    });

    if (!layer) {
      return false;
    }

    const { screen, world } = view;
    ctx.save();
    ctx.resetTransform();
    // The view may reach past the layer, such as a camera near the arena's edge.
    ctx.fillStyle = OUTSIDE;
    ctx.fillRect(screen.x, screen.y, screen.width, screen.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(layer, copyPosition(screen.x - world.x * scale.x) - LAYER_MARGIN,
      copyPosition(screen.y - world.y * scale.y) - LAYER_MARGIN);
    ctx.restore();
    return true;
  }
}

export function drawBeams(ctx: CanvasRenderingContext2D, beams: readonly Beam[]): void {
  for (const beam of beams) {
    if (beam.points.length < 2) {
      continue;
    }

    ctx.save();
    ctx.globalAlpha = Math.min(1, beam.life / beam.duration * 1.5);

    if (beam.thin) {
      // A feeble beam: thin, and flickering as it fades.
      ctx.globalAlpha *= 0.55 + 0.45 * Math.abs(Math.sin(beam.life * 70));
    }

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    beam.points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
    // A wide beam (with a radius) is drawn as wide as it reaches.
    const radius = beam.radius ?? 0;
    ctx.strokeStyle = beam.color;
    ctx.lineWidth = beam.thin ? 3 : Math.max(7, radius * 2);
    ctx.shadowColor = beam.color;
    ctx.shadowBlur = beam.thin ? 6 : 18;
    ctx.stroke();
    ctx.lineWidth = beam.thin ? 1 : Math.max(2, radius * 0.7);
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Draws explosions: a firecracker that flares up and fades, and a shockwave ring in the shooter's color spreading to
 * the edge of the area where tanks were caught: the blast's radius plus `tankRadius`.
 */
export function drawExplosions(ctx: CanvasRenderingContext2D, explosions: readonly Explosion[], tankRadius = 0): void {
  for (const explosion of explosions) {
    const progress = Math.min(1, Math.max(0, 1 - explosion.life / explosion.duration));
    const swell = 1 - (1 - progress) ** 3;
    const { x, y } = explosion.position;

    if (explosion.kind === "shield") {
      drawShieldFlash(ctx, explosion, progress, swell);
      continue;
    }

    if (explosion.kind === "fizzle") {
      drawFizzle(ctx, explosion, progress);
      continue;
    }

    if (explosion.kind === "skew") {
      drawSkew(ctx, explosion, progress);
      continue;
    }

    if (explosion.kind === "guard") {
      continue; // Drawn by `drawGuards`, which knows the tanks.
    }

    const size = explosion.radius * (1.1 + 0.5 * swell);
    ctx.save();
    ctx.globalAlpha = (1 - progress) ** 0.6;
    const fire = ctx.createRadialGradient(x, y, 0, x, y, size);
    fire.addColorStop(0, "#ffffff");
    fire.addColorStop(0.25, "#ffe9a8");
    fire.addColorStop(0.55, "#ff9a3d");
    fire.addColorStop(0.8, "rgba(240, 80, 40, 0.55)");
    fire.addColorStop(1, "rgba(240, 80, 40, 0)");
    ctx.fillStyle = fire;
    ctx.shadowColor = "#ff9a3d";
    ctx.shadowBlur = 24;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = explosion.color;
    ctx.shadowBlur = 12;
    ctx.strokeStyle = explosion.color;
    ctx.lineWidth = 3 * (1 - progress) + 1;
    ctx.beginPath();
    ctx.arc(x, y, explosion.radius + tankRadius * swell, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * A bounce that went off its proper angle: a dashed ghost of the path the beam should have taken, a wedge between
 * that and the path it took, and a spark where it struck the wall.
 */
function drawSkew(ctx: CanvasRenderingContext2D, skew: Explosion, progress: number): void {
  if (!skew.ideal || !skew.actual) {
    return;
  }

  const { x, y } = skew.position;
  const fade = 1 - progress;
  const ghost = skew.radius * 3.5;
  const ideal = Math.atan2(skew.ideal.y, skew.ideal.x);
  const actual = Math.atan2(skew.actual.y, skew.actual.x);
  const turn = Math.atan2(Math.sin(actual - ideal), Math.cos(actual - ideal));
  ctx.save();
  ctx.globalAlpha = fade * 0.8;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + skew.ideal.x * ghost, y + skew.ideal.y * ghost);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = fade * 0.35;
  ctx.fillStyle = skew.color;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.arc(x, y, skew.radius * 1.6, ideal, ideal + turn, turn < 0);
  ctx.closePath();
  ctx.fill();
  // The spark: short rays that shoot out and shrink.
  ctx.globalAlpha = fade;
  ctx.strokeStyle = skew.color;
  ctx.shadowColor = skew.color;
  ctx.shadowBlur = 8;
  ctx.lineWidth = 2;

  for (let index = 0; index < 6; index++) {
    const angle = index * Math.PI / 3 + turn;
    const from = skew.radius * 0.2 * (1 + progress * 2);
    const to = from + skew.radius * 0.45 * fade;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(angle) * from, y + Math.sin(angle) * from);
    ctx.lineTo(x + Math.cos(angle) * to, y + Math.sin(angle) * to);
    ctx.stroke();
  }

  ctx.restore();
}

/** A phantom fizzling out: a ring of specks in its color drifting apart and fading. */
function drawFizzle(ctx: CanvasRenderingContext2D, fizzle: Explosion, progress: number): void {
  const { x, y } = fizzle.position;
  const specks = 14;
  ctx.save();
  ctx.globalAlpha = (1 - progress) * 0.9;
  ctx.fillStyle = fizzle.color;

  for (let index = 0; index < specks; index++) {
    const angle = index / specks * Math.PI * 2 + progress;
    const out = fizzle.radius * (0.5 + 0.9 * progress) * (index % 2 ? 1 : 0.7);
    ctx.beginPath();
    ctx.arc(x + Math.cos(angle) * out, y + Math.sin(angle) * out, 2.2 * (1 - progress) + 0.6, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/** A shield flaring as it saves its tank: a bright bubble that bursts outward and fades. */
function drawShieldFlash(ctx: CanvasRenderingContext2D, flash: Explosion, progress: number, swell: number): void {
  const { x, y } = flash.position;
  const radius = flash.radius * (1.4 + 0.6 * swell);
  ctx.save();
  ctx.globalAlpha = 1 - progress;
  const glow = ctx.createRadialGradient(x, y, flash.radius * 0.9, x, y, radius);
  glow.addColorStop(0, "rgba(159, 216, 255, 0)");
  glow.addColorStop(0.8, "rgba(159, 216, 255, 0.45)");
  glow.addColorStop(1, "rgba(159, 216, 255, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#d8f0ff";
  ctx.shadowColor = "#9fd8ff";
  ctx.shadowBlur = 16;
  ctx.lineWidth = 3 * (1 - progress) + 1;
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.92, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** How long tanks' timers run, in seconds: the laser's reload and the wait to respawn. */
export interface TankTimers {
  cooldownSeconds: number;
  respawnSeconds: number;
}

/** How far a timer has run, from 0 to 1, with `left` of `total` seconds to go. A timer of no length is done. */
export function timerProgress(left: number, total: number): number {
  return total > 0 ? Math.min(1, Math.max(0, 1 - left / total)) : 1;
}

/**
 * A small progress bar centered on (`x`, `y`): a faint track in `color`, filled from the left as far as `progress`
 * (0 to 1). Drawn at the context's current opacity.
 */
export function drawProgressBar(
  ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, progress: number, color: string
): void {
  const left = x - width / 2;
  const top = y - height / 2;
  const opacity = ctx.globalAlpha;
  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = opacity * 0.25;
  ctx.fillRect(left, top, width, height);
  ctx.globalAlpha = opacity;
  ctx.fillRect(left, top, width * Math.min(1, Math.max(0, progress)), height);
  ctx.restore();
}

/**
 * Draws living tanks and the respawn countdowns of destroyed ones, as visible as `perception` allows. The player's
 * tank has a reload bar beneath it while its laser recharges; a destroyed tank leaves a bar filling up until it
 * respawns, both in the tank's color. While the player holds a crate's modifier, a badge under its tank shows it.
 */
export function drawTanks(
  ctx: CanvasRenderingContext2D, tanks: readonly Tank[], radius: number, timers: TankTimers,
  perception: Perception = FULL_VISIBILITY, time = 0
): void {
  for (const tank of tanks) {
    // A cloaked opponent fades from sight; the player's own cloaked tank shows as a ghost, so it can be steered.
    const cloak = !tank.alive ? 1 : tank.id === 0 ? (tank.modifier?.crate.cloak ? PLAYER_CLOAK_OPACITY : 1) : tank.seen ?? 1;
    const opacity = Math.max(0, Math.min(1, perception.tankVisibility(tank) * cloak));

    if (opacity < INVISIBLE) {
      continue;
    }

    if (tank.alive) {
      drawTank(ctx, tank, radius, opacity, time);

      if (tank.id === 0 && tank.cooldown > 0) {
        ctx.save();
        ctx.globalAlpha = opacity;
        drawProgressBar(ctx, tank.position.x, tank.position.y + radius + 8, radius * 1.6, 3.5,
          timerProgress(tank.cooldown, tank.reloadSeconds ?? timers.cooldownSeconds), tank.color);
        ctx.restore();
      }

      // Only the player's own modifier is shown; opponents' stay secret.
      if (tank.id === 0 && tank.modifier) {
        ctx.save();
        ctx.globalAlpha = opacity;
        drawModifierBadge(ctx, tank.modifier, tank.position, radius);
        ctx.restore();
      }
    } else {
      ctx.save();
      ctx.globalAlpha = 0.8 * opacity;
      ctx.textAlign = "center";
      ctx.font = "700 9px monospace";
      ctx.fillStyle = tank.color;
      ctx.fillText("RESPAWN", tank.position.x, tank.position.y - 4);
      drawProgressBar(ctx, tank.position.x, tank.position.y + 4, radius * 2, 4,
        timerProgress(tank.respawnIn, timers.respawnSeconds), tank.color);
      ctx.restore();
    }
  }
}

/**
 * Draws the game into one view of a canvas: the arena, crates, the perception's shade, beams, explosions, then tanks. Crates
 * lie under the shade, like the arena: fog dims them but does not hide them.
 * Only the view's screen rectangle is changed, so several views can share a canvas. With an arena layer the
 * arena is copied from it; without one it is drawn directly.
 */
export function renderScene(
  ctx: CanvasRenderingContext2D, game: Game, view: View, perception: Perception = FULL_VISIBILITY,
  arenaLayer?: ArenaLayer
): void {
  const { screen } = view;
  ctx.save();
  ctx.resetTransform();
  ctx.beginPath();
  ctx.rect(screen.x, screen.y, screen.width, screen.height);
  ctx.clip();
  ctx.clearRect(screen.x, screen.y, screen.width, screen.height);
  applyView(ctx, view);

  if (!arenaLayer?.draw(ctx, game.arena, view)) {
    drawArena(ctx, game.arena, view.world);
  }

  drawCrates(ctx, game.crates, game.config.tank.radius, game.time);
  perception.drawShade?.(ctx, view);
  drawBeams(ctx, game.beams);
  // The player's view: effects meant for others' eyes (such as their phantoms fizzling) are left out, and the
  // player's own phantoms, if any, are among the tanks.
  const effects = game.explosions.filter((effect) => effect.viewerId === undefined || effect.viewerId === 0);
  drawExplosions(ctx, effects, game.config.tank.radius);
  drawGuards(ctx, game, effects);
  drawHeldModifier(ctx, game, perception);
  drawTanks(ctx, game.tanksSeenBy(0), game.config.tank.radius, {
    cooldownSeconds: game.config.laser.cooldownSeconds,
    respawnSeconds: game.config.tank.respawnSeconds
  }, perception, game.time);
  ctx.restore();
}

/** Sizes the canvas to its displayed width and the arena's shape, in device pixels, and returns its context. */
function prepareCanvas(canvas: HTMLCanvasElement, arena: Game["arena"]): {
  ctx: CanvasRenderingContext2D; pixelWidth: number; pixelHeight: number;
} {
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    throw new Error("Your browser does not support the canvas renderer.");
  }

  const ratio = window.devicePixelRatio || 1;
  const displayWidth = Math.max(1, canvas.clientWidth);
  const displayHeight = displayWidth * arena.height / arena.width;
  const pixelWidth = Math.round(displayWidth * ratio);
  const pixelHeight = Math.round(displayHeight * ratio);

  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }

  return { ctx, pixelWidth, pixelHeight };
}

/**
 * Each canvas keeps one arena layer for whatever arena and mode it shows, so a new match or mode redraws the
 * layer instead of making another large canvas.
 */
const arenaLayers = new WeakMap<HTMLCanvasElement, ArenaLayer>();

function arenaLayerFor(canvas: HTMLCanvasElement): ArenaLayer {
  let layer = arenaLayers.get(canvas);

  if (!layer) {
    layer = new ArenaLayer();
    arenaLayers.set(canvas, layer);
  }

  return layer;
}

/**
 * Sizes the canvas to its displayed width and the arena's shape, then draws the part of the game the camera
 * shows, or the whole arena without one.
 */
export function render(
  canvas: HTMLCanvasElement, game: Game, perception: Perception = FULL_VISIBILITY, camera?: Camera
): void {
  const { ctx, pixelWidth, pixelHeight } = prepareCanvas(canvas, game.arena);
  const view = camera ? camera.view(pixelWidth, pixelHeight) : arenaView(game.arena, pixelWidth, pixelHeight);
  renderScene(ctx, game, view, perception, arenaLayerFor(canvas));
}

/** Sizes the canvas like `render`, then lets a mode's display draw its whole screen. */
export function renderDisplay(canvas: HTMLCanvasElement, game: Game, display: Display): void {
  const { ctx, pixelWidth, pixelHeight } = prepareCanvas(canvas, game.arena);
  ctx.save();
  ctx.resetTransform();
  display.draw(ctx, pixelWidth, pixelHeight, arenaLayerFor(canvas));
  ctx.restore();
}
