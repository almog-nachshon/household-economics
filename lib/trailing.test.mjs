import test from "node:test";
import assert from "node:assert/strict";
import { matchPurchase, trailStop } from "./trailing.mjs";

const f = (x) => Number(x.toFixed(2));

test("the stop stays until the TP, then trails 1R under each TP reached and never goes down", () => {
  const base = trailStop({ entry: 100, stop: 90, closes: [101, 110, 114] });
  assert.deepEqual([base.stage, base.sl, base.tp, base.raised], [0, 90, 130, false]);
  const first = trailStop({ entry: 100, stop: 90, closes: [101, 110], price: 131 });
  assert.deepEqual([first.stage, f(first.sl), f(first.tp), first.raised, first.prevSl], [1, 120, 140, true, 90]);
  const two = trailStop({ entry: 100, stop: 90, closes: [131, 141, 135] });
  assert.deepEqual([two.stage, two.sl, two.tp, two.raised], [2, 130, 150, false]);
  assert.equal(trailStop({ entry: 100, stop: 90, closes: [141, 122] }).hit, true);
  assert.equal(trailStop({ entry: 90, stop: 95 }), null);
  // a trade from before 2026-12-07 keeps its 1.5R plan
  assert.deepEqual([trailStop({ entry: 100, stop: 90, closes: [116], tpR: 1.5 }).sl], [105]);
});

test("a purchase is matched to the signal before it, within a week; a sold-out lot starts over", () => {
  const signals = [{ date: "2026-11-27", kind: "buy", plan: { entry: 139.48, stop: 118.62 } }, { date: "2026-10-01", kind: "live", plan: { entry: 90, stop: 80 } }];
  const buys = [{ date: "2026-11-28", side: "BUY", units: 2, price: 140 }, { date: "2026-12-01", side: "BUY", units: 2, price: 150 }];
  const m = matchPurchase(buys, signals);
  assert.deepEqual([m.since, m.entry, m.stop, m.signalDate, m.units], ["2026-11-28", 145, 118.62, "2026-11-27", 4]);
  assert.equal(matchPurchase([{ date: "2026-12-20", side: "BUY", units: 1, price: 150 }], signals), null);
  const old = [{ date: "2026-10-02", side: "BUY", units: 3, price: 91 }, { date: "2026-10-20", side: "SELL", units: -3, price: 99 }];
  assert.equal(matchPurchase([...old, ...buys], signals).since, "2026-11-28");
  const partial = [{ date: "2026-10-02", side: "BUY", units: 3, price: 91 }, { date: "2026-10-20", side: "SELL", units: -1, price: 99 }];
  assert.equal(matchPurchase(partial, signals).signalDate, "2026-10-01");
  assert.equal(matchPurchase([], signals), null);
});
