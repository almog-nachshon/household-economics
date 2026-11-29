import test from "node:test";
import assert from "node:assert/strict";
import { chartSignals, completedDailyCandles } from "./chart-signals.mjs";

const day = 86400;
const stamp = (date) => Date.parse(date) / 1000;
const row = (i, close, volume = 100) => ({ time: stamp("2025-01-01T15:00Z") + i * day,
  open: close, high: close + 0.5, low: close - 0.5, close, volume });
const rise = Array.from({ length: 205 }, (_, i) => row(i, 30 + i * 0.25));
const fall = Array.from({ length: 205 }, (_, i) => row(i, 90 - i * 0.25));

test("signals use completed sessions and leave same-day unknown or future candles out", () => {
  const bars = [
    { time: stamp("2026-11-25T14:30Z") },
    { time: stamp("2026-11-27T14:30Z") },
    { time: stamp("2026-11-30T14:30Z") },
  ];
  const meta = { exchangeTimezoneName: "America/New_York", currentTradingPeriod: {
    regular: { start: stamp("2026-11-27T14:30Z"), end: stamp("2026-11-27T18:00Z") },
  } };
  assert.deepEqual(completedDailyCandles(bars, meta, Date.parse("2026-11-27T18:10Z")), bars.slice(0, 1));
  assert.deepEqual(completedDailyCandles(bars, meta, Date.parse("2026-11-27T18:20Z")), bars.slice(0, 2));
  assert.deepEqual(completedDailyCandles(bars, {}, Date.parse("2026-11-27T18:20Z")), bars.slice(0, 1));
});

test("signals a confirmed breakout once, then exits after closing below the prior trailing level", () => {
  const entry = row(205, 85, 180);
  const after = row(206, 88, 180);
  const down = row(207, 75);
  const withEntry = chartSignals([...rise, entry]);
  const withHigherPrice = chartSignals([...rise, entry, after]);
  assert.ok(withHigherPrice.setup.exitLevel >= withEntry.setup.exitLevel);
  assert.deepEqual(withHigherPrice.signals, [{ time: entry.time, type: "long", rule: "breakout", close: 85 }]);
  const exited = chartSignals([...rise, entry, after, down]);
  assert.deepEqual(exited.signals.map(({ type }) => type), ["long", "exit"]);
  assert.equal(exited.setup.long, false);
  assert.equal(exited.setup.exitLevel, null);
});

test("a bearish break is a distinct watch label and missing volume never confirms a signal", () => {
  const breakdown = row(205, 35, 180);
  const result = chartSignals([...fall, breakdown, row(206, 32, 180)]);
  assert.deepEqual(result.signals.map(({ type }) => type), ["short"]);
  assert.equal(result.setup.shortWatch, true);
  assert.equal(result.setup.long, false);
  const missing = [...rise];
  missing[204] = { ...missing[204], volume: null };
  assert.equal(chartSignals([...missing, row(205, 85, 180)]).signals.length, 0);
  assert.equal(chartSignals(rise.slice(0, 199)).setup, null);
});

test("sets a fixed 2R reference at entry, then invalidates a failed breakout at the close", () => {
  const entry = row(205, 85, 180);
  const opened = chartSignals([...rise, entry]);
  assert.equal(opened.setup.entry, 85);
  assert.equal(opened.setup.target, 85 + 2 * (85 - opened.setup.exitLevel));
  const held = chartSignals([...rise, entry, row(206, 86)]);
  assert.equal(held.setup.target, opened.setup.target);
  const failed = chartSignals([...rise, entry, row(206, 81)]);
  assert.equal(failed.setup.lastEvent.rule, "failedBreakout");
  assert.equal(failed.setup.entry, null);
  assert.equal(failed.setup.target, null);
  assert.equal(failed.setup.exitLevel, null);
});
