import type { Game, Tank } from "./game.ts";
import type { Vector } from "./geometry.ts";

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

function drawTank(ctx: CanvasRenderingContext2D, tank: Tank, radius: number): void {
  ctx.save();
  ctx.translate(tank.position.x, tank.position.y);
  ctx.rotate(tank.angle);
  ctx.globalAlpha = tank.protection > 0 ? 0.6 + Math.sin(tank.protection * 20) * 0.25 : 1;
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
  ctx.font = "700 10px monospace";
  ctx.textAlign = "center";
  ctx.fillStyle = tank.color;
  ctx.fillText(tank.id === 0 ? "▾ YOU" : tank.name, tank.position.x, tank.position.y - radius - 13);
  ctx.restore();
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

    for (let x = -height; x < width + height; x += 12) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + height, height);
      ctx.stroke();
    }

    ctx.restore();
  }
}

export function render(canvas: HTMLCanvasElement, game: Game): void {
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    throw new Error("Your browser does not support the canvas renderer.");
  }

  const { width, height, boundary, obstacles } = game.arena;
  const ratio = window.devicePixelRatio || 1;
  const displayWidth = Math.max(1, canvas.clientWidth);
  const displayHeight = displayWidth * height / width;
  const pixelWidth = Math.round(displayWidth * ratio);
  const pixelHeight = Math.round(displayHeight * ratio);

  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }

  ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
  ctx.clearRect(0, 0, width, height);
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

  for (let x = 0; x <= width; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }

  for (let y = 0; y <= height; y += 40) {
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

  drawObstacles(ctx, obstacles, width, height);

  for (const beam of game.beams) {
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

  for (const tank of game.tanks) {
    if (tank.alive) {
      drawTank(ctx, tank, game.config.tank.radius);
    } else {
      ctx.save();
      ctx.textAlign = "center";
      ctx.font = "700 11px monospace";
      ctx.fillStyle = tank.color;
      ctx.globalAlpha = 0.8;
      ctx.fillText(`RESPAWN ${Math.max(0, tank.respawnIn).toFixed(1)}s`, tank.position.x, tank.position.y);
      ctx.restore();
    }
  }
}
