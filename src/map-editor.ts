import "./style.css";
import "./map-editor.css";
import { loadConfig } from "./config.ts";
import { drawEditor, mapPoint, type EditorTool } from "./map-editor-view.ts";
import { analyzePlayability, playabilityProblem, type PlayabilityReport } from "./map-playability.ts";
import { randomCornerCuts, type CornerCuts } from "./arena-boundary.ts";
import {
  closeProblem, MAP_WIDTH, mapBoundary, MIN_POINT_SPACING, MIN_POLYGON_POINTS, nextPointProblem, polygonAt, snapToMap,
  type Polygon
} from "./map-polygons.ts";
import { distance, type Vector } from "./geometry.ts";
import { GRID_SIZE } from "./render.ts";
import { Dropdown } from "./dropdown.ts";
import {
  clonePolygons, deleteMap, loadMaps, MAP_NAME_MAX_LENGTH, samePolygons, saveMap, type MapStorage, type StoredMap
} from "./map-storage.ts";

function element<T extends HTMLElement>(selector: string): T {
  const result = document.querySelector<T>(selector);

  if (!result) {
    throw new Error(`Missing page element: ${selector}`);
  }

  return result;
}

const form = element<HTMLFormElement>("#map-form");
const select = element<HTMLSelectElement>("#map-select");
/** The saved maps, as the game's styled dropdown, each with its polygon count and when it was last saved. */
const mapList = new Dropdown(select, {
  icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z" /><path d="M9 3v15M15 6v15" /></svg>',
  describe: (option) => option.dataset.description
});
const nameInput = element<HTMLInputElement>("#map-name");
const newButton = element<HTMLButtonElement>("#new-map");
const deleteButton = element<HTMLButtonElement>("#delete-map");
const saveButton = element<HTMLButtonElement>("#save-map");
const error = element<HTMLParagraphElement>("#map-error");
const status = element<HTMLSpanElement>("#map-status");
const count = element<HTMLSpanElement>("#map-count");
const drawButton = element<HTMLButtonElement>("#draw-polygon");
const eraseButton = element<HTMLButtonElement>("#erase-polygon");
const wallButton = element<HTMLButtonElement>("#randomize-wall");
const undoButton = element<HTMLButtonElement>("#undo");
const redoButton = element<HTMLButtonElement>("#redo");
const canvas = element<HTMLCanvasElement>("#edit-area");
const mode = element<HTMLDivElement>("#edit-mode");
const modeTitle = element<HTMLElement>("#edit-mode-title");
const modeHint = element<HTMLElement>("#edit-mode-hint");
const modeProblem = element<HTMLElement>("#edit-mode-problem");
const polygonCount = element<HTMLSpanElement>("#polygon-count");
const playabilityBox = element<HTMLDivElement>("#playability");
const playabilityTitle = element<HTMLElement>("#playability-title");
const playabilityDetail = element<HTMLElement>("#playability-detail");
const DRAFT = "";
/** How close (in CSS pixels) the eraser must be to a polygon edge to delete it. */
const ERASER_TOLERANCE = 4;
/** How close (in CSS pixels) a click must be to the first point to close the polygon: the ring drawn around it. */
const CLOSE_TOLERANCE = 8;
/** Undo keeps at most this many steps. */
const HISTORY_LIMIT = 200;

let storage: MapStorage;
let maps: StoredMap[] = [];
/** The saved map being edited, or null for a new map that has not been saved yet. */
let currentId: string | null = null;
/** Closed polygons of the map being edited, including unsaved changes. */
let polygons: Polygon[] = [];
/** Corner cuts of the map's outer wall, including unsaved changes, and the wall they make. */
let cuts: CornerCuts = randomCornerCuts(Math.random);
let boundary = mapBoundary(cuts);
/** The wall a new map started with, so changing it counts as an unsaved change (saved maps compare to their own). */
let initialCuts: CornerCuts = cuts;
/** Points of the polygon being drawn; it becomes part of the map once closed. */
let draft: Vector[] = [];
let tool: EditorTool = "none";
let pointer: Vector | null = null;
let problem = "";
let editorEnabled = false;
/** Tank radius from the default settings (config.json); maps are checked for tanks of this size. */
let tankRadius = 0;
/** Playability of `polygons`, refreshed whenever they change. */
let playability: PlayabilityReport | null = null;

/** What undo and redo restore: the map's polygons and wall, and the polygon being drawn. */
interface Snapshot {
  polygons: Polygon[];
  cuts: CornerCuts;
  draft: Vector[];
}

const undoStack: Snapshot[] = [];
const redoStack: Snapshot[] = [];

function message(problem: unknown): string {
  return problem instanceof Error ? problem.message : String(problem);
}

function showError(problem: unknown): void {
  error.textContent = message(problem);
  // The message is kept to one line; the tooltip shows it in full if it is cut off.
  error.title = error.textContent;
  error.classList.remove("hidden");
}

function clearError(): void {
  error.textContent = "";
  error.title = "";
  error.classList.add("hidden");
}

function current(): StoredMap | undefined {
  return maps.find((map) => map.id === currentId);
}

/** Whether the name, closed polygons, or wall differ from the saved map (or, for a new map, from how it started). */
function isDirty(): boolean {
  const saved = current();
  const savedCuts = saved?.cuts ?? initialCuts;
  return nameInput.value !== (saved?.name ?? "") || !samePolygons(polygons, saved?.polygons ?? []) ||
    cuts.some((cut, index) => cut !== savedCuts[index]);
}

/** Unsaved map changes or an unfinished polygon would be lost. */
function hasUnsavedWork(): boolean {
  return isDirty() || draft.length > 0;
}

/** Why the map cannot be saved right now, or null if it can. */
function saveBlocker(): string | null {
  if (!editorEnabled) {
    return "The editor is unavailable.";
  }

  if (nameInput.value.trim() === "") {
    return "Enter a map name to save the map.";
  }

  if (playability && playabilityProblem(playability)) {
    return "The map is not playable yet. See the check below the map.";
  }

  return isDirty() ? null : "There are no changes to save.";
}

function updateStatus(): void {
  status.textContent = isDirty() ? "UNSAVED CHANGES" : "";
  // Save is only offered when it would succeed; the tooltip says why it is not.
  const blocker = saveBlocker();
  saveButton.disabled = blocker !== null;
  saveButton.title = blocker ?? "Save this map";
}

function snapshot(): Snapshot {
  return { polygons: clonePolygons(polygons), cuts: [...cuts], draft: draft.map((point) => ({ ...point })) };
}

/** Records the current state before an edit, so it can be undone. */
function remember(): void {
  undoStack.push(snapshot());

  if (undoStack.length > HISTORY_LIMIT) {
    undoStack.shift();
  }

  redoStack.length = 0;
}

function restore(state: Snapshot): void {
  polygons = state.polygons;
  setWall(state.cuts);
  draft = state.draft;

  // An unfinished polygon can only be continued with the pencil.
  if (draft.length > 0) {
    tool = "draw";
  }

  problem = "";
  checkPlayability();
  refreshEditor();
}

function undo(): void {
  const previous = undoStack.pop();

  if (previous && editorEnabled) {
    redoStack.push(snapshot());
    restore(previous);
  }
}

function redo(): void {
  const next = redoStack.pop();

  if (next && editorEnabled) {
    undoStack.push(snapshot());
    restore(next);
  }
}

/** True when a click at `point` closes the polygon being drawn: it is within the ring around the first point. */
function closesDraft(point: Vector): boolean {
  const tolerance = Math.max(MIN_POINT_SPACING, CLOSE_TOLERANCE * MAP_WIDTH / Math.max(1, canvas.clientWidth));
  return tool === "draw" && draft.length >= MIN_POLYGON_POINTS && distance(point, draft[0]) <= tolerance;
}

function hoveredPolygon(): number {
  return tool === "erase" && pointer
    ? polygonAt(polygons, pointer, ERASER_TOLERANCE * MAP_WIDTH / Math.max(1, canvas.clientWidth))
    : -1;
}

function pointerProblem(): string | null {
  if (tool !== "draw" || !pointer) {
    return null;
  }

  return closesDraft(pointer)
    ? closeProblem(draft, polygons, boundary)
    : nextPointProblem(draft, snapToMap(pointer, boundary), polygons, boundary);
}

/** Where a click would place the next point: on the first point if it would close the polygon, else snapped. */
function previewPoint(at: Vector): Vector {
  return closesDraft(at) ? draft[0] : snapToMap(at, boundary);
}

function redraw(): void {
  const hovered = hoveredPolygon();
  canvas.classList.toggle("is-drawing", tool === "draw");
  canvas.classList.toggle("is-erasing", tool === "erase");
  drawEditor(canvas, {
    tool,
    boundary,
    polygons,
    draft,
    // While drawing, the preview shows where a click would place the point (snapped onto the wall if beyond it).
    pointer: tool === "none" || !pointer ? null : tool === "draw" ? previewPoint(pointer) : pointer,
    pointerValid: pointerProblem() === null,
    hovered,
    playability
  });
}

/** Re-checks whether tanks can reach every open area. Runs when the map's polygons change. */
function checkPlayability(): string | null {
  playability = analyzePlayability(polygons, tankRadius, undefined, boundary);
  const reason = playabilityProblem(playability);
  playabilityBox.dataset.state = reason ? "unplayable" : "playable";
  playabilityTitle.textContent = reason ? "NOT PLAYABLE" : "PLAYABLE";
  // Openings must fit a tank plus a little margin for the sampled check.
  const opening = Math.ceil((2 * tankRadius + 2 * playability.spacing) / 5) * 5;
  playabilityDetail.textContent = !reason
    ? "Tanks can reach every open area of the map with the default tank size."
    : playability.outside.length > 0
      ? `${reason} The polygons outlined in red need to be deleted and redrawn inside the wall, or randomize the ` +
        "wall again. The map cannot be saved until it is playable."
      : `${reason} Cut-off areas are shaded red. Connect them with openings at least ${opening} map units wide ` +
        `(a grid square is ${GRID_SIZE}) or fill them with polygons. The map cannot be saved until it is playable.`;
  return reason;
}

function updateMode(): void {
  const points = draft.length;
  const [title, hint] = !editorEnabled
    ? ["EDITING UNAVAILABLE", "The editor could not start. See the message in the map library above."]
    : tool === "draw"
      ? points === 0
        ? ["DRAW POLYGON", "Click in the map to place the first point."]
        : points < MIN_POLYGON_POINTS
          ? ["DRAW POLYGON", `${points} of ${MIN_POLYGON_POINTS} points placed. Click to add the next point. Esc cancels.`]
          : ["DRAW POLYGON", `${points} points placed. Click to add a point; click the first point or right-click to close. Esc cancels.`]
      : tool === "erase"
        ? ["DELETE POLYGON", polygons.length > 0
          ? "Click a polygon to delete it."
          : "There are no polygons to delete. Choose the pencil to draw one."]
        : ["NO TOOL SELECTED", "Choose the pencil to draw a polygon or the eraser to delete one."];
  mode.dataset.tool = tool;
  modeTitle.textContent = title;
  modeHint.textContent = hint;
  modeProblem.textContent = problem;
  // Both lines are cut off if they do not fit, so their tooltips show the full text.
  modeHint.title = hint;
  modeProblem.title = problem;
  undoButton.disabled = !editorEnabled || undoStack.length === 0;
  redoButton.disabled = !editorEnabled || redoStack.length === 0;
  drawButton.setAttribute("aria-pressed", String(tool === "draw"));
  eraseButton.setAttribute("aria-pressed", String(tool === "erase"));
  polygonCount.textContent = `${polygons.length} ${polygons.length === 1 ? "POLYGON" : "POLYGONS"}`;
}

/** Refreshes everything derived from the editing state. */
function refreshEditor(): void {
  updateMode();
  updateStatus();
  redraw();
}

/** When a map was last saved: "today", "yesterday", or its date. */
function savedOn(time: string): string {
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(new Date(time))) / 86_400_000);
  return days === 0 ? "today" : days === 1 ? "yesterday"
    : new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function renderLibrary(): void {
  const options = maps.map((map) => {
    const option = new Option(map.name, map.id, false, map.id === currentId);
    option.dataset.description = `${map.polygons.length} ${map.polygons.length === 1 ? "polygon" : "polygons"} · edited ${savedOn(map.updatedAt)}`;
    return option;
  });

  if (currentId === null) {
    options.unshift(new Option("New map (unsaved)", DRAFT, false, true));
  }

  select.replaceChildren(...options);
  select.value = currentId ?? DRAFT;
  mapList.refresh();
  count.textContent = `${maps.length} SAVED`;
  deleteButton.disabled = !editorEnabled || currentId === null;
}

function setWall(next: CornerCuts): void {
  cuts = next;
  boundary = mapBoundary(cuts);
}

function open(id: string | null): void {
  currentId = id;
  const map = current();
  nameInput.value = map?.name ?? "";
  polygons = clonePolygons(map?.polygons ?? []);
  // New maps get a random wall, as generated arenas do.
  setWall(map ? [...map.cuts] : randomCornerCuts(Math.random));
  initialCuts = cuts;
  // Each map has its own history.
  undoStack.length = 0;
  redoStack.length = 0;
  draft = [];
  problem = "";
  clearError();
  checkPlayability();
  renderLibrary();
  refreshEditor();
}

function confirmDiscard(): boolean {
  return !hasUnsavedWork() || window.confirm("Discard unsaved changes to this map?");
}

function setTool(next: EditorTool): void {
  // Putting the pencil down drops the unfinished polygon; undo brings it back.
  if (draft.length > 0) {
    remember();
  }

  tool = tool === next ? "none" : next;
  draft = [];
  problem = "";
  refreshEditor();
}

function addPoint(point: Vector): void {
  const next = snapToMap(point, boundary);
  const reason = nextPointProblem(draft, next, polygons, boundary);

  if (reason) {
    problem = reason;
  } else {
    remember();
    draft.push(next);
    problem = "";
  }

  refreshEditor();
}

function closePolygon(): void {
  if (draft.length === 0) {
    return;
  }

  const reason = closeProblem(draft, polygons, boundary);

  if (reason) {
    problem = reason;
  } else {
    remember();
    polygons.push(draft);
    draft = [];
    problem = "";
    checkPlayability();
  }

  refreshEditor();
}

function erasePolygon(): void {
  const index = hoveredPolygon();

  if (index < 0) {
    problem = polygons.length > 0 ? "No polygon here. Click inside a polygon to delete it." : "";
  } else {
    remember();
    polygons.splice(index, 1);
    problem = "";
    // Removing a polygon can also cut an area off, e.g. one that filled a ring of narrow gaps.
    checkPlayability();
  }

  refreshEditor();
}

function disableEditor(problem: unknown, advice: string): void {
  editorEnabled = false;

  for (const control of [
    select, nameInput, newButton, deleteButton, saveButton, drawButton, eraseButton, wallButton, undoButton, redoButton
  ]) {
    control.disabled = true;
  }

  updateMode();
  playabilityBox.hidden = true;
  error.classList.add("is-fatal");
  showError(`${message(problem)} ${advice}`);
  console.error(problem);
}

select.addEventListener("change", () => {
  if (!confirmDiscard()) {
    select.value = currentId ?? DRAFT;
    mapList.refresh();
    return;
  }

  open(select.value === DRAFT ? null : select.value);
});

newButton.addEventListener("click", () => {
  if (confirmDiscard()) {
    open(null);
    nameInput.focus();
  }
});

nameInput.addEventListener("input", () => {
  clearError();
  updateStatus();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();

  // Checked again here (it is fast) so an unplayable map can never be stored.
  const unplayable = checkPlayability();

  if (unplayable) {
    redraw();
    // The reason is explained below the map; the message stays short enough for one line.
    showError("Not saved: the map is not playable. See the check below the map.");
    return;
  }

  try {
    // An unfinished polygon is not part of the map; it stays on screen so drawing can continue.
    const result = saveMap(storage, {
      id: currentId,
      name: nameInput.value,
      polygons,
      cuts
    });
    maps = result.maps;
    currentId = result.map.id;
    nameInput.value = result.map.name;
    clearError();
    renderLibrary();
    refreshEditor();
    status.textContent = "SAVED";
  } catch (problem) {
    showError(problem);
  }
});

deleteButton.addEventListener("click", () => {
  const map = current();

  if (!map || !window.confirm(`Delete "${map.name}"? This cannot be undone.`)) {
    return;
  }

  try {
    const index = maps.indexOf(map);
    maps = deleteMap(storage, map.id);
    open(maps[Math.min(index, maps.length - 1)]?.id ?? null);
    status.textContent = "DELETED";
  } catch (problem) {
    showError(problem);
  }
});

drawButton.addEventListener("click", () => setTool("draw"));
eraseButton.addEventListener("click", () => setTool("erase"));

/** Gives the map a new random wall, like a generated arena's. Polygons that end up outside it are flagged. */
wallButton.addEventListener("click", () => {
  remember();
  setWall(randomCornerCuts(Math.random));
  problem = "";
  checkPlayability();
  refreshEditor();
});

canvas.addEventListener("pointermove", (event) => {
  pointer = mapPoint(canvas, event.clientX, event.clientY);
  redraw();
});

canvas.addEventListener("pointerleave", () => {
  pointer = null;
  redraw();
});

canvas.addEventListener("click", (event) => {
  if (!editorEnabled || event.button !== 0) {
    return;
  }

  pointer = mapPoint(canvas, event.clientX, event.clientY);

  if (tool === "draw") {
    // Clicking the first point closes the polygon, like a right-click.
    if (closesDraft(pointer)) {
      closePolygon();
    } else {
      addPoint(pointer);
    }
  } else if (tool === "erase") {
    erasePolygon();
  }
});

canvas.addEventListener("contextmenu", (event) => {
  if (!editorEnabled || tool !== "draw") {
    return;
  }

  event.preventDefault();
  closePolygon();
});

undoButton.addEventListener("click", undo);
redoButton.addEventListener("click", redo);

document.addEventListener("keydown", (event) => {
  // Text fields keep their own undo.
  const inField = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement;
  const key = event.key.toLowerCase();

  if ((event.ctrlKey || event.metaKey) && !event.altKey && !inField && (key === "z" || key === "y")) {
    event.preventDefault();

    if (key === "y" || event.shiftKey) {
      redo();
    } else {
      undo();
    }

    return;
  }

  if (event.key === "Escape" && draft.length > 0 && !inField) {
    event.preventDefault();
    remember();
    draft = [];
    problem = "";
    refreshEditor();
  }
});

window.addEventListener("beforeunload", (event) => {
  if (editorEnabled && hasUnsavedWork()) {
    event.preventDefault();
  }
});

new ResizeObserver(() => redraw()).observe(canvas);

async function start(): Promise<void> {
  try {
    storage = window.localStorage;
    maps = loadMaps(storage);
  } catch (problem) {
    disableEditor(problem, "Map editing is disabled so saved maps are not overwritten. " +
      "Fix or clear this site's browser storage and reload the page.");
    return;
  }

  try {
    tankRadius = (await loadConfig()).tank.radius;
  } catch (problem) {
    disableEditor(problem, "The default settings are needed to check that maps are playable. " +
      "Correct config.json and reload the page.");
    return;
  }

  editorEnabled = true;
  nameInput.maxLength = MAP_NAME_MAX_LENGTH;

  for (const control of [select, nameInput, newButton, saveButton, drawButton, eraseButton, wallButton]) {
    control.disabled = false;
  }

  open(maps[0]?.id ?? null);
}

void start();
