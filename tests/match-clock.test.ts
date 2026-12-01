import { test } from "node:test";
import assert from "node:assert/strict";
import { MatchClock, formatRemainingTime } from "../src/match-clock.ts";

test("unlimited matches never expire", () => {
  const clock = new MatchClock(0);
  clock.advance(10000);
  assert.equal(clock.remaining, null);
  assert.equal(clock.finished, false);
  assert.equal(clock.elapsed, 10000);
});

test("finite clocks clamp at zero and do not advance afterward", () => {
  const clock = new MatchClock(10);
  clock.advance(3.5);
  assert.equal(clock.remaining, 6.5);
  clock.advance(100);
  assert.equal(clock.remaining, 0);
  assert.equal(clock.elapsed, 10);
  assert.equal(clock.finished, true);
  clock.advance(1);
  assert.equal(clock.elapsed, 10);
});

test("invalid clock durations and increments are rejected", () => {
  for (const duration of [
    -1,
    NaN,
    Infinity
  ]) {
    assert.throws(() => new MatchClock(duration), /duration.*finite nonnegative/);
  }

  const clock = new MatchClock(10);

  for (const value of [
    -1,
    NaN,
    Infinity
  ]) {
    assert.throws(() => clock.advance(value), /increment.*finite nonnegative/);
  }

  clock.advance(0);
  assert.equal(clock.remaining, 10);
});

test("remaining time displays whole seconds rounded up", () => {
  assert.equal(formatRemainingTime(null), "UNLIMITED");
  assert.equal(formatRemainingTime(0), "00:00");
  assert.equal(formatRemainingTime(0.1), "00:01");
  assert.equal(formatRemainingTime(61), "01:01");
  assert.equal(formatRemainingTime(3600), "60:00");
});
