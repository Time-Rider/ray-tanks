import "./style.css";
import { loadConfig, type GameConfig } from "./config.ts";
import { Game, type Controls } from "./game.ts";
import { render } from "./render.ts";
import { SettingsDialog } from "./settings.ts";
import { formatRemainingTime } from "./match-clock.ts";

function element<T extends HTMLElement>(selector: string): T {
  const result = document.querySelector<T>(selector);

  if (!result) {
    throw new Error(`Missing page element: ${selector}`);
  }

  return result;
}

const canvas = element<HTMLCanvasElement>("#game");
const leaderboard = element<HTMLDivElement>("#leaderboard");
const overlay = element<HTMLDivElement>("#overlay");
const error = element<HTMLDivElement>("#error");
const pauseButton = element<HTMLButtonElement>("#pause-button");
const newButton = element<HTMLButtonElement>("#new-button");
const settingsButton = element<HTMLButtonElement>("#settings-button");
const settingsDialog = element<HTMLDialogElement>("#settings-dialog");
const keys = new Set<string>();
let game: Game;
let paused = false;
let arenaNumber = 1;
let lastTime = 0;
let lastScoreboard = "";
let settings: SettingsDialog;
let pausedBeforeSettings = false;
let fatalError = false;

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

  if (settingsDialog.open) {
    settingsDialog.close();
  }

  element("#match-status").textContent = "ERROR";
  showError(problem, "Game stopped. Reload the page to try again");
}

function setPaused(value: boolean): void {
  paused = value;
  keys.clear();
  updateStatus();
  lastTime = 0;
}

function updateStatus(): void {
  const finished = game.clock.finished;
  overlay.classList.toggle("hidden", !paused && !finished);
  pauseButton.disabled = finished;
  pauseButton.innerHTML = paused ? "▶ <span>RESUME</span>" : "Ⅱ <span>PAUSE</span>";
  element("#match-status").textContent = finished ? "MATCH ENDED" : paused ? "PAUSED" : "IN PROGRESS";
  element("#overlay-kicker").textContent = finished ? "TIME EXPIRED" : "SIMULATION HALTED";
  element("#overlay-title").textContent = finished ? "MATCH COMPLETE" : "PAUSED";

  if (finished) {
    const bestScore = Math.max(...game.tanks.map((tank) => tank.score));
    const winners = game.tanks.filter((tank) => tank.score === bestScore).map((tank) => tank.name);
    element("#overlay-message").textContent = winners.length === 1
      ? `${winners[0]} wins with ${bestScore} points. Start a new arena to play again.`
      : `Tie: ${winners.join(", ")} (${bestScore} points). Start a new arena to play again.`;
  } else {
    element("#overlay-message").textContent = "Press P or pause to resume.";
  }
}

function updateLeaderboard(): void {
  const sorted = [...game.tanks].sort((a, b) => b.score - a.score || a.id - b.id);
  const state = sorted.map((tank) => `${tank.id}:${tank.score}:${tank.alive}`).join("|");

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
    render(canvas, game);
    updateLeaderboard();
    requestAnimationFrame(frame);
  } catch (problem) {
    stopGame(problem);
  }
}

function updateConfigDisplay(): void {
  const config = game.config;
  canvas.style.aspectRatio = `${config.arena.width} / ${config.arena.height}`;
  element("#arena-info").textContent = `${game.arena.obstacles.length} OBSTACLES / ${config.laser.maxBounces} RICOCHETS`;
  element("#pilot-count").textContent = `${game.tanks.length} PILOTS`;
  element("#cooldown-label").textContent = `${config.laser.cooldownSeconds} sec cooldown`;
  element("#bounce-label").textContent = `${config.laser.maxBounces} ${config.laser.maxBounces === 1 ? "time" : "times"}`;
}

function restartGame(config: GameConfig): void {
  const next = new Game(config);
  game = next;
  arenaNumber++;
  element("#arena-number").textContent = `ARENA ${String(arenaNumber).padStart(2, "0")}`;
  updateConfigDisplay();
  updateStatus();
  error.classList.add("hidden");
  lastScoreboard = "";
}

document.addEventListener("keydown", (event) => {
  if (fatalError || settingsDialog.open || event.target instanceof HTMLInputElement ||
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
      setPaused(!paused);
    } else {
      keys.add(key);
    }
  }
});

document.addEventListener("keyup", (event) => keys.delete(event.key.toLowerCase()));

window.addEventListener("blur", () => {
  keys.clear();
});

pauseButton.addEventListener("click", () => {
  if (game && !game.clock.finished) {
    setPaused(!paused);
  }
});

newButton.addEventListener("click", () => {
  if (!game) {
    return;
  }

  try {
    restartGame(game.config);
    setPaused(false);
  } catch (problem) {
    showError(problem, "Unable to start a new arena");
  }
});

settingsButton.addEventListener("click", () => {
  if (!game) {
    return;
  }

  pausedBeforeSettings = paused;
  setPaused(true);
  settings.show(game.config);
});

async function start(): Promise<void> {
  try {
    const config = await loadConfig();
    game = new Game(config);

    settings = new SettingsDialog(settingsDialog, element<HTMLFormElement>("#settings-form"), config, restartGame,
      () => {
        if (!fatalError) {
          setPaused(pausedBeforeSettings);
        }
      });

    settingsButton.disabled = false;
    pauseButton.disabled = false;
    newButton.disabled = false;
    updateConfigDisplay();
    requestAnimationFrame(frame);
  } catch (problem) {
    stopGame(problem);
  }
}

void start();
