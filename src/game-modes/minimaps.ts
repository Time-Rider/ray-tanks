import type { Game } from "../game.ts";
import type { Vector } from "../geometry.ts";
import { applyView, type Rect } from "./view.ts";

/**
 * Periscope's minimap: a radar showing enemies and nearby terrain, above a tiny map of the whole arena.
 */

/** The radar reaches this many view radii from its center. */
export const RADAR_RANGE = 3;
/** Seconds for one turn of the radar sweep; blips fade over one turn. */
export const RADAR_PERIOD = 2;
/** Seconds the radar shows a kill: its rim glows in the destroyed tank's color, and a cross marks the spot. */
export const KILL_SECONDS = 1.5;


/** What an enemy's marker on a minimap needs: its tank's look, and where and how surely it is known. */
export interface MinimapContact {
  id: number;
  color: string;
  position: Vector | null;
  /** Seen right now. */
  visible: boolean;
  /** 1 while seen, fading to 0 as the memory of it runs out. */
  strength: number;
}

/** A tank the player destroyed. */
export interface Kill {
  name: string;
  color: string;
  position: Vector;
  /** Game time of the kill. */
  time: number;
}

export interface MinimapState {
  game: Game;
  /** The middle of the main view, where the radar is centered. */
  center: Vector;
  viewRadius: number;
  /** The part of the arena the main view shows, outlined on the tiny map. */
  outline: Rect;
  contacts: readonly MinimapContact[];
  /** The player's recent kills, oldest first. */
  kills: readonly Kill[];
}

const RIM = "#5fddcf";
const RADAR_BACKGROUND = "#06140f";

/**
 * Whether an angle lies on the arc swept clockwise on screen (increasing angle) from `from`, exclusive, to `to`,
 * inclusive, all in radians. Less than a whole turn: callers handle whole turns themselves.
 */
export function sweptBy(from: number, to: number, angle: number): boolean {
  const turn = Math.PI * 2;
  const span = ((to - from) % turn + turn) % turn;
  const offset = ((angle - from) % turn + turn) % turn;
  return offset > 0 && offset <= span;
}

/** The sweep's angle at game time `time`: north (up) at the start of each turn, turning clockwise on screen. */
export function sweepAngle(time: number): number {
  return (time / RADAR_PERIOD % 1) * Math.PI * 2 - Math.PI / 2;
}

/** Space between a radar and the tiny map beneath it, as a share of their width. */
const TINY_GAP = 0.08;

/** The largest rectangle with the minimap's shape, a square radar over a map of the arena, centered in `room`. */
export function minimapRect(room: Rect, arena: { width: number; height: number }): Rect {
  const aspect = 1 / (1 + TINY_GAP + arena.height / arena.width);
  const width = Math.min(room.width, room.height * aspect);
  const height = width / aspect;
  return { x: room.x + (room.width - width) / 2, y: room.y + (room.height - height) / 2, width, height };
}

/** How long ago the latest kill was, if it is still shown. */
function latestKill(state: MinimapState): { kill: Kill; fade: number } | null {
  const kill = state.kills.at(-1);
  const fade = kill ? 1 - (state.game.time - kill.time) / KILL_SECONDS : 0;
  return kill && fade > 0 ? { kill, fade } : null;
}

export class Minimap {
  /** Radar blips: where each enemy was when the sweep last passed over it, and when. */
  private readonly blips = new Map<number, { position: Vector; time: number }>();
  private sweptTo: number | null = null;
  private sweptAt = 0;

  /** Draws the minimap filling `rect` (canvas pixels): the radar at the top, the tiny map below; `unit` sizes marks. */
  draw(ctx: CanvasRenderingContext2D, rect: Rect, unit: number, state: MinimapState): void {
    const mapTop = rect.y + rect.width * (1 + TINY_GAP);
    this.drawRadar(ctx, { x: rect.x, y: rect.y, width: rect.width, height: rect.width }, unit, state);
    this.drawMap(ctx, { x: rect.x, y: mapTop, width: rect.width, height: rect.y + rect.height - mapTop }, state);
  }

  /** A tiny map of the whole arena: tanks are a few pixels, enough to find your way, not to play on. */
  private drawMap(ctx: CanvasRenderingContext2D, rect: Rect, state: MinimapState): void {
    const { arena } = state.game;
    const pixel = arena.width / rect.width;
    const dot = pixel * 1.6;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    applyView(ctx, { world: { x: 0, y: 0, width: arena.width, height: arena.height }, screen: rect });
    drawTerrain(ctx, state.game, pixel, 0.55);
    drawOutline(ctx, state.outline, pixel);

    for (const contact of state.contacts) {
      if (contact.position && contact.strength > 0) {
        ctx.globalAlpha = contact.visible ? 1 : contact.strength * 0.6;
        ctx.fillStyle = contact.color;
        ctx.beginPath();
        ctx.arc(contact.position.x, contact.position.y, dot, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.globalAlpha = 1;
    drawPlayer(ctx, state.game, pixel * 2.2, pixel);
    ctx.restore();
  }

  private drawRadar(ctx: CanvasRenderingContext2D, rect: Rect, unit: number, state: MinimapState): void {
    const { game, center, viewRadius } = state;
    const now = game.time;
    const range = viewRadius * RADAR_RANGE;
    const sweep = sweepAngle(now);

    // Blips refresh where the sweep passed since the last frame; a whole turn or more passes everything.
    if (this.sweptTo !== null && now !== this.sweptAt) {
      const full = now - this.sweptAt >= RADAR_PERIOD;

      for (const tank of game.tanks) {
        const bearing = Math.atan2(tank.position.y - center.y, tank.position.x - center.x);
        const inRange = Math.hypot(tank.position.x - center.x, tank.position.y - center.y) <= range;

        if (tank.id !== 0 && tank.alive && inRange && (full || sweptBy(this.sweptTo, sweep, bearing))) {
          this.blips.set(tank.id, { position: { ...tank.position }, time: now });
        }
      }
    }

    this.sweptTo = sweep;
    this.sweptAt = now;
    const radius = Math.min(rect.width, rect.height) / 2;
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const scale = radius / range;
    const toRadar = (point: Vector) => ({ x: cx + (point.x - center.x) * scale, y: cy + (point.y - center.y) * scale });
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = RADAR_BACKGROUND;
    ctx.fill();
    ctx.clip();

    this.drawRadarTerrain(ctx, state, cx, cy, radius, scale);

    ctx.strokeStyle = "rgba(95, 221, 207, 0.35)";
    ctx.lineWidth = 1;

    // Range rings at one, two, and three view radii; the first is the main view's reach.
    for (let ring = 1; ring <= RADAR_RANGE; ring++) {
      ctx.setLineDash(ring === 1 ? [4, 4] : []);
      ctx.beginPath();
      ctx.arc(cx, cy, radius * ring / RADAR_RANGE, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();

    // The sweep, with a fading wake behind it.
    for (let step = 0; step < 12; step++) {
      const from = sweep - (step + 1) * 0.07;
      ctx.globalAlpha = 0.28 * (1 - step / 12);
      ctx.fillStyle = RIM;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, from, from + 0.07);
      ctx.closePath();
      ctx.fill();
    }

    ctx.globalAlpha = 1;
    ctx.strokeStyle = RIM;
    ctx.lineWidth = Math.max(1, unit * 0.12);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweep) * radius, cy + Math.sin(sweep) * radius);
    ctx.stroke();

    for (const [id, blip] of this.blips) {
      const fade = 1 - (now - blip.time) / RADAR_PERIOD;
      const tank = game.tanks.find((item) => item.id === id);

      if (fade <= 0 || !tank) {
        this.blips.delete(id);
        continue;
      }

      const point = toRadar(blip.position);
      ctx.globalAlpha = fade;
      ctx.fillStyle = tank.color;
      ctx.shadowColor = tank.color;
      ctx.shadowBlur = unit * 0.6;
      ctx.beginPath();
      ctx.arc(point.x, point.y, unit * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.shadowBlur = 0;

    // Where the player's latest kill was, crossed out, fading.
    const kill = latestKill(state);

    if (kill && Math.hypot(kill.kill.position.x - center.x, kill.kill.position.y - center.y) <= range) {
      const point = toRadar(kill.kill.position);
      const size = unit * 0.45;
      ctx.globalAlpha = kill.fade;
      ctx.strokeStyle = kill.kill.color;
      ctx.lineWidth = Math.max(1, unit * 0.18);
      ctx.beginPath();
      ctx.moveTo(point.x - size, point.y - size);
      ctx.lineTo(point.x + size, point.y + size);
      ctx.moveTo(point.x + size, point.y - size);
      ctx.lineTo(point.x - size, point.y + size);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
    const player = game.tanks[0];
    const at = toRadar(player.position);
    ctx.translate(at.x, at.y);
    ctx.rotate(player.angle);
    ctx.fillStyle = player.color;
    ctx.beginPath();
    ctx.moveTo(unit * 0.5, 0);
    ctx.lineTo(-unit * 0.35, -unit * 0.3);
    ctx.lineTo(-unit * 0.35, unit * 0.3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = RIM;
    ctx.lineWidth = Math.max(1, unit * 0.12);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    if (kill) {
      // The rim glows in the destroyed tank's color, and its name shows at the bottom.
      ctx.globalAlpha = kill.fade;
      ctx.strokeStyle = kill.kill.color;
      ctx.shadowColor = kill.kill.color;
      ctx.shadowBlur = unit * 1.2;
      ctx.lineWidth = Math.max(2, unit * 0.35);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = kill.kill.color;
      ctx.font = `700 ${Math.max(8, Math.round(unit * 0.7))}px monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`✕ ${kill.kill.name}`, cx, cy + radius * 0.72);
    }

    // Enemies the player knows of beyond the radar's reach, marked on its rim in their color.
    for (const contact of state.contacts) {
      const { position } = contact;

      if (!position || contact.strength <= 0 || Math.hypot(position.x - center.x, position.y - center.y) <= range) {
        continue;
      }

      const angle = Math.atan2(position.y - center.y, position.x - center.x);
      const size = unit * 0.45;
      ctx.save();
      ctx.translate(cx + Math.cos(angle) * (radius - size), cy + Math.sin(angle) * (radius - size));
      ctx.rotate(angle);
      ctx.globalAlpha = contact.strength;
      ctx.fillStyle = contact.color;
      ctx.beginPath();
      ctx.moveTo(size, 0);
      ctx.lineTo(-size * 0.6, -size * 0.8);
      ctx.lineTo(-size * 0.6, size * 0.8);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * The arena's walls and obstacles around the radar's center, veiled by the radar's background with distance:
   * clear within the first ring, fading across the second, hidden in the third.
   */
  private drawRadarTerrain(
    ctx: CanvasRenderingContext2D, state: MinimapState, cx: number, cy: number, radius: number, scale: number
  ): void {
    const { arena } = state.game;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.translate(-state.center.x, -state.center.y);
    ctx.lineWidth = 1.2 / scale;
    tracePolygon(ctx, arena.boundary);
    ctx.strokeStyle = "rgba(95, 221, 207, 0.8)";
    ctx.stroke();

    for (const obstacle of arena.obstacles) {
      tracePolygon(ctx, obstacle);
      ctx.fillStyle = "rgba(95, 221, 207, 0.16)";
      ctx.fill();
      ctx.strokeStyle = "rgba(95, 221, 207, 0.7)";
      ctx.stroke();
    }

    ctx.restore();

    const veil = ctx.createRadialGradient(cx, cy, radius / RADAR_RANGE, cx, cy, radius * 2 / RADAR_RANGE);
    veil.addColorStop(0, "rgba(6, 20, 15, 0)");
    veil.addColorStop(1, RADAR_BACKGROUND);
    ctx.fillStyle = veil;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  }
}

function tracePolygon(ctx: CanvasRenderingContext2D, points: readonly Vector[]): void {
  ctx.beginPath();
  points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
  ctx.closePath();
}

/** The arena's floor, outer wall, and obstacles, flat and simple; `strength` dims the walls and obstacles. */
function drawTerrain(ctx: CanvasRenderingContext2D, game: Game, pixel: number, strength: number): void {
  const { arena } = game;
  ctx.fillStyle = "#0a121d";
  ctx.fillRect(0, 0, arena.width, arena.height);
  tracePolygon(ctx, arena.boundary);
  ctx.fillStyle = "#132431";
  ctx.fill();
  ctx.globalAlpha = strength;
  ctx.strokeStyle = RIM;
  ctx.lineWidth = pixel * 1.5;
  ctx.stroke();

  for (const obstacle of arena.obstacles) {
    tracePolygon(ctx, obstacle);
    ctx.fillStyle = "#2c4552";
    ctx.fill();
    ctx.strokeStyle = "#5f7d85";
    ctx.lineWidth = pixel;
    ctx.stroke();
  }

  ctx.globalAlpha = 1;
}

/** The part of the arena the main view shows, dashed. */
function drawOutline(ctx: CanvasRenderingContext2D, outline: Rect, pixel: number): void {
  ctx.strokeStyle = "rgba(232, 255, 252, 0.55)";
  ctx.lineWidth = pixel;
  ctx.setLineDash([pixel * 3, pixel * 3]);
  ctx.beginPath();
  ctx.rect(outline.x, outline.y, outline.width, outline.height);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** The player's tank. */
function drawPlayer(ctx: CanvasRenderingContext2D, game: Game, dot: number, pixel: number): void {
  const player = game.tanks[0];

  if (!player.alive) {
    return;
  }

  ctx.fillStyle = player.color;
  ctx.strokeStyle = "#e8fffc";
  ctx.lineWidth = pixel * 1.5;
  ctx.beginPath();
  ctx.arc(player.position.x, player.position.y, dot, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}
