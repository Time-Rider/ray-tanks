import type { BotAwareness } from "./bot-awareness.ts";
import { FollowCamera, viewHalfSize } from "./camera.ts";
import type { Game, Tank } from "../game.ts";
import type { Vector } from "../geometry.ts";
import { KILL_SECONDS, Minimap, minimapRect, type Kill, type MinimapContact } from "./minimaps.ts";
import { FULL_VISIBILITY } from "./perception.ts";
import { drawProgressBar, renderScene, timerProgress, type ArenaLayer } from "../render.ts";
import type { Display, Rect } from "./view.ts";

/**
 * Periscope's screen: a close-up view that follows the player's tank, with soft edges, beside a narrow sidebar
 * holding a radar (with nearby terrain), a tiny map of the whole arena, and a contact list.
 *
 * Arrows on the view's edge, in each enemy's color, point to enemies the player has seen or spotted that are
 * out of view, and while the player waits to respawn the view becomes a kill cam following the tank that
 * destroyed them.
 */

/** The sidebar is this share of a wide canvas's width (or a tall canvas's height). */
const SIDEBAR_SHARE = 0.17;

export interface SidebarLayout {
  /** The view: the canvas but the sidebar. */
  view: Rect;
  /** The sidebar, on the right of a wide canvas or along the bottom of a tall one. */
  sidebar: Rect;
  /** The minimap, at the top (or left) of the sidebar. */
  minimap: Rect;
  unit: number;
}

/** The sidebar layout: a narrow sidebar holds the minimap, and the view fills the rest of the canvas. */
export function sidebarLayout(width: number, height: number, arena: { width: number; height: number }): SidebarLayout {
  const unit = Math.min(width, height) / 42;
  const pad = unit * 0.6;

  if (width >= height) {
    const side = Math.round(width * SIDEBAR_SHARE);
    const sidebar = { x: width - side, y: 0, width: side, height };
    const map = minimapRect({ x: 0, y: 0, width: side - pad * 2, height: height - pad * 2 }, arena);
    return {
      view: { x: 0, y: 0, width: width - side, height },
      sidebar,
      minimap: { x: sidebar.x + pad, y: pad, width: map.width, height: map.height },
      unit
    };
  }

  const side = Math.round(height * SIDEBAR_SHARE);
  const sidebar = { x: 0, y: height - side, width, height: side };
  const map = minimapRect({ x: 0, y: 0, width: width - pad * 2, height: side - pad * 2 }, arena);
  return {
    view: { x: 0, y: 0, width, height: height - side },
    sidebar,
    minimap: { x: pad, y: sidebar.y + pad, width: map.width, height: map.height },
    unit
  };
}

/** Where a ray from the rectangle's center at `angle` meets the rectangle shrunk by `inset` on every side. */
export function rectEdgePoint(rect: Rect, angle: number, inset: number): Vector {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const reach = Math.min(
    Math.abs(dx) > 1e-9 ? (rect.width / 2 - inset) / Math.abs(dx) : Infinity,
    Math.abs(dy) > 1e-9 ? (rect.height / 2 - inset) / Math.abs(dy) : Infinity
  );
  return { x: cx + dx * reach, y: cy + dy * reach };
}

export type ContactStatus = "in-sight" | "spotted" | "remembered" | "unknown" | "destroyed";

/** What the player knows of one enemy. */
export interface Contact {
  tank: Tank;
  status: ContactStatus;
  /** Where the player last saw the enemy, if they know. */
  position: Vector | null;
  /** Seconds since the enemy was last seen. */
  age: number;
  /** 1 while the enemy is seen, fading to 0 as the memory of it runs out. */
  strength: number;
}

/**
 * The status of every enemy for the player: in sight (within `viewRadius` of the view's center), spotted
 * elsewhere (such as by its laser), remembered from an earlier sighting, unknown, or destroyed.
 */
export function contacts(
  game: Game, awareness: BotAwareness | undefined, center: Vector, viewRadius: number, memorySeconds: number
): Contact[] {
  // The player's phantoms, if any, look like enemies here too.
  return game.tanksSeenBy(0).filter((tank) => tank.id !== 0).map((tank) => {
    const sighting = awareness?.sighting(tank.id);

    if (!tank.alive) {
      return { tank, status: "destroyed", position: null, age: 0, strength: 0 };
    }

    if (!sighting) {
      return { tank, status: "unknown", position: null, age: 0, strength: 0 };
    }

    const age = Math.max(0, game.time - sighting.seenAt);
    const inScope = Math.hypot(sighting.position.x - center.x, sighting.position.y - center.y) <= viewRadius;
    const status: ContactStatus = sighting.visible ? inScope ? "in-sight" : "spotted" : "remembered";
    const strength = sighting.visible ? 1 : Math.max(0, 1 - age / memorySeconds);
    return { tank, status, position: { ...sighting.position }, age, strength };
  });
}

export interface EdgeArrow {
  color: string;
  /** Bearing from the view's center, in radians, 0 pointing right (east) and increasing clockwise on screen. */
  angle: number;
  /** Opacity, fading as the memory of the enemy runs out. */
  strength: number;
}

/** Arrows for enemies the player knows of that are beyond `viewRadius` of the view's center, pointing to them. */
export function edgeArrows(list: readonly Contact[], center: Vector, viewRadius: number): EdgeArrow[] {
  return list.flatMap((contact) => {
    const { position } = contact;

    if (!position || contact.strength <= 0 ||
      Math.hypot(position.x - center.x, position.y - center.y) <= viewRadius) {
      return [];
    }

    return [{
      color: contact.tank.color,
      angle: Math.atan2(position.y - center.y, position.x - center.x),
      strength: contact.strength
    }];
  });
}

const STATUS_TEXT: Record<ContactStatus, (contact: Contact) => string> = {
  "in-sight": () => "IN SIGHT",
  spotted: () => "SPOTTED",
  remembered: (contact) => `SEEN ${contact.age.toFixed(1)}s AGO`,
  unknown: () => "NO CONTACT",
  destroyed: () => "DESTROYED"
};

/** The status as the contact list shows it; `compact` shortens it for a narrow sidebar. */
export function contactText(contact: Contact, compact = false): string {
  return compact && contact.status === "remembered" ? `${contact.age.toFixed(1)}s AGO` : STATUS_TEXT[contact.status](contact);
}

const BACKGROUND = "#070d15";

const RIM = "#5fddcf";

/** Follows the player, or their killer while they wait to respawn, and works out what the player knows. */
class Tracker {
  readonly game: Game;
  readonly viewRadius: number;
  private readonly camera: FollowCamera;
  private readonly memorySeconds: number;
  private killerId: number | null = null;
  /** The player's kills still being shown, oldest first. */
  private kills: Kill[] = [];

  constructor(game: Game, viewRadius: number) {
    this.game = game;
    this.viewRadius = viewRadius;
    this.memorySeconds = game.config.fog.botMemorySeconds;
    this.camera = new FollowCamera(game, viewRadius);
    game.onShot((shot) => {
      // The tank credited (a mirror may turn a beam back) is the killer.
      for (const { id, by } of shot.hits) {
        if (id === 0) {
          this.killerId = by;
        } else if (by === 0) {
          const victim = game.tanks[id];
          this.kills.push({ name: victim.name, color: victim.color, position: { ...victim.position }, time: shot.time });
        }
      }
    });
  }

  get killCam(): Tank | null {
    const player = this.game.tanks[0];
    return !player.alive && this.killerId !== null ? this.game.tanks[this.killerId] ?? null : null;
  }

  /** Moves the camera on to the current frame and returns where it is and what the player knows. */
  frame(): { center: Vector; killer: Tank | null; list: Contact[]; kills: Kill[] } {
    const killer = this.killCam;
    this.camera.follow(killer?.id ?? 0);
    const center = this.camera.center();
    this.kills = this.kills.filter((kill) => this.game.time - kill.time < KILL_SECONDS);
    return {
      center,
      killer,
      list: contacts(this.game, this.game.awarenessOf(0), center, this.viewRadius, this.memorySeconds),
      kills: [...this.kills]
    };
  }
}

export class PeriscopeDisplay implements Display {
  private readonly game: Game;
  private readonly tracker: Tracker;
  private readonly minimap = new Minimap();

  /** Shows `game` to the player through a view reaching `viewRadius` units above and below its center. */
  constructor(game: Game, viewRadius = game.config.periscope.viewRadius) {
    this.game = game;
    this.tracker = new Tracker(game, viewRadius);
  }

  /** The tank whose view is shown while the player waits to respawn: the tank that destroyed them. */
  get killCam(): Tank | null {
    return this.tracker.killCam;
  }

  draw(ctx: CanvasRenderingContext2D, pixelWidth: number, pixelHeight: number, arenaLayer?: ArenaLayer): void {
    const { center, killer, list, kills } = this.tracker.frame();
    const radius = this.tracker.viewRadius;
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, pixelWidth, pixelHeight);
    const layout = sidebarLayout(pixelWidth, pixelHeight, this.game.arena);
    const { view, sidebar, minimap, unit } = layout;
    const half = viewHalfSize(radius, view.width / view.height);
    const world = { x: center.x - half.x, y: center.y - half.y, width: half.x * 2, height: half.y * 2 };
    // Everything in view is visible; the view itself is the limit.
    renderScene(ctx, this.game, { world, screen: view }, FULL_VISIBILITY, arenaLayer);
    drawSoftEdges(ctx, view, Math.min(view.width, view.height) * 0.16);
    this.drawFrame(ctx, view, unit, killer);
    ctx.save();
    ctx.fillStyle = "#0a121d";
    ctx.fillRect(sidebar.x, sidebar.y, sidebar.width, sidebar.height);
    ctx.strokeStyle = "#2b4249";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sidebar.x + 0.5, sidebar.y + 0.5);
    ctx.lineTo(sidebar.x + (sidebar.y > 0 ? sidebar.width : 0) + 0.5, sidebar.y + (sidebar.y > 0 ? 0 : sidebar.height) + 0.5);
    ctx.stroke();
    ctx.restore();
    this.minimap.draw(ctx, minimap, unit, {
      game: this.game, center, viewRadius: radius, outline: world, contacts: minimapContacts(list), kills
    });
    // The contact list fills the rest of the sidebar: below the minimap, or beside it in a bottom bar.
    drawContacts(ctx, unit, sidebar.y === 0
      ? { x: sidebar.x, y: minimap.y + minimap.height + unit * 1.4, width: sidebar.width, height: sidebar.height - minimap.height - unit * 2 }
      : { x: minimap.x + minimap.width, y: minimap.y + unit * 0.4, width: sidebar.width - minimap.width - unit, height: sidebar.height - unit }, list, true);

    if (!killer) {
      for (const arrow of edgeArrows(list, center, radius)) {
        const size = unit * 0.9;
        drawArrow(ctx, rectEdgePoint(view, arrow.angle, size * 1.6), size, arrow);
      }
    }

    this.drawKillCam(ctx, killer, view.x + view.width / 2, view.y + unit * 2.5, unit);
  }

  /** A rectangular view's border, in the killer's color during the kill cam. */
  private drawFrame(ctx: CanvasRenderingContext2D, rect: Rect, unit: number, killer: Tank | null): void {
    const color = killer?.color ?? RIM;
    const width = Math.max(1, unit * (killer ? 0.3 : 0.12));
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = killer ? 1 : 0.6;
    ctx.lineWidth = width;
    ctx.strokeRect(rect.x + width / 2, rect.y + width / 2, rect.width - width, rect.height - width);
    ctx.restore();
  }

  private drawKillCam(ctx: CanvasRenderingContext2D, killer: Tank | null, x: number, y: number, unit: number): void {
    if (!killer) {
      return;
    }

    const player = this.game.tanks[0];
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = killer.color;
    ctx.font = `700 ${Math.round(unit * 1.2)}px monospace`;
    ctx.fillText(`KILL CAM · ${killer.name}`, x, y);
    // The player's respawn countdown, as a bar in the player's color.
    ctx.font = `700 ${Math.round(unit * 0.7)}px monospace`;
    ctx.fillStyle = player.color;
    ctx.fillText("RESPAWN", x, y + unit * 1.4);
    drawProgressBar(ctx, x, y + unit * 2.2, unit * 8, Math.max(2, unit * 0.35),
      timerProgress(player.respawnIn, this.game.config.tank.respawnSeconds), player.color);
    ctx.restore();
  }

  /** The instrument panel beside a circle or square view: the minimap and the contact list. */
}

function minimapContacts(list: readonly Contact[]): MinimapContact[] {
  return list.map((contact) => ({
    id: contact.tank.id,
    color: contact.tank.color,
    position: contact.position,
    visible: contact.status === "in-sight" || contact.status === "spotted",
    strength: contact.strength
  }));
}

/** Darkens a band along every edge of the view, fading inward. */
function drawSoftEdges(ctx: CanvasRenderingContext2D, rect: Rect, band: number): void {
  const edges: [number, number, number, number, Rect][] = [
    [rect.x, 0, rect.x + band, 0, { x: rect.x, y: rect.y, width: band, height: rect.height }],
    [rect.x + rect.width, 0, rect.x + rect.width - band, 0, { x: rect.x + rect.width - band, y: rect.y, width: band, height: rect.height }],
    [0, rect.y, 0, rect.y + band, { x: rect.x, y: rect.y, width: rect.width, height: band }],
    [0, rect.y + rect.height, 0, rect.y + rect.height - band, { x: rect.x, y: rect.y + rect.height - band, width: rect.width, height: band }]
  ];
  ctx.save();

  for (const [x0, y0, x1, y1, area] of edges) {
    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    gradient.addColorStop(0, "rgba(3, 8, 14, 0.92)");
    gradient.addColorStop(1, "rgba(3, 8, 14, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(area.x, area.y, area.width, area.height);
  }

  ctx.restore();
}

/** A triangle at `point`, pointing out along the arrow's bearing, in the enemy's color. */
function drawArrow(ctx: CanvasRenderingContext2D, point: Vector, size: number, arrow: EdgeArrow): void {
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.rotate(arrow.angle);
  ctx.globalAlpha = arrow.strength;
  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(-size * 0.7, -size * 0.75);
  ctx.lineTo(-size * 0.35, 0);
  ctx.lineTo(-size * 0.7, size * 0.75);
  ctx.closePath();
  ctx.fillStyle = arrow.color;
  ctx.shadowColor = arrow.color;
  ctx.shadowBlur = size;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = Math.max(1, size * 0.12);
  ctx.strokeStyle = "rgba(3, 8, 14, 0.8)";
  ctx.stroke();
  ctx.restore();
}

/**
 * One row per enemy in `area`, as many as fit: its color, name, and what the player knows of it, shortened if
 * `compact`.
 */
function drawContacts(
  ctx: CanvasRenderingContext2D, unit: number, area: Rect, list: readonly Contact[], compact = false
): void {
  const row = unit * 1.5;
  ctx.save();
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(unit * 0.7)}px monospace`;
  ctx.fillStyle = "#819395";
  ctx.textAlign = "left";

  if (area.y + row <= area.y + area.height) {
    ctx.fillText("CONTACTS", area.x + unit, area.y);
  }

  list.forEach((contact, index) => {
    const y = area.y + row * (index + 1);

    if (y + row / 2 > area.y + area.height) {
      return;
    }

    const live = contact.status === "in-sight" || contact.status === "spotted";
    ctx.globalAlpha = contact.status === "unknown" || contact.status === "destroyed" ? 0.45 : 1;
    ctx.fillStyle = contact.tank.color;
    ctx.beginPath();
    ctx.arc(area.x + unit * 1.3, y, unit * 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `700 ${Math.round(unit * 0.8)}px monospace`;
    ctx.textAlign = "left";
    ctx.fillText(contact.tank.name, area.x + unit * 2.2, y);
    ctx.font = `${Math.round(unit * 0.7)}px monospace`;
    ctx.textAlign = "right";
    ctx.fillStyle = live ? "#e8fffc" : "#819395";
    ctx.fillText(contactText(contact, compact), area.x + area.width - unit, y);
  });

  ctx.restore();
}
