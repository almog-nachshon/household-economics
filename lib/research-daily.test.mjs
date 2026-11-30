import test from "node:test";
import assert from "node:assert/strict";
import { checkResult, pickTargets, researchWindow } from "./research-daily.mjs";

test("window is 03:00 New York on trading days, across daylight saving", () => {
  assert.equal(researchWindow(new Date("2026-11-30T08:10:00Z")).run, true); // Mon, EST
  assert.equal(researchWindow(new Date("2026-11-30T07:10:00Z")).run, false);
  assert.equal(researchWindow(new Date("2026-06-01T07:10:00Z")).run, true); // Mon, EDT
  assert.equal(researchWindow(new Date("2026-11-26T08:10:00Z")).run, false); // Thanksgiving
  assert.equal(researchWindow(new Date("2026-11-28T08:10:00Z")).run, false); // Saturday
});

test("holdings first, then candidates with the oldest research", () => {
  const out = pickTargets({
    held: [{ symbol: "A" }],
    candidates: [{ symbol: "A" }, { symbol: "B" }, { symbol: "C" }, { symbol: "D" }],
    research: [{ symbol: "B", asOf: "2026-11-20" }, { symbol: "C", asOf: "2026-10-01" }],
    limit: 3,
  });
  assert.deepEqual(out.map((r) => r.symbol), ["A", "D", "C"]);
});

test("caught stocks come right after holdings, until researched after the signal", () => {
  const out = pickTargets({
    held: [{ symbol: "A" }],
    caught: [{ symbol: "A", at: "2026-11-27T21:40:00Z" }, { symbol: "X", at: "2026-11-27T21:40:00Z" }, { symbol: "Y", at: "2026-11-25T21:40:00Z" }],
    candidates: [{ symbol: "B" }, { symbol: "C" }],
    research: [{ symbol: "Y", asOf: "2026-11-26T12:00:00Z" }, { symbol: "B", asOf: "2026-11-20" }],
    limit: 3,
  });
  assert.deepEqual(out.map((r) => [r.symbol, r.held, r.caught]), [["A", true, false], ["X", false, true], ["C", false, false]]);
});

test("results must follow the fixed rule and carry 8 sources", () => {
  const parts = (s) => Object.fromEntries(["analysts", "revisions", "technicals", "valuation", "sentiment"].map((k) => [k, { score: s }]));
  const sources = Array.from({ length: 8 }, (_, i) => ({ url: `https://example.com/${i}` }));
  assert.equal(checkResult({ symbol: "X", verdict: "buy", score: 1, components: parts(1), sources }), null);
  assert.match(checkResult({ symbol: "X", verdict: "buy", score: 0.5, components: parts(0.5), sources }), /score gives wait/);
  assert.match(checkResult({ symbol: "X", verdict: "buy", score: 1, components: parts(1), sources: sources.slice(1) }), /8 sources/);
});
