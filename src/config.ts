import { MAX_LEVEL, MIN_LEVEL } from "./bots/level.ts";
import { brainModules } from "./bots/modules.ts";

export interface GameConfig {
  match: {
    durationSeconds: number;
  };
  arena: {
    width: number;
    height: number;
    obstacleMinCount: number;
    obstacleMaxCount: number;
    obstacleMinRadius: number;
    obstacleMaxRadius: number;
    obstacleMinVertices: number;
    obstacleMaxVertices: number;
    placementAttempts: number;
    clearance: number;
  };
  tank: {
    radius: number;
    speed: number;
    reverseSpeed: number;
    turnSpeed: number;
    respawnSeconds: number;
    spawnProtectionSeconds: number;
  };
  laser: {
    maxBounces: number;
    cooldownSeconds: number;
    visibleSeconds: number;
    pointsPerHit: number;
  };
  bots: {
    count: number;
    /** Id of a registered bot algorithm. */
    algorithm: string;
    level: number;
    /** Preferred fighting distance, 0 (close) to 100 (far). */
    distance: number;
    /** 0 (holds a position) to 100 (keeps moving). */
    activity: number;
    adaptive: boolean;
  };
  fog: {
    visionRadius: number;
    fadeWidth: number;
    shadeOpacity: number;
    revealSeconds: number;
    revealWidth: number;
    botMemorySeconds: number;
  };
  periscope: {
    viewRadius: number;
  };
  /** Crates: hidden modifiers that appear around the arena for tanks to pick up. */
  crates: {
    enabled: boolean;
    /** Seconds between one crate appearing and the next: a random wait within this range. */
    spawnMinSeconds: number;
    spawnMaxSeconds: number;
    /** Most crates in the arena at once. */
    maxCount: number;
    /** Seconds an untouched crate stays before it disappears. */
    lifetimeSeconds: number;
    /** Chance, in percent, that a crate's modifier helps the tank that picks it up; otherwise it hinders. */
    luck: number;
    /** Shots a shot-limited modifier lasts. */
    effectShots: number;
    /** Seconds a time-limited modifier lasts. */
    effectSeconds: number;
    /** Whether a destroyed tank loses its modifier. */
    resetOnDeath: boolean;
    /** Ids of the kinds of crate turned off; every other kind can appear (so new kinds start on). */
    disabled: string[];
  };
  controls: {
    /** The side of the arena touch screens steer with; tapping the other side fires. */
    steeringSide: "left" | "right";
    /** The side the leaderboard is shown on: beside the arena, and beside it in full screen. */
    leaderboardSide: "left" | "right";
  };
}

type ConfigGroup = keyof GameConfig;

export interface ChoiceOption {
  value: string;
  label: string;
}

type FieldShape<Group extends ConfigGroup> = {
  group: Group;
  key: keyof GameConfig[Group] & string;
  label: string;
  description: string;
  /**
   * The field only matters while another field (`group.key`) has one of these values; otherwise it is dimmed and
   * `note` says why.
   */
  relevantWhen?: { field: string; values: () => readonly string[]; note: string };
} & ({
  kind?: "number";
  min: number;
  max: number;
  integer?: boolean;
  /** Increment of the settings slider; defaults to 1. Typed values need not match it. */
  step?: number;
  unit?: string;
  /** Words for the two ends of the slider, shown instead of the numeric range. */
  scale?: readonly [string, string];
} | {
  kind: "choice";
  options: () => readonly ChoiceOption[];
} | {
  kind: "toggle";
  /** Names for off and on: shows the setting as a slider with these two stops instead of a checkbox. */
  stops?: readonly [off: string, on: string];
} | {
  /** A list of crate ids, turned on and off one by one in a view of their own. */
  kind: "crateList";
});

export type ConfigField = { [Group in ConfigGroup]: FieldShape<Group> }[ConfigGroup];
export type NumberField = Extract<ConfigField, { min: number }>;
export type ChoiceField = Extract<ConfigField, { kind: "choice" }>;

export function isNumberField(field: ConfigField): field is NumberField {
  return field.kind === undefined || field.kind === "number";
}

/** Algorithms that use the Distance and Activity settings. */
const personalityAlgorithms = () => brainModules().filter((module) => module.usesPersonality).map((module) => module.id);
const personalityRule = { field: "bots.algorithm", values: personalityAlgorithms, note: "Not used by the selected algorithm." };
/** Crate settings other than the switch only matter while crates are on. */
const cratesRule = { field: "crates.enabled", values: () => ["true"], note: "Crates are off." };
const OFF_ON = ["Off", "On"] as const;

export const configFields: readonly ConfigField[] = [
  {
    group: "match",
    key: "durationSeconds",
    label: "Match duration",
    min: 0,
    max: 600,
    unit: "sec",
    description: "Time before the match ends. Set to 0 for unlimited play."
  },
  {
    group: "controls",
    key: "steeringSide",
    label: "Touch steering side",
    kind: "choice",
    options: () => [{ value: "left", label: "Left" }, { value: "right", label: "Right" }],
    description: "Touch screens: the side of the arena you drag on to steer and drive. Tap the other side to fire."
  },
  {
    group: "controls",
    key: "leaderboardSide",
    label: "Leaderboard side",
    kind: "choice",
    options: () => [{ value: "left", label: "Left" }, { value: "right", label: "Right" }],
    description: "Where the leaderboard is shown: beside the arena, and beside it in full screen."
  },
  {
    group: "arena",
    key: "width",
    label: "Arena width",
    min: 400,
    max: 4000,
    step: 10,
    unit: "units",
    description: "Horizontal size of the arena."
  },
  {
    group: "arena",
    key: "height",
    label: "Arena height",
    min: 300,
    max: 4000,
    step: 10,
    unit: "units",
    description: "Vertical size of the arena."
  },
  {
    group: "arena",
    key: "obstacleMinCount",
    label: "Minimum obstacle count",
    min: 0,
    max: 40,
    integer: true,
    description: "Fewest obstacles in an arena. Each arena gets a random count within the range."
  },
  {
    group: "arena",
    key: "obstacleMaxCount",
    label: "Maximum obstacle count",
    min: 0,
    max: 40,
    integer: true,
    description: "Most obstacles in an arena. Crowded arenas may end up with fewer, but never below the minimum."
  },
  {
    group: "arena",
    key: "obstacleMinRadius",
    label: "Minimum obstacle radius",
    min: 10,
    max: 300,
    unit: "units",
    description: "Smallest radius used to generate an obstacle."
  },
  {
    group: "arena",
    key: "obstacleMaxRadius",
    label: "Maximum obstacle radius",
    min: 10,
    max: 300,
    unit: "units",
    description: "Largest radius used to generate an obstacle."
  },
  {
    group: "arena",
    key: "obstacleMinVertices",
    label: "Minimum obstacle vertices",
    min: 3,
    max: 12,
    integer: true,
    description: "Fewest corners on a generated obstacle."
  },
  {
    group: "arena",
    key: "obstacleMaxVertices",
    label: "Maximum obstacle vertices",
    min: 3,
    max: 12,
    integer: true,
    description: "Most corners on a generated obstacle."
  },
  {
    group: "arena",
    key: "placementAttempts",
    label: "Placement attempts",
    min: 1,
    max: 10000,
    integer: true,
    description: "Maximum random attempts to place obstacles and each tank."
  },
  {
    group: "arena",
    key: "clearance",
    label: "Obstacle clearance",
    min: 0,
    max: 200,
    unit: "units",
    description: "Extra width, beyond a tank's diameter, kept free between obstacles and between obstacles and the arena edge."
  },
  {
    group: "tank",
    key: "radius",
    label: "Tank radius",
    min: 4,
    max: 60,
    unit: "units",
    description: "Size of each tank's circular collision area."
  },
  {
    group: "tank",
    key: "speed",
    label: "Forward speed",
    min: 1,
    max: 1000,
    unit: "units/sec",
    description: "How fast tanks drive forwards."
  },
  {
    group: "tank",
    key: "reverseSpeed",
    label: "Reverse speed",
    min: 1,
    max: 1000,
    unit: "units/sec",
    description: "How fast tanks drive backwards."
  },
  {
    group: "tank",
    key: "turnSpeed",
    label: "Turn speed",
    min: 0.1,
    max: 20,
    step: 0.1,
    unit: "rad/sec",
    description: "How quickly tanks rotate while steering."
  },
  {
    group: "tank",
    key: "respawnSeconds",
    label: "Respawn delay",
    min: 0,
    max: 60,
    step: 0.1,
    unit: "sec",
    description: "Time a destroyed tank waits before reappearing."
  },
  {
    group: "tank",
    key: "spawnProtectionSeconds",
    label: "Spawn protection",
    min: 0,
    max: 30,
    step: 0.1,
    unit: "sec",
    description: "Time a tank is immune to laser hits at the start of a match and after respawning. It cannot fire until protection ends."
  },
  {
    group: "laser",
    key: "maxBounces",
    label: "Laser reflections",
    min: 1,
    max: 20,
    integer: true,
    description: "Wall reflections before the next wall absorbs the beam."
  },
  {
    group: "laser",
    key: "cooldownSeconds",
    label: "Shot cooldown",
    min: 0.05,
    max: 60,
    step: 0.05,
    unit: "sec",
    description: "Minimum time between shots from the same tank."
  },
  {
    group: "laser",
    key: "visibleSeconds",
    label: "Beam visibility",
    min: 0.02,
    max: 5,
    step: 0.01,
    unit: "sec",
    description: "How long a fired beam remains visible."
  },
  {
    group: "laser",
    key: "pointsPerHit",
    label: "Points per hit",
    min: 1,
    max: 10000,
    integer: true,
    description: "Points awarded for destroying another tank."
  },
  {
    group: "bots",
    key: "count",
    label: "Bot count",
    min: 0,
    max: 12,
    integer: true,
    description: "Number of computer-controlled tanks."
  },
  {
    group: "bots",
    key: "algorithm",
    label: "Algorithm",
    kind: "choice",
    options: () => brainModules().map((module) => ({ value: module.id, label: module.name })),
    description: "How bots decide what to do. Utility AI weighs targets, shots, positions, and danger; " +
      "Random wanders and fires whenever it can; Pursuit chases the nearest tank along the shortest path."
  },
  {
    group: "bots",
    key: "level",
    label: "Bot level",
    min: MIN_LEVEL,
    max: MAX_LEVEL,
    integer: true,
    scale: ["Easiest", "Hardest"],
    description: "How well bots play: reaction time, aim, which shots they see, and how carefully they avoid danger."
  },
  {
    group: "bots",
    key: "distance",
    label: "Distance",
    min: 0,
    max: 100,
    integer: true,
    scale: ["Close", "Far"],
    relevantWhen: personalityRule,
    description: "Personality: the range bots like to fight at. Changes style, not strength."
  },
  {
    group: "bots",
    key: "activity",
    label: "Activity",
    min: 0,
    max: 100,
    integer: true,
    scale: ["Holds", "Moves"],
    relevantWhen: personalityRule,
    description: "Personality: whether bots pick a spot and wait, or keep moving. Changes style, not strength."
  },
  {
    group: "bots",
    key: "adaptive",
    label: "Adaptive difficulty",
    kind: "toggle",
    stops: OFF_ON,
    description: "Bots lower their level while you are losing badly and return to the chosen level as you recover."
  },
  {
    group: "fog",
    key: "visionRadius",
    label: "Vision radius",
    min: 0,
    max: 4000,
    unit: "units",
    description: "Fog of War: distance around each tank that is fully clear; other tanks are hidden in the fog."
  },
  {
    group: "fog",
    key: "fadeWidth",
    label: "Fog fade width",
    min: 5,
    max: 1000,
    unit: "units",
    description: "Fog of War and Periscope's tactical map: width of the smooth transition from clear to fog around vision and beam paths."
  },
  {
    group: "fog",
    key: "shadeOpacity",
    label: "Fog opacity",
    min: 0.05,
    max: 1,
    step: 0.05,
    description: "Fog of War and Periscope's tactical map: how dark the fog is over the map; 1 hides the map completely."
  },
  {
    group: "fog",
    key: "revealSeconds",
    label: "Beam reveal time",
    min: 0.05,
    max: 30,
    step: 0.05,
    unit: "sec",
    description: "Fog of War and Periscope: how long a fired laser's path stays cut through the fog while it fades back."
  },
  {
    group: "fog",
    key: "revealWidth",
    label: "Beam reveal width",
    min: 0,
    max: 1000,
    unit: "units",
    description: "Fog of War and Periscope: width of the fully clear strip along a fired laser's path, before the fade."
  },
  {
    group: "fog",
    key: "botMemorySeconds",
    label: "Bot memory",
    min: 0.5,
    max: 60,
    step: 0.5,
    unit: "sec",
    description: "Fog of War and Periscope: how long bots, and Periscope's arrows and contacts, remember where a tank was last seen."
  },
  {
    group: "periscope",
    key: "viewRadius",
    label: "Periscope view radius",
    min: 40,
    max: 2000,
    unit: "units",
    description: "Periscope: how far you see from your tank to the rim of the scope, and how far each bot sees."
  },
  {
    group: "crates",
    key: "enabled",
    label: "Crates",
    kind: "toggle",
    stops: OFF_ON,
    description: "Crates hiding a good or bad modifier appear for any tank to pick up."
  },
  {
    group: "crates",
    key: "spawnMinSeconds",
    label: "Minimum spawn interval",
    min: 1,
    max: 120,
    unit: "sec",
    relevantWhen: cratesRule,
    description: "Shortest wait before the next crate appears."
  },
  {
    group: "crates",
    key: "spawnMaxSeconds",
    label: "Maximum spawn interval",
    min: 1,
    max: 120,
    unit: "sec",
    relevantWhen: cratesRule,
    description: "Longest wait before the next crate appears."
  },
  {
    group: "crates",
    key: "maxCount",
    label: "Max on map",
    min: 1,
    max: 10,
    integer: true,
    relevantWhen: cratesRule,
    description: "Most crates in the arena at once."
  },
  {
    group: "crates",
    key: "lifetimeSeconds",
    label: "Crate lifetime",
    min: 3,
    max: 120,
    unit: "sec",
    relevantWhen: cratesRule,
    description: "How long a crate nobody picks up stays before it vanishes."
  },
  {
    group: "crates",
    key: "luck",
    label: "Luck",
    min: 0,
    max: 100,
    integer: true,
    step: 5,
    scale: ["Cursed", "Blessed"],
    relevantWhen: cratesRule,
    description: "Percent of crates that help; the rest hinder. 50 is an even mix."
  },
  {
    group: "crates",
    key: "effectShots",
    label: "Lasting shots",
    min: 1,
    max: 20,
    integer: true,
    relevantWhen: cratesRule,
    description: "Shots a shot-based modifier lasts. Shown under the tank as ×3."
  },
  {
    group: "crates",
    key: "effectSeconds",
    label: "Lasting time",
    min: 1,
    max: 60,
    unit: "sec",
    relevantWhen: cratesRule,
    description: "Seconds a timed modifier lasts. Shown under the tank as 3s."
  },
  {
    group: "crates",
    key: "resetOnDeath",
    label: "Reset on death",
    kind: "toggle",
    stops: OFF_ON,
    relevantWhen: cratesRule,
    description: "On: a destroyed tank loses its modifier. Off: it keeps it."
  },
  {
    group: "crates",
    key: "disabled",
    label: "Crate types",
    kind: "crateList",
    relevantWhen: cratesRule,
    description: "Turn each kind of crate on or off."
  }
];

type FieldKey<Group extends ConfigGroup> = keyof GameConfig[Group] & string;

/** A minimum/maximum pair of fields, edited together with a two-thumb slider. */
export type ConfigRange = {
  [Group in ConfigGroup]: {
    group: Group;
    minKey: FieldKey<Group>;
    maxKey: FieldKey<Group>;
    label: string;
    description: string;
  }
}[ConfigGroup];

export const configRanges: readonly ConfigRange[] = [
  {
    group: "arena",
    minKey: "obstacleMinCount",
    maxKey: "obstacleMaxCount",
    label: "Obstacle count",
    description: "Each arena gets a random number of obstacles in this range. Crowded arenas may end up with fewer, but never below the minimum."
  },
  {
    group: "arena",
    minKey: "obstacleMinRadius",
    maxKey: "obstacleMaxRadius",
    label: "Obstacle radius",
    description: "Each obstacle is generated with a random radius in this range."
  },
  {
    group: "arena",
    minKey: "obstacleMinVertices",
    maxKey: "obstacleMaxVertices",
    label: "Obstacle vertices",
    description: "Each generated obstacle gets a random number of corners in this range."
  },
  {
    group: "crates",
    minKey: "spawnMinSeconds",
    maxKey: "spawnMaxSeconds",
    label: "Spawn interval",
    description: "Wait before the next crate appears: a random time in this range."
  }
];

export const configGroups = [
  "match",
  "arena",
  "tank",
  "laser",
  "bots",
  "fog",
  "periscope",
  "crates",
  "controls"
] as const satisfies readonly ConfigGroup[];

/** A problem with one setting; `field` names it as `group.key` (for example `bots.count`). */
export class ConfigFieldError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "ConfigFieldError";
    this.field = field;
  }
}

export function validateConfig(value: unknown): GameConfig {
  if (!value || typeof value !== "object") {
    throw new Error("Configuration must be an object.");
  }

  const root = value as Record<string, unknown>;
  for (const group of configGroups) {
    if (!root[group] || typeof root[group] !== "object" || Array.isArray(root[group])) {
      throw new Error(`Configuration section "${group}" is missing.`);
    }
  }

  const config = value as GameConfig;

  for (const field of configFields) {
    const section: Record<string, unknown> = config[field.group];
    const value = section[field.key];
    const name = `${field.group}.${field.key}`;

    if (field.kind === "choice") {
      const options = field.options().map((option) => option.value);

      if (typeof value !== "string" || !options.includes(value)) {
        throw new ConfigFieldError(name, `${name} must be one of: ${options.join(", ")}.`);
      }
    } else if (field.kind === "toggle") {
      if (typeof value !== "boolean") {
        throw new ConfigFieldError(name, `${name} must be true or false.`);
      }
    } else if (field.kind === "crateList") {
      // Ids of crates no longer in the game are allowed: they turn nothing off.
      if (!Array.isArray(value) || !value.every((id) => typeof id === "string")) {
        throw new ConfigFieldError(name, `${name} must be a list of crate ids.`);
      }
    } else if (typeof value !== "number" || !Number.isFinite(value) || value < field.min ||
      value > field.max || (field.integer && !Number.isInteger(value))) {
      throw new ConfigFieldError(name,
        `${name} must be ${field.integer ? "an integer" : "a number"} between ${field.min} and ${field.max}.`);
    }
  }

  for (const { group, minKey, maxKey } of configRanges) {
    const section: Record<string, unknown> = config[group];

    if ((section[minKey] as number) > (section[maxKey] as number)) {
      throw new ConfigFieldError(`${group}.${minKey}`, "Configuration minimums must not exceed maximums.");
    }
  }

  return config;
}

export async function loadConfig(url = `${import.meta.env.BASE_URL}config.json`): Promise<GameConfig> {
  let response: Response;

  try {
    response = await fetch(url, { cache: "no-store" });
  } catch (problem) {
    throw new Error("Could not load config.json. Check the connection and reload.", { cause: problem });
  }

  if (!response.ok) {
    throw new Error(`Could not load config.json (${response.status}).`);
  }

  let text: string;

  try {
    text = await response.text();
  } catch (problem) {
    throw new Error("Could not read config.json.", { cause: problem });
  }

  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch (problem) {
    throw new Error("config.json contains invalid JSON.", { cause: problem });
  }

  return validateConfig(value);
}
