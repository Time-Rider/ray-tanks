import { readdirSync, readFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import { run } from "node:test";
import { pathToFileURL } from "node:url";
import type { Profiler } from "node:inspector";

type Line = {
  start: number;
  end: number;
  ignored: boolean;
  count: number;
};

function sourceLines(path: string): Line[] {
  const source = readFileSync(path, "utf8");
  const originals = source.split(/(?<=\n)/);
  const stripped = stripTypeScriptTypes(source, { mode: "strip" }).split(/(?<=\n)/);
  let offset = 0;
  return originals.map((text, index) => {
    const start = offset;
    offset += text.length;
    return {
      start,
      end: offset - (text.match(/\r?\n$/)?.[0].length ?? 0),
      ignored: !text.trim() || !stripped[index]?.trim(),
      count: 0
    };
  });
}

function summarize(path: string, script?: Profiler.ScriptCoverage) {
  const lines = sourceLines(path);
  let branches = 0;
  let coveredBranches = 0;
  let functions = 0;
  let coveredFunctions = 0;

  if (script) {
    for (const [index, fn] of script.functions.entries()) {
      for (const range of fn.ranges) {
        const intersecting = lines.filter((line) => range.startOffset <= line.end && range.endOffset > line.start);
        for (const line of intersecting) {
          if (range.startOffset <= line.start && range.endOffset >= line.end) {
            line.count = range.count;
          }
        }

        if (fn.isBlockCoverage && intersecting.some((line) => !line.ignored)) {
          branches++;
          if (range.count > 0) {
            coveredBranches++;
          }
        }
      }

      if (index > 0 && fn.ranges.length > 0) {
        functions++;
        if (fn.ranges[0].count > 0) {
          coveredFunctions++;
        }
      }
    }
  }

  const relevant = lines.filter((line) => !line.ignored);
  return {
    path,
    loaded: Boolean(script),
    lines: relevant.length,
    coveredLines: relevant.filter((line) => line.count > 0).length,
    branches,
    coveredBranches,
    functions,
    coveredFunctions,
    uncovered: lines.flatMap((line, index) => !line.ignored && line.count === 0 ? [index + 1] : [])
  };
}

function percent(covered: number, total: number): string {
  return total ? (covered * 100 / total).toFixed(2) : "n/a";
}

async function main(): Promise<void> {
  if (process.env.NODE_V8_COVERAGE) {
    throw new Error("Unset NODE_V8_COVERAGE before running in-memory coverage.");
  }

  const tests = readdirSync("tests").filter((file) => file.endsWith(".test.ts"))
    .sort().map((file) => resolve("tests", file));
  const source = readdirSync("src").filter((file) => file.endsWith(".ts"))
    .sort().map((file) => resolve("src", file));
  const inspector = new Session();
  inspector.connect();

  try {
    await inspector.post("Profiler.enable");
    await inspector.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
    let passed = 0;
    let failed = 0;

    for await (const event of run({ files: tests, isolation: "none", concurrency: false })) {
      if (event.type === "test:pass" && event.data.details.type !== "suite") {
        passed++;
      } else if (event.type === "test:fail") {
        failed++;
        console.error(`FAIL ${event.data.name}`, event.data.details.error);
      }
    }

    const coverage = await inspector.post("Profiler.takePreciseCoverage");
    await inspector.post("Profiler.stopPreciseCoverage");
    const scripts = new Map(coverage.result.map((script) => [script.url, script]));
    const reports = source.map((path) => summarize(path, scripts.get(pathToFileURL(path).href)));
    let lines = 0;
    let coveredLines = 0;
    let branches = 0;
    let coveredBranches = 0;
    let functions = 0;
    let coveredFunctions = 0;

    for (const report of reports) {
      lines += report.lines;
      coveredLines += report.coveredLines;
      branches += report.branches;
      coveredBranches += report.coveredBranches;
      functions += report.functions;
      coveredFunctions += report.coveredFunctions;
      const missing = report.loaded ? report.uncovered.join(",") : "not loaded by unit tests";
      console.log(`${report.path.slice(process.cwd().length + 1)}: ${percent(report.coveredLines, report.lines)}% lines; uncovered: ${missing || "none"}`);
    }

    console.log(`\nUnit tests: ${passed} passed, ${failed} failed`);
    console.log(`Source lines: ${percent(coveredLines, lines)}% (${coveredLines}/${lines})`);
    console.log(`Loaded-module V8 block ranges: ${percent(coveredBranches, branches)}% (${coveredBranches}/${branches})`);
    console.log(`Loaded-module functions: ${percent(coveredFunctions, functions)}% (${coveredFunctions}/${functions})`);
    console.log("Unloaded source modules count as uncovered lines; browser tests are not measured.");

    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    inspector.disconnect();
  }
}

await main();
