import { isCornerCuts, MEDIUM_CORNER_CUTS, type CornerCuts } from "./arena-boundary.ts";
import { MIN_POLYGON_POINTS, type Polygon } from "./map-polygons.ts";

export interface StoredMap {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  /** Closed polygons in arena units; the last point connects back to the first. */
  polygons: Polygon[];
  /** Corner cuts of the map's outer wall. */
  cuts: CornerCuts;
}

export interface MapDraft {
  id: string | null;
  name: string;
  polygons: readonly Polygon[];
  /** The wall's corner cuts; when omitted, a saved map keeps its cuts and a new map gets medium cuts. */
  cuts?: CornerCuts;
}

export type MapStorage = Pick<Storage, "getItem" | "setItem">;

export const MAP_STORAGE_KEY = "ray-tansk.maps";
export const MAP_STORAGE_VERSION = 3;
export const MAP_NAME_MAX_LENGTH = 60;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function parsePolygons(value: unknown): Polygon[] | null {
  if (!Array.isArray(value)) {
    return null;
  }

  const polygons: Polygon[] = [];

  for (const polygon of value) {
    if (!Array.isArray(polygon) || polygon.length < MIN_POLYGON_POINTS) {
      return null;
    }

    const points: Polygon = [];

    for (const point of polygon) {
      if (!isRecord(point) || typeof point.x !== "number" || typeof point.y !== "number" ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        return null;
      }

      points.push({ x: point.x, y: point.y });
    }

    polygons.push(points);
  }

  return polygons;
}

export function clonePolygons(polygons: readonly Polygon[]): Polygon[] {
  return polygons.map((polygon) => polygon.map((point) => ({ x: point.x, y: point.y })));
}

export function samePolygons(a: readonly Polygon[], b: readonly Polygon[]): boolean {
  return a.length === b.length && a.every((polygon, index) => polygon.length === b[index].length &&
    polygon.every((point, pointIndex) => point.x === b[index][pointIndex].x && point.y === b[index][pointIndex].y));
}

function sameName(a: string, b: string): boolean {
  return a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;
}

export function sortMaps(maps: readonly StoredMap[]): StoredMap[] {
  return [...maps].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) ||
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

function parseMaps(text: string): StoredMap[] {
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch (problem) {
    throw new Error("Saved maps contain invalid JSON.", { cause: problem });
  }

  // Version 1 maps had no polygons and version 2 maps no corner cuts (their wall always had medium cuts). They are
  // upgraded with none and medium cuts, and written back as the current version on the next save.
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2 && value.version !== MAP_STORAGE_VERSION) ||
    !Array.isArray(value.maps)) {
    throw new Error(`Saved maps use an unsupported format (expected version ${MAP_STORAGE_VERSION}).`);
  }

  const version = value.version;
  const ids = new Set<string>();

  return value.maps.map((item, index) => {
    const polygons = isRecord(item) ? version === 1 ? [] : parsePolygons(item.polygons) : null;
    const cuts = isRecord(item) ? version < MAP_STORAGE_VERSION ? MEDIUM_CORNER_CUTS : item.cuts : null;

    if (!isRecord(item) || typeof item.id !== "string" || item.id === "" || typeof item.name !== "string" ||
      item.name.trim() === "" || !isTimestamp(item.createdAt) || !isTimestamp(item.updatedAt) || !polygons ||
      !isCornerCuts(cuts)) {
      throw new Error(`Saved map ${index + 1} is malformed.`);
    }

    if (ids.has(item.id)) {
      throw new Error(`Saved maps contain a duplicate id (${item.id}).`);
    }

    ids.add(item.id);
    return {
      id: item.id,
      name: item.name,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      polygons,
      cuts: [...cuts]
    };
  });
}

/** Reads all saved maps, sorted by name. Missing data means no maps; unreadable data throws. */
export function loadMaps(storage: MapStorage): StoredMap[] {
  let text: string | null;

  try {
    text = storage.getItem(MAP_STORAGE_KEY);
  } catch (problem) {
    throw new Error("Browser storage is unavailable.", { cause: problem });
  }

  return text === null ? [] : sortMaps(parseMaps(text));
}

function writeMaps(storage: MapStorage, maps: readonly StoredMap[]): void {
  try {
    storage.setItem(MAP_STORAGE_KEY, JSON.stringify({
      version: MAP_STORAGE_VERSION,
      maps
    }));
  } catch (problem) {
    const reason = problem instanceof Error && problem.name === "QuotaExceededError"
      ? "browser storage is full"
      : "browser storage is unavailable";
    throw new Error(`Could not save maps: ${reason}.`, { cause: problem });
  }
}

/** Returns the trimmed name, or throws a message suitable for showing to the user. */
export function validateMapName(name: string, maps: readonly StoredMap[], id: string | null = null): string {
  const trimmed = name.trim();

  if (trimmed === "") {
    throw new Error("Map name is required.");
  }

  if (trimmed.length > MAP_NAME_MAX_LENGTH) {
    throw new Error(`Map name must be at most ${MAP_NAME_MAX_LENGTH} characters.`);
  }

  if (maps.some((map) => map.id !== id && sameName(map.name, trimmed))) {
    throw new Error(`A map named "${trimmed}" already exists.`);
  }

  return trimmed;
}

export function createMapId(existing: ReadonlySet<string>, random: () => number = Math.random): string {
  for (;;) {
    const id = globalThis.crypto?.randomUUID?.() ??
      `map-${Date.now().toString(36)}-${Math.floor(random() * 2 ** 48).toString(36)}`;

    if (!existing.has(id)) {
      return id;
    }
  }
}

/**
 * Creates (id null) or updates a map's name and polygons. Storage is re-read first so changes made
 * to other maps in another tab are not overwritten. An id that no longer exists
 * is saved again under the same id.
 */
export function saveMap(
  storage: MapStorage,
  draft: MapDraft,
  now: Date = new Date(),
  createId: (existing: ReadonlySet<string>) => string = createMapId
): { map: StoredMap; maps: StoredMap[] } {
  const maps = loadMaps(storage);
  const name = validateMapName(draft.name, maps, draft.id);
  const timestamp = now.toISOString();
  const polygons = clonePolygons(draft.polygons);
  const existing = draft.id === null ? undefined : maps.find((map) => map.id === draft.id);

  if (draft.cuts !== undefined && !isCornerCuts(draft.cuts)) {
    throw new Error("The map's wall is invalid.");
  }

  const cuts: CornerCuts = [...(draft.cuts ?? existing?.cuts ?? MEDIUM_CORNER_CUTS)];
  const map: StoredMap = existing
    ? { ...existing, name, polygons, cuts, updatedAt: timestamp }
    : {
        id: draft.id ?? createId(new Set(maps.map((item) => item.id))),
        name,
        createdAt: timestamp,
        updatedAt: timestamp,
        polygons,
        cuts
      };
  const updated = sortMaps([...maps.filter((item) => item.id !== map.id), map]);
  writeMaps(storage, updated);
  return { map, maps: updated };
}

/** Deletes a map by id; deleting a map that is already gone is not an error. */
export function deleteMap(storage: MapStorage, id: string): StoredMap[] {
  const maps = loadMaps(storage);
  const updated = maps.filter((map) => map.id !== id);

  if (updated.length !== maps.length) {
    writeMaps(storage, updated);
  }

  return updated;
}
