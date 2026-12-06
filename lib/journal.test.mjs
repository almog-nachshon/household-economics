import test from "node:test";
import assert from "node:assert/strict";
import { journalOutcome, journalSummary } from "./journal.mjs";

const bar = (open, high, low, close) => ({ open, high, low, close });

test("a SL hit closes both exits at -1R", () => {
  const o = journalOutcome({ entry: 100, stop: 90, bars: [bar(100, 102, 95, 98), bar(97, 98, 89, 92)] });
  assert.deepEqual([o.r15, o.rRaise, o.status], [-1, -1, "closed"]);
});

test("past the TP: 1.5R taken, the raised SL locks +0.5R and the trade goes on", () => {
  const o = journalOutcome({ entry: 100, stop: 90, bars: [bar(101, 116, 100, 115), bar(115, 120, 112, 118)] });
  assert.equal(o.r15, 1.5);
  assert.equal(o.rRaise, null);
  assert.equal(o.raisedSl, 105);
  assert.equal(o.nextTp, 125);
  assert.equal(o.status, "open");
  const out = journalOutcome({ entry: 100, stop: 90, bars: [bar(101, 116, 100, 115), bar(110, 111, 104, 106)] });
  assert.deepEqual([out.rRaise, out.status], [0.5, "closed"]);
});

test("a gap under the SL fills at the open", () => {
  assert.equal(journalOutcome({ entry: 100, stop: 90, bars: [bar(85, 86, 80, 84)] }).rRaise, -1.5);
});

test("the summary counts closed trades by group", () => {
  const rows = [
    { status: "closed", rRaise: 1, r15: 1.5, context: { spyUp: true } },
    { status: "closed", rRaise: -1, r15: -1, context: { spyUp: true } },
    { status: "open", rRaise: null, context: { spyUp: false } },
  ];
  const [g] = journalSummary(rows, (r) => (r.context.spyUp ? "up" : "down"));
  assert.deepEqual([g.name, g.n, g.meanR, g.win], ["up", 2, 0, 0.5]);
});

test("a BUY is weak when weaker than SPY over 3 months or too quiet", async () => {
  const { weakBuy } = await import("./catcher.mjs");
  assert.equal(weakBuy({ ret63: 0.1, spyRet: 0.05, atr: 3, close: 100 }), null);
  assert.match(weakBuy({ ret63: 0, spyRet: 0.05, atr: 3, close: 100 }), /SPY/);
  assert.match(weakBuy({ ret63: 0.1, spyRet: 0.05, atr: 1.5, close: 100 }), /ATR/);
});
