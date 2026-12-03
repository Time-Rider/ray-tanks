# Ray Tansk

A browser-based, single-player top-down tank game. Battle three bots in a
procedurally generated, polygonal arena. All visuals are drawn on canvas; there
are no image or sound assets.

## Run

Requires Node.js 22.18 or newer and npm.

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. For a production build, run
`npm run build`, then `npm run preview`. Configuration is fetched over HTTP,
so opening `index.html` directly as a file will not work.

## Deployment

In the repository's **Settings > Pages**, set the build and deployment source
to **GitHub Actions**. Pushes to `main` run separate build, unit-test, and
end-to-end-test jobs; deployment waits for all three. The workflow can also be
started manually from the Actions tab. The end-to-end job reuses cached npm
dependencies when available, but still installs browser system dependencies
on the fresh runner. Tests prefer Chromium, falling back to Firefox or WebKit
if Chromium is unsupported. Other installation failures stop deployment. The
default Pages URL is
`https://time-rider.github.io/ray-tanks/`.

## Play

- **Up/down arrows** or **W/S**: drive forward/backward.
- **Left/right arrows** or **A/D**: turn the tank.
- **Space**: fire (hold to fire whenever the cooldown expires).
- **P** or the pause button: pause/resume.
- **New arena**: regenerate the map and reset the scores.

Each beam instantly travels until it hits another tank or reaches the wall
after its configured number of reflections. It cannot hit its shooter, even
after a bounce. A hit awards points to the shooter; the victim respawns after
the configured delay. Respawning tanks have a short configurable protection
period. Bots can hit each other as well as the player.

The optional match timer counts down during play and pauses with the game.
When time expires, the highest-scoring tank (or tied tanks) is announced and
play stops. Start a new arena to play again. The default of 0 is unlimited.

## Configuration

Edit [`public/config.json`](public/config.json) and reload the page. Invalid
values are reported on screen instead of silently falling back to defaults.
Distances are in arena units, angles in radians, and durations in seconds.

Use **Settings** in the game to change any of these values for the current
page session. Applying changes starts a new arena and resets scores. Cancel
discards edits; Restore Defaults fills the form with the values loaded from
`config.json` (apply them to restart). Reloading the page restores those JSON
defaults; no settings are stored on disk or in browser storage.

| Section | Settings |
| --- | --- |
| `match` | `durationSeconds`, with 0 for an unlimited match |
| `arena` | `width`, `height`, obstacle count, minimum/maximum radius and vertex count, placement attempts, and clearance |
| `tank` | radius, forward/reverse speed, turn speed, respawn delay, and spawn protection |
| `laser` | maximum reflections, shot cooldown, beam visibility duration, and points per hit |
| `bots` | count, decision interval range, chance to aim at an opponent, and aim error |

Set `bots.tactical` to `1` in Settings or the defaults JSON to enable
obstacle-aware pathfinding and direct or single-bounce aimed shots. A value of
`0` retains the original random bot behavior. Tactical navigation uses an
approximate grid, so bots may still need to reposition in narrow spaces.

Very crowded combinations may prevent arena generation or tank placement; the
game reports this rather than starting with fewer obstacles or tanks. If the
configuration cannot be loaded or the renderer fails, an error is shown and
the game controls are disabled; correct the issue and reload the page.

The generator varies the angled arena boundary and obstacle shapes, preferring
placements that divide large open spaces into corridors. The default obstacle
count, sizes, and clearance support this layout; fewer or smaller obstacles
leave more open space. A sampled navigation grid checks tank-sized connections
before each obstacle is accepted, and spawn points are spaced apart in the
connected area. Because this is a sampled check, very narrow traversable
spaces may be rejected. The configured placement-attempt limit bounds how many
candidates are tried.

## Tests

Run `npm test` for geometry, reflection, generation, movement, scoring, cooldown,
and respawn tests, with Node.js coverage for the files loaded by the tests.
Reflection tests generate 9,600 distinct integer-vector cases with exact
rational expected results at runtime.

For browser tests, run `npm run e2e`. This installs and uses Chromium when
supported, or tries Firefox and WebKit if the platform does not support it.
Set `PLAYWRIGHT_BROWSER` to `chromium`, `firefox`, or `webkit` to select a
specific browser. Tests start a local server on port 4178 and do not retain
artifacts. The Playwright VS Code extension also starts the server for each
test run using the workspace settings. Local runs reuse any server already
listening on port 4178; ensure it is this app.

On Debian or Ubuntu, install system libraries first with
`npm run e2e:install -- --with-deps` (this may require administrator access).
GitHub Actions uses this setup on Ubuntu 24.04; macOS does not need that step.

Use npm 11 when updating `package-lock.json` so the platform-specific Rollup
packages retain their Linux `libc` metadata.

This proof of concept does not implement online multiplayer, a map editor,
power-ups, or alternate match and camera modes.
