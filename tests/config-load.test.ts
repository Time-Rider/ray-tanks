import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadConfig } from "../src/config.ts";

const json = readFileSync(new URL("../public/config.json", import.meta.url), "utf8");

test("configuration loading fetches and validates the response", async (context) => {
  const fetchMock = context.mock.method(globalThis, "fetch", async () =>
    new Response(json, {
      status: 200,
      headers: { "content-type": "application/json" }
    }));
  const config = await loadConfig("http://example.test/config.json");
  assert.equal(config.bots.count, 3);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(fetchMock.mock.calls[0].arguments[0], "http://example.test/config.json");
  assert.deepEqual(fetchMock.mock.calls[0].arguments[1], { cache: "no-store" });
});

test("configuration loading explains network failures and preserves their cause", async (context) => {
  const failure = new TypeError("Network unavailable");

  context.mock.method(globalThis, "fetch", async () => {
    throw failure;
  });

  await assert.rejects(loadConfig("http://example.test/config.json"), (error: Error) => {
    assert.match(error.message, /Could not load config.json/);
    assert.equal(error.cause, failure);
    return true;
  });
});

test("configuration loading reports HTTP errors", async (context) => {
  context.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  await assert.rejects(loadConfig("http://example.test/config.json"), /config\.json \(404\)/);
});

test("configuration loading reports malformed JSON", async (context) => {
  context.mock.method(globalThis, "fetch", async () => new Response("{invalid", { status: 200 }));
  await assert.rejects(loadConfig("http://example.test/config.json"), /invalid JSON/);
});

test("configuration loading reports a failed response body", async (context) => {
  const failure = new Error("Stream interrupted");
  context.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    start(controller) {
      controller.error(failure);
    }
  })));

  await assert.rejects(loadConfig("http://example.test/config.json"), (error: Error) => {
    assert.match(error.message, /Could not read config\.json/);
    assert.equal(error.cause, failure);
    return true;
  });
});

test("configuration loading reports missing or invalid values", async (context) => {
  context.mock.method(globalThis, "fetch", async () => new Response('{"match": {}}', { status: 200 }));
  await assert.rejects(loadConfig("http://example.test/config.json"), /section "arena" is missing/);
});
