import test from "node:test";
import assert from "node:assert/strict";
import { briefText, briefWindow, chunks, holdingCall, plainText, rankEntries } from "./brief.mjs";

const up = { dir: 1, signal: null, trigger: 110, exitBelow: 90, close: 100, ema200: 85, entryDate: "2026-11-12" };
const down = { ...up, dir: -1, close: 80, trigger: 95, ema200: 98, entryDate: null };

test("two messages a trading day: 09:30 in Israel and 09:50 New York, across daylight saving", () => {
  assert.equal(briefWindow(new Date("2026-12-03T14:50:00Z"), "open").run, true); // EST
  assert.equal(briefWindow(new Date("2026-12-03T13:50:00Z"), "open").run, false);
  assert.equal(briefWindow(new Date("2026-06-01T13:50:00Z"), "open").run, true); // EDT
  assert.equal(briefWindow(new Date("2026-12-04T07:30:00Z"), "morning").run, true); // Israel winter
  assert.equal(briefWindow(new Date("2026-12-04T06:30:00Z"), "morning").run, false);
  assert.equal(briefWindow(new Date("2026-06-01T06:30:00Z"), "morning").run, true); // Israel summer
  assert.equal(briefWindow(new Date("2026-12-25T07:30:00Z"), "morning").run, false); // Christmas
  assert.equal(briefWindow(new Date("2026-12-05T07:30:00Z"), "morning").run, false); // Saturday
  assert.equal(briefWindow(new Date("2026-12-05T14:50:00Z"), "open").run, false);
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
  const full = briefText(b, esc);
  assert.match(full, /כל 77 המניות/);
  assert.match(full, /B &amp; Co/);
  const mail = plainText(briefText(b, esc, { slot: "email", amounts: false }));
  assert.doesNotMatch(mail, /77|\$|<b>|&amp;|false|null/);
  assert.match(mail, /מעל ממוצע 100/);
});

test("the indicator's downtrend sells over a 🟢 research, said once", () => {
  const status = { key: "sell", base: "buy", exit: "האינדיקטור: במגמת ירידה" };
  const c = holdingCall({ st: down, status });
  assert.equal(c.call, "sell");
  assert.match(c.reasons.join(), /האינדיקטור קודם/);
  assert.equal(holdingCall({ st: down, status, sells: [{ strong: true, close: 80 }] }).reasons.length, 1);
});

test("a holding bought from a signal: raise the stop past the TP, sell under the trailing stop", () => {
  const st = { ...up, close: 116 };
  const raise = holdingCall({ st, status: { key: "wait" }, trade: true, trail: { entry: 100, r: 10, stage: 1, sl: 105, tp: 125, lockedPct: 5, raised: true, prevSl: 90, hit: false, signalDate: "2026-11-27" } });
  assert.deepEqual([raise.call, raise.sl, raise.tp], ["raise", 105, 125]);
  const hit = holdingCall({ st: { ...up, close: 104 }, status: { key: "wait" }, trail: { entry: 100, r: 10, stage: 1, sl: 105, tp: 125, lockedPct: 5, raised: false, prevSl: 105, hit: true } });
  assert.equal(hit.call, "sell");
  const keep = holdingCall({ st, status: { key: "wait" }, trade: true, trail: { entry: 100, r: 10, stage: 1, sl: 105, tp: 125, lockedPct: 5, raised: false, prevSl: 105, hit: false } });
  assert.deepEqual([keep.call, keep.sl], ["keep", 105]);
});

test("the nightly summary: the best entries numbered, sells with why, keeps with the exit line", async () => {
  const { nightTexts } = await import("./brief.mjs");
  const b = {
    stale: false,
    entries: [{ symbol: "AAA", tier: 1, ready: true, theme: "ביטחון", order: { limit: 100, stop: 90, tp: 115 } }, { symbol: "BBB", tier: 2, ready: false, trigger: 50, theme: "", order: { limit: 50, stop: 45, tp: 57.5 } }],
    holdings: [
      { symbol: "NVDA", call: "sell", reasons: ["האינדיקטור: במגמת ירידה"], warn: false },
      { symbol: "RTX", call: "keep", exit: 187.71, warn: false },
      { symbol: "VWRA.L", call: "keep", exit: null, warn: false },
      { symbol: "VUAA.L", call: "buy", warn: false },
    ],
  };
  const [top, held] = nightTexts(b, (s) => s);
  assert.match(top, /1\. <a href="https:\/\/www\.tradingview\.com\/chart\/\?symbol=AAA">AAA<\/a><\/b> ⭐⭐⭐/);
  assert.match(top, /2\. <a [^>]+>BBB<\/a><\/b>.*\n.*רק בפריצה מעל 50\.00/);
  assert.match(held, /NVDA<\/b>: האינדיקטור: במגמת ירידה/);
  assert.match(held, /להשאיר \(2\): RTX \(יציאה 187\.71\), VWRA\.L/);
  assert.match(held, /לקנות עוד \(1\): VUAA\.L/);
});

test("one message: what to do today first, then the details; long texts are cut between paragraphs", () => {
  const b = {
    date: "2026-12-04", market: [], stale: false, blocked: [], link: "https://x",
    holdings: [
      { symbol: "NVDA", units: 8, close: 150, ...holdingCall({ st: down, status: { key: "sell", exit: "האינדיקטור: במגמת ירידה" } }) },
      { symbol: "RTX", units: 12, close: 200, earnDays: 1, ...holdingCall({ st: { ...up, close: 200, exitBelow: 188 }, status: { key: "wait" } }) },
      { symbol: "ZS", units: 2, close: 300, ...holdingCall({ st: { ...up, close: 300, exitBelow: 180 }, status: { key: "wait" } }) },
    ],
    entries: [{ symbol: "ENTG", name: "ENTG", theme: "", tier: 1, ready: true, price: 175, close: 170, score: 0.9, cash: 10, order }],
  };
  const t = briefText(b, (s) => s, { slot: "open" });
  assert.match(t, /^<b>⏱️ 20 דקות אחרי הפתיחה · 04\/12<\/b>\n<b>📌 מה עושים היום<\/b>\n🔴 למכור: <b>NVDA<\/b> \(8 מניות\)/);
  assert.match(t, /🎯 כניסות: 1\. <b>ENTG<\/b> עד 100\.00/);
  assert.match(t, /לשים עין: RTX \(6\.0% מעל קו היציאה 188\.00\)/);
  assert.doesNotMatch(t, /לשים עין:.*ZS/);
  assert.match(t, /דוח רבעוני השבוע: RTX \(מחר\)/);
  assert.match(t, /מעל מחיר האיתות, לא לרדוף/);
  assert.match(briefText(b, (s) => s, { compact: true }), /• <b>ZS<\/b> · 300\.00 · יציאה 180\.00/);
  const parts = chunks(["a".repeat(30), "b".repeat(30), "c".repeat(30)].join("\n\n"), 70);
  assert.deepEqual(parts.map((p) => p.length), [62, 30]);
});

test("a theme's candidates: 🟢 status first, then 🟢 research waiting for the breakout, then above the EMA 200", async () => {
  const { themeCall, themeOrder } = await import("./brief.mjs");
  const above = { close: 100, ema200: 90, trigger: 104 };
  const under = { close: 80, ema200: 90, trigger: 85 };
  const list = [
    { symbol: "FAR", ...themeCall({ status: { key: "wait" }, verdict: "buy", score: 1.5, st: under }) },
    { symbol: "W1", ...themeCall({ status: { key: "wait" }, verdict: "wait", score: 0.4, st: above }) },
    { symbol: "W2", ...themeCall({ status: { key: "wait" }, verdict: null, st: above }) },
    { symbol: "NEAR", ...themeCall({ status: { key: "wait", timing: ["לפי האינדיקטור: להמתין"] }, verdict: "buy", score: 0.7, st: above }) },
    { symbol: "NOW", ...themeCall({ status: { key: "buy" }, verdict: "buy", score: 0.6, st: above }) },
  ].sort(themeOrder);
  assert.deepEqual(list.map((p) => [p.symbol, p.cls]), [["NOW", "now"], ["NEAR", "near"], ["W1", "watch"], ["W2", "watch"], ["FAR", "far"]]);
  assert.equal(Math.round(list[1].to), 4);
  assert.equal(themeCall({ status: { key: "buy" }, verdict: "buy", st: null }).cls, "now"); // a fund
});

test("fewer than three full entries are filled with the best of what there is, marked and explained", async () => {
  const { fillEntries, themeLines } = await import("./brief.mjs");
  const full = [{ symbol: "A", tier: 1, ready: true, order }];
  const out = fillEntries(full, [
    { symbol: "A", ready: true, order, note: "x" },
    { symbol: "T", ready: false, score: 0.9, order, note: "תחום חסר" },
    { symbol: "H", ready: true, score: 0.4, order, note: "מחקר 🟡 0.40" },
    { symbol: "S", ready: true, score: 1, verdict: "sell", order },
    { symbol: "N", ready: true, score: 2, order: null },
  ]);
  assert.deepEqual(out.map((e) => [e.symbol, e.tier]), [["A", 1], ["H", 4], ["T", 4]]);
  const b = { themes: [{ key: "robotics", name: "רובוטיקה", pct: 0, target: 9, gapUsd: 1080, picks: [{ symbol: "MPWR", cls: "watch", trigger: 1513.49, to: 3.8, verdict: null }] }] };
  const lines = themeLines(b, (s) => s).join("\n");
  assert.match(lines, /רובוטיקה<\/b>: 0\.0% מתוך 9\.0% · חסר ≈ ‎\$1,080/);
  assert.match(lines, /MPWR<\/b>: מעל ממוצע 100, פריצה מעל 1,513\.49 \(‎\+3\.8%\) · אין מחקר/);
  assert.doesNotMatch(themeLines(b, (s) => s, { amounts: false }).join(), /\$/);
});

test("a catcher stock outside the themes that reached its plan's TP is taken; a theme holding is not", () => {
  const st = { dir: 1, signal: null, trigger: 172, exitBelow: 118.62, close: 171.7, ema200: 138, entryDate: "2026-11-27", entry: 139.48, stop: 118.62 };
  const t = holdingCall({ st, status: { key: "wait" }, trade: true });
  assert.equal(t.call, "take");
  assert.match(t.reasons[0], /TP 170\.77/);
  assert.equal(holdingCall({ st, status: { key: "wait" } }).call, "keep");
  const below = holdingCall({ st: { ...st, close: 160 }, status: { key: "wait" }, trade: true });
  assert.equal(below.call, "keep");
  assert.match(below.reasons.join(), /יעד \(TP\) 170\.77, עוד 6\.7%/);
  // a BUY after the rule change (2026-12-07) has its TP at 3R
  assert.equal(holdingCall({ st: { ...st, entryDate: "2026-12-08" }, status: { key: "wait" }, trade: true }).call, "keep");
  assert.match(holdingCall({ st: { ...st, entryDate: "2026-12-08", close: 160 }, status: { key: "wait" }, trade: true }).reasons.join(), /יעד \(TP\) 202\.06/);
});

test("the status image: tables with labels, no emoji (the server font has none)", async () => {
  const { briefSvg } = await import("./brief-image.mjs");
  const b = {
    date: "2026-12-04", market: [{ name: "נאסד״ק 100", dir: -1, pre: -2.4 }],
    holdings: [{ symbol: "FTNT", call: "take", pre: 171.84, preChange: 4.4, exit: 118.62, tp: 170.77, profitPct: 20.3 }],
    themes: [{ key: "photonics", name: "פוטוניקה", pct: 0, target: 5, gapUsd: 598, picks: [{ symbol: "COHR", cls: "near", trigger: 276.75, to: 2.5, verdict: "buy", score: 0.88 }] }],
    entries: [{ symbol: "ENTG", tier: 1, ready: true, price: 159.93, close: 170.78, order: { limit: 160.41, stop: 116.58, tp: 252.08, shares: 2, amount: 321 } }],
  };
  const svg = briefSvg(b, { slot: "open" });
  for (const s of ["לממש רווח", "Nasdaq 100", "הגיעה", "מחקר חיובי, מחכה לפריצה", "קנייה עד", "160.41", "★★★"]) assert.ok(svg.includes(s), s);
  assert.doesNotMatch(svg, /\p{Extended_Pictographic}(?<!★)/u);
});

test("Telegram links every symbol to its TradingView chart, never to the site", async () => {
  const { summaryText, tvUrl } = await import("./catcher-message.mjs");
  const text = summaryText({ date: "2026-12-04", scanned: 2000, buys: ["GD"], sells: [], near: ["VUAA.L"] }, (s) => s);
  assert.match(text, /<a href="https:\/\/www\.tradingview\.com\/chart\/\?symbol=GD">GD<\/a>/);
  assert.equal(tvUrl("VUAA.L"), "https://www.tradingview.com/chart/?symbol=LSE%3AVUAA");
  assert.doesNotMatch(text, /sslip/);
});
