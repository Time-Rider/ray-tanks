# Ray Tansk

A browser-based, single-player top-down tank game. Battle computer-controlled
bots (three by default) in a procedurally generated, polygonal arena. All game visuals are drawn on canvas;
the only images are the app icons, and there are no sounds.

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
- **F** or the full-screen button: enter/leave full screen.
- **Touch screens**: drag on one side of the arena to steer; a stick appears
  under your thumb. The tank turns to face where you point and drives there: a
  small push only turns it (to aim), a bigger push drives, and pointing behind
  the tank backs it up. Tap the other side to fire (hold to keep firing). The
  steering side (left by default) is set in **Settings**. On touch screens the
  strip under the arena explains these controls instead of keys; it shows the
  keys again once a keyboard is used.

The bar above the arena holds the match controls:

- **Mode** buttons: **Clear Sight**, **Fog of War**, and **Periscope**. They
  show icons; the chosen mode also shows its name where the bar has room.
  Hover, focus, or (on touch screens) long-press a button to see a hint about
  the mode; a long press does not switch modes. Fog of War hides tanks outside
  each tank's vision and laser paths briefly clear the fog. Periscope follows
  the player's tank at close range and provides a tactical map, contact
  indicators, and a kill camera.
- **Map** dropdown: choose **Generated arena** (a new random layout each time)
  or one of the maps saved in the map editor. Choosing a map or a mode starts a
  new match on it. The foot of the list shows the current arena's details and
  a link to the map editor. It works with the keyboard too (arrow keys, Enter,
  Esc).
- **Timer**: in a timed match, the time left, turning amber for the last ten
  seconds. It is hidden in unlimited matches.
- **Pause** and **Full screen** icon buttons, with hints naming their keys.
  Full screen shows the arena as large as the screen allows, keeping its
  shape, with the bar above it and a narrow leaderboard beside it (under it on
  a portrait screen). Where the browser cannot show it full screen (as on
  iPhones), the arena fills the browser window instead. Press the button
  again, **F**, or Esc to return. A running match keeps running, and a paused
  one stays paused. On phones the arena and its bar stay clear of the camera
  notch and the home indicator.

**Start** on the arena begins the first match or a freshly created arena. New
arenas, maps, and game modes wait on a ready screen before simulation begins.

At the top of the page:

- **New arena**: regenerate the map and reset the scores. On a custom map the
  button reads **Restart map** and replays the same layout.
- **Settings**: change gameplay, mode, arena, tank, laser, crate, and bot
  options. The **Gameplay** tab includes match duration (up to 10 minutes), the
  touch steering side, and the leaderboard side (left or right, beside the
  arena and in full screen); the **Modes** tab holds the Fog of War and
  Periscope settings; the **Crates** tab holds the crate settings (see
  [Crates](#crates)). The **Bots** tab selects the Utility AI, Random, or
  Pursuit algorithm, as well as bot level, personality, and adaptive
  difficulty. Choices with a few options, and on/off switches, are sliders with
  a stop for each.

The arena with its frame is the play area: clicking or tapping anywhere in it
keeps the match going. The match pauses when the focus (or a tap) leaves it.
Press **P**, use the pause button, or choose **Resume** to continue.

Each beam instantly travels until it hits another tank or reaches the wall
after its configured number of reflections. It cannot hit its shooter, even
after a bounce, unless a Mirror hull crate turns it back. A hit awards points
to the shooter; the victim respawns after
the configured delay. Respawning tanks have a short configurable protection
period. Bots can hit each other as well as the player.

A tank that drives into a wall or another tank squarely just stops. At an
angle, it scrapes along, the slower the more squarely it pushes, and slowly
swings round to line up with the surface; at a glancing angle it runs along
nearly at full speed. Each tank's tracks show on both sides, their treads
rolling as it drives.

While your laser recharges, a small bar in your tank's color fills up beneath
it; it disappears when you can fire again. Where a tank was destroyed, a bar in
its color fills up until it respawns.

The optional match timer counts down during play and pauses with the game.
When time expires, the highest-scoring tank (or tied tanks) is announced and
play stops. Start a new arena (or restart the map) to play again, with the
button on the result screen, which also works in full screen, or the one at the
top of the page. The default of 0 is unlimited.

## Crates

While **Crates** is on (the default), closed crates marked with a question mark
appear at random free spots in the arena, away from tanks and from each other:
a new one after a random wait within the **Spawn interval**, up to **Max on
map** at a time (the wait only runs while there is room). A crate nobody picks
up disappears after its **Crate lifetime**, blinking for its last three
seconds. All crates look alike: neither the player nor the bots can tell what
is inside.

Any tank, the player's or a bot's, picks up a crate by driving over it and gets
the modifier inside, good or bad. **Luck** is the percent of crates that are
good (50 is an even mix). A tank has one modifier slot: a new crate replaces
the modifier it holds. A modifier lasts a number of shots (each shot uses one;
**Lasting shots**) or seconds (running only while the tank is alive; **Lasting
time**). With **Reset on death** on, a destroyed tank loses its modifier.

Your modifier is shown in two places: a badge under your tank with its symbol
and what is left (`↠ ×3`, `☼ 3s`), and a box in the middle of the bar above the
arena with its symbol, name, and what is left, which flashes when you pick up a
crate. Both are green for a good modifier and red for a bad one, colors no tank
or control uses; the crate list in the settings uses them too. On the narrowest
phones the box leaves out what is left. Opponents' modifiers are not shown; you
find out what they hold from their shots.

**Crate types** on the Crates tab shows how many kinds of crate are on; **Choose
crates** opens a list of every kind, good crates on the left and bad ones on the
right (one above the other on phones), each group counting the kinds on. Each
kind has its symbol, name, how it runs out, a description, and an on/off switch.
**Back** returns to the other crate settings. Kinds turned off never appear. In
`config.json`, `crates.disabled` lists the ids of the kinds turned off (every
kind is on by default, including new ones).

The good crates that change the tank's shots each last a number of shots:

- **Firecracker** (`✹`): the beam explodes at every wall it bounces off (1.5 tank
  radii, briefly) and, biggest, where it ends, on a tank or the last wall (2
  tank radii). The explosions destroy every tank they touch; walls shelter
  tanks behind them, and the shooter is never harmed. Mirrors turn the beam
  without setting it off, and a shield stops it dead.
- **Megabeam** (`▬`): a wide beam that hits any tank its width touches. It
  bounces off walls like the normal beam, along its middle.
- **Twin beam** (`⇉`): two parallel beams, 0.35 tank radii to each side of
  the tank's middle, each bouncing on its own; they can destroy two tanks at
  once.
- **Trident** (`Ψ`): where the beam first strikes, a wall or a tank (which it
  destroys), it splits in three. The middle beam bounces on, as off a wall,
  with the reflections left, so Trident is never worse than the normal laser;
  the two side beams, turned the same random 20–35° to each side for every
  shot, stop at whatever they strike next. Mirrors turn the beam aside without
  splitting it, and a shield stops it dead.

A shot that destroys several tanks scores for each.

The other good crates last a time:

- **Sight** (`◎`): a dashed sight ray shows where your beam will go, bounces
  included, and puts a reticle on the tank it would hit. It only knows what
  you can see: a hidden tank does not stop it. Bots aim without one, so for
  them it changes nothing.
- **Shield** (`⬢`): takes the next shot that reaches the tank, all of it: its
  beams stop on the shield (without exploding or splitting), and its
  explosions do no harm. Then the shield is destroyed with a flash everyone can
  see.
- **Mirror hull** (`◐`): beams bounce off the tank as off a round wall,
  without using up a reflection, and a bounced beam belongs to the mirror: it
  can destroy the tank that fired it, and the mirror scores. A beam can turn
  off mirrors at most 8 times.
- **Turbo** (`»`): drive 50% faster and turn 30% faster.
- **Cloak** (`◌`): nobody can see the tank, on screen or as a bot, until it
  fires, a beam passes close by (within half the **Beam reveal width**, as
  beams clear Fog of War), it bumps into another tank, or it is destroyed.
  Then it shows for the **Beam reveal time** and fades out. Bots remember where
  they last saw it, as with any tank they lose sight of. You see your own
  cloaked tank as a ghost.
- **Overclock** (`↻`): the gun reloads 1.7 times as fast.

Beams bounce off mirrors by the normal rule, whatever the shooter's crate:
Skew does not bend those bounces, Trident does not split and Firecracker does
not explode there, and wide and thin beams keep their width. When a beam
bounces off a tank's mirror, or a tank's shield takes a shot, the mirror or
shield shows on that tank, for everyone, while the beam can be seen.

The bad crates:

- **Jammed aim** (`≈`, lasts shots): each shot goes 3–5° off the aim, to a
  random side. A faint cone in front of your tank shows where shots may go.
- **Overheat** (`☼`, lasts a time): the gun takes 1.7 times as long to reload.
- **Ballast** (`«`, lasts a time): drive 40% slower and turn 25% slower, the
  opposite of Turbo.
- **Microbeam** (`∙`, lasts shots): a thin, flickering beam that only destroys
  a tank it passes within 0.6 tank radii of the middle of (a normal beam
  destroys any tank it touches): Megabeam's opposite.
- **Skew** (`∠`, lasts shots): each wall bounce of your beams goes 20–35° off
  the proper angle, to a random side, though never along or into the wall.
  Direct shots are unaffected; bank shots go astray. Each bent bounce sparks,
  showing a dashed ghost of the path the beam should have taken and a wedge
  between the two.
- **Mirage** (`◈`, lasts a time): the tank sees two phantom enemies that are
  not there. Each copies a real opponent's name and color, appears like a
  respawning tank, drives about near the tank that sees it, and faces it when
  it stops; it never fires, blocks, or scores. Only the holder sees its
  phantoms: on your screen, radar, and contact list if it is you, or among a
  bot's enemies if it is a bot, which then aims and fires at them. A phantom
  vanishes (fizzling out, for its viewer only) when a beam or an explosion
  passes through it, when a tank runs into it, or when the Mirage ends. Since
  other tanks cannot see phantoms, phantoms keep clear of them.

Your crate also shows on your own tank; opponents' do not. Crates that change
the shot change the gun: two barrels for Twin beam, a wide one for Megabeam, a
needle for Microbeam, a three-pronged fork for Trident, a striped one with a
fizzing spark for Firecracker, a bent one for Skew, a red-hot smoking one for
Overheat, and charge rings racing along it for Overclock. Shield shows a
bubble, Mirror hull a silver rim, Turbo exhaust streaks, Cloak a dotted ring,
Jammed aim a short wobbling cone where shots may go, Ballast an iron ball and
chain dragging behind, and Mirage stars circling the tank. The reload bar under your tank fills at the reload speed
your modifier gives.

Each kind of crate is a module in `src/crates/kinds/` (one file, or a folder
for larger ones) listed in `src/crates/modules.ts`: add a module to the list to
put it in the game, or take it off to remove it. A module changes play through
optional hooks (`drawGun` changes how the player's gun looks): `fire` replaces the holder's shot with its own beams and
explosions (see `src/shot.ts`); `reload`, `aim`, `bounce`, `speed`, `shield`,
`mirror`, and `cloak` change how the holder reloads, aims, bounces its beams,
moves, survives, reflects beams, and is seen; `mirage` gives it phantoms (see `src/crates/phantoms.ts`);
`drawForHolder` draws what the modifier shows the player. Phantoms are not
tanks of the game: they are kept apart and added only to their viewer's view
of the tanks (`Game.tanksSeenBy`), so collisions, beams, scores, and the
leaderboard never meet them.
The rest of `src/crates/` holds what all crates share: spawning and pickups,
the modifier slot, drawing, and the settings list.

## Home Screen

On an iPhone, open the game in Safari, tap Share, then **Add to Home Screen**.
It then opens on its own, without Safari's bars, and **Full screen** fills the
whole screen edge to edge. Android browsers offer to install it the same way.
The icons are rendered from `public/icon.svg`; after changing it, run
`npm run icons` to update the PNG icons.

## Map editor

Open **Map editor** from the game's top bar (or go to `map-editor.html`). It
manages a library of maps stored in this browser's local storage under the
`ray-tansk.maps` key:

- **Saved maps**: choose a map to edit; the list shows each map's polygon
  count and when it was last edited.
- **New map**: start an unsaved map; it is stored only when saved.
- **Map name**: required, at most 60 characters, and unique (ignoring case).
- **Save map** (or Enter in the name field): store the map's name and
  polygons, creating it if it is new.
- **Delete map**: remove the selected map after confirmation.

Below the library is the edit area, a grid in map units sized like the default
1200 × 720 arena. A label above it describes the active tool and how to use it.

- **Draw polygon** (pencil): click to place points; each point is joined to the
  previous one. Right-click anywhere in the area to close the polygon (joining
  the last point to the first); it needs at least 3 points. Esc cancels the
  unfinished polygon. Every polygon must be a simple shape that does not
  overlap, touch, or enclose another polygon: points inside or on another
  polygon, edges that cross or touch any edge, points on top of another point,
  and closings that would surround an existing polygon are rejected with an
  explanation. The preview line turns red where a point cannot be placed.
- **Delete polygon** (eraser): click a polygon to remove it.

Completed polygons are drawn with the game's own obstacle renderer, so they
look exactly as they will in the arena (colours, outline, texture, and shadow).

Maps must be playable with the default settings from `config.json`: tanks of
the default size must be able to reach every open area. The editor checks this
whenever a polygon is completed or deleted and when a map is opened (it takes
well under a second), and shows the result above the edit area. Areas that are
cut off, such as a corner sealed by polygons whose gaps are too narrow for a
tank, or a map with no room for a tank at all, are shaded red, and the map
cannot be saved until it is fixed: connect cut-off areas with openings at least
50 map units wide, or fill them with polygons. The check samples tank positions
every 5 map units, so openings only slightly wider than a tank (40 units) may
still count as blocked. The editor checks for the default settings; the game
checks again with the current Settings before each match on a custom map.

Click the active tool again to put it down. Polygons are saved with the map;
an unfinished polygon is not saved until it is closed. Switching maps or
leaving the page with unsaved changes or an unfinished polygon asks for
confirmation. If the stored map data cannot be read, the editor reports it and
disables editing instead of overwriting it. Maps saved by the earlier
name-only editor (storage version 1) load with no polygons.

Saved maps appear in the game's **Map** selector (maps saved in another tab
appear without reloading). A custom map's rectangle is the outer wall and its
polygons are the obstacles; arena size and obstacle settings only affect
generated arenas. Before each match the map is checked again with the current
tank radius and bot count, and spread-out spawn points are chosen. If the map
is not playable with those settings (for example, larger tanks no longer fit
through its openings, or there is no room for every tank), the reason is shown
and the current match continues.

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
| `match` | `durationSeconds` (at most 600), with 0 for an unlimited match |
| `arena` | `width`, `height`, minimum/maximum obstacle count, radius, and vertex count, placement attempts, and clearance |
| `tank` | radius, forward/reverse speed, turn speed, respawn delay, and spawn protection |
| `laser` | maximum reflections (at least 1: bouncing is the point of the game), shot cooldown, beam visibility duration, and points per hit |
| `bots` | count, algorithm, level, distance/activity personality, and adaptive difficulty |
| `fog` | vision radius, fade width, opacity, laser reveal duration/width, and bot memory |
| `periscope` | close-up view radius |
| `crates` | `enabled`, minimum/maximum spawn interval, most crates at once (`maxCount`), crate lifetime, `luck` (percent of crates that help: 0 all bad, 50 an even mix, 100 all good), `effectShots` and `effectSeconds` (how long shot-based and timed modifiers last), `resetOnDeath`, and `disabled` (ids of the kinds of crate turned off) |
| `controls` | `steeringSide`: the side of the arena touch screens steer with (`left` or `right`); the other side fires. `leaderboardSide`: the side the leaderboard is shown on (`left` or `right`) |

Utility AI evaluates targets, shots, positioning, and incoming danger.
Random preserves the original wandering-and-firing style, while Pursuit
chases targets along an A* route and plans direct or single-bounce shots. Bot level
affects reaction time, aim, shot selection, and danger avoidance. Personality
changes how bots fight, not their strength. Adaptive difficulty (on by
default) gradually lowers bot levels when the player is losing badly.

The code is organized by purpose: bot algorithms and shared services live in
`src/bots/`, crates in `src/crates/`, while Fog of War, Periscope, camera,
minimap, and awareness modules live in `src/game-modes/`.

For repeatable headless bot comparisons, run `npm run bots -- ladder` or
`npm run bots -- duel utility:8 pursuit:8`. The CLI accepts options for
algorithms, levels, seeds, and match duration; see its usage text in
`tools/bot-arena.ts`.

Very crowded combinations may prevent arena generation or tank placement. If
an arena cannot fit its randomly drawn obstacle count, it keeps the obstacles
it placed as long as they reach the minimum count; otherwise the game reports
the problem rather than starting with too few obstacles or tanks. If the
configuration cannot be loaded or the renderer fails, an error is shown and
the game controls are disabled; correct the issue and reload the page.

The generator varies the angled arena boundary and obstacle shapes, preferring
placements that divide large open spaces into corridors. Each arena gets a
random number of obstacles within the configured count range. Each obstacle is
a random polygon that may be convex or concave: an irregular blob, possibly
with notches, bites, or cracks cut into it, or a bent stroke with random turns
and thickness, which can resemble an L, U, V, S, or hook. Triangles and sharp
spikes also occur. Each obstacle gets a random number of corners within the
configured vertex range and a random radius within the configured radius
range; it touches a circle of that radius without extending past it. Outlines
never cross themselves, and cracks and thin parts stay wide enough to see.
Obstacles never touch: the gap between any two obstacles, and between an
obstacle and the arena edge, is at least a tank's diameter plus the clearance,
so every gap can be driven through. Spacing is measured between the actual
outlines, so part of one obstacle may reach into a notch of another. The
default obstacle count, sizes, and clearance support this layout; fewer or
smaller obstacles leave more open space. A sampled navigation grid checks
tank-sized connections before each obstacle is accepted, and spawn points are
spaced apart in the connected area. Because this is a sampled check, very
narrow traversable spaces may be rejected. The configured placement-attempt
limit bounds how many candidates are tried.

## Tests

Run `npm test` for geometry, reflection, generation, movement, scoring, cooldown,
respawn, map storage, polygon editing, and map playability tests, with Node.js
coverage for the files loaded by the tests.
Reflection tests generate 9,600 distinct integer-vector cases with exact
rational expected results at runtime.

For browser tests, run `npm run e2e`. This installs and uses Chromium when
supported, or tries Firefox and WebKit if the platform does not support it.
Set `PLAYWRIGHT_BROWSER` to `chromium`, `firefox`, or `webkit` to select a
specific browser. Tests start a local server on port 4178 and do not retain
artifacts. The Playwright VS Code extension also starts the server for each
test run using the workspace settings. Local runs reuse any server already
listening on port 4178; ensure it is this app.

Tests in `e2e/mobile` run on emulated phones and tablets, each in portrait and
landscape: `iphone-15`, `galaxy-s24`, and `ipad-pro-11` (add `-landscape` for
the landscape projects). The other tests run on the desktop project, named
after the browser. Devices are emulated in the selected browser (screen size,
pixel density, and touch), so they approximate real devices rather than
replace them. Firefox cannot emulate mobile devices, so it runs only the
desktop tests. To run only the mobile tests:
`npm run e2e -- --project='iphone-*' --project='galaxy-*' --project='ipad-*'`.

On Debian or Ubuntu, install system libraries first with
`npm run e2e:install -- --with-deps` (this may require administrator access).
GitHub Actions uses this setup on Ubuntu 24.04; macOS does not need that step.

Use npm 11 when updating `package-lock.json` so the platform-specific Rollup
packages retain their Linux `libc` metadata.
This proof of concept does not implement online multiplayer.
