import test from "node:test";
import assert from "node:assert/strict";
import { cleanNews, hourlyWindow, newsKey, turnedSell } from "./hourly.mjs";

test("the hourly check runs in the US session of trading days only", () => {
  assert.equal(hourlyWindow(new Date("2026-12-03T14:35:00Z")).run, true); // 09:35
  assert.equal(hourlyWindow(new Date("2026-12-03T20:35:00Z")).run, true); // 15:35
  assert.equal(hourlyWindow(new Date("2026-12-03T21:35:00Z")).run, false); // 16:35
  assert.equal(hourlyWindow(new Date("2026-12-25T15:35:00Z")).run, false);
  assert.equal(hourlyWindow(new Date("2026-12-05T15:35:00Z")).run, false);
});

test("news needs a headline, a link and a holding or the market, once each", () => {
  const held = new Set(["AAA"]);
  const ok = { symbol: "AAA", headline_he: "x", url: "https://a.com/1?utm=2" };
  const rows = cleanNews([ok, { ...ok, url: "https://a.com/1" }, { ...ok, symbol: "BBB" }, { ...ok, url: "javascript:1" }, { symbol: "MARKET", headline_he: "m", url: "https://a.com/1" }, null], held);
  assert.deepEqual(rows.map((r) => r.symbol), ["AAA", "MARKET"]);
  assert.equal(newsKey(ok), "news:AAA:https://a.com/1");
  assert.deepEqual(cleanNews(undefined, held), []);
});

test("only a holding that newly turned to sell is sent", () => {
  const saved = [{ symbol: "AAA", verdict: "sell", was: "wait" }, { symbol: "BBB", verdict: "sell", was: "wait" }, { symbol: "CCC", verdict: "sell", was: "sell" }];
  assert.deepEqual(turnedSell(saved, new Set(["AAA", "CCC"])).map((s) => s.symbol), ["AAA"]);
});
