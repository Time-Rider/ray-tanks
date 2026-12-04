import type { Vector } from "./geometry.ts";
import type { PlayabilityReport } from "./map-playability.ts";
import { MAP_HEIGHT, MAP_WIDTH, type Polygon } from "./map-polygons.ts";
import { drawArenaFloor, drawObstacles } from "./render.ts";

export type EditorTool = "none" | "draw" | "erase";

export interface EditorView {
  tool: EditorTool;
  /** The map's outer wall. */
  boundary: readonly Vector[];
  polygons: readonly Polygon[];
  /** Points of the polygon being drawn. */
  draft: readonly Vector[];
  /** Pointer position in map units while it is over the edit area. */
  pointer: Vector | null;
  /** Whether a point may be placed at the pointer. */
  pointerValid: boolean;
  /** Polygon the eraser would delete. */
  hovered: number;
  /** Result of the last playability check; its cut-off areas are shaded and polygons outside the wall outlined. */
  playability: PlayabilityReport | null;
}

let cutOffLayer: { report: PlayabilityReport; width: number; height: number; canvas: HTMLCanvasElement } | null = null;

/**
 * Shades every place a tank could occupy in the cut-off areas. It has thousands of circles, so it is
 * drawn once per check (and canvas size) and reused while the pointer moves.
 */
function cutOffAreas(report: PlayabilityReport, width: number, height: number): HTMLCanvasElement | null {
  if (report.cutOff.length === 0) {
    return null;
  }

  if (cutOffLayer?.report === report && cutOffLayer.width === width && cutOffLayer.height === height) {
    return cutOffLayer.canvas;
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    return null;
  }

  ctx.setTransform(width / MAP_WIDTH, 0, 0, height / MAP_HEIGHT, 0, 0);
  const path = new Path2D();

  for (const area of report.cutOff) {
    for (const point of area) {
      path.moveTo(point.x + report.radius, point.y);
      path.arc(point.x, point.y, report.radius, 0, Math.PI * 2);
    }
  }

  ctx.fillStyle = "rgba(255, 122, 112, 0.32)";
  ctx.fill(path);
  cutOffLayer = { report, width, height, canvas };
  return canvas;
}

const INVALID = "#ff7a70";
const DRAFT = "#6cf4dc";

function tracePath(ctx: CanvasRenderingContext2D, points: readonly Vector[], close: boolean): void {
  ctx.beginPath();

  for (const [index, point] of points.entries()) {
    if (index === 0) {
      ctx.moveTo(point.x, point.y);
    } else {
      ctx.lineTo(point.x, point.y);
    }
  }

  if (close) {
    ctx.closePath();
  }
}

function line(ctx: CanvasRenderingContext2D, from: Vector, to: Vector): void {
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, point: Vector, radius: number): void {
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
  ctx.fill();
}

/** Converts a pointer position to map units, ignoring the canvas border. */
export function mapPoint(canvas: HTMLCanvasElement, clientX: number, clientY: number): Vector {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, canvas.clientWidth);
  const height = Math.max(1, canvas.clientHeight);
  return {
    x: (clientX - rect.left - canvas.clientLeft) * MAP_WIDTH / width,
    y: (clientY - rect.top - canvas.clientTop) * MAP_HEIGHT / height
  };
}

export function drawEditor(canvas: HTMLCanvasElement, view: EditorView): void {
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    throw new Error("Your browser does not support the canvas renderer.");
  }

  const ratio = window.devicePixelRatio || 1;
  const displayWidth = Math.max(1, canvas.clientWidth);
  const pixelWidth = Math.round(displayWidth * ratio);
  const pixelHeight = Math.round(displayWidth * MAP_HEIGHT / MAP_WIDTH * ratio);

  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }

  // One CSS pixel in map units, so strokes and handles keep their on-screen size.
  const px = MAP_WIDTH / displayWidth;
  ctx.setTransform(pixelWidth / MAP_WIDTH, 0, 0, pixelHeight / MAP_HEIGHT, 0, 0);
  ctx.clearRect(0, 0, MAP_WIDTH, MAP_HEIGHT);
  // Canvas state persists between frames; obstacles must be drawn with the defaults the game uses.
  ctx.lineJoin = "miter";
  ctx.lineCap = "butt";
  ctx.setLineDash([]);
  // The floor and the cut-corner wall are drawn by the game's renderer, so the map looks as it will in the arena.
  drawArenaFloor(ctx, view.boundary, MAP_WIDTH, MAP_HEIGHT);

  const cutOff = view.playability && cutOffAreas(view.playability, pixelWidth, pixelHeight);

  if (cutOff) {
    ctx.drawImage(cutOff, 0, 0, MAP_WIDTH, MAP_HEIGHT);
  }

  // Polygons are drawn exactly as the game draws obstacles; the map uses the same units as an arena.
  drawObstacles(ctx, view.polygons, MAP_WIDTH, MAP_HEIGHT);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // Polygons from older maps can reach past the wall; they are outlined until they are deleted.
  for (const index of view.playability?.outside ?? []) {
    tracePath(ctx, view.polygons[index], true);
    ctx.strokeStyle = INVALID;
    ctx.lineWidth = 2.5 * px;
    ctx.stroke();
  }

  const doomed = view.tool === "erase" ? view.polygons[view.hovered] : undefined;

  if (doomed) {
    tracePath(ctx, doomed, true);
    ctx.fillStyle = "rgba(255, 122, 112, 0.3)";
    ctx.fill();
    ctx.strokeStyle = INVALID;
    ctx.lineWidth = 2.5 * px;
    ctx.stroke();
  }

  const { draft, pointer } = view;

  if (draft.length === 0) {
    if (view.tool === "draw" && pointer) {
      ctx.fillStyle = view.pointerValid ? DRAFT : INVALID;
      dot(ctx, pointer, 3 * px);
    }

    return;
  }

  if (draft.length >= 3) {
    tracePath(ctx, draft, true);
    ctx.fillStyle = "rgba(108, 244, 220, 0.08)";
    ctx.fill();
  }

  if (pointer) {
    ctx.setLineDash([6 * px, 6 * px]);
    ctx.lineWidth = 1.5 * px;

    if (draft.length >= 2) {
      ctx.strokeStyle = "rgba(108, 244, 220, 0.35)";
      line(ctx, pointer, draft[0]);
    }

    ctx.strokeStyle = view.pointerValid ? DRAFT : INVALID;
    line(ctx, draft[draft.length - 1], pointer);
    ctx.setLineDash([]);
  }

  tracePath(ctx, draft, false);
  ctx.strokeStyle = DRAFT;
  ctx.lineWidth = 2 * px;
  ctx.stroke();

  ctx.strokeStyle = DRAFT;
  ctx.lineWidth = 2 * px;
  ctx.beginPath();
  ctx.arc(draft[0].x, draft[0].y, 7 * px, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = DRAFT;

  for (const point of draft) {
    dot(ctx, point, 3.5 * px);
  }
}
