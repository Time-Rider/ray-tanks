import "./style.css";
import { loadConfig, type GameConfig } from "./config.ts";
import { Game, type Controls } from "./game.ts";
import { render, renderDisplay } from "./render.ts";
import { sameItems } from "./cached-picture.ts";
import { FullScreen } from "./full-screen.ts";
import { TouchControls } from "./touch-controls.ts";
import { Dropdown, OWN_KEYS } from "./dropdown.ts";
import { Hints } from "./hints.ts";
import { scoreColumn } from "./score-column.ts";
import { SettingsDialog } from "./settings.ts";
import { formatRemainingTime } from "./match-clock.ts";
import { createCustomArena } from "./custom-arena.ts";
import { loadMaps, MAP_STORAGE_KEY, type StoredMap } from "./map-storage.ts";
import { DEFAULT_GAME_MODE, GAME_MODES, gameMode, type GameMode, type GameModeId } from "./game-modes/modes.ts";
import type { Perception } from "./game-modes/perception.ts";
import type { Display } from "./game-modes/view.ts";
import { ModifierDisplay } from "./crates/modifier-display.ts";

function element<T extends HTMLElement>(selector: string): T {
  const result = document.querySelector<T>(selector);

  if (!result) {
    throw new Error(`Missing page element: ${selector}`);
  }

  return result;
}

function buttonLabel(button: HTMLElement): HTMLElement {
  const label = button.querySelector<HTMLElement>(".label");

  if (!label) {
    throw new Error(`Missing label in button: #${button.id}`);
  }

  return label;
}

const canvas = element<HTMLCanvasElement>("#game");
const leaderboard = element<HTMLDivElement>("#leaderboard");
const overlay = element<HTMLDivElement>("#overlay");
const overlayButton = element<HTMLButtonElement>("#overlay-button");
const error = element<HTMLDivElement>("#error");
const pauseButton = element<HTMLButtonElement>("#pause-button");
const newButton = element<HTMLButtonElement>("#new-button");
const settingsButton = element<HTMLButtonElement>("#settings-button");
const settingsDialog = element<HTMLDialogElement>("#settings-dialog");
const mapChoice = element<HTMLSelectElement>("#map-choice");
const mapChoiceError = element<HTMLParagraphElement>("#map-choice-error");
const modeButtons = element<HTMLDivElement>("#mode-buttons");
const matchTimer = element<HTMLElement>("#match-timer");
const timerBox = element<HTMLElement>("#timer-box");
const fullscreenButton = element<HTMLButtonElement>("#fullscreen-button");
const scoreList = element<HTMLDivElement>("#score-column");
const modifierDisplay = new ModifierDisplay(element("#modifier-box"), element("#modifier-status"));
/**
 * The play area: the arena with its frame. It is the game, wherever in it the player clicks or taps; the game
 * pauses when the focus leaves it.
 */
const playArea = element<HTMLDivElement>(".arena-frame");
/** Icons of the game modes and the map, drawn with lines in the current color. */
const ICONS: Record<GameModeId | "map", string> = {
  "clear-sight": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>',
  "fog-of-war": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 15h10a4 4 0 0 0 0-8 5 5 0 0 0-9.6 1.5A3.5 3.5 0 0 0 7 15z" /><path d="M4 19h16M7 22h10" /></svg>',
  periscope: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2" /><path d="M12 1v5M12 18v5M1 12h5M18 12h5" /></svg>',
  map: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z" /><path d="M9 3v15M15 6v15" /></svg>'
};
/** The hint bubbles of the arena's bar; they live in the play area, so they show in full screen too. */
const hints = new Hints(playArea);
const mapDropdown = new Dropdown(mapChoice, {
  icon: ICONS.map,
  describe: (option) => option.dataset.description,
  footer: element(".map-footer")
});
/**
 * Sizes in the narrow leaderboard, in CSS pixels, with the gap after each: a pilot's line and a "+N" line, as a
 * column (heights) or, on a screen taller than wide, as a row under the arena (widths).
 */
const COLUMN = { pilot: 28, more: 18, heading: 16 };
const ROW = { pilot: 64, more: 42, heading: 0 };
/** The timer turns amber for the match's last seconds. */
const ENDING_SECONDS = 10;
const GENERATED = "";
const keys = new Set<string>();
let game: Game;
/** The selected game mode; it applies to every match until another is chosen. */
let mode: GameMode = gameMode(DEFAULT_GAME_MODE);
/** What the player sees of the current game, set up by the mode with the game. */
let perception: Perception;
/** The mode's own screen for the current game, or undefined to show the whole arena. */
let display: Display | undefined;
let paused = false;
let awaitingStart = false;
/**
 * Whether a button outside the play area that acts on the game (Settings) is being pressed. Pressing it takes the
 * focus from the arena, which would otherwise pause the game before the button does its own thing. On touch
 * screens the focus moves only after the finger lifts, so this lasts until the button's click, or the next press.
 */
let pressingGameButton = false;
let arenaNumber = 1;
let lastTime = 0;
let lastScoreboard = "";
/**
 * What the canvas shows: the game and its view, the game time, and the canvas size. Everything drawn follows the
 * game time, so while it stands still (paused, or waiting to start) the frame is only drawn again if the game,
 * mode, or canvas size changes. Emptied to draw the next frame regardless.
 */
let drawn: readonly unknown[] = [];
/** Whether the player uses a touch screen, judged by the screen and then by the last touch or key. */
let touchMode = window.matchMedia("(pointer: coarse)").matches;
document.documentElement.classList.toggle("touch-mode", touchMode);
const touchControls = new TouchControls(element(".canvas-wrap"), element(".touch-layer"), {
  enabled: () => !fatalError && !paused && Boolean(game) && !game.clock.finished,
  steeringSide: () => game.config.controls.steeringSide
});

/** Lets go of every key and touch, so nothing stays held while the game is not being played. */
function releaseInputs(): void {
  keys.clear();
  touchControls.reset();
}

function setTouchMode(value: boolean): void {
  if (value !== touchMode) {
    touchMode = value;
    document.documentElement.classList.toggle("touch-mode", touchMode);

    if (game) {
      updateStatus();
    }
  }
}
let settings: SettingsDialog;
let pausedBeforeSettings = false;
let fatalError = false;
/** The custom map being played, or null for generated arenas. Kept as loaded, so restarts replay the same layout. */
let customMap: StoredMap | null = null;

function showError(problem: unknown, context = "Unable to start the game"): void {
  const message = problem instanceof Error ? problem.message : String(problem);
  error.textContent = `${context}: ${message}`;
  error.classList.remove("hidden");
  console.error(problem);
}

function stopGame(problem: unknown): void {
  fatalError = true;
  paused = true;
  releaseInputs();
  pauseButton.disabled = true;
  newButton.disabled = true;
  settingsButton.disabled = true;
  mapChoice.disabled = true;

  for (const button of modeButtons.querySelectorAll("button")) {
    button.disabled = true;
  }

  overlayButton.disabled = true;

  if (settingsDialog.open) {
    settingsDialog.close();
  }

  element("#match-status").textContent = "ERROR";
  showError(problem, "Game stopped. Reload the page to try again");
}

function setPaused(value: boolean): void {
  paused = value || awaitingStart;
  releaseInputs();
  updateStatus();
  lastTime = 0;
}

function focusArena(): void {
  playArea.focus({ preventScroll: true });
}

/** Gives the keyboard back to the game: the arena while playing, or the overlay's Start or Resume button. */
function returnFocus(): void {
  if (fatalError) {
    return;
  }

  if (paused && !game?.clock.finished) {
    overlayButton.focus({ preventScroll: true });
  } else {
    focusArena();
  }
}

function awaitStart(): void {
  awaitingStart = true;
  setPaused(true);

  if (!settingsDialog.open) {
    overlayButton.focus({ preventScroll: true });
  }
}

function resume(): void {
  if (fatalError || !game || game.clock.finished) {
    return;
  }

  awaitingStart = false;
  setPaused(false);
  focusArena();
}

function autoPause(): void {
  if (!fatalError && game && !paused && !game.clock.finished) {
    setPaused(true);
  }
}

function updateStatus(): void {
  const finished = game.clock.finished;
  const ready = awaitingStart && !finished;
  overlay.classList.toggle("hidden", !paused && !finished);
  playArea.classList.toggle("is-playing", !paused && !finished);
  // The button is hidden until the game is set up. After the match it starts the next one, so the game can be
  // played again from full screen too.
  overlayButton.classList.remove("hidden");
  const again = customMap ? "RESTART MAP" : "NEW ARENA";
  buttonLabel(overlayButton).textContent = finished ? again : ready ? "START" : "RESUME";
  element("#overlay-button .icon").className = `icon ${finished ? "icon-restart" : "icon-play"}`;
  pauseButton.disabled = finished || ready;
  // Before the match starts, and after it ends, there is nothing to resume: the button is Pause, disabled.
  const resumable = paused && !ready && !finished;
  pauseButton.dataset.paused = String(resumable);
  pauseButton.setAttribute("aria-label", resumable ? "Resume" : "Pause");
  pauseButton.dataset.hint = resumable ? "Resume (P)" : "Pause (P)";
  hints.refresh(pauseButton);

  element("#match-status").textContent = finished ? "MATCH ENDED" : ready ? "READY" : paused ? "PAUSED" : "IN PROGRESS";
  element("#overlay-kicker").textContent = finished ? "TIME EXPIRED" : ready ? "ARENA READY" : "SIMULATION HALTED";
  element("#overlay-title").textContent = finished ? "MATCH COMPLETE" : ready ? "READY?" : "PAUSED";

  if (finished) {
    element("#overlay-message").textContent = `${matchResult()} ${customMap ? "Restart the map to play again." : "Start a new arena to play again."}`;
  } else if (ready) {
    const steering = game.config.controls.steeringSide;
    element("#overlay-message").textContent = touchMode
      ? `Press Start when you are ready. Drag on the ${steering} side to steer and drive, tap the ${steering === "left" ? "right" : "left"} side to fire.`
      : "Press Start when you are ready. Drive with the arrow keys or WASD, fire with Space.";
  } else {
    element("#overlay-message").textContent = touchMode ? "Tap Resume to continue." : "Press Resume or P to continue.";
  }
}

/** Who won the finished match: "You win with 3 points.", "NOVA wins with 1 point.", a tie, or no one. */
function matchResult(): string {
  const bestScore = Math.max(...game.tanks.map((tank) => tank.score));

  if (bestScore <= 0) {
    return "No one scored.";
  }

  const winners = game.tanks.filter((tank) => tank.score === bestScore);
  const points = counted(bestScore, "point");

  if (winners.length > 1) {
    return `Tie: ${winners.map((tank) => tank.name).join(", ")} (${points} each).`;
  }

  return winners[0].id === 0 ? `You win with ${points}.` : `${winners[0].name} wins with ${points}.`;
}

function updateLeaderboard(): void {
  const sorted = [...game.tanks].sort((a, b) => b.score - a.score || a.id - b.id);
  // The narrow leaderboard shows while the arena is full screen, and fits as many lines as its height allows.
  const columnHeight = fullScreen.active ? scoreList.clientHeight * 10000 + scoreList.clientWidth : 0;
  const state = sorted.map((tank) => `${tank.id}:${tank.score}:${tank.alive}:${game.botLevel(tank.id)}`).join("|") +
    `|${columnHeight}`;

  if (state === lastScoreboard) {
    return;
  }

  lastScoreboard = state;

  leaderboard.replaceChildren(...sorted.map((tank, index) => {
    const row = document.createElement("div");
    row.className = `score-row${tank.id === 0 ? " is-you" : ""}`;
    const rank = document.createElement("span");
    rank.className = "rank";
    rank.textContent = String(index + 1).padStart(2, "0");
    const badge = document.createElement("span");
    badge.className = "pilot-badge";
    badge.style.setProperty("--pilot-color", tank.color);
    badge.textContent = tank.id === 0 ? "◆" : "◇";
    const info = document.createElement("span");
    info.className = "pilot-info";
    const name = document.createElement("strong");
    name.textContent = tank.id === 0 ? "YOU" : tank.name;
    const status = document.createElement("small");
    status.textContent = tank.alive ? "ACTIVE" : "RESPAWNING";
    const level = game.botLevel(tank.id);
    const chosen = game.botProfile(tank.id)?.level;

    if (level !== null && chosen !== undefined) {
      status.textContent += ` · LV ${level}${level < chosen ? "↓" : ""}`;
      status.title = level < chosen ? `Adaptive difficulty lowered this bot from level ${chosen}.` : "";
    }

    info.append(name, status);
    const score = document.createElement("strong");
    score.className = "score";
    score.textContent = tank.score.toLocaleString();
    row.append(rank, badge, info, score);
    return row;
  }));

  if (columnHeight > 0) {
    updateScoreColumn(sorted);
  }
}

/**
 * The narrow leaderboard beside the arena in full screen: each pilot's mark and score, best first, as many as fit.
 * Those left out are counted ("+4"), and the player is always shown.
 */
function updateScoreColumn(sorted: readonly Game["tanks"][number][]): void {
  const player = sorted.findIndex((tank) => tank.id === 0);
  const row = getComputedStyle(scoreList).flexDirection === "row";
  const sizes = row ? ROW : COLUMN;
  const space = (row ? scoreList.clientWidth : scoreList.clientHeight) - sizes.heading;
  const lines = scoreColumn(sorted.length, player, space, sizes.pilot, sizes.more);
  const heading = document.createElement("div");
  heading.className = "score-column-heading";
  heading.setAttribute("aria-hidden", "true");
  heading.textContent = "SCORE";
  scoreList.replaceChildren(heading, ...lines.map((line) => {
    const item = document.createElement("div");
    item.setAttribute("role", "listitem");

    if (line.kind === "more") {
      item.className = "score-column-more";
      item.textContent = `+${line.count}`;
      item.setAttribute("aria-label", `${line.count} more`);
      return item;
    }

    const tank = sorted[line.place];
    item.className = `score-column-pilot${tank.id === 0 ? " is-you" : ""}${tank.alive ? "" : " is-down"}`;
    item.style.setProperty("--pilot-color", tank.color);
    item.setAttribute("aria-label", `${line.place + 1}. ${tank.id === 0 ? "You" : tank.name}: ${tank.score}`);
    const mark = document.createElement("span");
    mark.className = "score-column-mark";
    mark.textContent = tank.id === 0 ? "◆" : "◇";
    const score = document.createElement("span");
    score.textContent = tank.score.toLocaleString();
    item.append(mark, score);
    return item;
  }));
}

function controls(): Controls {
  const touch = touchControls.input.read();
  return {
    forward: keys.has("arrowup") || keys.has("w"),
    backward: keys.has("arrowdown") || keys.has("s"),
    left: keys.has("arrowleft") || keys.has("a"),
    right: keys.has("arrowright") || keys.has("d"),
    fire: keys.has(" ") || touch.fire,
    stick: touch.stick
  };
}

function frame(time: number): void {
  try {
    if (!paused && lastTime && !game.clock.finished) {
      const elapsed = (time - lastTime) / 1000;
      game.update(Math.min(elapsed, 0.1), controls(), elapsed);

      if (game.clock.finished) {
        releaseInputs();
        updateStatus();
      }
    }

    lastTime = time;
    updateTimer();
    modifierDisplay.update(game.tanks[0]?.modifier ?? null);

    const showing = [game, perception, display, game.time, canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio];

    if (!sameItems(showing, drawn)) {
      if (display) {
        renderDisplay(canvas, game, display);
      } else {
        render(canvas, game, perception);
      }

      drawn = showing;
    }

    updateLeaderboard();
    requestAnimationFrame(frame);
  } catch (problem) {
    stopGame(problem);
  }
}

/**
 * The time left, in its box on the arena's bar; there is no box for a match without a time limit. The box turns
 * amber for the last seconds.
 */
function updateTimer(): void {
  const left = game.clock.remaining;
  const remaining = formatRemainingTime(left);

  if (matchTimer.textContent !== remaining) {
    matchTimer.textContent = remaining;
  }

  timerBox.classList.toggle("hidden", left === null);
  timerBox.classList.toggle("is-ending", left !== null && left <= ENDING_SECONDS);
}

/** A count with its noun, singular for one: `counted(1, "PILOT")` is "1 PILOT", `counted(4, "PILOT")` "4 PILOTS". */
function counted(count: number, noun: string, plural = `${noun}${noun === noun.toUpperCase() ? "S" : "s"}`): string {
  return `${count} ${count === 1 ? noun : plural}`;
}

function updateConfigDisplay(): void {
  const config = game.config;
  // Counts the arenas made since the page loaded, so a new one can be told from the last.
  playArea.dataset.arena = String(arenaNumber);
  // Custom maps have their own size, so the arena (not the settings) decides the shape.
  canvas.style.aspectRatio = `${game.arena.width} / ${game.arena.height}`;
  // Full screen fits the arena to the height as well as the width, keeping this shape.
  playArea.style.setProperty("--arena-ratio", String(game.arena.width / game.arena.height));
  // The leaderboard beside the arena, and beside it in full screen, on the chosen side.
  const boardLeft = config.controls.leaderboardSide === "left";
  element(".layout").classList.toggle("board-left", boardLeft);
  playArea.classList.toggle("board-left", boardLeft);
  // In full screen the space around the arena matches the edges of the mode's view, such as under fog.
  playArea.style.setProperty("--arena-backdrop", mode.backdrop?.(config) ?? "");
  const layout = `${counted(game.arena.obstacles.length, "OBSTACLE")} · ${counted(config.laser.maxBounces, "RICOCHET")}`;
  element("#arena-info").textContent = customMap ? `${customMap.name.toUpperCase()} · ${layout}` : layout;
  // Generated arenas get a new layout; custom maps restart the same one.
  buttonLabel(newButton).textContent = customMap ? "RESTART MAP" : "NEW ARENA";
  // Its name, even where only its icon shows.
  newButton.setAttribute("aria-label", customMap ? "Restart map" : "New arena");
  element("#pilot-count").textContent = counted(game.tanks.length, "PILOT");
  element("#cooldown-label").textContent = `${config.laser.cooldownSeconds} sec cooldown`;
  element(".touch-cooldown").textContent = `${config.laser.cooldownSeconds} sec cooldown`;
  const steering = config.controls.steeringSide;
  element(".steering-side").textContent = steering;
  element(".firing-side").textContent = steering === "left" ? "right" : "left";
  showMode();
}

function createGame(config: GameConfig): Game {
  return new Game(config, Math.random, customMap ? createCustomArena(customMap, config) : undefined, {
    vision: mode.vision(config),
    memorySeconds: mode.memorySeconds?.(config)
  });
}

/** Builds the selected arena; on failure the current match, perception, and display are kept. */
function restartGame(config: GameConfig): void {
  const next = createGame(config);
  const nextPerception = mode.setUp(next);
  game = next;
  perception = nextPerception;
  display = mode.createDisplay?.(game, perception);
  arenaNumber++;
  updateConfigDisplay();
  updateStatus();
  error.classList.add("hidden");
  lastScoreboard = "";
  awaitStart();
}

document.addEventListener("keydown", (event) => {
  if (fatalError || settingsDialog.open || event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLSelectElement ||
    (event.target instanceof Element && event.target.closest(`[${OWN_KEYS}]`)) ||
    (event.key === " " && event.target instanceof HTMLButtonElement)) {
    return;
  }

  const key = event.key.toLowerCase();

  // F toggles full screen; with a modifier it is the browser's (such as Ctrl+F to find).
  if (key === "f" && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    void toggleFullScreen();
    return;
  }

  if ([
    "arrowup",
    "arrowdown",
    "arrowleft",
    "arrowright",
    " ",
    "w",
    "a",
    "s",
    "d",
    "p"
  ].includes(key)) {
    event.preventDefault();
    setTouchMode(false);

    if (key === "p" && !event.repeat && game && !game.clock.finished) {
      if (paused) {
        resume();
      } else {
        setPaused(true);
      }
    } else {
      keys.add(key);
    }
  }
});

document.addEventListener("keyup", (event) => keys.delete(event.key.toLowerCase()));

window.addEventListener("blur", () => {
  releaseInputs();
  autoPause();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    autoPause();
  } else {
    // A browser may discard a hidden page's canvas pixels, so the frame is drawn again on return.
    drawn = [];
  }
});

canvas.addEventListener("contextrestored", () => {
  drawn = [];
});

/** Whether a node is part of the play area: the arena, its frame, and everything on them. */
function inPlayArea(node: EventTarget | null): boolean {
  return node instanceof Node && playArea.contains(node);
}

// Moving the focus within the play area, such as to its Full screen button, keeps the game going.
playArea.addEventListener("focusout", (event) => {
  if (!pressingGameButton && !inPlayArea(event.relatedTarget)) {
    autoPause();
  }
});

/** Buttons outside the play area that act on the game themselves. */
const gameButtons = [settingsButton];

// Seen before the press moves the focus, wherever it lands.
window.addEventListener("pointerdown", (event) => {
  pressingGameButton = event.target instanceof Node && gameButtons.some((button) => button.contains(event.target as Node));

  if (event.pointerType === "touch") {
    setTouchMode(true);

    // Touch browsers do not always move the focus on a tap, so a tap outside the play area pauses by itself.
    if (!pressingGameButton && !inPlayArea(event.target)) {
      autoPause();
    }
  }
}, { capture: true });

window.addEventListener("pointercancel", () => {
  pressingGameButton = false;
});

function togglePause(): void {
  if (game && !game.clock.finished) {
    if (paused) {
      resume();
    } else {
      setPaused(true);
    }
  }
}

// The keyboard then goes to Resume, or back to the game.
pauseButton.addEventListener("click", () => {
  togglePause();
  returnFocus();
});

/** A new arena, or the custom map again, waiting for Start. */
function startNewArena(): void {
  if (!game) {
    return;
  }

  try {
    restartGame(game.config);
  } catch (problem) {
    showError(problem, "Unable to start a new arena");
  }
}

overlayButton.addEventListener("click", () => {
  if (game?.clock.finished) {
    startNewArena();
  } else if (awaitingStart || paused) {
    resume();
  }
});

newButton.addEventListener("click", startNewArena);

settingsButton.addEventListener("click", () => {
  pressingGameButton = false;

  if (!game) {
    return;
  }

  pausedBeforeSettings = paused;
  setPaused(true);
  settings.show(game.config);
});

/** Lists the maps saved by the map editor, keeping the current choice even if it was deleted elsewhere. */
function listMaps(): void {
  const generated = new Option("Generated arena", GENERATED);
  const group = document.createElement("optgroup");
  group.label = "Your maps";
  let maps: StoredMap[] = [];

  try {
    maps = loadMaps(window.localStorage);
  } catch (problem) {
    console.error(problem);
    group.append(new Option("Saved maps could not be read", "unavailable", false, false));
    group.lastElementChild?.setAttribute("disabled", "");
  }

  if (customMap && !maps.some((map) => map.id === customMap?.id)) {
    maps = [...maps, customMap];
  }

  group.append(...maps.map((map) => {
    const option = new Option(map.name, map.id);
    option.dataset.description = counted(map.polygons.length, "obstacle");
    return option;
  }));

  if (group.children.length === 0) {
    const empty = new Option("No saved maps yet: create one in the map editor", "none");
    empty.disabled = true;
    group.append(empty);
  }

  generated.dataset.description = "A new random layout each time";
  mapChoice.replaceChildren(generated, group);
  mapChoice.value = customMap?.id ?? GENERATED;
  mapDropdown.refresh();
}

function showMapChoiceError(problem: unknown): void {
  mapChoiceError.textContent = problem instanceof Error ? problem.message : String(problem);
  mapChoiceError.classList.remove("hidden");
}

mapChoice.addEventListener("change", () => {
  const previous = customMap;

  try {
    if (mapChoice.value === GENERATED) {
      customMap = null;
    } else {
      // Read the map again so the latest saved version is played.
      const map = loadMaps(window.localStorage).find((item) => item.id === mapChoice.value) ??
        (previous?.id === mapChoice.value ? previous : undefined);

      if (!map) {
        throw new Error("That map no longer exists. It may have been deleted in the map editor.");
      }

      customMap = map;
    }

    restartGame(game.config);
    setPaused(false);
    mapChoiceError.classList.add("hidden");
  } catch (problem) {
    customMap = previous;
    showMapChoiceError(problem);
  }

  listMaps();
});

/** A button per mode: its icon, and its name where there is room and it is the chosen one; a hint explains it. */
function listModes(): void {
  modeButtons.replaceChildren(...GAME_MODES.map((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bar-button mode-button";
    button.dataset.mode = item.id;
    button.setAttribute("aria-label", item.name);
    button.setAttribute("aria-description", item.summary);
    button.dataset.hintTitle = item.name;
    button.dataset.hint = item.summary;
    button.innerHTML = ICONS[item.id];
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = item.name;
    button.append(label);
    button.addEventListener("click", () => chooseMode(item.id));
    hints.attach(button);
    return button;
  }));
  showMode();
}

function showMode(): void {
  for (const button of modeButtons.querySelectorAll<HTMLButtonElement>("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode.id));
  }
}

// A different mode changes what players can see, so it starts a new match, like choosing a map.
function chooseMode(id: GameModeId): void {
  if (id === mode.id || !game) {
    return;
  }

  const previous = mode;

  try {
    mode = gameMode(id);
    restartGame(game.config);
  } catch (problem) {
    mode = previous;
    showMode();
    showError(problem, "Unable to start the selected mode");
  }
}

const fullScreen = new FullScreen(element(".arena-frame"), () => {
  const active = fullScreen.active;
  fullscreenButton.dataset.active = String(active);
  fullscreenButton.setAttribute("aria-label", active ? "Exit full screen" : "Full screen");
  fullscreenButton.dataset.hint = active ? "Exit full screen (F)" : "Full screen (F)";
  hints.refresh(fullscreenButton);
});

// Going full screen keeps the game as it was: a running match goes on, a paused one waits for Resume.
async function toggleFullScreen(): Promise<void> {
  hints.hide();
  await fullScreen.toggle();
  returnFocus();
}

fullscreenButton.addEventListener("click", () => void toggleFullScreen());
hints.attach(pauseButton);
hints.attach(fullscreenButton);

// The browser's own full screen ends with Esc; an arena filling the window does too.
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && fullScreen.fillsWindow && !settingsDialog.open) {
    event.preventDefault();
    void fullScreen.exit().then(returnFocus);
  }
});

// Maps saved in the editor in another tab appear without reloading.
window.addEventListener("storage", (event) => {
  if (event.key === MAP_STORAGE_KEY || event.key === null) {
    listMaps();
  }
});

async function start(): Promise<void> {
  try {
    const config = await loadConfig();
    game = createGame(config);
    perception = mode.setUp(game);
    display = mode.createDisplay?.(game, perception);

    settings = new SettingsDialog(settingsDialog, element<HTMLFormElement>("#settings-form"), config, restartGame,
      () => {
        if (!fatalError) {
          setPaused(pausedBeforeSettings);

          if (paused) {
            overlayButton.focus({ preventScroll: true });
          } else {
            focusArena();
          }
        }
      });

    settingsButton.disabled = false;
    pauseButton.disabled = false;
    newButton.disabled = false;
    listMaps();
    mapChoice.disabled = false;
    listModes();
    updateConfigDisplay();
    awaitStart();
    requestAnimationFrame(frame);
  } catch (problem) {
    stopGame(problem);
  }
}

void start();
