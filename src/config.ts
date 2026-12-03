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
    tactical: number;
    decisionMinSeconds: number;
    decisionMaxSeconds: number;
    aimChance: number;
    aimErrorRadians: number;
  };
}

type ConfigGroup = keyof GameConfig;
export type ConfigField = {
  [Group in ConfigGroup]: {
    group: Group;
    key: keyof GameConfig[Group];
    label: string;
    description: string;
    min: number;
    max: number;
    integer?: boolean;
    unit?: string;
  }
}[ConfigGroup];

export const configFields: readonly ConfigField[] = [
  {
    group: "match",
    key: "durationSeconds",
    label: "Match duration",
    min: 0,
    max: 3600,
    unit: "sec",
    description: "Time before the match ends. Set to 0 for unlimited play."
  },
  {
    group: "arena",
    key: "width",
    label: "Arena width",
    min: 400,
    max: 4000,
    unit: "units",
    description: "Horizontal size of the arena."
  },
  {
    group: "arena",
    key: "height",
    label: "Arena height",
    min: 300,
    max: 4000,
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
    unit: "rad/sec",
    description: "How quickly tanks rotate while steering."
  },
  {
    group: "tank",
    key: "respawnSeconds",
    label: "Respawn delay",
    min: 0,
    max: 60,
    unit: "sec",
    description: "Time a destroyed tank waits before reappearing."
  },
  {
    group: "tank",
    key: "spawnProtectionSeconds",
    label: "Spawn protection",
    min: 0,
    max: 30,
    unit: "sec",
    description: "Time a respawned tank is immune to laser hits."
  },
  {
    group: "laser",
    key: "maxBounces",
    label: "Laser reflections",
    min: 0,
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
    unit: "sec",
    description: "Minimum time between shots from the same tank."
  },
  {
    group: "laser",
    key: "visibleSeconds",
    label: "Beam visibility",
    min: 0.02,
    max: 5,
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
    key: "tactical",
    label: "Tactical bots",
    min: 0,
    max: 1,
    integer: true,
    description: "Set to 1 for obstacle-aware movement and calculated bank shots; 0 uses the original bots."
  },
  {
    group: "bots",
    key: "decisionMinSeconds",
    label: "Minimum decision interval",
    min: 0.05,
    max: 30,
    unit: "sec",
    description: "Shortest time before a bot chooses a new movement or aim."
  },
  {
    group: "bots",
    key: "decisionMaxSeconds",
    label: "Maximum decision interval",
    min: 0.05,
    max: 30,
    unit: "sec",
    description: "Longest time before a bot chooses a new movement or aim."
  },
  {
    group: "bots",
    key: "aimChance",
    label: "Chance to aim at target",
    min: 0,
    max: 1,
    description: "Chance a bot aims at an opponent when deciding; 0 never, 1 always."
  },
  {
    group: "bots",
    key: "aimErrorRadians",
    label: "Aim error",
    min: 0,
    max: Math.PI,
    unit: "radians",
    description: "Maximum random angular offset when a bot aims at an opponent."
  }
];

export function validateConfig(value: unknown): GameConfig {
  if (!value || typeof value !== "object") {
    throw new Error("Configuration must be an object.");
  }

  const root = value as Record<string, unknown>;
  const groups = [
    "match",
    "arena",
    "tank",
    "laser",
    "bots"
  ] as const;

  for (const group of groups) {
    if (!root[group] || typeof root[group] !== "object" || Array.isArray(root[group])) {
      throw new Error(`Configuration section "${group}" is missing.`);
    }
  }

  const config = value as GameConfig;

  for (const { group, key, min, max, integer } of configFields) {
    const section: Record<string, number> = config[group];
    const number = section[key];
    const name = `${group}.${key}`;

    if (typeof number !== "number" || !Number.isFinite(number) || number < min ||
      number > max || (integer && !Number.isInteger(number))) {
      throw new Error(`${name} must be ${integer ? "an integer" : "a number"} between ${min} and ${max}.`);
    }
  }

  if (config.arena.obstacleMinCount > config.arena.obstacleMaxCount ||
    config.arena.obstacleMinRadius > config.arena.obstacleMaxRadius ||
    config.arena.obstacleMinVertices > config.arena.obstacleMaxVertices ||
    config.bots.decisionMinSeconds > config.bots.decisionMaxSeconds) {
    throw new Error("Configuration minimums must not exceed maximums.");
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
