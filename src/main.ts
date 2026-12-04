import "./style.css";
import { loadConfig, type GameConfig } from "./config.ts";
import { Game, type Controls } from "./game.ts";
import { render, renderDisplay } from "./render.ts";
import { SettingsDialog } from "./settings.ts";
import { formatRemainingTime } from "./match-clock.ts";
import { createCustomArena } from "./custom-arena.ts";
import { loadMaps, MAP_STORAGE_KEY, type StoredMap } from "./map-storage.ts";
import { DEFAULT_GAME_MODE, GAME_MODES, gameMode, type GameMode } from "./game-modes/modes.ts";
import type { Perception } from "./game-modes/perception.ts";
import type { Display } from "./game-modes/view.ts";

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
const modeChoice = element<HTMLSelectElement>("#game-mode");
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
let pressingPauseButton = false;
let pressingSettingsButton = false;
let arenaNumber = 1;
let lastTime = 0;
let lastScoreboard = "";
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
  keys.clear();
  pauseButton.disabled = true;
  newButton.disabled = true;
  settingsButton.disabled = true;
  mapChoice.disabled = true;
  modeChoice.disabled = true;
  overlayButton.disabled = true;

  if (settingsDialog.open) {
    settingsDialog.close();
  }

  element("#match-status").textContent = "ERROR";
  showError(problem, "Game stopped. Reload the page to try again");
}

function setPaused(value: boolean): void {
  paused = value || awaitingStart;
  keys.clear();
  updateStatus();
  lastTime = 0;
}

function focusArena(): void {
  canvas.focus({ preventScroll: true });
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
  overlayButton.classList.toggle("hidden", finished);
  buttonLabel(overlayButton).textContent = ready ? "START" : "RESUME";
  pauseButton.disabled = finished || ready;
  pauseButton.dataset.paused = String(paused);
  pauseButton.setAttribute("aria-label", paused ? "Resume" : "Pause");
  buttonLabel(pauseButton).textContent = paused ? "RESUME" : "PAUSE";
  element("#match-status").textContent = finished ? "MATCH ENDED" : ready ? "READY" : paused ? "PAUSED" : "IN PROGRESS";
  element("#overlay-kicker").textContent = finished ? "TIME EXPIRED" : ready ? "ARENA READY" : "SIMULATION HALTED";
  element("#overlay-title").textContent = finished ? "MATCH COMPLETE" : ready ? "READY?" : "PAUSED";

  if (finished) {
    const bestScore = Math.max(...game.tanks.map((tank) => tank.score));
    const winners = game.tanks.filter((tank) => tank.score === bestScore).map((tank) => tank.name);
    const again = customMap ? "Restart the map to play again." : "Start a new arena to play again.";
    element("#overlay-message").textContent = winners.length === 1
      ? `${winners[0]} wins with ${bestScore} points. ${again}`
      : `Tie: ${winners.join(", ")} (${bestScore} points). ${again}`;
  } else if (ready) {
    element("#overlay-message").textContent = "Press Start when you are ready. Drive with the arrow keys or WASD, fire with Space.";
  } else {
    element("#overlay-message").textContent = "Press Resume or P to continue.";
  }
}

function updateLeaderboard(): void {
  const sorted = [...game.tanks].sort((a, b) => b.score - a.score || a.id - b.id);
  const state = sorted.map((tank) => `${tank.id}:${tank.score}:${tank.alive}:${game.botLevel(tank.id)}`).join("|");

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
}

function controls(): Controls {
  return {
    forward: keys.has("arrowup") || keys.has("w"),
    backward: keys.has("arrowdown") || keys.has("s"),
    left: keys.has("arrowleft") || keys.has("a"),
    right: keys.has("arrowright") || keys.has("d"),
    fire: keys.has(" ")
  };
}

function frame(time: number): void {
  try {
    if (!paused && lastTime && !game.clock.finished) {
      const elapsed = (time - lastTime) / 1000;
      game.update(Math.min(elapsed, 0.1), controls(), elapsed);

      if (game.clock.finished) {
        keys.clear();
        updateStatus();
      }
    }

    lastTime = time;
    element("#match-timer").textContent = formatRemainingTime(game.clock.remaining);

    if (display) {
      renderDisplay(canvas, game, display);
    } else {
      render(canvas, game, perception);
    }

    updateLeaderboard();
    requestAnimationFrame(frame);
  } catch (problem) {
    stopGame(problem);
  }
}

function updateConfigDisplay(): void {
  const config = game.config;
  // Custom maps have their own size, so the arena (not the settings) decides the shape.
  canvas.style.aspectRatio = `${game.arena.width} / ${game.arena.height}`;
  const layout = `${game.arena.obstacles.length} OBSTACLES / ${config.laser.maxBounces} RICOCHETS`;
  element("#arena-info").textContent = customMap ? `${customMap.name.toUpperCase()} / ${layout}` : layout;
  // Generated arenas get a new layout; custom maps restart the same one.
  buttonLabel(newButton).textContent = customMap ? "RESTART MAP" : "NEW ARENA";
  element("#pilot-count").textContent = `${game.tanks.length} PILOTS`;
  element("#cooldown-label").textContent = `${config.laser.cooldownSeconds} sec cooldown`;
  element("#bounce-label").textContent = `${config.laser.maxBounces} ${config.laser.maxBounces === 1 ? "time" : "times"}`;
  element("#mode-label").textContent = mode.name.toUpperCase();
  element(".tip-copy").textContent = mode.tip;
  modeChoice.title = mode.summary;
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
  element("#arena-number").textContent = `ARENA ${String(arenaNumber).padStart(2, "0")}`;
  updateConfigDisplay();
  updateStatus();
  error.classList.add("hidden");
  lastScoreboard = "";
  awaitStart();
}

document.addEventListener("keydown", (event) => {
  if (fatalError || settingsDialog.open || event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLSelectElement ||
    (event.key === " " && event.target instanceof HTMLButtonElement)) {
    return;
  }

  const key = event.key.toLowerCase();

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
  keys.clear();
  autoPause();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    autoPause();
  }
});

canvas.addEventListener("blur", () => {
  if (!pressingPauseButton && !pressingSettingsButton) {
    autoPause();
  }
});

pauseButton.addEventListener("pointerdown", () => {
  pressingPauseButton = true;
});

pauseButton.addEventListener("pointercancel", () => {
  pressingPauseButton = false;
});

settingsButton.addEventListener("pointerdown", () => {
  pressingSettingsButton = true;
});

settingsButton.addEventListener("pointercancel", () => {
  pressingSettingsButton = false;
});

window.addEventListener("pointerup", () => {
  pressingPauseButton = false;
  pressingSettingsButton = false;
});

pauseButton.addEventListener("click", () => {
  if (game && !game.clock.finished) {
    if (paused) {
      resume();
    } else {
      setPaused(true);
    }
  }
  pressingPauseButton = false;
});

overlayButton.addEventListener("click", () => {
  if (awaitingStart || paused) {
    resume();
  }
});

newButton.addEventListener("click", () => {
  if (!game) {
    return;
  }

  try {
    restartGame(game.config);
  } catch (problem) {
    showError(problem, "Unable to start a new arena");
  }
});

settingsButton.addEventListener("click", () => {
  pressingSettingsButton = false;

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

  group.append(...maps.map((map) => new Option(map.name, map.id)));

  if (group.children.length === 0) {
    const empty = new Option("No saved maps yet: create one in the map editor", "none");
    empty.disabled = true;
    group.append(empty);
  }

  mapChoice.replaceChildren(generated, group);
  mapChoice.value = customMap?.id ?? GENERATED;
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
  // Return the keyboard to the game; otherwise arrow keys would keep changing the map.
  mapChoice.blur();
});

function listModes(): void {
  modeChoice.replaceChildren(...GAME_MODES.map((item) => {
    const option = new Option(item.name, item.id);
    option.title = item.summary;
    return option;
  }));
  modeChoice.value = mode.id;
}

// A different mode changes what players can see, so it starts a new match, like choosing a map.
modeChoice.addEventListener("change", () => {
  const previous = mode;

  try {
    mode = gameMode(modeChoice.value);
    restartGame(game.config);
  } catch (problem) {
    mode = previous;
    modeChoice.value = mode.id;
    showError(problem, "Unable to start the selected mode");
  }

  // Return the keyboard to the game; otherwise arrow keys would keep changing the mode.
  modeChoice.blur();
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
    modeChoice.disabled = false;
    updateConfigDisplay();
    awaitStart();
    requestAnimationFrame(frame);
  } catch (problem) {
    stopGame(problem);
  }
}

void start();
