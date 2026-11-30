import test from "node:test";
import assert from "node:assert/strict";
import { plan, signalState, size, themeStrength } from "./catcher.mjs";

const bar = (t, close, spread = 1) => ({ t: `d${String(t).padStart(4, "0")}`, open: close, high: close + spread, low: close - spread, close, volume: 1e6 });

test("a close above the 20-candle high in a long uptrend is a BUY with a plan", () => {
  const bars = Array.from({ length: 260 }, (_, i) => bar(i, 100 + i * 0.05));
  for (let i = 230; i < 259; i++) bars[i] = bar(i, 110);   // a flat base under the trend's high
  bars[259] = bar(259, 115);                                // the breakout
  const s = signalState(bars);
  assert.equal(s.signal, "buy");
  assert.equal(s.dir, 1);
  assert.ok(s.stop < 115 && s.entry === 115);
  const p = plan(s.entry, s.stop);
  assert.equal(Math.round(p.tp2 - s.entry), Math.round(2 * (s.entry - s.stop)));
});

test("a close below the 20-candle low after a BUY is a SELL", () => {
  const bars = Array.from({ length: 260 }, (_, i) => bar(i, 100 + i * 0.05));
  bars[258] = bar(258, 120);
  bars[259] = bar(259, 90);
  assert.match(signalState(bars).signal, /sell/i);
});

test("near: above the EMA, no position, under one ATR from the breakout", () => {
  const bars = Array.from({ length: 260 }, (_, i) => bar(i, 100 + i * 0.05));
  for (let i = 200; i < 240; i++) bars[i] = bar(i, 113 - (i - 200) * 0.2);   // a pullback turns the direction down
  for (let i = 240; i < 260; i++) bars[i] = bar(i, 110.5 + (i - 240) * 0.03);
  const s = signalState(bars);
  if (s.dir !== 1) assert.equal(s.near, s.trigger - s.close <= s.atr && s.close > s.ema200);
});

test("sizing risks 1% of the account and respects cash and the 20% cap", () => {
  assert.equal(size({ entry: 100, stop: 95, account: 50000, cash: 100000 }).shares, 100);   // 500 / 5, cap 20% = 100
  assert.equal(size({ entry: 100, stop: 99, account: 50000, cash: 3000 }).shares, 30);     // cash binds
  assert.equal(size({ entry: 100, stop: 90, account: 10000, cash: 10000 }).shares, 10);    // 100 / 10
});

test("a theme rises when its median beats SPY and half its members are up", () => {
  const t = themeStrength([{ ret63: 20, dir: 1 }, { ret63: 10, dir: 1 }, { ret63: -5, dir: -1 }], 5);
  assert.equal(t.median, 10);
  assert.equal(t.rising, true);
});

test("order plan: 1% risk from today's price, one bracket with the TP at 1.5R", async () => {
  const { orderPlan, plan } = await import("./catcher.mjs");
  const p = plan(139.48, 118.62); // FTNT 27/11
  const o = orderPlan({ price: 141.87, plan: p, account: 11697, cash: 1310 });
  assert.equal(o.limit, 142.3);
  assert.equal(o.shares, 4); // $117 / (142.30 - 118.62) = 4.9 -> 4
  assert.equal(o.tp.toFixed(2), "170.77"); // 139.48 + 1.5 x 20.86
  assert.equal(orderPlan({ price: 171, plan: p, account: 11697, cash: 1310 }), null); // past the TP
  assert.ok(orderPlan({ price: 165, plan: { entry: 139.48, stop: 118.62 }, account: 11697, cash: 1310 })); // an old plan without tp
  assert.equal(orderPlan({ price: 118, plan: p, account: 11697, cash: 1310 }), null); // under the SL
  assert.equal(orderPlan({ price: 141.87, plan: p, account: 2000, cash: 1310 }).shares, 0); // too small for one share
});

test("entry only on a fresh BUY or a live breakout", async () => {
  const { entryBlock } = await import("./catcher.mjs");
  const st = { dir: 1, signal: "buy", trigger: 110, close: 105, ema200: 90, entryDate: "2026-11-27" };
  assert.equal(entryBlock(st), null);
  assert.match(entryBlock(st, { fresh: false }), /באמצע עלייה מ-27\/11/);
  assert.match(entryBlock({ ...st, signal: null, close: 85 }), /מתחת לקו הצהוב/);
  assert.match(entryBlock({ ...st, signal: null, dir: -1 }), /לפריצה מעל 110\.00/);
  assert.equal(entryBlock({ ...st, signal: null, dir: -1 }, { liveToday: true }), null);
  assert.equal(entryBlock(null), null);
});
