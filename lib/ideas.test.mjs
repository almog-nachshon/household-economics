import test from "node:test";
import assert from "node:assert/strict";
import { entryAdvice, ideaWindow } from "./ideas.mjs";

test("the hunt runs at 08:xx New York on trading days, across daylight saving", () => {
  assert.equal(ideaWindow(new Date("2026-11-30T13:30:00Z")).run, true); // Mon, EST
  assert.equal(ideaWindow(new Date("2026-11-30T12:30:00Z")).run, false);
  assert.equal(ideaWindow(new Date("2026-06-01T12:30:00Z")).run, true); // Mon, EDT
  assert.equal(ideaWindow(new Date("2026-12-25T13:30:00Z")).run, false); // Christmas
});

test("when to enter follows the indicator", () => {
  const base = { close: 100, ema200: 90, atr: 3, trigger: 104, stop: 92, entry: null, entryDate: null };
  assert.equal(entryAdvice({ ...base, signal: "buy", dir: 1 }).kind, "now");
  assert.equal(entryAdvice({ ...base, signal: null, dir: 1, entry: 95, entryDate: "2026-11-10" }).kind, "trend");
  assert.equal(entryAdvice({ ...base, signal: null, dir: -1, ema200: 110 }).kind, "below");
  const wait = entryAdvice({ ...base, signal: null, dir: -1 });
  assert.equal(wait.kind, "wait");
  assert.equal(wait.watch, true);
  assert.match(wait.text, /104\.00/);
  assert.equal(entryAdvice(null).kind, "unknown");
});
