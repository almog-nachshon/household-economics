import test from "node:test";
import assert from "node:assert/strict";
import { repeats, worthTelegram } from "./alert-policy.mjs";

const at = new Date();
const sets = (r) => [[...r.buys], [...r.sells]];

test("the same signal again is a repeat, the opposite one is news", () => {
  assert.deepEqual(sets(repeats([{ symbol: "A", kind: "live" }])), [["A"], []]);
  assert.deepEqual(sets(repeats([{ symbol: "A", kind: "liveSell", notifiedAt: at }])), [[], ["A"]]);
  assert.deepEqual(sets(repeats([{ symbol: "A", kind: "liveSell", notifiedAt: at }, { symbol: "A", kind: "buy" }])), [["A"], []]);
});

test("a SELL that Telegram never got is not a repeat", () => {
  assert.deepEqual(sets(repeats([{ symbol: "A", kind: "liveSell", notifiedAt: null }])), [[], []]);
  assert.deepEqual(sets(repeats([{ symbol: "A", kind: "buy", notifiedAt: at }, { symbol: "A", kind: "sell", notifiedAt: null }])), [[], []]);
  // sent on Monday, a quiet repeat on Tuesday: still a repeat on Wednesday
  assert.deepEqual(sets(repeats([{ symbol: "A", kind: "liveSell", notifiedAt: at }, { symbol: "A", kind: "liveSell", notifiedAt: null }])), [[], ["A"]]);
});

test("for the nightly images a BUY counts only when Telegram got it", () => {
  assert.deepEqual(sets(repeats([{ symbol: "A", kind: "live" }], { notified: true })), [[], []]);
  assert.deepEqual(sets(repeats([{ symbol: "A", kind: "live", notifiedAt: at }], { notified: true })), [["A"], []]);
});

test("Telegram gets researched buys and tracked stocks, not the wider market", () => {
  assert.equal(worthTelegram({}, "buy"), true);
  assert.equal(worthTelegram({ held: true }, "wait"), false);
  assert.equal(worthTelegram({ theme: "space" }), true);
  assert.equal(worthTelegram({ theme: "" }), false);
});
