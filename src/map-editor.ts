import "./style.css";
import "./map-editor.css";
import { loadConfig } from "./config.ts";
import type { Vector } from "./geometry.ts";
import { drawEditor, mapPoint, type EditorTool } from "./map-editor-view.ts";
import { analyzePlayability, playabilityProblem, type PlayabilityReport } from "./map-playability.ts";
import { closeProblem, MAP_WIDTH, MIN_POLYGON_POINTS, nextPointProblem, polygonAt, snapToMap, type Polygon } from "./map-polygons.ts";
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
const nameInput = element<HTMLInputElement>("#map-name");
const newButton = element<HTMLButtonElement>("#new-map");
const deleteButton = element<HTMLButtonElement>("#delete-map");
const saveButton = element<HTMLButtonElement>("#save-map");
const error = element<HTMLParagraphElement>("#map-error");
const status = element<HTMLSpanElement>("#map-status");
const count = element<HTMLSpanElement>("#map-count");
const drawButton = element<HTMLButtonElement>("#draw-polygon");
const eraseButton = element<HTMLButtonElement>("#erase-polygon");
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

let storage: MapStorage;
let maps: StoredMap[] = [];
/** The saved map being edited, or null for a new map that has not been saved yet. */
let currentId: string | null = null;
/** Closed polygons of the map being edited, including unsaved changes. */
let polygons: Polygon[] = [];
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

function message(problem: unknown): string {
  return problem instanceof Error ? problem.message : String(problem);
}

function showError(problem: unknown): void {
  error.textContent = message(problem);
  error.classList.remove("hidden");
}

function clearError(): void {
  error.textContent = "";
  error.classList.add("hidden");
}

function current(): StoredMap | undefined {
  return maps.find((map) => map.id === currentId);
}

/** Whether the name or closed polygons differ from the saved map. */
function isDirty(): boolean {
  const saved = current();
  return nameInput.value !== (saved?.name ?? "") || !samePolygons(polygons, saved?.polygons ?? []);
}

/** Unsaved map changes or an unfinished polygon would be lost. */
function hasUnsavedWork(): boolean {
  return isDirty() || draft.length > 0;
}

function updateStatus(): void {
  status.textContent = isDirty() ? "UNSAVED CHANGES" : "";
}

function hoveredPolygon(): number {
  return tool === "erase" && pointer
    ? polygonAt(polygons, pointer, ERASER_TOLERANCE * MAP_WIDTH / Math.max(1, canvas.clientWidth))
    : -1;
}

function pointerProblem(): string | null {
  return tool === "draw" && pointer ? nextPointProblem(draft, snapToMap(pointer), polygons) : null;
}

function redraw(): void {
  const hovered = hoveredPolygon();
  canvas.classList.toggle("is-drawing", tool === "draw");
  canvas.classList.toggle("is-erasing", tool === "erase");
  drawEditor(canvas, {
    tool,
    polygons,
    draft,
    pointer: tool === "none" ? null : pointer,
    pointerValid: pointerProblem() === null,
    hovered,
    playability
  });
}

/** Re-checks whether tanks can reach every open area. Runs when the map's polygons change. */
function checkPlayability(): string | null {
  playability = analyzePlayability(polygons, tankRadius);
  const reason = playabilityProblem(playability);
  playabilityBox.dataset.state = reason ? "unplayable" : "playable";
  playabilityTitle.textContent = reason ? "NOT PLAYABLE" : "PLAYABLE";
  // Openings must fit a tank plus a little margin for the sampled check.
  const opening = Math.ceil((2 * tankRadius + 2 * playability.spacing) / 5) * 5;
  playabilityDetail.textContent = reason
    ? `${reason} Cut-off areas are shaded red. Connect them with openings at least ${opening} map units wide ` +
      "(a grid square is 60) or fill them with polygons. The map cannot be saved until it is playable."
    : "Tanks can reach every open area of the map with the default tank size.";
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
          : ["DRAW POLYGON", `${points} points placed. Click to add a point, or right-click to close the polygon. Esc cancels.`]
      : tool === "erase"
        ? ["DELETE POLYGON", polygons.length > 0
          ? "Click a polygon to delete it."
          : "There are no polygons to delete. Choose the pencil to draw one."]
        : ["NO TOOL SELECTED", "Choose the pencil to draw a polygon or the eraser to delete one."];
  mode.dataset.tool = tool;
  modeTitle.textContent = title;
  modeHint.textContent = hint;
  modeProblem.textContent = problem;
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

function renderLibrary(): void {
  const options = maps.map((map) => new Option(map.name, map.id, false, map.id === currentId));

  if (currentId === null) {
    options.unshift(new Option("New map (unsaved)", DRAFT, false, true));
  }

  select.replaceChildren(...options);
  select.value = currentId ?? DRAFT;
  count.textContent = `${maps.length} SAVED`;
  deleteButton.disabled = !editorEnabled || currentId === null;
}

function open(id: string | null): void {
  currentId = id;
  const map = current();
  nameInput.value = map?.name ?? "";
  polygons = clonePolygons(map?.polygons ?? []);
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
  tool = tool === next ? "none" : next;
  draft = [];
  problem = "";
  refreshEditor();
}

function addPoint(point: Vector): void {
  const next = snapToMap(point);
  const reason = nextPointProblem(draft, next, polygons);

  if (reason) {
    problem = reason;
  } else {
    draft.push(next);
    problem = "";
  }

  refreshEditor();
}

function closePolygon(): void {
  if (draft.length === 0) {
    return;
  }

  const reason = closeProblem(draft, polygons);

  if (reason) {
    problem = reason;
  } else {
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
    polygons.splice(index, 1);
    problem = "";
    // Removing a polygon can also cut an area off, e.g. one that filled a ring of narrow gaps.
    checkPlayability();
  }

  refreshEditor();
}

function disableEditor(problem: unknown, advice: string): void {
  editorEnabled = false;

  for (const control of [select, nameInput, newButton, deleteButton, saveButton, drawButton, eraseButton]) {
    control.disabled = true;
  }

  updateMode();
  playabilityBox.hidden = true;
  showError(`${message(problem)} ${advice}`);
  console.error(problem);
}

select.addEventListener("change", () => {
  if (!confirmDiscard()) {
    select.value = currentId ?? DRAFT;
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
    showError(`Not saved: this map is not playable with the default settings. ${unplayable}`);
    return;
  }

  try {
    // An unfinished polygon is not part of the map; it stays on screen so drawing can continue.
    const result = saveMap(storage, {
      id: currentId,
      name: nameInput.value,
      polygons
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
    addPoint(pointer);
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

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && draft.length > 0 &&
    !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) {
    event.preventDefault();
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

  for (const control of [select, nameInput, newButton, saveButton, drawButton, eraseButton]) {
    control.disabled = false;
  }

  open(maps[0]?.id ?? null);
}

void start();
