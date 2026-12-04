import type { Beam, Game, Tank } from "./game.ts";
import type { Vector } from "./geometry.ts";
import { FULL_VISIBILITY, type Perception } from "./game-modes/perception.ts";
import { applyView, arenaView, type Camera, type Display, type Rect, type View } from "./game-modes/view.ts";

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

/** Spacing of the floor grid, in arena units. */
export const GRID_SIZE = 40;

/** Draws the arena floor and outer wall. Shared with the map editor. */
export function drawArenaFloor(
  ctx: CanvasRenderingContext2D, boundary: readonly Vector[], width: number, height: number
): void {
  ctx.fillStyle = "#0a121d";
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
  ctx.fillStyle = "#0a121d";
  ctx.fillRect(area.x, area.y, area.width, area.height);
  drawArenaFloor(ctx, boundary, width, height);
  drawObstacles(ctx, obstacles, width, height);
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

/** Draws living tanks and the respawn countdowns of destroyed ones, as visible as `perception` allows. */
export function drawTanks(
  ctx: CanvasRenderingContext2D, tanks: readonly Tank[], radius: number, perception: Perception = FULL_VISIBILITY
): void {
  for (const tank of tanks) {
    const opacity = Math.max(0, Math.min(1, perception.tankVisibility(tank)));

    if (opacity < INVISIBLE) {
      continue;
    }

    if (tank.alive) {
      drawTank(ctx, tank, radius, opacity);
    } else {
      ctx.save();
      ctx.textAlign = "center";
      ctx.font = "700 11px monospace";
      ctx.fillStyle = tank.color;
      ctx.globalAlpha = 0.8 * opacity;
      ctx.fillText(`RESPAWN ${Math.max(0, tank.respawnIn).toFixed(1)}s`, tank.position.x, tank.position.y);
      ctx.restore();
    }
  }
}

/**
 * Draws the game into one view of a canvas: the arena, the perception's shade, beams, then tanks.
 * Only the view's screen rectangle is changed, so several views can share a canvas.
 */
export function renderScene(
  ctx: CanvasRenderingContext2D, game: Game, view: View, perception: Perception = FULL_VISIBILITY
): void {
  const { screen } = view;
  ctx.save();
  ctx.resetTransform();
  ctx.beginPath();
  ctx.rect(screen.x, screen.y, screen.width, screen.height);
  ctx.clip();
  ctx.clearRect(screen.x, screen.y, screen.width, screen.height);
  applyView(ctx, view);
  drawArena(ctx, game.arena, view.world);
  perception.drawShade?.(ctx, view);
  drawBeams(ctx, game.beams);
  drawTanks(ctx, game.tanks, game.config.tank.radius, perception);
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
 * Sizes the canvas to its displayed width and the arena's shape, then draws the part of the game the camera
 * shows, or the whole arena without one.
 */
export function render(
  canvas: HTMLCanvasElement, game: Game, perception: Perception = FULL_VISIBILITY, camera?: Camera
): void {
  const { ctx, pixelWidth, pixelHeight } = prepareCanvas(canvas, game.arena);
  const view = camera ? camera.view(pixelWidth, pixelHeight) : arenaView(game.arena, pixelWidth, pixelHeight);
  renderScene(ctx, game, view, perception);
}

/** Sizes the canvas like `render`, then lets a mode's display draw its whole screen. */
export function renderDisplay(canvas: HTMLCanvasElement, game: Game, display: Display): void {
  const { ctx, pixelWidth, pixelHeight } = prepareCanvas(canvas, game.arena);
  ctx.save();
  ctx.resetTransform();
  display.draw(ctx, pixelWidth, pixelHeight);
  ctx.restore();
}
