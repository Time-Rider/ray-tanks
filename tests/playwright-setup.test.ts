import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

function runSetup(scenario: string, args: string[] = [], selected?: string) {
  const dir = mkdtempSync(join(tmpdir(), "ray-tanks-playwright-"));
  try {
    const calls = join(dir, "calls");
    const output = join(dir, "output");
    writeFileSync(join(dir, "npx"), `#!/usr/bin/env bash
if [[ $3 == test ]]; then
  echo "test:$PLAYWRIGHT_BROWSER:$*" >> "$CALLS"
  exit 0
fi
browser="\${@: -1}"
echo "install:$browser:$*" >> "$CALLS"
case "$SCENARIO:$browser" in
  success:*|fallback:firefox) exit 0 ;;
  network:*) echo "network failure" >&2; exit 1 ;;
  *) echo "ERROR: Playwright does not support $browser on test-platform" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${dir}${delimiter}${process.env.PATH}`,
      CALLS: calls,
      GITHUB_OUTPUT: output,
      SCENARIO: scenario
    };
    if (selected) {
      env.PLAYWRIGHT_BROWSER = selected;
    } else {
      delete env.PLAYWRIGHT_BROWSER;
    }
    const result = spawnSync("bash", [resolve("tools/playwright.sh"), ...args], { env, encoding: "utf8" });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      calls: readFileSync(calls, "utf8").trim().split("\n"),
      output: args.includes("--install-only") && result.status === 0 ? readFileSync(output, "utf8").trim() : ""
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("browser setup prefers Chromium and forwards test arguments", () => {
  const result = runSetup("success", ["--workers=1"]);
  assert.equal(result.status, 0);
  assert.match(result.calls[0], /^install:chromium:/);
  assert.match(result.calls[1], /^test:chromium:.*--workers=1$/);
});

test("browser setup falls back only when Chromium is unsupported", () => {
  const result = runSetup("fallback", ["--install-only", "--with-deps"]);
  assert.equal(result.status, 0);
  assert.match(result.calls[0], /^install:chromium:.*--with-deps/);
  assert.match(result.calls[1], /^install:firefox:.*--with-deps/);
  assert.equal(result.output, "browser=firefox");
});

test("browser setup surfaces installation errors and unsupported platforms", () => {
  const network = runSetup("network", ["--install-only"]);
  assert.equal(network.status, 1);
  assert.equal(network.calls.length, 1);
  assert.match(network.stderr, /reason other than an unsupported platform/);
  const unsupported = runSetup("unsupported", ["--install-only"]);
  assert.equal(unsupported.status, 1);
  assert.equal(unsupported.calls.length, 3);
  assert.match(unsupported.stderr, /No supported Playwright browser/);
});

test("an explicitly selected browser is used without falling back", () => {
  const result = runSetup("success", [], "webkit");
  assert.equal(result.status, 0);
  assert.match(result.calls[0], /^install:webkit:/);
  assert.match(result.calls[1], /^test:webkit:/);
});

test("browser installation can be skipped for an already selected browser", () => {
  const result = runSetup("success", ["--skip-install", "--workers=1"], "chromium");
  assert.equal(result.status, 0);
  assert.deepEqual(result.calls, ["test:chromium:--no-install playwright test --workers=1"]);
});
