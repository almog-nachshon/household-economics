import test from "node:test";
import assert from "node:assert/strict";
import { completedDailyCandles } from "./chart-signals.mjs";

const stamp = (date) => Date.parse(date) / 1000;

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
