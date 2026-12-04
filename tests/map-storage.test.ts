import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clonePolygons, samePolygons, createMapId, deleteMap, loadMaps, MAP_NAME_MAX_LENGTH, MAP_STORAGE_KEY, saveMap, validateMapName,
  type MapStorage, type StoredMap
} from "../src/map-storage.ts";
import { MEDIUM_CORNER_CUTS } from "../src/arena-boundary.ts";

class MemoryStorage implements MapStorage {
  readonly values = new Map<string, string>();
  writes = 0;

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.writes++;
    this.values.set(key, value);
  }
}

function storageWith(value: unknown): MemoryStorage {
  const storage = new MemoryStorage();
  storage.values.set(MAP_STORAGE_KEY, typeof value === "string" ? value : JSON.stringify(value));
  return storage;
}

const time = new Date("2026-01-02T03:04:05.000Z");
const later = new Date("2026-01-03T00:00:00.000Z");
let nextId = 0;
const ids = () => `id-${++nextId}`;

function map(id: string, name: string): StoredMap {
  return {
    id,
    name,
    createdAt: time.toISOString(),
    updatedAt: time.toISOString(),
    polygons: [],
    cuts: [...MEDIUM_CORNER_CUTS]
  };
}

const triangle = [{ x: 10, y: 10 }, { x: 100, y: 10 }, { x: 50, y: 80 }];

test("map storage starts empty when nothing has been saved", () => {
  assert.deepEqual(loadMaps(new MemoryStorage()), []);
});

test("saving a new map stores a versioned record and returns it", () => {
  const storage = new MemoryStorage();
  const { map: saved, maps } = saveMap(storage, { id: null, name: "  Canyon  ", polygons: [] }, time, () => "canyon");
  assert.deepEqual(saved, map("canyon", "Canyon"));
  assert.deepEqual(maps, [saved]);
  assert.deepEqual(JSON.parse(storage.getItem(MAP_STORAGE_KEY) ?? ""), {
    version: 3,
    maps: [saved]
  });
  assert.deepEqual(loadMaps(storage), [saved]);
});

test("maps are listed by name using natural, case-insensitive order", () => {
  const storage = new MemoryStorage();

  for (const name of ["zeta", "Arena 10", "arena 2", "Beta"]) {
    saveMap(storage, { id: null, name, polygons: [] }, time, ids);
  }

  assert.deepEqual(loadMaps(storage).map((item) => item.name), ["arena 2", "Arena 10", "Beta", "zeta"]);
});

test("saving an existing map renames it and keeps its id and creation time", () => {
  const storage = new MemoryStorage();
  const first = saveMap(storage, { id: null, name: "Old", polygons: [] }, time, () => "a").map;
  saveMap(storage, { id: null, name: "Other", polygons: [] }, time, () => "b");
  const { map: renamed, maps } = saveMap(storage, { id: first.id, name: "New", polygons: [] }, later);
  assert.deepEqual(renamed, {
    id: "a",
    name: "New",
    createdAt: time.toISOString(),
    updatedAt: later.toISOString(),
    polygons: [],
    cuts: [...MEDIUM_CORNER_CUTS]
  });
  assert.deepEqual(maps.map((item) => item.id), ["a", "b"]);
  assert.deepEqual(loadMaps(storage), maps);
});

test("saving re-reads storage so maps added elsewhere are kept", () => {
  const storage = new MemoryStorage();
  saveMap(storage, { id: null, name: "Mine", polygons: [] }, time, () => "mine");
  storage.setItem(MAP_STORAGE_KEY, JSON.stringify({
    version: 2,
    maps: [map("mine", "Mine"), map("theirs", "Theirs")]
  }));
  const { maps } = saveMap(storage, { id: "mine", name: "Mine 2", polygons: [] }, later);
  assert.deepEqual(maps.map((item) => item.name), ["Mine 2", "Theirs"]);
});

test("saving a map deleted elsewhere stores it again under the same id", () => {
  const storage = new MemoryStorage();
  const { map: saved } = saveMap(storage, { id: "gone", name: "Back", polygons: [] }, later);
  assert.deepEqual(saved, {
    id: "gone",
    name: "Back",
    createdAt: later.toISOString(),
    updatedAt: later.toISOString(),
    polygons: [],
    cuts: [...MEDIUM_CORNER_CUTS]
  });
});

test("map names are required, length-limited, and unique ignoring case", () => {
  const maps = [map("a", "Canyon")];
  assert.throws(() => validateMapName("   ", maps), /Map name is required/);
  assert.throws(() => validateMapName("x".repeat(MAP_NAME_MAX_LENGTH + 1), maps), /at most 60 characters/);
  assert.equal(validateMapName(` ${"x".repeat(MAP_NAME_MAX_LENGTH)} `, maps), "x".repeat(MAP_NAME_MAX_LENGTH));
  assert.throws(() => validateMapName(" canyon ", maps), /A map named "canyon" already exists/);
  assert.throws(() => validateMapName("CANYON", maps, "b"), /already exists/);
  assert.equal(validateMapName("canyon", maps, "a"), "canyon");
  assert.equal(validateMapName("Cañyon", maps), "Cañyon");
});

test("invalid names are rejected without writing to storage", () => {
  const storage = new MemoryStorage();
  saveMap(storage, { id: null, name: "Canyon", polygons: [] }, time, ids);
  const before = storage.getItem(MAP_STORAGE_KEY);
  const writes = storage.writes;
  assert.throws(() => saveMap(storage, { id: null, name: "canyon", polygons: [] }, time, ids), /already exists/);
  assert.throws(() => saveMap(storage, { id: null, name: "", polygons: [] }, time, ids), /required/);
  assert.equal(storage.writes, writes);
  assert.equal(storage.getItem(MAP_STORAGE_KEY), before);
});

test("deleting removes only the requested map", () => {
  const storage = new MemoryStorage();
  saveMap(storage, { id: null, name: "A", polygons: [] }, time, () => "a");
  saveMap(storage, { id: null, name: "B", polygons: [] }, time, () => "b");
  assert.deepEqual(deleteMap(storage, "a").map((item) => item.id), ["b"]);
  assert.deepEqual(loadMaps(storage).map((item) => item.id), ["b"]);
  const writes = storage.writes;
  assert.deepEqual(deleteMap(storage, "missing").map((item) => item.id), ["b"]);
  assert.equal(storage.writes, writes);
});

test("unreadable saved data is reported instead of treated as empty", () => {
  assert.throws(() => loadMaps(storageWith("{broken")), /invalid JSON/);
  assert.throws(() => loadMaps(storageWith([])), /unsupported format/);
  assert.throws(() => loadMaps(storageWith({ version: 4, maps: [] })), /unsupported format \(expected version 3\)/);
  assert.throws(() => loadMaps(storageWith({ version: 2, maps: {} })), /unsupported format/);
  assert.throws(() => loadMaps(storageWith({ version: 2, maps: [{ ...map("a", "A"), name: " " }] })),
    /Saved map 1 is malformed/);
  assert.throws(() => loadMaps(storageWith({ version: 2, maps: [map("a", "A"), { ...map("b", "B"), updatedAt: "?" }] })),
    /Saved map 2 is malformed/);
  assert.throws(() => loadMaps(storageWith({ version: 2, maps: [map("a", "A"), map("a", "B")] })),
    /duplicate id \(a\)/);

  for (const polygons of [
    undefined,
    {},
    [triangle.slice(0, 2)],
    [[...triangle.slice(0, 2), { x: 1 }]],
    [[...triangle.slice(0, 2), { x: 1, y: "2" }]],
    [[...triangle.slice(0, 2), { x: 1, y: null }]],
    [[...triangle.slice(0, 2), null]]
  ]) {
    assert.throws(() => loadMaps(storageWith({ version: 2, maps: [{ ...map("a", "A"), polygons }] })),
      /Saved map 1 is malformed/, JSON.stringify(polygons));
  }
});

test("corrupt saved data is never overwritten by a save or delete", () => {
  const storage = storageWith("{broken");
  assert.throws(() => saveMap(storage, { id: null, name: "New", polygons: [] }, time, ids), /invalid JSON/);
  assert.throws(() => deleteMap(storage, "a"), /invalid JSON/);
  assert.equal(storage.writes, 0);
  assert.equal(storage.getItem(MAP_STORAGE_KEY), "{broken");
});

test("extra stored properties are dropped from loaded maps", () => {
  const storage = storageWith({
    version: 2,
    maps: [{ ...map("a", "A"), extra: true, polygons: [triangle.map((point) => ({ ...point, z: 1 }))] }]
  });
  assert.deepEqual(loadMaps(storage), [{ ...map("a", "A"), polygons: [triangle] }]);
});

test("polygons are saved with the map and copied rather than shared", () => {
  const storage = new MemoryStorage();
  const polygons = [triangle.map((point) => ({ ...point }))];
  const { map: saved } = saveMap(storage, { id: null, name: "Shapes", polygons }, time, () => "s");
  polygons[0][0].x = 999;
  polygons.push(triangle);
  assert.deepEqual(saved.polygons, [triangle]);
  assert.deepEqual(loadMaps(storage)[0].polygons, [triangle]);
  const { map: cleared } = saveMap(storage, { id: "s", name: "Shapes", polygons: [] }, later);
  assert.deepEqual(cleared.polygons, []);
  assert.deepEqual(loadMaps(storage)[0].polygons, []);
});

test("version 1 maps are upgraded with no polygons and rewritten as the current version on save", () => {
  const { polygons: _unused, ...legacy } = map("old", "Legacy");
  const storage = storageWith({ version: 1, maps: [legacy, { ...map("other", "Other"), polygons: "ignored" }] });
  assert.deepEqual(loadMaps(storage), [map("old", "Legacy"), map("other", "Other")]);
  saveMap(storage, { id: "old", name: "Legacy", polygons: [triangle] }, later);
  const stored = JSON.parse(storage.getItem(MAP_STORAGE_KEY) ?? "");
  assert.equal(stored.version, 3);
  assert.deepEqual(stored.maps.map((item: StoredMap) => item.polygons), [[triangle], []]);
});

const cuts = [0.07, 0.93, 0.2, 0.8, 0.88, 0.12, 0.79, 0.21] as const;

test("each map stores its wall's corner cuts", () => {
  const storage = new MemoryStorage();
  const { map: saved } = saveMap(storage, { id: null, name: "Walled", polygons: [], cuts }, time, () => "w");
  assert.deepEqual(saved.cuts, cuts);
  assert.deepEqual(loadMaps(storage)[0].cuts, cuts);
  // Saving without cuts keeps the map's own; new maps without cuts get medium ones.
  assert.deepEqual(saveMap(storage, { id: "w", name: "Renamed", polygons: [] }, later).map.cuts, cuts);
  assert.deepEqual(saveMap(storage, { id: null, name: "Plain", polygons: [] }, later, () => "p").map.cuts,
    MEDIUM_CORNER_CUTS);
  const changed = [...cuts] as [number, number, number, number, number, number, number, number];
  changed[0] = 0.1;
  assert.deepEqual(saveMap(storage, { id: "w", name: "Renamed", polygons: [], cuts: changed }, later).map.cuts, changed);
});

test("version 2 maps get the medium corner cuts their wall always had", () => {
  const { cuts: _unused, ...older } = { ...map("old", "Older"), polygons: [triangle] };
  const storage = storageWith({ version: 2, maps: [older] });
  assert.deepEqual(loadMaps(storage), [{ ...map("old", "Older"), polygons: [triangle] }]);
  assert.deepEqual(loadMaps(storage)[0].cuts, MEDIUM_CORNER_CUTS);
});

test("missing or out-of-range corner cuts are malformed, and invalid cuts are not saved", () => {
  for (const bad of [undefined, [], [...cuts, 0.5], cuts.slice(0, 7), [0.2, ...cuts.slice(1)], ["0.1", ...cuts.slice(1)],
    [Number.NaN, ...cuts.slice(1)]]) {
    assert.throws(() => loadMaps(storageWith({ version: 3, maps: [{ ...map("a", "A"), cuts: bad }] })),
      /Saved map 1 is malformed/, JSON.stringify(bad));
  }

  const storage = new MemoryStorage();
  const wrong = [0.5, ...cuts.slice(1)] as unknown as typeof cuts;
  assert.throws(() => saveMap(storage, { id: null, name: "Bad", polygons: [], cuts: wrong }, time, ids), /wall is invalid/);
  assert.equal(storage.writes, 0);
});

test("polygon lists compare by value and clone deeply", () => {
  const copy = clonePolygons([triangle]);
  assert.deepEqual(copy, [triangle]);
  assert.notEqual(copy[0], triangle);
  assert.notEqual(copy[0][0], triangle[0]);
  assert.equal(samePolygons([triangle], copy), true);
  assert.equal(samePolygons([], []), true);
  assert.equal(samePolygons([triangle], []), false);
  assert.equal(samePolygons([triangle], [triangle.slice(0, 2)]), false);
  assert.equal(samePolygons([triangle], [[...triangle.slice(0, 2), { x: 50, y: 81 }]]), false);
});

test("storage failures are explained and keep their cause", () => {
  const denied = new Error("denied");
  const blocked: MapStorage = {
    getItem: () => {
      throw denied;
    },
    setItem: () => undefined
  };
  assert.throws(() => loadMaps(blocked), (problem: Error) => {
    assert.equal(problem.message, "Browser storage is unavailable.");
    assert.equal(problem.cause, denied);
    return true;
  });

  const full = new Error("full");
  full.name = "QuotaExceededError";

  for (const [failure, text] of [[full, "browser storage is full"], [denied, "browser storage is unavailable"]] as const) {
    const storage: MapStorage = {
      getItem: () => null,
      setItem: () => {
        throw failure;
      }
    };
    assert.throws(() => saveMap(storage, { id: null, name: "A", polygons: [] }, time, ids), (problem: Error) => {
      assert.equal(problem.message, `Could not save maps: ${text}.`);
      assert.equal(problem.cause, failure);
      return true;
    });
  }
});

test("generated map ids avoid existing ids", (context) => {
  const uuids = ["taken", "fresh"];
  context.mock.method(globalThis.crypto, "randomUUID", () => uuids.shift());
  assert.equal(createMapId(new Set(["taken"])), "fresh");
});

test("generated map ids fall back when randomUUID is unavailable", (context) => {
  context.mock.property(globalThis.crypto, "randomUUID", undefined);
  const id = createMapId(new Set(), () => 0.5);
  assert.match(id, /^map-[0-9a-z]+-[0-9a-z]+$/);
});
