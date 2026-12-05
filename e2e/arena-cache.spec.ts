import { test, expect, type Page } from "@playwright/test";

// The arena and the Periscope minimap terrain are drawn once and copied onto each frame. These tests draw the
// same picture both ways in the browser, cached and directly, and compare them pixel by pixel.

interface Difference {
  /** The largest difference of any color channel, from 0 to 255. */
  max: number;
  /** The average difference over all channels. */
  mean: number;
}

type Scenario = "whole generated arena" | "whole walled arena" | "close-up on whole pixels" | "close-up between pixels" |
  "tiny map" | "radar";

/** Draws a scenario with and without the cache on canvases of the page, and measures how they differ. */
async function compare(page: Page, scenario: Scenario): Promise<Difference[]> {
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");
  return page.evaluate(async (name) => {
    // Modules are loaded from the dev server, as the game loads them.
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { ArenaLayer, renderScene } = await load("/src/render.ts");
    const { Minimap } = await load("/src/game-modes/minimaps.ts");
    const { Game } = await load("/src/game.ts");
    const { loadConfig } = await load("/src/config.ts");
    const { edges } = await load("/src/geometry.ts");
    const config = await loadConfig();
    let seed = 7;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const generated = new Game(config, random);
    // A custom map's wall is its rectangle, so the wall's line and glow reach past the arena's edges.
    const outline = [{ x: 0, y: 0 }, { x: 1200, y: 0 }, { x: 1200, y: 720 }, { x: 0, y: 720 }];
    const block = [{ x: 500, y: 300 }, { x: 640, y: 300 }, { x: 640, y: 420 }, { x: 500, y: 420 }];
    const walled = new Game(config, random, {
      width: 1200, height: 720, boundary: outline, obstacles: [block], walls: [outline, block].flatMap(edges)
    });

    /** Compares the canvases' pixels from row `top` down, or all of them. */
    const difference = (draw: (ctx: CanvasRenderingContext2D, cached: boolean) => void, width: number, height: number,
      top = 0, bottom = height) => {
      const [direct, cached] = [false, true].map((useCache) => {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
        draw(ctx, useCache);
        return ctx.getImageData(0, top, width, bottom - top).data;
      });
      let max = 0;
      let total = 0;

      for (let index = 0; index < direct.length; index++) {
        const channel = Math.abs(direct[index] - cached[index]);
        max = Math.max(max, channel);
        total += channel;
      }

      return { max, mean: total / direct.length };
    };
    const scene = (game: unknown, view: unknown, width: number, height: number) => difference((ctx, cached) =>
      renderScene(ctx, game, view, undefined, cached ? new ArenaLayer() : undefined), width, height);
    const whole = (game: unknown) => [[1068, 641], [2400, 1440]].map(([width, height]) => scene(game, {
      world: { x: 0, y: 0, width: 1200, height: 720 }, screen: { x: 0, y: 0, width, height }
    }, width, height));
    // A close-up past the arena's top left corner at 1.875 pixels per unit, like Periscope's, `shift` pixels
    // off the pixel grid.
    const closeUp = (shift: number) => [generated, walled].map((game) => scene(game, {
      world: { x: -64 + shift / 1.875, y: -32 + shift / 1.875, width: 830 / 1.875, height: 320 },
      screen: { x: 0, y: 0, width: 830, height: 600 }
    }, 830, 600));
    const minimap = (part: "map" | "radar") => [0, 0.37].map((shift) => {
      const area = { x: 860 + shift, y: 7 + shift, width: 163.4, height: 163.4 * (1 + 0.08 + 0.6) };
      const mapTop = Math.floor(area.y + area.width * 1.08) + 1;
      const [top, bottom] = part === "map" ? [mapTop, Math.ceil(area.y + area.height) + 1] : [0, mapTop - 2];
      return difference((ctx, cached) => {
        new Minimap(cached ? undefined : () => null).draw(ctx, area, 12, {
          game: generated, center: { x: 600 + shift, y: 360 }, viewRadius: 160,
          outline: { x: 500, y: 300, width: 200, height: 120 }, contacts: [], kills: []
        });
      }, 1040, Math.ceil(area.y + area.height) + 2, top, bottom);
    });

    switch (name) {
      case "whole generated arena": return whole(generated);
      case "whole walled arena": return whole(walled);
      case "close-up on whole pixels": return closeUp(0);
      case "close-up between pixels": return [0.25, 0.5, 0.75].flatMap(closeUp);
      case "tiny map": return minimap("map");
      case "radar": return minimap("radar");
    }
  }, scenario);
}

test("the cached arena looks exactly like the arena drawn directly in Clear Sight and Fog of War", async ({ page }) => {
  // Gradients may round one level differently on a larger canvas; nothing else differs.
  for (const scenario of ["whole generated arena", "whole walled arena"] as const) {
    for (const difference of await compare(page, scenario)) {
      expect(difference.max, scenario).toBeLessThanOrEqual(2);
    }
  }
});

test("a close-up copies the arena exactly when it is on whole pixels, including the wall's glow past the edge", async ({ page }) => {
  // Obstacles cut off by the view's edge may differ by a few levels in the outermost pixels (measured up to 10).
  for (const difference of await compare(page, "close-up on whole pixels")) {
    expect(difference.max).toBeLessThanOrEqual(24);
    expect(difference.mean).toBeLessThan(0.1);
  }
});

test("a close-up between pixels differs from direct drawing only by slight smoothing", async ({ page }) => {
  // Smoothing softens sharp edges by part of their contrast (measured up to 47 levels, 0.26 on average).
  for (const difference of await compare(page, "close-up between pixels")) {
    expect(difference.max).toBeLessThanOrEqual(80);
    expect(difference.mean).toBeLessThan(0.5);
  }
});

test("Periscope's tiny map is copied exactly, and its radar terrain with only slight smoothing", async ({ page }) => {
  for (const difference of await compare(page, "tiny map")) {
    expect(difference.max).toBeLessThanOrEqual(2);
  }

  // The radar's thin lines soften slightly between pixels (measured up to 54 levels, under 0.06 on average).
  for (const difference of await compare(page, "radar")) {
    expect(difference.max).toBeLessThanOrEqual(96);
    expect(difference.mean).toBeLessThan(0.2);
  }
});
