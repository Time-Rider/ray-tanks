import type { GameConfig } from "../config.ts";
import type { Game, Shot, Tank } from "../game.ts";
import type { Vector } from "../geometry.ts";
import type { Perception } from "./perception.ts";
import { OUTSIDE } from "../render.ts";
import { viewScale, type Rect, type View } from "./view.ts";

/**
 * Fog of War game mode: the map stays visible under a semitransparent fog, but other tanks are hidden in it.
 * The observer sees clearly within a radius of their tank, and every fired laser cuts a clear path through the
 * fog that fades back over time, revealing whoever fired it and anything near its path.
 *
 * Everything is derived from one function, the clearness at a point (1 clear, 0 fully fogged). Clear areas have
 * smooth edges in space (`fadeWidth`) and fade smoothly in time, so nothing appears or vanishes abruptly.
 * The fog is drawn by sampling clearness on a coarse grid and letting the canvas smoothly scale it up.
 */

export type FogSettings = GameConfig["fog"];

/** Seconds the vision takes to fade out where the observer died and back in where they respawn. */
export const RESPAWN_FADE_SECONDS = 0.5;
/** Most fog samples computed per drawn frame; larger views use coarser samples. */
export const MAX_FOG_SAMPLES = 32_000;
/** Fog samples are at least this many screen pixels apart; finer ones would not look any smoother. */
const MIN_SAMPLE_PIXELS = 2;
const FOG_COLOR = { r: 3, g: 8, b: 14 };

/**
 * The color of the arena's background under fog as opaque as `opacity`: what the fogged view shows at its edges,
 * so the space around it (such as in full screen) can match.
 */
export function fogBackdrop(opacity: number): string {
  const background = OUTSIDE.match(/[0-9a-f]{2}/gi)?.map((pair) => parseInt(pair, 16)) ?? [0, 0, 0];
  const fog = [FOG_COLOR.r, FOG_COLOR.g, FOG_COLOR.b];
  const mixed = background.map((channel, index) => Math.round(channel + (fog[index] - channel) * opacity));
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/** A clear area: points within `reach` of its shape are clear, and the fog returns over the fade width beyond. */
export type ClearSource =
  | { kind: "disc"; center: Vector; reach: number; strength: number }
  | { kind: "path"; points: readonly Vector[]; reach: number; strength: number };

/** Clearness samples: sample (column, row) is at (x + (column + 0.5) * cell, y + (row + 0.5) * cell). */
export interface ClearnessGrid {
  x: number;
  y: number;
  cell: number;
  columns: number;
  rows: number;
  values: Float32Array;
}

/** 0 at or below `edge0`, 1 at or above `edge1`, with a smooth S-curve between. */
export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 <= edge0) {
    return value < edge0 ? 0 : 1;
  }

  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Clearness at `gap` units outside a clear area whose edge fades over `fade` units. */
function edgeClearness(gap: number, fade: number): number {
  return 1 - smoothstep(0, fade, gap);
}

// Math.sqrt rather than Math.hypot: these run for every fog sample, and hypot is much slower.
function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const squared = dx * dx + dy * dy;
  const t = squared > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / squared)) : 0;
  const ox = px - ax - t * dx;
  const oy = py - ay - t * dy;
  return Math.sqrt(ox * ox + oy * oy);
}

function sourceDistance(source: ClearSource, x: number, y: number): number {
  if (source.kind === "disc") {
    return segmentDistance(x, y, source.center.x, source.center.y, source.center.x, source.center.y);
  }

  const { points } = source;
  let nearest = points.length === 1 ? segmentDistance(x, y, points[0].x, points[0].y, points[0].x, points[0].y) : Infinity;

  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1];
    const b = points[index];
    nearest = Math.min(nearest, segmentDistance(x, y, a.x, a.y, b.x, b.y));
  }

  return nearest;
}

/** Clearness at a point: the clearest any source makes it. */
export function clearnessAt(point: Vector, sources: readonly ClearSource[], fade: number): number {
  let result = 0;

  for (const source of sources) {
    if (source.strength > result) {
      const value = source.strength * edgeClearness(sourceDistance(source, point.x, point.y) - source.reach, fade);
      result = Math.max(result, value);
    }
  }

  return result;
}

/**
 * Raises the samples of one row, within a column range, to the clearness of a segment (a disc when a = b)
 * that clears `reach` units around it with the given strength.
 */
function raiseRow(
  grid: ClearnessGrid, row: number, firstColumn: number, lastColumn: number,
  a: Vector, b: Vector, reach: number, fade: number, strength: number
): void {
  const { values, columns, cell } = grid;
  const y = grid.y + (row + 0.5) * cell;
  const limit = reach + fade;
  const start = Math.max(0, firstColumn);
  const end = Math.min(columns - 1, lastColumn);

  for (let column = start, index = row * columns + start; column <= end; column++, index++) {
    // A sample already this clear cannot be raised.
    if (values[index] >= strength) {
      continue;
    }

    const distance = segmentDistance(grid.x + (column + 0.5) * cell, y, a.x, a.y, b.x, b.y);

    if (distance < limit) {
      const value = strength * edgeClearness(distance - reach, fade);

      if (value > values[index]) {
        values[index] = value;
      }
    }
  }
}

/** Index range of samples whose coordinates lie within [low, high], given the grid origin along that axis. */
function sampleRange(origin: number, cell: number, low: number, high: number): [number, number] {
  return [Math.ceil((low - origin) / cell - 0.5), Math.floor((high - origin) / cell - 0.5)];
}

/**
 * Samples clearness over `area` every `cell` units. Each source only visits the samples it can affect:
 * a disc its bounding square, and each path segment, row by row, the span of the band around it.
 * `reuse` is filled instead of allocating when it has the same size.
 */
export function rasterizeClearness(
  area: Rect, cell: number, sources: readonly ClearSource[], fade: number, reuse?: ClearnessGrid
): ClearnessGrid {
  const columns = Math.max(1, Math.ceil(area.width / cell));
  const rows = Math.max(1, Math.ceil(area.height / cell));
  const grid: ClearnessGrid = reuse && reuse.columns === columns && reuse.rows === rows
    ? Object.assign(reuse, { x: area.x, y: area.y, cell })
    : { x: area.x, y: area.y, cell, columns, rows, values: new Float32Array(columns * rows) };
  grid.values.fill(0);

  for (const source of sources) {
    if (source.strength <= 0) {
      continue;
    }

    const range = source.reach + fade;

    if (source.kind === "disc") {
      const { x, y } = source.center;
      const [firstRow, lastRow] = sampleRange(grid.y, cell, y - range, y + range);
      const [firstColumn, lastColumn] = sampleRange(grid.x, cell, x - range, x + range);

      for (let row = Math.max(0, firstRow); row <= Math.min(rows - 1, lastRow); row++) {
        raiseRow(grid, row, firstColumn, lastColumn, source.center, source.center, source.reach, fade, source.strength);
      }

      continue;
    }

    const { points } = source;

    for (let index = 0; index < Math.max(1, points.length - 1); index++) {
      const a = points[index];
      const b = points[Math.min(index + 1, points.length - 1)];
      const [firstRow, lastRow] = sampleRange(grid.y, cell, Math.min(a.y, b.y) - range, Math.max(a.y, b.y) + range);

      for (let row = Math.max(0, firstRow); row <= Math.min(rows - 1, lastRow); row++) {
        const y = grid.y + (row + 0.5) * cell;
        let low = Math.min(a.x, b.x);
        let high = Math.max(a.x, b.x);

        // Points within range of the segment are within range of its part whose y is within range of the row.
        if (b.y !== a.y) {
          const first = Math.max(0, Math.min((y - range - a.y) / (b.y - a.y), (y + range - a.y) / (b.y - a.y)));
          const last = Math.min(1, Math.max((y - range - a.y) / (b.y - a.y), (y + range - a.y) / (b.y - a.y)));
          const start = a.x + first * (b.x - a.x);
          const end = a.x + last * (b.x - a.x);
          low = Math.min(start, end);
          high = Math.max(start, end);
        }

        const [firstColumn, lastColumn] = sampleRange(grid.x, cell, low - range, high + range);
        raiseRow(grid, row, firstColumn, lastColumn, a, b, source.reach, fade, source.strength);
      }
    }
  }

  return grid;
}

/** Writes fog pixels for the grid: the fog color, as opaque as `opacity` where nothing is clear. */
export function shadePixels(grid: ClearnessGrid, opacity: number, pixels: Uint8ClampedArray): void {
  for (let index = 0; index < grid.values.length; index++) {
    const offset = index * 4;
    pixels[offset] = FOG_COLOR.r;
    pixels[offset + 1] = FOG_COLOR.g;
    pixels[offset + 2] = FOG_COLOR.b;
    pixels[offset + 3] = Math.round(255 * opacity * (1 - grid.values[index]));
  }
}

/** A canvas the fog image is put on before being scaled onto the view. */
export type LayerFactory = () => HTMLCanvasElement;

const defaultLayer: LayerFactory = () => document.createElement("canvas");

interface Trail {
  points: readonly Vector[];
  time: number;
}

interface FadingVision {
  center: Vector;
  since: number;
}

export class FogOfWar implements Perception {
  private readonly game: Game;
  private readonly observer: Tank;
  private readonly settings: FogSettings;
  private readonly createLayer: LayerFactory;
  private readonly stopListening: () => void;
  private trails: Trail[] = [];
  private fadingVisions: FadingVision[] = [];
  private spawnedAt: number;
  private visionFadesIn = false;
  private lastPosition: Vector;
  private syncedAt = -1;
  private grid: ClearnessGrid | undefined;
  private layer: HTMLCanvasElement | undefined;
  private image: ImageData | undefined;
  /** Game time and view of the fog image on the layer, which is reused while neither changes (such as when paused). */
  private layerKey = "";

  /**
   * Shows the game as seen by the tank `observerId` (the player by default), with the game's fog settings
   * unless others are given. It listens for shots from now on, so create it with the game; call `dispose`
   * if it is dropped while the game goes on.
   */
  constructor(game: Game, observerId = 0, createLayer: LayerFactory = defaultLayer, settings: FogSettings = game.config.fog) {
    const observer = game.tanks.find((tank) => tank.id === observerId);

    if (!observer) {
      throw new Error(`Fog of War needs an observer tank; there is no tank ${observerId}.`);
    }

    this.game = game;
    this.observer = observer;
    this.settings = settings;
    this.createLayer = createLayer;
    this.spawnedAt = observer.spawnedAt;
    this.lastPosition = { ...observer.position };
    this.stopListening = game.onShot((shot: Shot) => {
      for (const points of shot.beams) {
        this.trails.push({ points, time: shot.time });
      }
    });
  }

  dispose(): void {
    this.stopListening();
  }

  /** The clear areas at the current game time. */
  sources(): ClearSource[] {
    this.sync();
    const now = this.game.time;
    const { visionRadius, revealSeconds, revealWidth } = this.settings;
    const fade = (since: number, duration: number) => smoothstep(0, 1, (now - since) / duration);
    const sources: ClearSource[] = [{
      kind: "disc",
      center: this.observer.position,
      reach: visionRadius,
      strength: this.visionFadesIn ? fade(this.spawnedAt, RESPAWN_FADE_SECONDS) : 1
    }];

    for (const vision of this.fadingVisions) {
      sources.push({
        kind: "disc",
        center: vision.center,
        reach: visionRadius,
        strength: 1 - fade(vision.since, RESPAWN_FADE_SECONDS)
      });
    }

    for (const trail of this.trails) {
      sources.push({
        kind: "path",
        points: trail.points,
        reach: revealWidth / 2,
        strength: 1 - fade(trail.time, revealSeconds)
      });
    }

    return sources;
  }

  /** Clearness, from 0 (fog) to 1 (clear), at a point. */
  visibilityAt(point: Vector): number {
    return clearnessAt(point, this.sources(), this.settings.fadeWidth);
  }

  tankVisibility(tank: Tank): number {
    return tank.id === this.observer.id ? 1 : this.visibilityAt(tank.position);
  }

  drawShade(ctx: CanvasRenderingContext2D, view: View): void {
    const { world, screen } = view;
    this.layer ??= this.createLayer();
    const layer = this.layer;
    const key = [this.game.time, world.x, world.y, world.width, world.height, screen.width, screen.height].join();

    if (key !== this.layerKey || !this.grid) {
      const scale = viewScale(view);
      const cell = Math.max(MIN_SAMPLE_PIXELS / Math.min(scale.x, scale.y),
        Math.sqrt(world.width * world.height / MAX_FOG_SAMPLES));
      // Samples sit on a grid fixed to the world, so they do not shift across the fog as a camera moves.
      // One extra sample on every side keeps the smoothed image edges outside the view.
      const x = (Math.floor(world.x / cell) - 1) * cell;
      const y = (Math.floor(world.y / cell) - 1) * cell;
      const area = {
        x,
        y,
        width: (Math.ceil((world.x + world.width) / cell) + 1) * cell - x,
        height: (Math.ceil((world.y + world.height) / cell) + 1) * cell - y
      };
      const grid = rasterizeClearness(area, cell, this.sources(), this.settings.fadeWidth, this.grid);
      this.grid = grid;
      const layerContext = layer.getContext("2d");

      if (!layerContext) {
        throw new Error("Your browser does not support the canvas renderer.");
      }

      if (layer.width !== grid.columns || layer.height !== grid.rows || !this.image) {
        layer.width = grid.columns;
        layer.height = grid.rows;
        this.image = layerContext.createImageData(grid.columns, grid.rows);
      }

      shadePixels(grid, this.settings.shadeOpacity, this.image.data);
      layerContext.putImageData(this.image, 0, 0);
      this.layerKey = key;
    }

    const grid = this.grid;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(layer, grid.x, grid.y, grid.columns * grid.cell, grid.rows * grid.cell);
    ctx.restore();
  }

  /** Notices respawns of the observer and forgets clear areas that have faded completely. */
  private sync(): void {
    const now = this.game.time;

    if (now === this.syncedAt && this.observer.spawnedAt === this.spawnedAt) {
      return;
    }

    if (this.observer.spawnedAt !== this.spawnedAt) {
      // The vision stays where the observer was last seen (where they died) and fades there.
      this.fadingVisions.push({ center: this.lastPosition, since: this.observer.spawnedAt });
      this.spawnedAt = this.observer.spawnedAt;
      this.visionFadesIn = true;
    }

    this.lastPosition = { ...this.observer.position };
    this.fadingVisions = this.fadingVisions.filter((vision) => now - vision.since < RESPAWN_FADE_SECONDS);
    this.trails = this.trails.filter((trail) => now - trail.time < this.settings.revealSeconds);
    this.syncedAt = now;
  }
}
