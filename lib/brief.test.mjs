import test from "node:test";
import assert from "node:assert/strict";
import { briefTexts, briefWindow, holdingCall, plainText, rankEntries } from "./brief.mjs";

const up = { dir: 1, signal: null, trigger: 110, exitBelow: 90, close: 100, ema200: 85, entryDate: "2026-11-12" };
const down = { ...up, dir: -1, close: 80, trigger: 95, ema200: 98, entryDate: null };

test("the brief runs at 09:xx New York on trading days, across daylight saving", () => {
  assert.equal(briefWindow(new Date("2026-12-03T14:00:00Z")).run, true); // EST
  assert.equal(briefWindow(new Date("2026-12-03T13:00:00Z")).run, false);
  assert.equal(briefWindow(new Date("2026-06-01T13:00:00Z")).run, true); // EDT
  assert.equal(briefWindow(new Date("2026-12-25T14:00:00Z")).run, false); // Christmas
  assert.equal(briefWindow(new Date("2026-12-05T14:00:00Z")).run, false); // Saturday
});

test("a SELL signal or a 🔴 status sells, even over a 🟢 research", () => {
  assert.equal(holdingCall({ st: down, status: { key: "buy" }, sells: [{ strong: true, close: 80 }] }).call, "sell");
  assert.equal(holdingCall({ st: up, status: { key: "sell" } }).call, "sell");
  assert.equal(holdingCall({ st: null, gated: false, status: { key: "sell", dup: {} } }).call, "sell");
});

test("a 🟢 status adds, anything else is kept", () => {
  assert.equal(holdingCall({ st: { ...up, signal: "buy" }, status: { key: "buy" } }).call, "buy");
  assert.equal(holdingCall({ st: null, gated: false, status: { key: "buy" } }).call, "buy");
  const keep = holdingCall({ st: up, status: { key: "wait" } });
  assert.deepEqual([keep.call, keep.warn, keep.exit], ["keep", false, 90]);
  assert.match(keep.reasons.join(), /90\.00/);
  assert.match(holdingCall({ st: { ...up, signal: "buy" }, status: { key: "wait", timing: ["RSI 75"] } }).reasons[0], /לא מוסיפים: RSI 75/);
});

test("warnings: a downtrend, pre-market under the exit line, no data", () => {
  const d = holdingCall({ st: down, status: { key: "wait" } });
  assert.deepEqual([d.call, d.warn], ["keep", true]);
  assert.match(d.reasons.join(), /98\.00/); // above both the 20-day high and the EMA 200
  assert.equal(holdingCall({ st: up, status: { key: "wait" }, pre: 89 }).warn, true);
  assert.equal(holdingCall({ st: null, status: { key: "wait" } }).warn, true);
});

const order = { limit: 100, tp: 115, stop: 90, shares: 3, amount: 300 };
test("entries: signal + research, then research near its breakout, then signal alone", () => {
  const list = [
    { symbol: "SIG2", ready: true, verdict: null, rank: 5, order },
    { symbol: "SIG1", ready: true, verdict: null, rank: 2, order },
    { symbol: "NEAR", ready: false, verdict: "buy", score: 1.4, order },
    { symbol: "B1", ready: true, verdict: "buy", score: 0.7, rank: 9, order },
    { symbol: "B2", ready: true, verdict: "buy", score: 0.9, rank: 11, order },
    { symbol: "WAIT", ready: true, verdict: "wait", score: 0.5, rank: 1, order },
    { symbol: "HOT", ready: true, verdict: "buy", score: 1.9, rank: 1, order, blocked: "RSI 80" },
    { symbol: "GONE", ready: true, verdict: "buy", score: 1.9, rank: 1, order: null },
  ];
  assert.deepEqual(rankEntries(list).map((e) => e.symbol), ["B2", "B1", "NEAR"]);
  assert.deepEqual(rankEntries(list, 9).map((e) => e.symbol), ["B2", "B1", "NEAR", "SIG1", "SIG2"]);
});

test("the email text has no units or dollars, and no HTML", () => {
  const b = {
    date: "2026-12-03", market: [{ name: "S&P 500", dir: 1, above: true, pre: 0.4 }], stale: false, blocked: [], link: "https://x",
    holdings: [{ symbol: "AAA", units: 77, pre: 79, preChange: -1, ...holdingCall({ st: down, sells: [{ strong: false, close: 80 }] }) }],
    entries: [{ symbol: "BBB", name: "B & Co", theme: "", tier: 1, ready: true, price: 99, score: 0.9, cash: 10, order }],
  };
  const esc = (s) => String(s).replaceAll("&", "&amp;");
  const full = briefTexts(b, esc).join("\n");
  assert.match(full, /כל 77 המניות/);
  assert.match(full, /B &amp; Co/);
  const mail = briefTexts(b, esc, { amounts: false }).map(plainText).join("\n");
  assert.doesNotMatch(mail, /77|\$|<b>|&amp;|false|null/);
  assert.match(mail, /מעל ממוצע 200/);
});

test("the indicator's downtrend sells over a 🟢 research, said once", () => {
  const status = { key: "sell", base: "buy", exit: "האינדיקטור: במגמת ירידה" };
  const c = holdingCall({ st: down, status });
  assert.equal(c.call, "sell");
  assert.match(c.reasons.join(), /האינדיקטור קודם/);
  assert.equal(holdingCall({ st: down, status, sells: [{ strong: true, close: 80 }] }).reasons.length, 1);
});
