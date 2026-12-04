import { test } from "node:test";
import assert from "node:assert/strict";
import { combine } from "./research-mix.js";

const d = (s) => new Date(`${s}T12:00:00Z`);
test("50/50 average decides by the same thresholds", () => {
  const m = combine({ score: 0.8, verdict: "buy", asOf: d("2026-11-08") }, { score: 0.3, verdict: "wait", asOf: d("2026-11-07") });
  assert.equal(m.score, 0.55);
  assert.equal(m.verdict, "wait");
});
test("buy against sell is a wait", () => {
  const m = combine({ score: 1.5, verdict: "buy", asOf: d("2026-11-08") }, { score: -0.5, verdict: "sell", asOf: d("2026-11-08") });
  assert.equal(m.verdict, "wait");
  assert.ok(m.split);
});
test("without ChatGPT, or with a stale one, Claude alone", () => {
  const c = { score: 0.7, verdict: "buy", asOf: d("2026-11-08") };
  assert.equal(combine(c, null).verdict, "buy");
  assert.equal(combine(c, { score: -1, verdict: "sell", asOf: d("2026-09-01") }).gpt, null);
});

test("hourly research: ChatGPT disagreements first, then stale holdings, fresh signals, thin research, the oldest", async () => {
  const { pickRolling, rollingWindow } = await import("./research-daily.mjs");
  const now = new Date("2026-12-04T17:00:00Z");
  const h = (x) => new Date(now - x * 3600 * 1000);
  const c = (symbol) => ({ symbol, name: symbol, bucket: "ai" });
  const research = [
    { symbol: "DIFF", verdict: "wait", asOf: h(5), sources: 9 },
    { symbol: "SAME", verdict: "wait", asOf: h(5), sources: 9 },
    { symbol: "HOLD", verdict: "buy", asOf: h(30), sources: 9 },
    { symbol: "FRESH", verdict: "buy", asOf: h(2), sources: 9 },
    { symbol: "THIN", verdict: "wait", asOf: h(3), sources: 5 },
    { symbol: "OLD", verdict: "wait", asOf: h(400), sources: 9 },
  ];
  const gpt = [{ symbol: "DIFF", verdict: "buy", asOf: h(1) }, { symbol: "SAME", verdict: "wait", asOf: h(1) }, { symbol: "OLDGPT", verdict: "buy", asOf: h(50) }];
  const out = pickRolling({
    held: [c("HOLD"), c("FRESH")], caught: [{ ...c("SIG"), at: h(10) }],
    candidates: ["DIFF", "SAME", "THIN", "OLD", "NONE"].map(c), research, gpt, now, limit: 6,
  });
  assert.deepEqual(out.map((o) => [o.symbol, o.why]), [["DIFF", "gpt-differs"], ["HOLD", "held"], ["SIG", "caught"], ["THIN", "thin"], ["NONE", "oldest"], ["OLD", "oldest"]]);
  assert.equal(out[0].gpt.verdict, "buy");
  assert.equal(rollingWindow(new Date("2026-12-04T12:30:00Z")).run, true); // 07:30 New York
  assert.equal(rollingWindow(new Date("2026-12-04T22:30:00Z")).run, true); // 17:30
  assert.equal(rollingWindow(new Date("2026-12-04T23:00:00Z")).run, true); // 18:00, two hours after the close
  assert.equal(rollingWindow(new Date("2026-12-05T00:00:00Z")).run, false); // 19:00
  const skipped = pickRolling({ held: [c("HOLD")], candidates: ["DIFF", "OLD"].map(c), research, gpt, now, limit: 6, skip: new Set(["DIFF", "HOLD"]) });
  assert.deepEqual(skipped.map((o) => o.symbol), ["OLD"]);
  assert.equal(rollingWindow(new Date("2026-12-05T15:30:00Z")).run, false); // Saturday
});
