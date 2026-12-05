import type { Beam, Game, Tank } from "./game.ts";
import type { Vector } from "./geometry.ts";
import { FULL_VISIBILITY, type Perception } from "./game-modes/perception.ts";
import { CachedPicture, copyPosition, type CanvasFactory } from "./cached-picture.ts";
import { applyView, arenaView, viewScale, type Camera, type Display, type Rect, type View } from "./game-modes/view.ts";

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

/** Opacities below this round to nothing on an 8-bit canvas, so such tanks are not drawn at all. */
const INVISIBLE = 1 / 255;

function drawTank(ctx: CanvasRenderingContext2D, tank: Tank, radius: number, opacity: number): void {
  ctx.save();
  ctx.translate(tank.position.x, tank.position.y);
  ctx.rotate(tank.angle);
  ctx.globalAlpha = opacity * (tank.protection > 0 ? 0.6 + Math.sin(tank.protection * 20) * 0.25 : 1);
  ctx.shadowColor = tank.color;
  ctx.shadowBlur = 16;
  ctx.fillStyle = tank.color;
  ctx.beginPath();
  ctx.roundRect(-radius * 0.75, -radius * 0.75, radius * 1.45, radius * 1.5, 5);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#182634";
  ctx.fillRect(-radius * 0.73, -radius * 0.95, radius * 1.4, radius * 0.25);
  ctx.fillRect(-radius * 0.73, radius * 0.7, radius * 1.4, radius * 0.25);
  ctx.fillStyle = "#e8fffc";
  ctx.beginPath();
  ctx.roundRect(-radius * 0.1, -radius * 0.19, radius * 1.45, radius * 0.38, 3);
  ctx.fill();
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
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    beam.points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
    ctx.strokeStyle = beam.color;
    ctx.lineWidth = 7;
    ctx.shadowColor = beam.color;
    ctx.shadowBlur = 18;
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.restore();
  }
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
 * respawns, both in the tank's color.
 */
export function drawTanks(
  ctx: CanvasRenderingContext2D, tanks: readonly Tank[], radius: number, timers: TankTimers,
  perception: Perception = FULL_VISIBILITY
): void {
  for (const tank of tanks) {
    const opacity = Math.max(0, Math.min(1, perception.tankVisibility(tank)));

    if (opacity < INVISIBLE) {
      continue;
    }

    if (tank.alive) {
      drawTank(ctx, tank, radius, opacity);

      if (tank.id === 0 && tank.cooldown > 0) {
        ctx.save();
        ctx.globalAlpha = opacity;
        drawProgressBar(ctx, tank.position.x, tank.position.y + radius + 8, radius * 1.6, 3.5,
          timerProgress(tank.cooldown, timers.cooldownSeconds), tank.color);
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
 * Draws the game into one view of a canvas: the arena, the perception's shade, beams, then tanks.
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

  perception.drawShade?.(ctx, view);
  drawBeams(ctx, game.beams);
  drawTanks(ctx, game.tanks, game.config.tank.radius, {
    cooldownSeconds: game.config.laser.cooldownSeconds,
    respawnSeconds: game.config.tank.respawnSeconds
  }, perception);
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
