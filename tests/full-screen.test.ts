import { test } from "node:test";
import assert from "node:assert/strict";
import { FullScreen } from "../src/full-screen.ts";

function classes() {
  const names = new Set<string>();
  return {
    names,
    contains: (name: string) => names.has(name),
    toggle(name: string, force: boolean) {
      if (force) {
        names.add(name);
      } else {
        names.delete(name);
      }

      return force;
    }
  };
}

/** A page with an element to show full screen; `support` is what the browser does when asked for full screen. */
function page(support: "allowed" | "refused" | "unavailable") {
  const listeners: (() => void)[] = [];
  const requests: unknown[] = [];
  let exits = 0;
  const element = {
    classList: classes(),
    requestFullscreen(options: unknown) {
      requests.push(options);

      if (support === "refused") {
        return Promise.reject(new TypeError("Permissions check failed"));
      }

      doc.fullscreenElement = element;
      listeners.forEach((listener) => listener());
      return Promise.resolve();
    }
  };
  const doc = {
    fullscreenEnabled: support !== "unavailable",
    fullscreenElement: null as unknown,
    documentElement: { classList: classes() },
    addEventListener(type: string, listener: () => void) {
      assert.equal(type, "fullscreenchange");
      listeners.push(listener);
    },
    exitFullscreen() {
      exits++;
      doc.fullscreenElement = null;
      listeners.forEach((listener) => listener());
      return Promise.resolve();
    }
  };
  let changes = 0;
  const fullScreen = new FullScreen(element as unknown as HTMLElement, () => changes++, doc as unknown as Document);
  return {
    fullScreen,
    requests,
    exits: () => exits,
    changes: () => changes,
    /** The browser ends its full screen by itself, as on Esc. */
    browserExits() {
      doc.fullscreenElement = null;
      listeners.forEach((listener) => listener());
    },
    shown: () => element.classList.names.has("is-fullscreen"),
    fillsWindow: () => doc.documentElement.classList.names.has("fills-window")
  };
}

test("where the browser allows it, the element is shown with the browser's full screen", async () => {
  const screen = page("allowed");
  assert.equal(screen.fullScreen.active, false);
  await screen.fullScreen.enter();
  assert.deepEqual(screen.requests, [{ navigationUI: "hide" }]);
  assert.equal(screen.fullScreen.active, true);
  assert.equal(screen.fullScreen.fillsWindow, false);
  assert.equal(screen.shown(), true);
  assert.equal(screen.fillsWindow(), false);
  assert.equal(screen.changes(), 1);

  // Entering again changes nothing.
  await screen.fullScreen.enter();
  assert.equal(screen.requests.length, 1);

  await screen.fullScreen.exit();
  assert.equal(screen.exits(), 1);
  assert.equal(screen.fullScreen.active, false);
  assert.equal(screen.shown(), false);
  assert.equal(screen.changes(), 2);
});

test("when the browser ends its full screen itself, as on Esc, the element leaves full screen too", async () => {
  const screen = page("allowed");
  await screen.fullScreen.toggle();
  assert.equal(screen.shown(), true);
  screen.browserExits();
  assert.equal(screen.fullScreen.active, false);
  assert.equal(screen.shown(), false);
  assert.equal(screen.changes(), 2);
  // Exiting now has nothing left to do.
  await screen.fullScreen.exit();
  assert.equal(screen.exits(), 0);
});

test("without the browser's full screen, as on iPhones, the element fills the window instead", async () => {
  const screen = page("unavailable");
  await screen.fullScreen.toggle();
  assert.deepEqual(screen.requests, []);
  assert.equal(screen.fullScreen.active, true);
  assert.equal(screen.fullScreen.fillsWindow, true);
  assert.equal(screen.shown(), true);
  assert.equal(screen.fillsWindow(), true);

  await screen.fullScreen.toggle();
  assert.equal(screen.fullScreen.active, false);
  assert.equal(screen.shown(), false);
  assert.equal(screen.fillsWindow(), false);
  assert.equal(screen.exits(), 0);
  assert.equal(screen.changes(), 2);
});

test("if the browser refuses its full screen, the element fills the window instead", async () => {
  const screen = page("refused");
  await screen.fullScreen.enter();
  assert.equal(screen.requests.length, 1);
  assert.equal(screen.fullScreen.fillsWindow, true);
  assert.equal(screen.shown(), true);
  assert.equal(screen.changes(), 1);
});
